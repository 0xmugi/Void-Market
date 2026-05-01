-- ────────────────────────────────────────────────────────────────────────
-- EXCHANGE-DERIVED METRICS
--
-- Currently `recompute_trader_metrics` only reads from the `signals` table
-- (alpha calls users post on the platform). For traders verified via CEX
-- API who already have a real trading history, we want to credit them with
-- their actual exchange performance — even if they've never posted a signal.
--
-- This migration adds:
--   • exchange_* aggregate columns on `profiles` for fast UI reads
--   • `exchange_trades` table for per-trade audit (one row per closed trade)
--
-- The verify-binance edge function pulls realized PnL events from
-- `/fapi/v1/income?incomeType=REALIZED_PNL` and writes both: aggregates
-- to profiles, and individual rows to exchange_trades for transparency.
-- ────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.exchange_trades (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trader_id       uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  source          text NOT NULL,                 -- 'binance', 'bybit', etc.
  network         text,                          -- 'mainnet' or 'testnet'
  symbol          text NOT NULL,                 -- 'BTCUSDT'
  realized_pnl    numeric NOT NULL,              -- USD value, can be negative
  asset           text DEFAULT 'USDT',
  trade_time      timestamptz NOT NULL,
  external_id     text NOT NULL,                 -- Binance tranId — dedup key
  raw             jsonb,
  created_at      timestamptz DEFAULT now(),
  UNIQUE (trader_id, source, external_id)
);

CREATE INDEX IF NOT EXISTS idx_exchange_trades_trader_time
  ON public.exchange_trades(trader_id, trade_time DESC);

-- RLS — readable by owner; writes only via service role.
ALTER TABLE public.exchange_trades ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "exchange_trades_select_own" ON public.exchange_trades;
CREATE POLICY "exchange_trades_select_own" ON public.exchange_trades
  FOR SELECT USING (auth.uid() = trader_id);

-- Aggregate columns on profiles for fast dossier reads.
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS exchange_trades_count   int     DEFAULT 0,
  ADD COLUMN IF NOT EXISTS exchange_wins           int     DEFAULT 0,
  ADD COLUMN IF NOT EXISTS exchange_losses         int     DEFAULT 0,
  ADD COLUMN IF NOT EXISTS exchange_winrate        numeric DEFAULT 0,
  ADD COLUMN IF NOT EXISTS exchange_total_pnl      numeric DEFAULT 0,
  ADD COLUMN IF NOT EXISTS exchange_avg_pnl        numeric DEFAULT 0,
  ADD COLUMN IF NOT EXISTS exchange_sharpe         numeric DEFAULT 0,
  ADD COLUMN IF NOT EXISTS exchange_max_drawdown   numeric DEFAULT 0,
  ADD COLUMN IF NOT EXISTS exchange_score          numeric DEFAULT 0,
  ADD COLUMN IF NOT EXISTS exchange_last_synced_at timestamptz;

COMMENT ON COLUMN public.profiles.exchange_trades_count IS
'Number of closed trade events from CEX verification (each REALIZED_PNL income event = 1 trade).';

COMMENT ON COLUMN public.profiles.exchange_score IS
'Heuristic 0-1 score derived solely from CEX trade history. Combined with platform score on UI.';

