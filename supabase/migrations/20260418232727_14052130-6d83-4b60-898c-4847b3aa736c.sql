
-- ────────────────────────────────────────────────────────────────────────
-- SIGNALS — extend for live trade objects, commit-reveal, escrow, VMT
-- ────────────────────────────────────────────────────────────────────────
ALTER TABLE public.signals
  ADD COLUMN IF NOT EXISTS pair text,
  ADD COLUMN IF NOT EXISTS entry_min numeric,
  ADD COLUMN IF NOT EXISTS entry_max numeric,
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS entry_filled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS entry_timestamp timestamptz,
  ADD COLUMN IF NOT EXISTS exit_timestamp timestamptz,
  ADD COLUMN IF NOT EXISTS current_price numeric,
  ADD COLUMN IF NOT EXISTS pnl_percent numeric,
  ADD COLUMN IF NOT EXISTS risk_reward_ratio numeric,
  ADD COLUMN IF NOT EXISTS stake_amount numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS commit_hash text,
  ADD COLUMN IF NOT EXISTS salt text,
  ADD COLUMN IF NOT EXISTS reveal_timestamp timestamptz,
  ADD COLUMN IF NOT EXISTS verified boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS encrypted_payload text,
  ADD COLUMN IF NOT EXISTS expiry_at timestamptz,
  ADD COLUMN IF NOT EXISTS r_multiple numeric,
  ADD COLUMN IF NOT EXISTS price_vmt numeric;

-- backfill pair from asset, price_vmt from price_nox
UPDATE public.signals SET pair = asset WHERE pair IS NULL;
UPDATE public.signals SET price_vmt = price_nox WHERE price_vmt IS NULL;

-- normalize legacy 'PENDING' outcome to lowercase 'pending'
UPDATE public.signals SET outcome = lower(outcome) WHERE outcome IS NOT NULL;

ALTER TABLE public.signals
  ALTER COLUMN price_vmt SET DEFAULT 0,
  ALTER COLUMN price_vmt SET NOT NULL;

-- status check constraint
ALTER TABLE public.signals
  DROP CONSTRAINT IF EXISTS signals_status_check;
ALTER TABLE public.signals
  ADD CONSTRAINT signals_status_check
  CHECK (status IN ('pending','active','closed','expired'));

-- ────────────────────────────────────────────────────────────────────────
-- PROFILES — extend with identity rotation + auto metrics + VMT totals
-- ────────────────────────────────────────────────────────────────────────
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS identity_hash text,
  ADD COLUMN IF NOT EXISTS identity_salt text,
  ADD COLUMN IF NOT EXISTS winrate numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS avg_r numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS sharpe numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS max_drawdown numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS consistency numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS score numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS total_trades integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS wins integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS losses integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS badge text NOT NULL DEFAULT 'NEW',
  ADD COLUMN IF NOT EXISTS total_staked_vmt numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS total_slashed_vmt numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS total_earned_vmt numeric NOT NULL DEFAULT 0;

UPDATE public.profiles SET total_earned_vmt = total_earned_nox WHERE total_earned_vmt = 0 AND total_earned_nox > 0;

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_badge_check;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_badge_check
  CHECK (badge IN ('NEW','VERIFIED','ELITE','RISKY'));

-- ────────────────────────────────────────────────────────────────────────
-- ROOMS — VMT mirror
-- ────────────────────────────────────────────────────────────────────────
ALTER TABLE public.rooms
  ADD COLUMN IF NOT EXISTS price_vmt numeric;
UPDATE public.rooms SET price_vmt = price_nox WHERE price_vmt IS NULL;
ALTER TABLE public.rooms
  ALTER COLUMN price_vmt SET NOT NULL;

-- ────────────────────────────────────────────────────────────────────────
-- SIGNAL_ESCROW
-- ────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.signal_escrow (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  signal_id uuid NOT NULL REFERENCES public.signals(id) ON DELETE CASCADE,
  buyer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  amount_vmt numeric NOT NULL,
  status text NOT NULL DEFAULT 'held',
  released_to text,
  refund_amount numeric NOT NULL DEFAULT 0,
  payout_amount numeric NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  released_at timestamptz,
  CONSTRAINT signal_escrow_status_check CHECK (status IN ('held','released','refunded','split'))
);

ALTER TABLE public.signal_escrow ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Buyers and authors can view escrow"
ON public.signal_escrow FOR SELECT
USING (
  EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = signal_escrow.buyer_id AND p.user_id = auth.uid())
  OR EXISTS (
    SELECT 1 FROM public.signals s
    JOIN public.profiles p ON p.id = s.author_id
    WHERE s.id = signal_escrow.signal_id AND p.user_id = auth.uid()
  )
);

CREATE POLICY "Buyers can record escrow"
ON public.signal_escrow FOR INSERT
WITH CHECK (
  EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = signal_escrow.buyer_id AND p.user_id = auth.uid())
);

-- ────────────────────────────────────────────────────────────────────────
-- STAKE_EVENTS
-- ────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.stake_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  signal_id uuid REFERENCES public.signals(id) ON DELETE CASCADE,
  trader_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  type text NOT NULL,
  amount_vmt numeric NOT NULL,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT stake_events_type_check CHECK (type IN ('stake','slash','reward','refund','payout'))
);

ALTER TABLE public.stake_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Stake events viewable by everyone"
ON public.stake_events FOR SELECT USING (true);

