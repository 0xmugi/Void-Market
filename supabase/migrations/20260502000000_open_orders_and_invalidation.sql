-- ────────────────────────────────────────────────────────────────────────
-- OPEN LIMIT ORDERS + SIGNAL INVALIDATION
--
-- Extends the position sync pipeline so a trader with a resting limit
-- order (not yet filled) can back a signal the same way an already-open
-- position can. This matters for pre-entry signals — buyers
-- want to see that the trader has real capital committed at the posted
-- entry zone, not just a paper-traded idea.
--
-- Schema additions:
--   1. trader_positions.order_type — 'position' (default, existing rows)
--      or 'limit'. A 'limit' row represents an open limit order that has
--      NOT been filled yet; size=0, entry_price=0, order_price=<limit>.
--   2. trader_positions.order_price — the limit price for order_type='limit'
--   3. trader_positions.order_ref   — the exchange-side order id so we can
--      detect cancellations (signal auto-invalidates if the author cancels
--      their limit order before entry fills).
--   4. signals.author_order_ref — if the author published while holding a
--      matching limit order, we store its ref here so the tick loop can
--      detect cancellation and invalidate the signal.
--   5. signals.outcome accepts 'invalidated' (author bailed pre-entry).
--
-- The unique constraint on (trader_id, source, pair, direction) WHERE
-- is_open=true is relaxed to include order_type so a trader can have BOTH
-- an open position and an open limit order on the same pair+direction
-- (common dca-ladder scenario).
-- ────────────────────────────────────────────────────────────────────────

-- 1. order_type + order_price + order_ref on trader_positions ------------
ALTER TABLE public.trader_positions
  ADD COLUMN IF NOT EXISTS order_type TEXT NOT NULL DEFAULT 'position',
  ADD COLUMN IF NOT EXISTS order_price NUMERIC,
  ADD COLUMN IF NOT EXISTS order_ref TEXT;

COMMENT ON COLUMN public.trader_positions.order_type IS
  '''position'' for an already-filled open position, ''limit'' for a resting limit order not yet filled. A single row is always one or the other.';
COMMENT ON COLUMN public.trader_positions.order_price IS
  'Limit price when order_type=''limit''. NULL for order_type=''position'' (use entry_price instead).';
COMMENT ON COLUMN public.trader_positions.order_ref IS
  'Exchange-side order id (e.g. Binance orderId as string) used to detect cancellations that should invalidate any signal backed by this order.';

-- Add a partial index so the tick loop can cheaply look up any open limit
-- orders owned by a given trader.
CREATE INDEX IF NOT EXISTS idx_trader_positions_order_type
  ON public.trader_positions(trader_id, source, order_type)
  WHERE is_open = true AND order_type = 'limit';

-- Relax the open-position uniqueness to include order_type. Drop the old
-- index first (if it exists) and recreate with the wider key.
DROP INDEX IF EXISTS idx_trader_positions_unique_open;
CREATE UNIQUE INDEX IF NOT EXISTS idx_trader_positions_unique_open
  ON public.trader_positions(trader_id, source, pair, direction, order_type)
  WHERE is_open = true;

-- 2. signals.author_order_ref --------------------------------------------
ALTER TABLE public.signals
  ADD COLUMN IF NOT EXISTS author_order_ref TEXT;

COMMENT ON COLUMN public.signals.author_order_ref IS
  'When author published a signal backed by a resting limit order on their exchange, this is the exchange-side order id. tick-signals auto-invalidates if the order disappears (cancelled) before entry fills.';

CREATE INDEX IF NOT EXISTS idx_signals_author_order_ref
  ON public.signals(author_order_ref)
  WHERE author_order_ref IS NOT NULL;

-- 3. Accept 'invalidated' outcome. The existing check constraint (if any)
-- allows win/loss/expired; add 'invalidated' explicitly. We drop and
-- recreate defensively.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'signals_outcome_check' AND conrelid = 'public.signals'::regclass
  ) THEN
    ALTER TABLE public.signals DROP CONSTRAINT signals_outcome_check;
  END IF;
END$$;

-- Data hygiene: historical rows (including early seed / demo inserts) may
-- carry outcome='pending' as a "not yet resolved" marker, which conflicts
-- with our canonical model where open signals have outcome=NULL. Normalise
-- any non-canonical value to NULL before installing the check so existing
-- data doesn't block the constraint. The normalisation is conservative —
-- we only coerce non-canonical values; real win/loss/expired/invalidated
-- outcomes are left untouched.
UPDATE public.signals
SET outcome = NULL
WHERE outcome IS NOT NULL
  AND outcome NOT IN ('win', 'loss', 'expired', 'invalidated');

ALTER TABLE public.signals
  ADD CONSTRAINT signals_outcome_check
  CHECK (outcome IS NULL OR outcome IN ('win', 'loss', 'expired', 'invalidated'));
