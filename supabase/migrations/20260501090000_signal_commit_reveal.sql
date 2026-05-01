-- 20260501090000_signal_commit_reveal.sql
--
-- Aligns the `signals` table with the on-chain commit-reveal flow defined
-- in `contracts/src/ConfidentialSignalEscrow.sol`. Two new columns:
--
--   commit_payload   : the ABI-encoded payload bytes (0x-hex) that the
--                      commit hash binds. Stored so the original trader
--                      can later call `revealSignal(payload, salt)` even
--                      from a different device / session.
--
--   reveal_tx_hash   : tx hash of the on-chain reveal call. Once set, the
--                      UI surfaces a "revealed" badge and an Arbiscan link
--                      so anyone can independently verify that the saved
--                      payload still hashes to the original commit.
--
-- The existing `salt` column already stores the bytes32 salt as 0x-hex.
-- The existing `reveal_timestamp` column captures when the reveal landed.
-- These two new columns fill the remaining gap.

ALTER TABLE public.signals
  ADD COLUMN IF NOT EXISTS commit_payload TEXT,
  ADD COLUMN IF NOT EXISTS reveal_tx_hash TEXT;

COMMENT ON COLUMN public.signals.commit_payload IS
  'ABI-encoded trade payload (0x-hex bytes) used as input to the keccak256 commit. Replayed at reveal.';

COMMENT ON COLUMN public.signals.reveal_tx_hash IS
  'Arbitrum Sepolia tx hash of the ConfidentialSignalEscrow.revealSignal call.';
