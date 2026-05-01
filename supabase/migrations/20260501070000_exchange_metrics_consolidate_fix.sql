-- ────────────────────────────────────────────────────────────────────────
-- FIX: Exchange metrics consolidation
--
-- Problem: Binance emits one REALIZED_PNL income event per *fill*. A market
-- close that fills at 6 price levels generates 6 events. Without
-- consolidation, the dashboard showed 22 "trades" and avg_pnl=$4.47 for what
-- the user perceives as 4 round-trip closes (real avg ≈ $24.57).
--
-- Fix: GROUP BY (symbol, 1-minute bucket) so all fills from a single market
-- close action collapse into 1 logical trade with summed PnL.
--
-- This migration re-creates both recompute functions with the correct logic
-- AND immediately recomputes metrics for any existing user with exchange
-- trade history (so the fix takes effect without waiting for next sync).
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
  -- Consolidate fills: each (symbol, 1-minute bucket) = one logical trade.
  WITH consolidated AS (
    SELECT
      symbol,
      date_trunc('minute', trade_time) AS bucket,
      sum(realized_pnl) AS pnl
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

  _drawdown := LEAST(
    1.0,
    CASE WHEN _total_pnl > 0 THEN _drawdown / _total_pnl
         WHEN _total > 0     THEN _drawdown / GREATEST(abs(_avg_pnl) * _total, 1)
         ELSE 0
    END
  );

  _score := (0.35 * _winrate)
          + (0.25 * tanh(_sharpe))
          + (0.25 * tanh(_total_pnl / 1000.0))
          - (0.15 * _drawdown);
  _score := GREATEST(0.0, LEAST(1.0, _score));

  -- Badge ladder: NEW → ROOKIE → VERIFIED → SHARP → ELITE → LEGEND, RISKY override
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
    IF _current_badge NOT IN ('NEW','ROOKIE','VERIFIED','SHARP','ELITE','LEGEND','RISKY') THEN
      _current_badge := 'NEW';
    END IF;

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
-- Patch signal-based recompute_trader_metrics with the new 7-tier ladder
-- and respect any higher-tier badge already earned via exchange.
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

-- ────────────────────────────────────────────────────────────────────────
-- BACKFILL: immediately re-run exchange recompute for every trader who
-- has any exchange trade history, so consolidated metrics show up without
-- waiting for the next CEX resync.
-- ────────────────────────────────────────────────────────────────────────
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT DISTINCT trader_id FROM public.exchange_trades
  LOOP
    PERFORM public.recompute_exchange_metrics(r.trader_id);
  END LOOP;
END $$;
