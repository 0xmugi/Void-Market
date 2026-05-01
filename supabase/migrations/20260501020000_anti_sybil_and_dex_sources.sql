-- Tier 4: Anti-sybil 1-wallet-1-profile
-- Reuses partial unique index so NULL wallet_address (un-connected anon) stays allowed.
CREATE UNIQUE INDEX IF NOT EXISTS uq_profiles_wallet_address
  ON public.profiles (LOWER(wallet_address))
  WHERE wallet_address IS NOT NULL;

-- Tier 1: extend allowed verification sources for new DEX adapters.
-- The trader_verifications.source column is plain TEXT (no enum), so no
-- DDL is strictly required, but we keep this migration as a marker and
-- fix any existing rows for consistency.
UPDATE public.trader_verifications
SET source = LOWER(source)
WHERE source IS NOT NULL AND source <> LOWER(source);

-- Track verification expiry / freshness in queries cheaply.
CREATE INDEX IF NOT EXISTS idx_trader_verifications_last_synced
  ON public.trader_verifications (last_synced_at DESC);
