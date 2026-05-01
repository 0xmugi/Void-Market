-- Phase 1: Verified Traders + Real-time PnL foundation

-- 1. trader_verifications: CEX/DEX connections per trader
CREATE TABLE public.trader_verifications (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  trader_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  source TEXT NOT NULL, -- 'binance' | 'hyperliquid' | 'onchain_wallet'
  account_label TEXT,
  encrypted_credentials TEXT, -- AES-GCM ciphertext for API keys (null for on-chain)
  wallet_address TEXT,        -- for on-chain sources
  status TEXT NOT NULL DEFAULT 'pending', -- 'pending' | 'active' | 'revoked' | 'failed'
  tier TEXT NOT NULL DEFAULT 'WALLET_ONLY', -- 'WALLET_ONLY' | 'CEX_VERIFIED' | 'ELITE'
  last_synced_at TIMESTAMPTZ,
  last_error TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (trader_id, source, account_label)
);
CREATE INDEX idx_trader_verifications_trader ON public.trader_verifications(trader_id);
CREATE INDEX idx_trader_verifications_status ON public.trader_verifications(status);

ALTER TABLE public.trader_verifications ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Verifications viewable by everyone"
  ON public.trader_verifications FOR SELECT USING (true);

CREATE POLICY "Traders can insert their own verification"
  ON public.trader_verifications FOR INSERT
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = trader_verifications.trader_id AND p.user_id = auth.uid()
  ));

CREATE POLICY "Traders can update their own verification"
  ON public.trader_verifications FOR UPDATE
  USING (EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = trader_verifications.trader_id AND p.user_id = auth.uid()
  ));

CREATE TRIGGER update_trader_verifications_updated_at
  BEFORE UPDATE ON public.trader_verifications
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- 2. trader_positions: live position snapshots
CREATE TABLE public.trader_positions (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  trader_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  verification_id UUID REFERENCES public.trader_verifications(id) ON DELETE SET NULL,
  source TEXT NOT NULL, -- 'binance' | 'hyperliquid' | 'onchain'
  pair TEXT NOT NULL,
  direction TEXT NOT NULL, -- 'LONG' | 'SHORT'
  size NUMERIC NOT NULL DEFAULT 0,
  entry_price NUMERIC NOT NULL DEFAULT 0,
  mark_price NUMERIC NOT NULL DEFAULT 0,
  leverage NUMERIC NOT NULL DEFAULT 1,
  unrealized_pnl NUMERIC NOT NULL DEFAULT 0,
  unrealized_pnl_pct NUMERIC NOT NULL DEFAULT 0,
  margin NUMERIC NOT NULL DEFAULT 0,
  opened_at TIMESTAMPTZ,
  closed_at TIMESTAMPTZ,
  is_open BOOLEAN NOT NULL DEFAULT true,
  raw JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_trader_positions_trader ON public.trader_positions(trader_id);
CREATE INDEX idx_trader_positions_pair ON public.trader_positions(pair);
CREATE INDEX idx_trader_positions_open ON public.trader_positions(is_open) WHERE is_open = true;
CREATE UNIQUE INDEX idx_trader_positions_unique_open
  ON public.trader_positions(trader_id, source, pair, direction)
  WHERE is_open = true;

ALTER TABLE public.trader_positions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Positions viewable by everyone"
  ON public.trader_positions FOR SELECT USING (true);

CREATE POLICY "Traders can insert their own positions"
  ON public.trader_positions FOR INSERT
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = trader_positions.trader_id AND p.user_id = auth.uid()
  ));

CREATE POLICY "Traders can update their own positions"
  ON public.trader_positions FOR UPDATE
  USING (EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = trader_positions.trader_id AND p.user_id = auth.uid()
  ));

CREATE TRIGGER update_trader_positions_updated_at
  BEFORE UPDATE ON public.trader_positions
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- 3. signal_attestations: EIP-712 wallet proofs per signal
CREATE TABLE public.signal_attestations (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  signal_id UUID REFERENCES public.signals(id) ON DELETE CASCADE,
  trader_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  signer_wallet TEXT NOT NULL,
  typed_data_hash TEXT NOT NULL,
  signature TEXT NOT NULL,
  domain JSONB NOT NULL DEFAULT '{}'::jsonb,
  message JSONB NOT NULL DEFAULT '{}'::jsonb, -- pair, direction, entry_min, entry_max, stop, target, nonce, deadline
  pair TEXT,
  direction TEXT,
  entry_min NUMERIC,
  entry_max NUMERIC,
  position_verified BOOLEAN NOT NULL DEFAULT false,
  position_source TEXT, -- which verification matched: 'binance' | 'hyperliquid' | 'onchain' | null
  verified_at TIMESTAMPTZ,
  nonce TEXT NOT NULL,
  deadline TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (trader_id, nonce)
);
CREATE INDEX idx_signal_attestations_signal ON public.signal_attestations(signal_id);
CREATE INDEX idx_signal_attestations_trader ON public.signal_attestations(trader_id);
CREATE INDEX idx_signal_attestations_signer ON public.signal_attestations(signer_wallet);

ALTER TABLE public.signal_attestations ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Attestations viewable by everyone"
  ON public.signal_attestations FOR SELECT USING (true);

CREATE POLICY "Traders can insert their own attestations"
  ON public.signal_attestations FOR INSERT
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = signal_attestations.trader_id AND p.user_id = auth.uid()
  ));

CREATE POLICY "Traders can update their own attestations"
  ON public.signal_attestations FOR UPDATE
  USING (EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = signal_attestations.trader_id AND p.user_id = auth.uid()
  ));

-- 4. trader_pnl_history: time-series equity / PnL snapshots
CREATE TABLE public.trader_pnl_history (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  trader_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  source TEXT NOT NULL, -- 'binance' | 'hyperliquid' | 'onchain' | 'aggregate'
  equity NUMERIC NOT NULL DEFAULT 0,
  unrealized_pnl NUMERIC NOT NULL DEFAULT 0,
  realized_pnl_24h NUMERIC NOT NULL DEFAULT 0,
  roi_pct NUMERIC NOT NULL DEFAULT 0,
  open_positions INTEGER NOT NULL DEFAULT 0,
  snapshot_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_trader_pnl_history_trader_time
  ON public.trader_pnl_history(trader_id, snapshot_at DESC);
CREATE INDEX idx_trader_pnl_history_source
  ON public.trader_pnl_history(source);

ALTER TABLE public.trader_pnl_history ENABLE ROW LEVEL SECURITY;

CREATE POLICY "PnL history viewable by everyone"
  ON public.trader_pnl_history FOR SELECT USING (true);

CREATE POLICY "Traders can insert their own PnL snapshots"
  ON public.trader_pnl_history FOR INSERT
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = trader_pnl_history.trader_id AND p.user_id = auth.uid()
  ));

-- 5. Extend profiles with verified-trader fields
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS verified_trader BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS verification_tier TEXT NOT NULL DEFAULT 'WALLET_ONLY',
  ADD COLUMN IF NOT EXISTS last_verified_at TIMESTAMPTZ;

-- 6. Extend signals with attestation linkage
ALTER TABLE public.signals
  ADD COLUMN IF NOT EXISTS verified_position BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS attestation_id UUID REFERENCES public.signal_attestations(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS position_source TEXT;

CREATE INDEX IF NOT EXISTS idx_signals_attestation ON public.signals(attestation_id);
CREATE INDEX IF NOT EXISTS idx_signals_verified_position ON public.signals(verified_position) WHERE verified_position = true;
