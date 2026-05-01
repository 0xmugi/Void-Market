-- ────────────────────────────────────────────────────────────────────────
-- POSITION NETWORK (testnet / mainnet)
--
-- Stored on trader_positions so the LivePnlWidget can hit the correct
-- Binance public REST endpoint for live mark price polling without
-- needing to join trader_verifications.metadata on every render.
-- ────────────────────────────────────────────────────────────────────────

ALTER TABLE public.trader_positions
ADD COLUMN IF NOT EXISTS network text;

COMMENT ON COLUMN public.trader_positions.network IS
'For Binance positions: ''mainnet'' or ''testnet''. Used by the live PnL widget to pick the right public API endpoint for mark price polling. NULL for non-Binance sources.';
