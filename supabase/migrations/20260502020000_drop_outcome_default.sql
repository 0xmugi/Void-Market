-- ────────────────────────────────────────────────────────────────────────
-- DROP legacy 'PENDING' default on signals.outcome
-- ────────────────────────────────────────────────────────────────────────
-- Symptom observed on publish:
--   "new row for relation \"signals\" violates check constraint
--    \"signals_outcome_check\""
-- reproduced on a NEW-tier author who was still under the slot cap (1 of 3
-- used). So it wasn't the anti-spam guard — it was the row itself being
-- rejected at INSERT time.
--
-- Root cause:
--   Migration 20260418214322 created `signals.outcome` inline:
--     outcome TEXT CHECK (outcome IN ('PENDING','HIT','MISS','PARTIAL'))
--       DEFAULT 'PENDING'
--   Migration 20260502000000 widened the CHECK to the NEW vocabulary
--     (win / loss / expired / invalidated, plus NULL) but DROPPED only the
--     constraint, not the column DEFAULT. The stale DEFAULT 'PENDING' is
--     still attached, so every fresh INSERT that doesn't explicitly set
--     `outcome` resolves to 'PENDING' at INSERT time, which the new CHECK
--     rejects.
--
-- Fix:
--   1. Strip the default. `outcome` is meant to start as NULL and only get
--      populated by the tick resolver once the signal closes — PENDING
--      status is encoded in `status`, not `outcome`.
--   2. Normalise any rows that already leaked through with the old default
--      to NULL so the CHECK doesn't bite on a later UPDATE either.

ALTER TABLE public.signals ALTER COLUMN outcome DROP DEFAULT;

UPDATE public.signals
SET outcome = NULL
WHERE outcome NOT IN ('win', 'loss', 'expired', 'invalidated')
   OR outcome IS NULL -- no-op for already-null rows, but keeps the filter harmless
;

-- Sanity: the only allowed post-fix values are NULL or the four outcome
-- tokens. Re-assert the CHECK so a future migration that reorders or
-- reapplies earlier DDL can't silently revert us.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'signals_outcome_check'
      AND conrelid = 'public.signals'::regclass
  ) THEN
    ALTER TABLE public.signals
      ADD CONSTRAINT signals_outcome_check
      CHECK (outcome IS NULL OR outcome IN ('win', 'loss', 'expired', 'invalidated'));
  END IF;
END$$;
