-- Anonymous profiles linked to auth.users
CREATE TABLE public.profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  handle TEXT NOT NULL UNIQUE,
  wallet_address TEXT,
  reputation INTEGER NOT NULL DEFAULT 0,
  signals_published INTEGER NOT NULL DEFAULT 0,
  signals_purchased INTEGER NOT NULL DEFAULT 0,
  total_earned_nox NUMERIC NOT NULL DEFAULT 0,
  is_provider BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Profiles are viewable by everyone"
  ON public.profiles FOR SELECT USING (true);
CREATE POLICY "Users can insert their own profile"
  ON public.profiles FOR INSERT WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users can update their own profile"
  ON public.profiles FOR UPDATE USING (auth.uid() = user_id);

-- Alpha signals
CREATE TABLE public.signals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  author_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  asset TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('LONG','SHORT','NEUTRAL')),
  title TEXT NOT NULL,
  preview TEXT NOT NULL,
  full_content TEXT NOT NULL,
  entry_price NUMERIC,
  target_price NUMERIC,
  stop_loss NUMERIC,
  confidence INTEGER NOT NULL CHECK (confidence BETWEEN 1 AND 100),
  price_nox NUMERIC NOT NULL DEFAULT 0,
  timeframe TEXT NOT NULL DEFAULT '24H',
  outcome TEXT CHECK (outcome IN ('PENDING','HIT','MISS','PARTIAL')) DEFAULT 'PENDING',
  views INTEGER NOT NULL DEFAULT 0,
  purchases_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.signals ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Signal previews are viewable by everyone"
  ON public.signals FOR SELECT USING (true);
CREATE POLICY "Authenticated providers can publish signals"
  ON public.signals FOR INSERT WITH CHECK (
    auth.uid() IS NOT NULL AND
    EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = author_id AND p.user_id = auth.uid())
  );
CREATE POLICY "Authors can update their signals"
  ON public.signals FOR UPDATE USING (
    EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = author_id AND p.user_id = auth.uid())
  );

-- Signal purchases (confidential — amount stays client-side encrypted in real flow)
CREATE TABLE public.signal_purchases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  signal_id UUID NOT NULL REFERENCES public.signals(id) ON DELETE CASCADE,
  buyer_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  tx_hash TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(signal_id, buyer_id)
);

ALTER TABLE public.signal_purchases ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Buyers can view their purchases"
  ON public.signal_purchases FOR SELECT USING (
    EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = buyer_id AND p.user_id = auth.uid())
  );
CREATE POLICY "Buyers can record purchases"
  ON public.signal_purchases FOR INSERT WITH CHECK (
    EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = buyer_id AND p.user_id = auth.uid())
  );

-- Premium rooms
CREATE TABLE public.rooms (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  theme TEXT NOT NULL,
  description TEXT NOT NULL,
  price_nox NUMERIC NOT NULL,
  capacity INTEGER NOT NULL DEFAULT 100,
  members_count INTEGER NOT NULL DEFAULT 0,
  owner_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  tier TEXT NOT NULL DEFAULT 'STANDARD' CHECK (tier IN ('STANDARD','ELITE','MYTHIC')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.rooms ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Rooms are viewable by everyone"
  ON public.rooms FOR SELECT USING (true);

-- Room memberships
CREATE TABLE public.room_memberships (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id UUID NOT NULL REFERENCES public.rooms(id) ON DELETE CASCADE,
  member_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  tx_hash TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(room_id, member_id)
);

ALTER TABLE public.room_memberships ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Members can view their memberships"
  ON public.room_memberships FOR SELECT USING (
    EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = member_id AND p.user_id = auth.uid())
  );
CREATE POLICY "Users can record their memberships"
  ON public.room_memberships FOR INSERT WITH CHECK (
    EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = member_id AND p.user_id = auth.uid())
  );

-- Governance proposals
CREATE TABLE public.proposals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  proposer_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  candidate_handle TEXT NOT NULL,
  candidate_wallet TEXT,
  votes_for INTEGER NOT NULL DEFAULT 0,
  votes_against INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','PASSED','REJECTED','EXPIRED')),
  ends_at TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '7 days'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.proposals ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Proposals are viewable by everyone"
  ON public.proposals FOR SELECT USING (true);
CREATE POLICY "Authenticated users can create proposals"
  ON public.proposals FOR INSERT WITH CHECK (auth.uid() IS NOT NULL);

-- Votes
CREATE TABLE public.votes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  proposal_id UUID NOT NULL REFERENCES public.proposals(id) ON DELETE CASCADE,
  voter_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  support BOOLEAN NOT NULL,
  weight NUMERIC NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(proposal_id, voter_id)
);

ALTER TABLE public.votes ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Votes are viewable by everyone"
  ON public.votes FOR SELECT USING (true);
CREATE POLICY "Users can cast their own votes"
  ON public.votes FOR INSERT WITH CHECK (
    EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = voter_id AND p.user_id = auth.uid())
  );

-- Auto-update timestamps
CREATE OR REPLACE FUNCTION public.update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public;

CREATE TRIGGER update_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- Auto-create profile on signup with random anon handle
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
DECLARE
  new_handle TEXT;
BEGIN
  new_handle := 'anon_' || substr(replace(NEW.id::text, '-', ''), 1, 8);
  INSERT INTO public.profiles (user_id, handle)
  VALUES (NEW.id, new_handle)
  ON CONFLICT (user_id) DO NOTHING;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Vote tally trigger
CREATE OR REPLACE FUNCTION public.update_proposal_tally()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.support THEN
    UPDATE public.proposals SET votes_for = votes_for + NEW.weight WHERE id = NEW.proposal_id;
  ELSE
    UPDATE public.proposals SET votes_against = votes_against + NEW.weight WHERE id = NEW.proposal_id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE TRIGGER on_vote_cast
  AFTER INSERT ON public.votes
  FOR EACH ROW EXECUTE FUNCTION public.update_proposal_tally();

-- Indexes
CREATE INDEX idx_signals_created ON public.signals(created_at DESC);
CREATE INDEX idx_signals_author ON public.signals(author_id);
CREATE INDEX idx_purchases_buyer ON public.signal_purchases(buyer_id);
CREATE INDEX idx_memberships_member ON public.room_memberships(member_id);
CREATE INDEX idx_proposals_status ON public.proposals(status);