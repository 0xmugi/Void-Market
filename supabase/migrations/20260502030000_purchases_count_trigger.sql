-- =============================================================================
-- Migration: trigger-maintained signals.purchases_count
-- =============================================================================
-- Background
-- ----------
-- The buyer-side purchase flow used to do a direct client-side update:
--
--   await supabase.from("signals").update({ purchases_count: prev + 1 }).eq("id", s.id)
--
-- This is broken in two ways:
--
--   (a) RLS rejection. The "Authors can update their signals" policy
--       (created in 20260418214322) restricts UPDATE to the signal author.
--       A buyer is — by definition — NOT the author. The PostgREST update
--       returns "0 rows affected" with no error surfaced to the client,
--       so the count silently never moves.
--
--   (b) Race window. Even if RLS allowed it, two concurrent buyers
--       reading the stale prev value and both writing prev+1 would lose
--       one of the increments. There's no atomic primitive in the SDK
--       for "increment column by 1".
--
-- Result: signals.purchases_count was permanently stuck at 0 for every
-- signal where the author hadn't bought from themselves (which is most).
--
-- Fix
-- ---
-- Move the count maintenance to a trigger that runs with elevated
-- privileges (SECURITY DEFINER), bypasses RLS, and uses an atomic
-- arithmetic update so concurrent inserts can't lose updates. The
-- buyer-side client code can drop its manual increment entirely.
--
-- The trigger fires on:
--   AFTER INSERT  → +1
--   AFTER DELETE  → -1  (refund / undo paths, kept symmetric for safety)
--
-- We intentionally do NOT fire on UPDATE — purchases are immutable rows
-- in our model (no swap of buyer_id or signal_id post-insert). A future
-- refactor that changes that would need to extend the trigger.
-- =============================================================================

-- 1. The trigger function. Definer-rights so RLS doesn't block the write.
CREATE OR REPLACE FUNCTION public.recompute_signal_purchases_count()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- Atomic increment. COALESCE protects against a NULL column on legacy rows.
    UPDATE public.signals
       SET purchases_count = COALESCE(purchases_count, 0) + 1
     WHERE id = NEW.signal_id;
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    -- Atomic decrement, clamped at 0 so a stray double-delete can't
    -- push the count negative.
    UPDATE public.signals
       SET purchases_count = GREATEST(COALESCE(purchases_count, 0) - 1, 0)
     WHERE id = OLD.signal_id;
    RETURN OLD;
  END IF;
  RETURN NULL;
END;
$$;

-- 2. Drop & recreate the triggers (idempotent on re-runs).
DROP TRIGGER IF EXISTS trg_signal_purchases_count_ins ON public.signal_purchases;
DROP TRIGGER IF EXISTS trg_signal_purchases_count_del ON public.signal_purchases;

CREATE TRIGGER trg_signal_purchases_count_ins
  AFTER INSERT ON public.signal_purchases
  FOR EACH ROW
  EXECUTE FUNCTION public.recompute_signal_purchases_count();

CREATE TRIGGER trg_signal_purchases_count_del
  AFTER DELETE ON public.signal_purchases
  FOR EACH ROW
  EXECUTE FUNCTION public.recompute_signal_purchases_count();

-- 3. One-shot backfill. Materialise the correct count for every signal.
--    Uses a left join + COALESCE so signals with zero purchases get 0
--    (not NULL). After this runs, the live trigger keeps the column
--    accurate going forward.
UPDATE public.signals s
   SET purchases_count = sub.cnt
  FROM (
    SELECT sg.id AS signal_id,
           COALESCE(COUNT(sp.id), 0)::int AS cnt
      FROM public.signals sg
      LEFT JOIN public.signal_purchases sp
        ON sp.signal_id = sg.id
     GROUP BY sg.id
  ) AS sub
 WHERE s.id = sub.signal_id
   AND COALESCE(s.purchases_count, -1) <> sub.cnt;

-- 4. Comment for future archaeologists.
COMMENT ON FUNCTION public.recompute_signal_purchases_count IS
  'Maintains signals.purchases_count atomically from signal_purchases inserts/deletes. '
  'Definer-rights to bypass the RLS policy that restricts signals UPDATE to the author. '
  'Replaces a broken client-side increment that always silently no-op''d for buyers.';
