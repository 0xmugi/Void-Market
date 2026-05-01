-- ────────────────────────────────────────────────────────────────────────
-- METRICS AUDIT FIXES (2026-05-01)
--
-- Addresses three correctness issues in `recompute_trader_metrics`:
--
--   1. Drawdown was the longest LOSING STREAK as a fraction of total trades,
--      mislabelled as "drawdown". Replaced with proper max-equity drawdown
--      computed from the cumulative R curve (peak-to-trough).
--
--   2. Score formula mixed dimensionally incompatible terms. `avg_r` could
--      blow past 1.0 with a single 5R win, dwarfing winrate/sharpe/drawdown.
--      Replaced with `tanh(avg_r)` to bound the R-component to (-1, 1) and
--      clamped the final score to [0, 1] for UI sanity.
--
--   3. Winrate denominator included `expired` outcomes, diluting the score
--      for traders who never lose but get expired signals. Switched to
--      (wins + losses) only — expired no longer drags winrate.
--
-- Also runs a backfill so all existing traders get recomputed under the
-- new formulae immediately.
-- ────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.recompute_trader_metrics(_trader_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _total int;
  _decided int;       -- wins + losses (excludes expired)
  _wins int;
  _losses int;
  _winrate numeric;
  _avg_r numeric;
  _stddev_r numeric;
  _sharpe numeric;
  _drawdown numeric;
  _consistency numeric;
  _score numeric;
  _badge text;
  _earned numeric;
BEGIN
  -- Aggregate counts. _total still counts expired so badge thresholds and
  -- "trades" UI continue to reflect total resolved signals, but _winrate
  -- denom is _decided only.
  SELECT
    count(*) FILTER (WHERE outcome IN ('win','loss','expired')),
    count(*) FILTER (WHERE outcome IN ('win','loss')),
    count(*) FILTER (WHERE outcome = 'win'),
    count(*) FILTER (WHERE outcome = 'loss'),
    coalesce(avg(r_multiple) FILTER (WHERE r_multiple IS NOT NULL), 0),
    coalesce(stddev_pop(r_multiple) FILTER (WHERE r_multiple IS NOT NULL), 0)
  INTO _total, _decided, _wins, _losses, _avg_r, _stddev_r
  FROM public.signals
  WHERE author_id = _trader_id;

  -- WINRATE: exclude expired from denominator. A trader with 5W 0L 5expired
  -- now reads 100% winrate, not 50%.
  _winrate := CASE WHEN _decided > 0 THEN _wins::numeric / _decided ELSE 0 END;

  _sharpe := CASE WHEN _stddev_r > 0 THEN _avg_r / _stddev_r ELSE 0 END;

  -- DRAWDOWN: proper max equity drawdown from cumulative R curve.
  -- Walk closed signals in time order, accumulate r_multiple, track running
  -- peak, and find the largest gap between peak and current equity.
  --
  -- Normalize by max(1, _total) so absolute R values are scaled into
  -- a [0, 1]-ish range comparable to winrate/consistency. We cap at 1.0
  -- so a catastrophic blow-up doesn't push score arbitrarily negative.
  WITH cum AS (
    SELECT
      created_at,
      sum(coalesce(r_multiple, 0)) OVER (ORDER BY created_at) AS equity
    FROM public.signals
    WHERE author_id = _trader_id AND outcome IN ('win','loss','expired')
  ),
  peaks AS (
    SELECT
      equity,
      max(equity) OVER (ORDER BY created_at) AS running_peak
    FROM cum
  )
  SELECT coalesce(max(running_peak - equity), 0) INTO _drawdown FROM peaks;

  -- Scale drawdown by total trades, cap at 1.0
  _drawdown := LEAST(
    1.0,
    CASE WHEN _total > 0 THEN _drawdown / GREATEST(_total, 1) ELSE 0 END
  );

  _consistency := CASE WHEN _stddev_r > 0 THEN 1 / (1 + _stddev_r) ELSE 0 END;

  -- SCORE: bound avg_r via tanh to keep R-component in (-1, 1). Then weighted
  -- sum, then clamp final to [0, 1] for stable UI ordering.
  _score := (0.30 * tanh(_avg_r))
          + (0.25 * tanh(_sharpe))
          + (0.20 * _winrate)
          + (0.15 * _consistency)
          - (0.10 * _drawdown);
  _score := GREATEST(0.0, LEAST(1.0, _score));

  _badge := CASE
    WHEN _total < 10 THEN 'NEW'
    WHEN _drawdown > 0.4 OR _winrate < 0.3 THEN 'RISKY'
    WHEN _total >= 20 AND _winrate >= 0.55 AND _avg_r >= 0.4 AND _drawdown < 0.15 THEN 'ELITE'
    WHEN _total >= 20 AND _winrate >= 0.55 THEN 'VERIFIED'
    ELSE 'NEW'
  END;

  SELECT coalesce(sum(amount_vmt), 0) INTO _earned
  FROM public.stake_events
  WHERE trader_id = _trader_id AND type IN ('reward','payout');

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
    badge = _badge,
    total_earned_vmt = _earned,
    updated_at = now()
  WHERE id = _trader_id;
END;
$$;

-- BACKFILL: recompute every trader who has at least one resolved signal
-- so the new formulae propagate to existing dossiers immediately.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT DISTINCT author_id
    FROM public.signals
    WHERE outcome IN ('win','loss','expired')
  LOOP
    PERFORM public.recompute_trader_metrics(r.author_id);
  END LOOP;
END $$;
