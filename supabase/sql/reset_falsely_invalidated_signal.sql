-- =============================================================================
-- One-off recovery helper: reset a signal that was falsely INVALIDATED by a
-- prior verify-binance bug, plus reverse its slash + buyer-refund side
-- effects so the signal is identical to its pre-invalidation state.
-- =============================================================================
-- Why this exists
-- ---------------
-- Before the openOrdersFetchSucceeded gate (added in
-- supabase/functions/verify-binance/index.ts), a transient failure of the
-- Binance open-orders endpoint (rate limit, 5xx, permission blip) would
-- cause the invalidation sweep to see an empty live-orders set and flip
-- every pending signal with author_order_ref bound to:
--
--   signals.status        = 'closed'
--   signals.outcome       = 'invalidated'
--   signals.r_multiple    = -1
--   signals.exit_timestamp= now
--
-- Plus a -25% stake_events row and a 100% buyer refund on every held
-- signal_escrow row. None of that should have happened — the trader's
-- limit order was actually live the whole time.
--
-- Usage in Supabase SQL Editor
-- ----------------------------
-- 1. Replace the literal UUID on the "target_signal_id :=" line below
--    with the affected signal's id.
-- 2. Run the whole file in the SQL Editor (Run button or Ctrl+Enter).
-- 3. The DO block validates the signal is in the expected
--    "falsely-invalidated" shape and refuses to run otherwise. If it
--    succeeds, run the verification SELECTs at the bottom to confirm.
--
-- The earlier psql-style version used `\set SIGNAL_ID '...'` and `\i ...`
-- meta-commands, which the Supabase web SQL Editor does NOT support
-- (those are psql-client features, not server SQL). This file uses a
-- DO block with an inline variable instead, which works in both psql
-- and the SQL Editor.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- STEP 1 + 2 + 3 + 4: validate, reset, reverse slash, restore escrow.
--                     All inside one DO block so any failure rolls back.
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  -- !!! REPLACE THIS UUID with the signal id you want to recover !!!
  target_signal_id uuid := 'dae86822-fc5e-4601-97e9-4f14191af243'::uuid;

  s record;
  rows_signal int;
  rows_slash  int;
  rows_escrow int;
BEGIN
  ---------------------------------------------------------------------------
  -- 1. Sanity check — refuse to run if the signal isn't in the expected
  --    "falsely invalidated" shape. Prevents accidentally double-resetting
  --    or resetting a legitimately invalidated signal.
  ---------------------------------------------------------------------------
  SELECT id, status, outcome, author_order_ref
    INTO s
    FROM public.signals
   WHERE id = target_signal_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'signal % not found', target_signal_id;
  END IF;
  IF s.status <> 'closed' OR s.outcome <> 'invalidated' THEN
    RAISE EXCEPTION
      'signal % is not in a falsely-invalidated state (status=%, outcome=%) — refusing to reset',
      target_signal_id, s.status, s.outcome;
  END IF;
  IF s.author_order_ref IS NULL THEN
    RAISE EXCEPTION
      'signal % has no author_order_ref — was probably never backed by a limit order, double-check before manual fix',
      target_signal_id;
  END IF;

  ---------------------------------------------------------------------------
  -- 2. Restore the signal to pre-invalidation state.
  ---------------------------------------------------------------------------
  UPDATE public.signals
     SET status         = 'pending',
         outcome        = NULL,
         r_multiple     = NULL,
         exit_timestamp = NULL
   WHERE id = target_signal_id;
  GET DIAGNOSTICS rows_signal = ROW_COUNT;

  ---------------------------------------------------------------------------
  -- 3. Reverse the misconduct slash row(s). We match on signal_id +
  --    type='slash' + the exact reason string the sweep wrote, so we
  --    don't delete a legitimate slash event added by some other code
  --    path.
  ---------------------------------------------------------------------------
  DELETE FROM public.stake_events
   WHERE signal_id = target_signal_id
     AND type      = 'slash'
     AND reason    = 'author cancelled backing limit order pre-entry — 25% stake slash';
  GET DIAGNOSTICS rows_slash = ROW_COUNT;

  ---------------------------------------------------------------------------
  -- 4. Restore every escrow row that was auto-refunded back to 'held'
  --    so the buyer's stake is on the line again, just as if the
  --    purchase had just completed. Only flips rows that were refunded
  --    by the sweep (released_to='buyer', payout_amount=0) — a manually-
  --    released escrow keeps its state.
  ---------------------------------------------------------------------------
  UPDATE public.signal_escrow
     SET status        = 'held',
         released_to   = NULL,
         refund_amount = 0,
         payout_amount = 0,
         released_at   = NULL
   WHERE signal_id     = target_signal_id
     AND status        = 'refunded'
     AND released_to   = 'buyer'
     AND payout_amount = 0;
  GET DIAGNOSTICS rows_escrow = ROW_COUNT;

  RAISE NOTICE
    'reset complete for signal %: signals updated=%, slash events deleted=%, escrow rows restored=%',
    target_signal_id, rows_signal, rows_slash, rows_escrow;
END $$;

-- -----------------------------------------------------------------------------
-- STEP 5: verification SELECTs. Run these to confirm the reset worked.
-- Replace the same UUID below with the signal id you reset.
-- -----------------------------------------------------------------------------

-- Signal should now show status='pending', outcome=NULL, exit_timestamp=NULL.
SELECT id, status, outcome, exit_timestamp, author_order_ref
  FROM public.signals
 WHERE id = 'dae86822-fc5e-4601-97e9-4f14191af243'::uuid;

-- Should return zero rows for the cancelled-limit-order slash reason.
SELECT id, type, amount_vmt, reason, created_at
  FROM public.stake_events
 WHERE signal_id = 'dae86822-fc5e-4601-97e9-4f14191af243'::uuid
   AND type      = 'slash';

-- Every escrow row that was previously 'refunded' (by the sweep) should
-- now be back to 'held' with refund/payout zeroed.
SELECT id, status, released_to, refund_amount, payout_amount, released_at
  FROM public.signal_escrow
 WHERE signal_id = 'dae86822-fc5e-4601-97e9-4f14191af243'::uuid;
