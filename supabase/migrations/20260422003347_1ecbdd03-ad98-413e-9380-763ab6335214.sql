-- Allow users to delete their own signals
CREATE POLICY "Authors can delete their own signals" ON public.signals FOR DELETE TO authenticated USING (EXISTS (SELECT 1 FROM profiles p WHERE p.id = signals.author_id AND p.user_id = auth.uid()));

-- Allow users to delete their own positions
CREATE POLICY "Traders can delete their own positions" ON public.trader_positions FOR DELETE TO authenticated USING (EXISTS (SELECT 1 FROM profiles p WHERE p.id = trader_positions.trader_id AND p.user_id = auth.uid()));

-- Allow users to delete their own verifications
CREATE POLICY "Traders can delete their own verifications" ON public.trader_verifications FOR DELETE TO authenticated USING (EXISTS (SELECT 1 FROM profiles p WHERE p.id = trader_verifications.trader_id AND p.user_id = auth.uid()));

-- Allow users to delete their own PnL history
CREATE POLICY "Traders can delete their own PnL history" ON public.trader_pnl_history FOR DELETE TO authenticated USING (EXISTS (SELECT 1 FROM profiles p WHERE p.id = trader_pnl_history.trader_id AND p.user_id = auth.uid()));

-- Allow users to delete their own stake events
CREATE POLICY "Traders can delete their own stake events" ON public.stake_events FOR DELETE TO authenticated USING (EXISTS (SELECT 1 FROM profiles p WHERE p.id = stake_events.trader_id AND p.user_id = auth.uid()));

-- Allow proposers to delete their own proposals
CREATE POLICY "Proposers can delete their own proposals" ON public.proposals FOR DELETE TO authenticated USING (EXISTS (SELECT 1 FROM profiles p WHERE p.id = proposals.proposer_id AND p.user_id = auth.uid()));

-- Allow voters to delete their own votes
CREATE POLICY "Voters can delete their own votes" ON public.votes FOR DELETE TO authenticated USING (EXISTS (SELECT 1 FROM profiles p WHERE p.id = votes.voter_id AND p.user_id = auth.uid()));

-- Allow room owners to delete their rooms
CREATE POLICY "Owners can delete their own rooms" ON public.rooms FOR DELETE TO authenticated USING (EXISTS (SELECT 1 FROM profiles p WHERE p.id = rooms.owner_id AND p.user_id = auth.uid()));

-- Allow deletion of intel events in owned rooms
CREATE POLICY "Room owners can delete intel events" ON public.intel_events FOR DELETE TO authenticated USING (EXISTS (SELECT 1 FROM rooms r JOIN profiles p ON p.id = r.owner_id WHERE r.id = intel_events.room_id AND p.user_id = auth.uid()));

-- Allow deletion of memberships in owned rooms
CREATE POLICY "Room owners can delete memberships" ON public.room_memberships FOR DELETE TO authenticated USING (EXISTS (SELECT 1 FROM rooms r JOIN profiles p ON p.id = r.owner_id WHERE r.id = room_memberships.room_id AND p.user_id = auth.uid()));

-- Allow signal authors to delete related attestations
CREATE POLICY "Authors can delete signal attestations" ON public.signal_attestations FOR DELETE TO authenticated USING (EXISTS (SELECT 1 FROM profiles p WHERE p.id = signal_attestations.trader_id AND p.user_id = auth.uid()));

-- Allow signal authors to delete escrows on their signals
CREATE POLICY "Authors can delete signal escrows" ON public.signal_escrow FOR DELETE TO authenticated USING (EXISTS (SELECT 1 FROM signals s JOIN profiles p ON p.id = s.author_id WHERE s.id = signal_escrow.signal_id AND p.user_id = auth.uid()));

-- Allow buyers to delete their own purchases
CREATE POLICY "Buyers can delete their own purchases" ON public.signal_purchases FOR DELETE TO authenticated USING (EXISTS (SELECT 1 FROM profiles p WHERE p.id = signal_purchases.buyer_id AND p.user_id = auth.uid()));