-- ────────────────────────────────────────────────────────────────────────
-- recompute_exchange_metrics: aggregate exchange_trades into profile cols
-- Called after verify-binance bulk-inserts trade rows.
-- ────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.recompute_exchange_metrics(_trader_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _total int;
  _wins int;
  _losses int;
  _winrate numeric;
  _total_pnl numeric;
  _avg_pnl numeric;
  _stddev_pnl numeric;
  _sharpe numeric;
  _drawdown numeric;
  _score numeric;
BEGIN
  -- Binance emits one REALIZED_PNL income event per fill. A single market
  -- close that fills across multiple price levels generates several events
  -- with the same orderId/time-window. We CONSOLIDATE by (symbol, 1-minute
  -- bucket) so users see "1 trade closed for $24" instead of "6 fills for $4".
  --
  -- This is the trade-count + avg-PnL fix.

  WITH consolidated AS (
    SELECT
      symbol,
      date_trunc('minute', trade_time) AS bucket,
      sum(realized_pnl) AS pnl,
      min(trade_time) AS opened_at
    FROM public.exchange_trades
    WHERE trader_id = _trader_id
    GROUP BY symbol, date_trunc('minute', trade_time)
  )
  SELECT
    count(*),
    count(*) FILTER (WHERE pnl > 0),
    count(*) FILTER (WHERE pnl < 0),
    coalesce(sum(pnl), 0),
    coalesce(avg(pnl), 0),
    coalesce(stddev_pop(pnl), 0)
  INTO _total, _wins, _losses, _total_pnl, _avg_pnl, _stddev_pnl
  FROM consolidated;

  _winrate := CASE WHEN (_wins + _losses) > 0
                   THEN _wins::numeric / (_wins + _losses)
                   ELSE 0
              END;

  _sharpe := CASE WHEN _stddev_pnl > 0 THEN _avg_pnl / _stddev_pnl ELSE 0 END;

  -- Max equity drawdown from cumulative consolidated PnL curve
  WITH consolidated AS (
    SELECT
      date_trunc('minute', trade_time) AS bucket,
      sum(realized_pnl) AS pnl
    FROM public.exchange_trades
    WHERE trader_id = _trader_id
    GROUP BY symbol, date_trunc('minute', trade_time)
  ),
  cum AS (
    SELECT
      bucket,
      sum(pnl) OVER (ORDER BY bucket) AS equity
    FROM consolidated
  ),
  peaks AS (
    SELECT
      equity,
      max(equity) OVER (ORDER BY bucket) AS running_peak
    FROM cum
  )
  SELECT coalesce(max(running_peak - equity), 0) INTO _drawdown FROM peaks;

  -- Normalize drawdown to [0,1] by gross winnings (or 1 to avoid div-by-zero)
  _drawdown := LEAST(
    1.0,
    CASE WHEN _total_pnl > 0 THEN _drawdown / _total_pnl
         WHEN _total > 0     THEN _drawdown / GREATEST(abs(_avg_pnl) * _total, 1)
         ELSE 0
    END
  );

  -- Heuristic score 0-1: weighted blend, clamped.
  _score := (0.35 * _winrate)
          + (0.25 * tanh(_sharpe))
          + (0.25 * tanh(_total_pnl / 1000.0))    -- $1k normalizing scale
          - (0.15 * _drawdown);
  _score := GREATEST(0.0, LEAST(1.0, _score));

  -- Badge ladder (mirrors src/lib/scoring.ts assignBadge):
  --   NEW (0-9) → ROOKIE (10+) → VERIFIED (20+, ≥50% wr) → SHARP (50+, ≥55%, sharpe ≥0.4)
  --   → ELITE (100+, ≥60%, sharpe ≥0.6) → LEGEND (200+, ≥65%, sharpe ≥1)
  -- RISKY is a warning state that overrides higher tiers.
  DECLARE
    _exchange_badge text;
    _current_badge  text;
    _final_badge    text;
    _rank           jsonb := '{"NEW":0, "ROOKIE":1, "VERIFIED":2, "SHARP":3, "ELITE":4, "LEGEND":5, "RISKY":-1}'::jsonb;
  BEGIN
    _exchange_badge := CASE
      WHEN _total < 10 THEN 'NEW'
      WHEN _drawdown > 0.4 OR _winrate < 0.3 THEN 'RISKY'
      WHEN _total >= 200 AND _winrate >= 0.65 AND _sharpe >= 1.0 AND _total_pnl >= 10000 AND _drawdown < 0.10 THEN 'LEGEND'
      WHEN _total >= 100 AND _winrate >= 0.60 AND _sharpe >= 0.6 AND _total_pnl > 0     AND _drawdown < 0.15 THEN 'ELITE'
      WHEN _total >= 50  AND _winrate >= 0.55 AND _sharpe >= 0.4 AND _total_pnl > 0     AND _drawdown < 0.25 THEN 'SHARP'
      WHEN _total >= 20  AND _winrate >= 0.50 AND _total_pnl > 0                                            THEN 'VERIFIED'
      ELSE 'ROOKIE'
    END;

    SELECT badge INTO _current_badge FROM public.profiles WHERE id = _trader_id;
    _current_badge := coalesce(_current_badge, 'NEW');

    -- Migrate legacy badges that no longer exist in the ladder
    IF _current_badge NOT IN ('NEW','ROOKIE','VERIFIED','SHARP','ELITE','LEGEND','RISKY') THEN
      _current_badge := 'NEW';
    END IF;

    -- RISKY warning overrides any tier (red flag visible regardless of past trust)
    _final_badge := CASE
      WHEN _exchange_badge = 'RISKY' THEN 'RISKY'
      WHEN _current_badge = 'RISKY'  THEN 'RISKY'
      WHEN (_rank->>_exchange_badge)::int > (_rank->>_current_badge)::int THEN _exchange_badge
      ELSE _current_badge
    END;

    UPDATE public.profiles SET
      exchange_trades_count = _total,
      exchange_wins = _wins,
      exchange_losses = _losses,
      exchange_winrate = _winrate,
      exchange_total_pnl = _total_pnl,
      exchange_avg_pnl = _avg_pnl,
      exchange_sharpe = _sharpe,
      exchange_max_drawdown = _drawdown,
      exchange_score = _score,
      exchange_last_synced_at = now(),
      badge = _final_badge,
      updated_at = now()
    WHERE id = _trader_id;
  END;
END;
$$;

-- ────────────────────────────────────────────────────────────────────────
-- Patch the existing signal-based recompute_trader_metrics so that:
--   1. It uses the new 7-tier badge ladder
--   2. It respects exchange-derived badges (won't downgrade a SHARP trader
--      to NEW just because they posted few signals)
--
-- The previous version (in 20260501030000) hardcoded the 4-tier ladder.
-- ────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.recompute_trader_metrics(_trader_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _total int;
  _decided int;
  _wins int;
  _losses int;
  _winrate numeric;
  _avg_r numeric;
  _stddev numeric;
  _sharpe numeric;
  _drawdown numeric;
  _consistency numeric;
  _score numeric;
  _signal_badge text;
  _earned numeric;
BEGIN
  -- Aggregate counts. _total counts all resolved (win+loss+expired). _decided
  -- only counts win+loss for winrate denominator.
  SELECT
    count(*) FILTER (WHERE outcome IN ('win','loss','expired')),
    count(*) FILTER (WHERE outcome IN ('win','loss')),
    count(*) FILTER (WHERE outcome = 'win'),
    count(*) FILTER (WHERE outcome = 'loss'),
    coalesce(avg(r_multiple), 0),
    coalesce(stddev_pop(r_multiple), 0)
  INTO _total, _decided, _wins, _losses, _avg_r, _stddev
  FROM public.signals
  WHERE author_id = _trader_id AND outcome IN ('win','loss','expired');

  _winrate := CASE WHEN _decided > 0 THEN _wins::numeric / _decided ELSE 0 END;
  _sharpe := CASE WHEN _stddev > 0 THEN _avg_r / _stddev ELSE 0 END;
  _consistency := CASE WHEN _stddev > 0 THEN 1.0 / (1.0 + _stddev) ELSE 0 END;

  -- Max losing streak as drawdown proxy
  WITH ordered AS (
    SELECT outcome, row_number() OVER (ORDER BY created_at) AS rn
    FROM public.signals
    WHERE author_id = _trader_id AND outcome IN ('win','loss')
  ),
  streaks AS (
    SELECT outcome,
           rn - row_number() OVER (PARTITION BY (outcome = 'loss') ORDER BY rn) AS grp
    FROM ordered
  )
  SELECT coalesce(max(c), 0) INTO _drawdown FROM (
    SELECT count(*) AS c FROM streaks WHERE outcome = 'loss' GROUP BY grp
  ) sub;

  _drawdown := CASE WHEN _decided > 0 THEN _drawdown / _decided ELSE 0 END;

  _score := (0.30 * _avg_r)
          + (0.25 * _sharpe)
          + (0.20 * _winrate)
          + (0.15 * _consistency)
          - (0.10 * _drawdown);
  _score := GREATEST(0.0, LEAST(1.0, _score));

  -- New 7-tier ladder for signal-based qualification
  _signal_badge := CASE
    WHEN _total < 10 THEN 'NEW'
    WHEN _drawdown > 0.4 OR _winrate < 0.3 THEN 'RISKY'
    WHEN _total >= 200 AND _winrate >= 0.65 AND _avg_r >= 1.0 AND _drawdown < 0.10 THEN 'LEGEND'
    WHEN _total >= 100 AND _winrate >= 0.60 AND _avg_r >= 0.6 AND _drawdown < 0.15 THEN 'ELITE'
    WHEN _total >= 50  AND _winrate >= 0.55 AND _avg_r >= 0.4 AND _drawdown < 0.25 THEN 'SHARP'
    WHEN _total >= 20  AND _winrate >= 0.50 AND _avg_r >= 0                        THEN 'VERIFIED'
    ELSE 'ROOKIE'
  END;

  SELECT coalesce(sum(amount_vmt), 0) INTO _earned
  FROM public.stake_events
  WHERE trader_id = _trader_id AND type = 'payout';

  -- Merge with current badge (which may be exchange-derived). Higher tier
  -- wins; RISKY warning always overrides higher tiers.
  DECLARE
    _current_badge text;
    _final_badge   text;
    _rank          jsonb := '{"NEW":0, "ROOKIE":1, "VERIFIED":2, "SHARP":3, "ELITE":4, "LEGEND":5, "RISKY":-1}'::jsonb;
  BEGIN
    SELECT badge INTO _current_badge FROM public.profiles WHERE id = _trader_id;
    _current_badge := coalesce(_current_badge, 'NEW');
    IF _current_badge NOT IN ('NEW','ROOKIE','VERIFIED','SHARP','ELITE','LEGEND','RISKY') THEN
      _current_badge := 'NEW';
    END IF;

    _final_badge := CASE
      WHEN _signal_badge = 'RISKY' THEN 'RISKY'
      WHEN _current_badge = 'RISKY' THEN 'RISKY'
      WHEN (_rank->>_signal_badge)::int > (_rank->>_current_badge)::int THEN _signal_badge
      ELSE _current_badge
    END;

    UPDATE public.profiles SET
      total_trades = _total,
      wins = _wins,
      losses = _losses,
      winrate = _winrate,
      avg_r = _avg_r,
      sharpe = _sharpe,
      max_drawdown = _drawdown,
      consistency = _consistency,
      score = _score,
      badge = _final_badge,
      total_earned_vmt = _earned,
      updated_at = now()
    WHERE id = _trader_id;
  END;
END;
$$;
