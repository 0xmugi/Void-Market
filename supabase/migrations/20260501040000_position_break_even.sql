-- ────────────────────────────────────────────────────────────────────────
-- POSITION BREAK-EVEN PRICE
--
-- Binance Futures `/fapi/v2/positionRisk` returns `breakEvenPrice` which
-- represents the price the position needs to reach to be flat AFTER all
-- accumulated fees and funding. The Binance UI's "PNL(ROI%)" column appears
-- to compute PnL relative to this break-even price, NOT raw entry.
--
-- Storing it here lets us:
--   1. Display a Binance-UI-compatible PnL in our widget if we want
--   2. Audit the gap between gross-PnL and net-of-fees PnL
--   3. Derive accurate liquidation distance and risk metrics
-- ────────────────────────────────────────────────────────────────────────

ALTER TABLE public.trader_positions
ADD COLUMN IF NOT EXISTS break_even_price numeric;

COMMENT ON COLUMN public.trader_positions.break_even_price IS
'Price at which position would be flat after fees + funding. From Binance breakEvenPrice or null for sources that do not report it.';
