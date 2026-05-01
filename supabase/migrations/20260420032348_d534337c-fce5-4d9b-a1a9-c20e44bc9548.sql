ALTER TABLE public.signals
  ADD COLUMN IF NOT EXISTS onchain_signal_id NUMERIC,
  ADD COLUMN IF NOT EXISTS commit_tx_hash TEXT,
  ADD COLUMN IF NOT EXISTS commit_block_number BIGINT;

CREATE INDEX IF NOT EXISTS idx_signals_commit_tx_hash ON public.signals(commit_tx_hash);
CREATE INDEX IF NOT EXISTS idx_signals_onchain_signal_id ON public.signals(onchain_signal_id);