-- ────────────────────────────────────────────────────────────────────────
-- PRICE_TICKS
-- ────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.price_ticks (
  pair text PRIMARY KEY,
  price numeric NOT NULL,
  high_24h numeric,
  low_24h numeric,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.price_ticks ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Price ticks viewable by everyone"
ON public.price_ticks FOR SELECT USING (true);

-- ────────────────────────────────────────────────────────────────────────
-- INTEL_EVENTS — premium room feed
-- ────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.intel_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id uuid REFERENCES public.rooms(id) ON DELETE CASCADE,
  kind text NOT NULL,
  pair text,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  severity text NOT NULL DEFAULT 'info',
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT intel_events_kind_check CHECK (kind IN ('whale','funding','liquidation','flow','signal'))
);

ALTER TABLE public.intel_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Members can view room intel"
ON public.intel_events FOR SELECT
USING (
  room_id IS NULL OR EXISTS (
    SELECT 1 FROM public.room_memberships rm
    JOIN public.profiles p ON p.id = rm.member_id
    WHERE rm.room_id = intel_events.room_id AND p.user_id = auth.uid()
  )
);

CREATE INDEX IF NOT EXISTS idx_intel_events_room_created ON public.intel_events(room_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_signals_status ON public.signals(status);
CREATE INDEX IF NOT EXISTS idx_signals_pair ON public.signals(pair);
CREATE INDEX IF NOT EXISTS idx_stake_events_trader ON public.stake_events(trader_id, created_at DESC);

-- ────────────────────────────────────────────────────────────────────────
-- AUTO METRICS — recompute trader stats when a signal closes
-- ────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.recompute_trader_metrics(_trader_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _total int;
  _wins int;
  _losses int;
  _winrate numeric;
  _avg_r numeric;
  _stddev_r numeric;
  _sharpe numeric;
  _drawdown numeric;
  _consistency numeric;
  _score numeric;
  _badge text;
  _earned numeric;
BEGIN
  SELECT
    count(*) FILTER (WHERE outcome IN ('win','loss','expired')),
    count(*) FILTER (WHERE outcome = 'win'),
    count(*) FILTER (WHERE outcome = 'loss'),
    coalesce(avg(r_multiple) FILTER (WHERE r_multiple IS NOT NULL), 0),
    coalesce(stddev_pop(r_multiple) FILTER (WHERE r_multiple IS NOT NULL), 0)
  INTO _total, _wins, _losses, _avg_r, _stddev_r
  FROM public.signals
  WHERE author_id = _trader_id;

  _winrate := CASE WHEN _total > 0 THEN _wins::numeric / _total ELSE 0 END;
  _sharpe := CASE WHEN _stddev_r > 0 THEN _avg_r / _stddev_r ELSE 0 END;

  -- max drawdown: longest losing streak as fraction
  SELECT coalesce(max(streak), 0) INTO _drawdown FROM (
    SELECT count(*) AS streak FROM (
      SELECT outcome,
        sum(CASE WHEN outcome = 'loss' THEN 0 ELSE 1 END) OVER (ORDER BY created_at) AS grp
      FROM public.signals
      WHERE author_id = _trader_id AND outcome IN ('win','loss')
    ) g WHERE outcome = 'loss' GROUP BY grp
  ) s;
  _drawdown := CASE WHEN _total > 0 THEN _drawdown::numeric / _total ELSE 0 END;

  _consistency := CASE WHEN _stddev_r > 0 THEN 1 / (1 + _stddev_r) ELSE 0 END;

  _score := (0.30 * _avg_r) + (0.25 * _sharpe) + (0.20 * _winrate) + (0.15 * _consistency) - (0.10 * _drawdown);

  _badge := CASE
    WHEN _total < 10 THEN 'NEW'
    WHEN _drawdown > 0.4 OR _winrate < 0.3 THEN 'RISKY'
    WHEN _total >= 20 AND _winrate >= 0.55 AND _avg_r >= 0.4 AND _drawdown < 0.15 THEN 'ELITE'
    WHEN _total >= 20 AND _winrate >= 0.55 THEN 'VERIFIED'
    ELSE 'NEW'
  END;

  SELECT coalesce(sum(amount_vmt), 0) INTO _earned
  FROM public.stake_events
  WHERE trader_id = _trader_id AND type IN ('reward','payout');

  UPDATE public.profiles SET
    total_trades = _total,
    wins = _wins,
    losses = _losses,
    winrate = _winrate,
    avg_r = _avg_r,
    sharpe = _sharpe,
    max_drawdown = _drawdown,
    consistency = _consistency,
    score = _score,
    badge = _badge,
    total_earned_vmt = _earned,
    updated_at = now()
  WHERE id = _trader_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_signal_outcome_recompute()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF (TG_OP = 'UPDATE' AND NEW.outcome IS DISTINCT FROM OLD.outcome AND NEW.outcome IN ('win','loss','expired'))
     OR (TG_OP = 'INSERT' AND NEW.outcome IN ('win','loss','expired')) THEN
    PERFORM public.recompute_trader_metrics(NEW.author_id);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS signals_outcome_recompute ON public.signals;
CREATE TRIGGER signals_outcome_recompute
AFTER INSERT OR UPDATE OF outcome ON public.signals
FOR EACH ROW EXECUTE FUNCTION public.trg_signal_outcome_recompute();

-- realtime for live feed
ALTER PUBLICATION supabase_realtime ADD TABLE public.signals;
ALTER PUBLICATION supabase_realtime ADD TABLE public.intel_events;
ALTER PUBLICATION supabase_realtime ADD TABLE public.price_ticks;
