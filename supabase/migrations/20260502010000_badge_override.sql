-- ────────────────────────────────────────────────────────────────────────
-- BADGE OVERRIDE — manual moderator pin for the display badge
-- ────────────────────────────────────────────────────────────────────────
-- Problem: `recompute_exchange_metrics` and `recompute_trader_metrics` run
-- on every verify-binance sync (~every 5s while /signals is open) and
-- derive the display `badge` purely from current trade/signal stats. That
-- means a direct `UPDATE profiles SET badge='VERIFIED'` gets clobbered
-- within seconds — you can't hand-promote a trader the ladder doesn't
-- agree with yet (e.g. a new user with strong metrics but < 10 CEX trades
-- still counted as NEW and capped at 2 active signals).
--
-- Fix: add a nullable `badge_override` column. When set, it wins over the
-- computed merge — the source-split badges (`signal_badge`,
-- `exchange_badge`) keep reflecting reality (so we never lie about WHY a
-- tier was earned) but the effective display badge that gates publish
-- limits, UI pills, and score displays honors the override.
--
-- Intended use: dev testing, whitelisting known-good traders pending
-- enough on-ladder data, or emergency demotion below the ladder floor.
-- ────────────────────────────────────────────────────────────────────────

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS badge_override text;

-- Same value domain as `badge`, plus NULL meaning "no override".
ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_badge_override_check;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_badge_override_check
  CHECK (
    badge_override IS NULL
    OR badge_override IN ('NEW','ROOKIE','VERIFIED','SHARP','ELITE','LEGEND','RISKY')
  );

COMMENT ON COLUMN public.profiles.badge_override IS
'When non-null, takes precedence over merge_badges(signal_badge, exchange_badge) for the display badge. signal_badge and exchange_badge still reflect real performance — override only shifts the public-facing tier + publish limit.';

-- ────────────────────────────────────────────────────────────────────────
-- Rewire both recompute functions to honor the override.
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
  _exchange_badge text;
  _signal_badge   text;
  _override       text;
BEGIN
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

  _winrate := CASE WHEN (_wins + _losses) > 0 THEN _wins::numeric / (_wins + _losses) ELSE 0 END;
  _sharpe := CASE WHEN _stddev_pnl > 0 THEN _avg_pnl / _stddev_pnl ELSE 0 END;

  WITH consolidated AS (
    SELECT date_trunc('minute', trade_time) AS bucket, sum(realized_pnl) AS pnl
    FROM public.exchange_trades
    WHERE trader_id = _trader_id
    GROUP BY symbol, date_trunc('minute', trade_time)
  ),
  cum AS (
    SELECT bucket, sum(pnl) OVER (ORDER BY bucket) AS equity FROM consolidated
  ),
  peaks AS (
    SELECT equity, max(equity) OVER (ORDER BY bucket) AS running_peak FROM cum
  )
  SELECT coalesce(max(running_peak - equity), 0) INTO _drawdown FROM peaks;

  _drawdown := LEAST(1.0, CASE
    WHEN _total_pnl > 0 THEN _drawdown / _total_pnl
    WHEN _total > 0     THEN _drawdown / GREATEST(abs(_avg_pnl) * _total, 1)
    ELSE 0
  END);

  _score := (0.35 * _winrate)
          + (0.25 * tanh(_sharpe))
          + (0.25 * tanh(_total_pnl / 1000.0))
          - (0.15 * _drawdown);
  _score := GREATEST(0.0, LEAST(1.0, _score));

  _exchange_badge := CASE
    WHEN _total < 10 THEN 'NEW'
    WHEN _drawdown > 0.4 OR _winrate < 0.3 THEN 'RISKY'
    WHEN _total >= 200 AND _winrate >= 0.65 AND _sharpe >= 1.0 AND _total_pnl >= 10000 AND _drawdown < 0.10 THEN 'LEGEND'
    WHEN _total >= 100 AND _winrate >= 0.60 AND _sharpe >= 0.6 AND _total_pnl > 0     AND _drawdown < 0.15 THEN 'ELITE'
    WHEN _total >= 50  AND _winrate >= 0.55 AND _sharpe >= 0.4 AND _total_pnl > 0     AND _drawdown < 0.25 THEN 'SHARP'
    WHEN _total >= 20  AND _winrate >= 0.50 AND _total_pnl > 0                                            THEN 'VERIFIED'
    ELSE 'ROOKIE'
  END;

  -- Pull the companion signal_badge + any manual override from the same row
  SELECT signal_badge, badge_override
    INTO _signal_badge, _override
  FROM public.profiles WHERE id = _trader_id;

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
    exchange_badge = _exchange_badge,
    -- Manual override wins over computed merge. signal/exchange badges
    -- still reflect raw performance for transparency.
    badge = coalesce(_override, public.merge_badges(_signal_badge, _exchange_badge)),
    updated_at = now()
  WHERE id = _trader_id;
END;
$$;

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
  _exchange_badge text;
  _override       text;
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
    SELECT outcome, rn - row_number() OVER (PARTITION BY (outcome = 'loss') ORDER BY rn) AS grp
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

  SELECT exchange_badge, badge_override
    INTO _exchange_badge, _override
  FROM public.profiles WHERE id = _trader_id;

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
    signal_badge = _signal_badge,
    badge = coalesce(_override, public.merge_badges(_signal_badge, _exchange_badge)),
    total_earned_vmt = _earned,
    updated_at = now()
  WHERE id = _trader_id;
END;
$$;

-- ────────────────────────────────────────────────────────────────────────
-- Ensure the `badge` column's CHECK constraint allows all seven tiers +
-- doesn't reject an override like 'SHARP' or 'LEGEND' if an old
-- migration pinned it to 4 values.
-- ────────────────────────────────────────────────────────────────────────
ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_badge_check;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_badge_check
  CHECK (badge IN ('NEW','ROOKIE','VERIFIED','SHARP','ELITE','LEGEND','RISKY'));

-- ────────────────────────────────────────────────────────────────────────
-- Backfill: recompute everyone once so the coalesce(override, merge) path
-- is exercised (no-op for users with no override set).
-- ────────────────────────────────────────────────────────────────────────
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT id FROM public.profiles LOOP
    PERFORM public.recompute_trader_metrics(r.id);
    PERFORM public.recompute_exchange_metrics(r.id);
  END LOOP;
END $$;
