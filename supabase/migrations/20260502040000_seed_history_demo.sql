-- =============================================================================
-- Seed: 3 dummy CLOSED signals to populate /history and /leaderboard
-- =============================================================================
-- Why
-- ---
-- Until at least one real signal closes (oracle resolves WIN/LOSS/EXPIRED, or
-- the verify-binance sweep flips one to INVALIDATED), both the leaderboard
-- and the new /history page render empty states. That's a poor first
-- impression for anyone landing on the platform.
--
-- This seed creates three demo traders + three closed signals covering the
-- three most useful outcome shapes:
--
--   ┌──────────────┬─────────────────┬───────────┬──────────┐
--   │ outcome      │ what it shows   │ author    │ in /lb?  │
--   ├──────────────┼─────────────────┼───────────┼──────────┤
--   │ WIN          │ target hit      │ alphawolf │ yes      │
--   │ LOSS         │ stop hit        │ shorter77 │ yes      │
--   │ INVALIDATED  │ author bailed   │ baildog   │ no (*)   │
--   └──────────────┴─────────────────┴───────────┴──────────┘
--
-- (*) The leaderboard query filters total_trades > 0, and the recompute
--     function only counts win/loss/expired toward total_trades — by
--     design, an INVALIDATED signal is misconduct, not a trade. So
--     baildog stays off the leaderboard but is fully visible in /history,
--     which is the whole point of having a separate history view.
--
-- Idempotency
-- -----------
-- Stable demo UUIDs + ON CONFLICT DO NOTHING means re-running this
-- migration is a no-op. Production-real data with different UUIDs is
-- never touched.
-- =============================================================================

DO $$
DECLARE
  -- Stable UUIDs so re-running the seed (or rolling back / forward) doesn't
  -- pollute the table with duplicate demo rows. Format: nnnnnnnn-xxxx-… so
  -- they're visually distinct from gen_random_uuid() output if you grep.
  profile_a uuid := '11111111-aaaa-1111-aaaa-111111111111';
  profile_b uuid := '22222222-bbbb-2222-bbbb-222222222222';
  profile_c uuid := '33333333-cccc-3333-cccc-333333333333';

  signal_win uuid := 'f0000001-aaaa-1111-aaaa-000000000001';
  signal_los uuid := 'f0000002-bbbb-2222-bbbb-000000000002';
  signal_inv uuid := 'f0000003-cccc-3333-cccc-000000000003';

  -- Each demo signal is back-dated so /history sorts them in a sensible
  -- order ("WIN was 2 days ago, LOSS yesterday, INVALIDATED 6 hours ago").
  ts_win    timestamptz := now() - interval '2 days';
  ts_loss   timestamptz := now() - interval '1 day';
  ts_inv    timestamptz := now() - interval '6 hours';
BEGIN
  -- ──────────────────────────────────────────────────────────────────────
  -- 1. PROFILES — three demo traders.
  --
  -- user_id is intentionally NULL (allowed since migration
  -- 20260418215116). These are non-auth-backed dummy profiles; nobody
  -- can log in as them. Wallets are obvious-looking demo addresses
  -- (0xdemo…) so a human inspecting the row can tell at a glance "this
  -- is seed data, not a real wallet".
  --
  -- We pre-fill verification_tier and last_verified_at so the
  -- leaderboard's freshness pill renders something meaningful for each
  -- row instead of "stale / never verified".
  -- ──────────────────────────────────────────────────────────────────────
  INSERT INTO public.profiles (
    id,
    user_id,
    handle,
    wallet_address,
    is_provider,
    verification_tier,
    verified_trader,
    last_verified_at,
    total_staked_vmt
  ) VALUES
    (profile_a, NULL, 'anon_alphawolf',
     '0xdemo00000000000000000000000000000000a1pha',
     true, 'CEX_VERIFIED', true,  now() - interval '2 hours',  150000),
    (profile_b, NULL, 'anon_shorter77',
     '0xdemo000000000000000000000000000000005hort',
     true, 'CEX_VERIFIED', true,  now() - interval '1 day',     50000),
    (profile_c, NULL, 'anon_baildog',
     '0xdemo000000000000000000000000000000ba1dog',
     true, 'WALLET_ONLY', false, now() - interval '3 days',     10000)
  ON CONFLICT (id) DO NOTHING;

  -- ──────────────────────────────────────────────────────────────────────
  -- 2. SIGNAL #1 — WIN. ETH LONG, target hit, +1.6R.
  --
  -- The recompute_trader_metrics trigger fires on the INSERT because
  -- outcome is in ('win','loss','expired'). After this row commits,
  -- profile_a's total_trades, wins, winrate, score etc. are populated
  -- automatically — no manual recompute call needed.
  -- ──────────────────────────────────────────────────────────────────────
  INSERT INTO public.signals (
    id, author_id, asset, pair, direction,
    title, preview, full_content,
    entry_price, entry_min, entry_max, target_price, stop_loss,
    confidence, timeframe, price_vmt, price_nox, stake_amount,
    risk_reward_ratio,
    status, outcome, r_multiple, exit_timestamp,
    entry_filled, entry_timestamp,
    created_at
  ) VALUES (
    signal_win, profile_a, 'ETH', 'ETHUSDT', 'LONG',
    'ETH long — bullish reclaim above $3,400 trigger',
    'Spot CVD turned positive across Coinbase + Binance after the failed flush ' ||
    'into the weekly demand zone. Funding still neutral so room for trend. ' ||
    'Long the reclaim, R:R 2.0, 24h close above $3,560 lifts target.',
    E'THESIS\nReclaim of $3,400 confirms the flush was a stop-run, not a trend break. ' ||
    E'Spot premium widening + neutral funding = trend has fuel.\n\n' ||
    E'LEVELS\nentry $3,395-$3,410 / target $3,560 / stop $3,335 (R:R 2.0).\n\n' ||
    E'TIMING\n24-hour daily-close horizon. Invalidates if price closes below $3,335.\n\n' ||
    E'INVALIDATION\nReturn to $3,335 on a daily candle = thesis broken.',
    3402.5, 3395, 3410, 3560, 3335,
    72, '24H', 50, 50, 1000,
    2.0,
    'closed', 'win', 1.60, ts_win + interval '14 hours',
    true, ts_win + interval '20 minutes',
    ts_win
  )
  ON CONFLICT (id) DO NOTHING;

  -- ──────────────────────────────────────────────────────────────────────
  -- 3. SIGNAL #2 — LOSS. BTC SHORT, stop hit, -1R.
  -- ──────────────────────────────────────────────────────────────────────
  INSERT INTO public.signals (
    id, author_id, asset, pair, direction,
    title, preview, full_content,
    entry_price, entry_min, entry_max, target_price, stop_loss,
    confidence, timeframe, price_vmt, price_nox, stake_amount,
    risk_reward_ratio,
    status, outcome, r_multiple, exit_timestamp,
    entry_filled, entry_timestamp,
    created_at
  ) VALUES (
    signal_los, profile_b, 'BTC', 'BTCUSDT', 'SHORT',
    'BTC short — exhaustion top into $98,500 supply',
    'Daily RSI bear-divergence on the third leg up. Perp open interest ' ||
    'expanding while spot CVD net-flat = leveraged longs holding the bid. ' ||
    'Faded the rip into supply, R:R 1.8 — stopped on the squeeze.',
    E'THESIS\nThird-leg-up parabolic into a 4-month supply box. ' ||
    E'OI expansion without spot follow-through = leveraged drive, vulnerable to a wick.\n\n' ||
    E'LEVELS\nentry $98,000-$98,400 / target $94,800 / stop $99,500.\n\n' ||
    E'TIMING\n12-hour follow-through window. Failed.\n\n' ||
    E'INVALIDATION\nDaily close above $99,500 voided the bear thesis — stopped 6h after entry.',
    98200, 98000, 98400, 94800, 99500,
    65, '12H', 75, 75, 1500,
    1.8,
    'closed', 'loss', -1.00, ts_loss + interval '6 hours',
    true, ts_loss + interval '15 minutes',
    ts_loss
  )
  ON CONFLICT (id) DO NOTHING;

  -- ──────────────────────────────────────────────────────────────────────
  -- 4. SIGNAL #3 — INVALIDATED. SOL LONG, author bailed pre-fill.
  --
  -- The trigger does NOT recompute on INSERT here (invalidated isn't in
  -- the win/loss/expired set), which matches the design intent: an
  -- INVALIDATED signal is misconduct evidence, not a trade outcome,
  -- and shouldn't move the trader's score.
  --
  -- We also write a stake_events 'slash' row + flip the (would-be)
  -- escrow refunds, mirroring what the verify-binance invalidation
  -- sweep would normally do, so /history can show the post-mortem
  -- accurately.
  -- ──────────────────────────────────────────────────────────────────────
  INSERT INTO public.signals (
    id, author_id, asset, pair, direction,
    title, preview, full_content,
    entry_price, entry_min, entry_max, target_price, stop_loss,
    confidence, timeframe, price_vmt, price_nox, stake_amount,
    risk_reward_ratio,
    status, outcome, r_multiple, exit_timestamp,
    entry_filled,
    created_at
  ) VALUES (
    signal_inv, profile_c, 'SOL', 'SOLUSDT', 'LONG',
    'SOL long — break-and-retest of $185 weekly demand',
    'Was setting up a low-conviction continuation long off the weekly demand ' ||
    'reclaim. Author cancelled the backing limit order before the entry zone ' ||
    'filled — auto-INVALIDATED, 25% stake slash, 100% buyer refunds.',
    E'(thesis was redacted on invalidation — author cancelled the limit order ' ||
    E'pre-fill, which auto-INVALIDATES the signal under the stake-protocol rules: ' ||
    E'25% stake slash to the trader, 100% refund to every buyer in escrow.)',
    185.0, 184.5, 186.0, 198.0, 181.5,
    50, '24H', 25, 25, 500,
    2.6,
    'closed', 'invalidated', -1, ts_inv + interval '2 hours',
    false,
    ts_inv
  )
  ON CONFLICT (id) DO NOTHING;

  -- Slash event for the invalidated signal (so the author's stake_events
  -- timeline shows the misconduct hit, matching what verify-binance
  -- would have inserted).
  INSERT INTO public.stake_events (signal_id, trader_id, type, amount_vmt, reason)
  VALUES (
    signal_inv,
    profile_c,
    'slash',
    -125, -- -25% of the 500-VMT stake
    'author cancelled backing limit order pre-entry — 25% stake slash'
  )
  ON CONFLICT DO NOTHING;

  -- ──────────────────────────────────────────────────────────────────────
  -- 5. Recompute metrics for ALL three demo profiles.
  --
  -- The trigger covers the INSERT path for win/loss, but on a re-run
  -- where rows already exist (ON CONFLICT skipped), the trigger doesn't
  -- fire and metrics could drift. Calling recompute explicitly keeps
  -- the leaderboard correct on every migration replay.
  -- ──────────────────────────────────────────────────────────────────────
  PERFORM public.recompute_trader_metrics(profile_a);
  PERFORM public.recompute_trader_metrics(profile_b);
  PERFORM public.recompute_trader_metrics(profile_c);

  RAISE NOTICE
    'history demo seed complete: 3 profiles + 3 signals (1 WIN / 1 LOSS / 1 INVALIDATED)';
END $$;
