import { useState, useCallback, useRef } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Beaker, Loader2, Trash2, Play, Pause, SkipForward, ChevronDown, ChevronUp, CheckCircle2, XCircle, Clock } from "lucide-react";
import { toast } from "sonner";
import { useDemoMode, setDemoFlag } from "@/hooks/use-demo-mode";

// ─── CONSTANTS ─────────────────────────────────────────────────────

const DEMO_TAG = "__demo__";

interface DemoModeProps {
  profileId: string;
}

interface LogEntry {
  step: string;
  status: "pending" | "success" | "error";
  ts: number;
  detail?: string;
}

// ─── DEMO DATA ─────────────────────────────────────────────────────

const DEMO_POSITIONS = [
  { pair: "BTC/USDT", direction: "LONG", size: 0.5, entry_price: 67200, mark_price: 69450, leverage: 10, unrealized_pnl: 1125, unrealized_pnl_pct: 3.35, margin: 3360, source: "hyperliquid" },
  { pair: "ETH/USDT", direction: "LONG", size: 8.2, entry_price: 3480, mark_price: 3610, leverage: 5, unrealized_pnl: 1066, unrealized_pnl_pct: 3.74, margin: 5712, source: "binance" },
  { pair: "SOL/USDT", direction: "SHORT", size: 120, entry_price: 178.5, mark_price: 172.3, leverage: 20, unrealized_pnl: 744, unrealized_pnl_pct: 3.47, margin: 1071, source: "hyperliquid" },
  { pair: "DOGE/USDT", direction: "LONG", size: 50000, entry_price: 0.165, mark_price: 0.158, leverage: 10, unrealized_pnl: -350, unrealized_pnl_pct: -4.24, margin: 825, source: "binance" },
  { pair: "ARB/USDT", direction: "LONG", size: 3000, entry_price: 1.12, mark_price: 1.19, leverage: 5, unrealized_pnl: 210, unrealized_pnl_pct: 6.25, margin: 672, source: "hyperliquid" },
];

export const DEMO_SIGNAL_DEFAULTS = {
  pair: "LINK",
  direction: "LONG" as const,
  title: "LINK breakout — Chainlink oracle demand surge",
  preview: "On-chain oracle usage spiking, LINK consolidating at support with bullish divergence",
  full_content: "LINK has formed a descending wedge on the daily chart with bullish RSI divergence. On-chain data shows 40% increase in oracle requests over past week. Key support at $14.50 held 4 times. Breakout target from wedge height = $19.50. Position sized at 1.5% portfolio risk.",
  entry_min: "14.50",
  entry_max: "15.00",
  target_price: "19.50",
  stop_loss: "13.80",
  confidence: 75,
  price_vmt: 20,
  timeframe: "1D",
};

export const DEMO_PROPOSAL_DEFAULTS = {
  title: "Slash anon_x7k9m2 — 3 consecutive stop-loss hits",
  description: "Trader anon_x7k9m2 has hit stop-loss on 3 consecutive signals in the past 48 hours, dropping winrate to 18% over last 10 trades. Max drawdown reached 52%. Recommend slashing 150 VMT and downgrading from VERIFIED to RISKY badge.",
  candidate_handle: "anon_x7k9m2",
};

const DEMO_SIGNALS = [
  { asset: "BTC", pair: "BTC/USDT", direction: "LONG", title: "BTC breakout above 68k resistance", preview: "Expecting continuation after weekly close above key level", full_content: "Full analysis: price broke multi-month resistance at $67.5k with volume confirmation.", confidence: 85, timeframe: "4H", entry_min: 67000, entry_max: 67500, entry_price: 67200, target_price: 72000, stop_loss: 65500, stake_amount: 50, price_vmt: 25, price_nox: 10, status: "active", verified_position: true, position_source: "hyperliquid", risk_reward_ratio: 3.2, views: 142, purchases_count: 8 },
  { asset: "ETH", pair: "ETH/USDT", direction: "LONG", title: "ETH ascending triangle breakout", preview: "Consolidation near ATH with tightening range", full_content: "ETH forming ascending triangle on daily.", confidence: 78, timeframe: "1D", entry_min: 3450, entry_max: 3500, entry_price: 3480, target_price: 3800, stop_loss: 3350, stake_amount: 30, price_vmt: 15, price_nox: 5, status: "active", verified_position: true, position_source: "binance", risk_reward_ratio: 2.46, views: 89, purchases_count: 5 },
  { asset: "SOL", pair: "SOL/USDT", direction: "SHORT", title: "SOL rejection at 180 resistance", preview: "Bearish divergence on RSI + elevated funding rates", full_content: "SOL hit $180 resistance 3x in past week.", confidence: 72, timeframe: "4H", entry_min: 177, entry_max: 179, entry_price: 178.5, target_price: 165, stop_loss: 183, stake_amount: 40, price_vmt: 20, price_nox: 8, status: "active", verified_position: true, position_source: "hyperliquid", risk_reward_ratio: 3.0, views: 67, purchases_count: 3 },
];

const DEMO_PROPOSALS = [
  { title: "Slash anon_f4e2a1 — winrate breach below 25%", description: "Trader anon_f4e2a1 has dropped to 22% winrate over 35 trades with max drawdown at 48%. Recommend slashing 200 VMT.", candidate_handle: "anon_f4e2a1", status: "ACTIVE", votes_for: 12, votes_against: 3 },
  { title: "Promote anon_b9c3d7 to ELITE tier", description: "Trader anon_b9c3d7 has maintained 68% winrate over 52 trades with 2.1 avg R. Meets all ELITE criteria.", candidate_handle: "anon_b9c3d7", status: "ACTIVE", votes_for: 18, votes_against: 1 },
];

const DEMO_ROOMS = [
  { name: "WHALE WATCHERS", theme: "large-cap alerts", description: "Real-time whale movement tracking across CEX/DEX.", capacity: 50, members_count: 23, price_vmt: 100, price_nox: 40, tier: "ELITE" },
  { name: "FUNDING SNIPER", theme: "funding rate arbitrage", description: "Automated funding rate analysis across exchanges.", capacity: 30, members_count: 12, price_vmt: 75, price_nox: 30, tier: "STANDARD" },
  { name: "LIQUIDATION RADAR", theme: "liquidation clusters", description: "Heatmap of liquidation levels across top 20 pairs.", capacity: 100, members_count: 67, price_vmt: 50, price_nox: 20, tier: "STANDARD" },
];

const DEMO_INTEL_EVENTS = [
  { kind: "whale", severity: "high", pair: "BTC/USDT", payload: { message: "LONG 4.2M USD BTC opened on Hyperliquid — wallet 0x7f3…a4b" } },
  { kind: "funding", severity: "info", pair: "ETH/USDT", payload: { message: "ETH funding spike +0.14% / 8h on Binance" } },
  { kind: "liquidation", severity: "critical", pair: "SOL/USDT", payload: { message: "SOL liq cluster $172 — $8.7M longs at risk" } },
  { kind: "whale", severity: "high", pair: "BTC/USDT", payload: { message: "12,500 BTC transferred to cold storage" } },
  { kind: "funding", severity: "info", pair: "ARB/USDT", payload: { message: "ARB funding inverted -0.06% — shorts paying longs" } },
  { kind: "liquidation", severity: "critical", pair: "ETH/USDT", payload: { message: "ETH cascade alert $3,380 → $3,340 — $18M shorts stacked" } },
];

const DEMO_LEADERBOARD_PROFILES = [
  { handle: "anon_b9c3d7", total_trades: 52, wins: 35, losses: 17, winrate: 0.6731, avg_r: 2.1, sharpe: 1.92, max_drawdown: 0.09, consistency: 0.78, score: 0.95, badge: "ELITE", verification_tier: "FULL_VERIFIED", verified_trader: true, total_staked_vmt: 800, total_earned_vmt: 3200, total_slashed_vmt: 120, signals_published: 12, is_provider: true, reputation: 95 },
  { handle: "anon_d4f1e8", total_trades: 38, wins: 24, losses: 14, winrate: 0.6316, avg_r: 1.65, sharpe: 1.54, max_drawdown: 0.14, consistency: 0.65, score: 0.78, badge: "VERIFIED", verification_tier: "DEX_VERIFIED", verified_trader: true, total_staked_vmt: 550, total_earned_vmt: 1800, total_slashed_vmt: 200, signals_published: 7, is_provider: true, reputation: 72 },
  { handle: "anon_a2b5c9", total_trades: 28, wins: 16, losses: 12, winrate: 0.5714, avg_r: 1.2, sharpe: 1.1, max_drawdown: 0.18, consistency: 0.55, score: 0.62, badge: "VERIFIED", verification_tier: "CEX_VERIFIED", verified_trader: true, total_staked_vmt: 300, total_earned_vmt: 950, total_slashed_vmt: 150, signals_published: 4, is_provider: true, reputation: 55 },
  { handle: "anon_f4e2a1", total_trades: 35, wins: 8, losses: 27, winrate: 0.2286, avg_r: -0.8, sharpe: -0.45, max_drawdown: 0.48, consistency: 0.22, score: -0.15, badge: "RISKY", verification_tier: "WALLET_ONLY", verified_trader: false, total_staked_vmt: 100, total_earned_vmt: 80, total_slashed_vmt: 450, signals_published: 2, is_provider: false, reputation: 10 },
];

// ─── EQUITY REPLAY DATA ─────────────────────────────────────────

function generateEquityReplayData(): { t: number; bal: number; type: string }[] {
  const now = Date.now();
  const points: { t: number; bal: number; type: string }[] = [];
  let bal = 0;
  const events = [
    { type: "stake", amount: 100 }, { type: "reward", amount: 250 },
    { type: "stake", amount: 150 }, { type: "slash", amount: -85 },
    { type: "reward", amount: 320 }, { type: "stake", amount: 200 },
    { type: "reward", amount: 180 }, { type: "slash", amount: -60 },
    { type: "payout", amount: 680 }, { type: "stake", amount: 300 },
    { type: "reward", amount: 420 }, { type: "slash", amount: -95 },
    { type: "payout", amount: 550 }, { type: "reward", amount: 310 },
    { type: "stake", amount: 250 }, { type: "reward", amount: 190 },
  ];
  events.forEach((e, i) => {
    bal += e.amount;
    points.push({ t: now - (events.length - i) * 3600_000 * 6, bal, type: e.type });
  });
  return points;
}

// ─── COMPONENT ──────────────────────────────────────────────────────

export function DemoMode({ profileId }: DemoModeProps) {
  const { isDemo, setIsDemo } = useDemoMode();
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [showLog, setShowLog] = useState(false);
  const [replayIndex, setReplayIndex] = useState(-1);
  const [replayPlaying, setReplayPlaying] = useState(false);
  const replayRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const qc = useQueryClient();

  const replayData = generateEquityReplayData();

  const addLog = useCallback((step: string, status: LogEntry["status"], detail?: string) => {
    setLogs((prev) => [...prev, { step, status, ts: Date.now(), detail }]);
  }, []);

  const updateLog = useCallback((step: string, status: LogEntry["status"], detail?: string) => {
    setLogs((prev) => prev.map((l) => l.step === step ? { ...l, status, detail: detail ?? l.detail } : l));
  }, []);

  // ─── Guard: check for real on-chain connections
  const checkDemoSafe = useCallback(async (): Promise<boolean> => {
    const { data: verifications } = await supabase
      .from("trader_verifications")
      .select("id, source, status, wallet_address")
      .eq("trader_id", profileId)
      .eq("status", "active");

    if (verifications && verifications.length > 0) {
      const realSources = verifications.filter((v: any) => !v.wallet_address?.startsWith("0xdemo"));
      if (realSources.length > 0) {
        toast.error("⚠️ Real exchange connections detected — demo mode blocked to protect live data", { duration: 5000 });
        return false;
      }
    }
    return true;
  }, [profileId]);

  const seedDemo = useMutation({
    mutationFn: async () => {
      setLogs([]);
      setShowLog(true);

      // Guard check
      addLog("Safety check", "pending");
      const safe = await checkDemoSafe();
      if (!safe) {
        updateLog("Safety check", "error", "Real exchange connections detected");
        throw new Error("Demo blocked — real exchange connections active");
      }
      updateLog("Safety check", "success", "No real connections — safe to proceed");

      // 1. Verifications
      addLog("Seed verifications", "pending");
      try {
        await supabase.from("trader_verifications").upsert([
          { trader_id: profileId, source: "hyperliquid", status: "active", tier: "DEX_VERIFIED", wallet_address: "0xdemo1234567890abcdef1234567890abcdef1234", last_synced_at: new Date().toISOString(), metadata: { account_value: "45230.50", [DEMO_TAG]: true } },
          { trader_id: profileId, source: "binance", status: "active", tier: "CEX_VERIFIED", account_label: "Demo Binance", last_synced_at: new Date().toISOString(), metadata: { total_balance: "32100.00", [DEMO_TAG]: true } },
        ], { onConflict: "trader_id,source" });
        updateLog("Seed verifications", "success", "2 sources: Hyperliquid + Binance");
      } catch (e: any) {
        updateLog("Seed verifications", "error", e.message);
        throw e;
      }

      // 2. Positions
      addLog("Seed positions", "pending");
      try {
        await supabase.from("trader_positions").update({ is_open: false, closed_at: new Date().toISOString() }).eq("trader_id", profileId).eq("is_open", true);
        const positions = DEMO_POSITIONS.map((p) => ({ ...p, trader_id: profileId, is_open: true, raw: { [DEMO_TAG]: true } }));
        await supabase.from("trader_positions").insert(positions);
        updateLog("Seed positions", "success", `${positions.length} open positions`);
      } catch (e: any) {
        updateLog("Seed positions", "error", e.message);
        throw e;
      }

      // 3. Signals
      addLog("Seed signals", "pending");
      try {
        const signals = DEMO_SIGNALS.map((s) => ({ ...s, author_id: profileId }));
        await supabase.from("signals").insert(signals);
        updateLog("Seed signals", "success", `${signals.length} signals published`);
      } catch (e: any) {
        updateLog("Seed signals", "error", e.message);
        throw e;
      }

      // 4. Leaderboard profiles
      addLog("Seed leaderboard traders", "pending");
      try {
        await supabase.from("profiles").insert(DEMO_LEADERBOARD_PROFILES.map((p) => ({
          ...p,
          wallet_address: `0xdemo${Math.random().toString(16).slice(2, 42)}`,
          identity_hash: `demo_${p.handle}`,
        })));
        updateLog("Seed leaderboard traders", "success", `${DEMO_LEADERBOARD_PROFILES.length} demo traders`);
      } catch (e: any) {
        updateLog("Seed leaderboard traders", e.message?.includes("duplicate") ? "success" : "error", e.message?.includes("duplicate") ? "Already seeded (skipped)" : e.message);
      }

      // 5. Proposals
      addLog("Seed proposals", "pending");
      try {
        await supabase.from("proposals").insert(DEMO_PROPOSALS.map((p) => ({
          ...p,
          proposer_id: profileId,
        })));
        updateLog("Seed proposals", "success", `${DEMO_PROPOSALS.length} governance proposals`);
      } catch (e: any) {
        updateLog("Seed proposals", "error", e.message);
      }

      // 6. Rooms
      addLog("Seed intel rooms", "pending");
      try {
        const { data: existingRooms } = await supabase.from("rooms").select("id").limit(1);
        if (!existingRooms || existingRooms.length === 0) {
          await supabase.from("rooms").insert(DEMO_ROOMS.map((r) => ({ ...r, owner_id: profileId })));
          updateLog("Seed intel rooms", "success", `${DEMO_ROOMS.length} intel rooms created`);
        } else {
          updateLog("Seed intel rooms", "success", "Rooms already exist (skipped)");
        }
      } catch (e: any) {
        updateLog("Seed intel rooms", "error", e.message);
      }

      // 7. Intel events
      addLog("Seed intel events", "pending");
      try {
        const { data: rooms } = await supabase.from("rooms").select("id").limit(3);
        if (rooms && rooms.length > 0) {
          const events = DEMO_INTEL_EVENTS.map((evt, i) => ({
            ...evt,
            room_id: rooms[i % rooms.length].id,
          }));
          await supabase.from("intel_events").insert(events);
          updateLog("Seed intel events", "success", `${events.length} intel alerts`);
        } else {
          updateLog("Seed intel events", "success", "No rooms — skipped");
        }
      } catch (e: any) {
        updateLog("Seed intel events", "error", e.message);
      }

      // 8. Profile metrics
      addLog("Update profile metrics", "pending");
      try {
        await supabase.from("profiles").update({
          verified_trader: true,
          verification_tier: "FULL_VERIFIED",
          last_verified_at: new Date().toISOString(),
          total_trades: 47, wins: 31, losses: 16,
          winrate: 0.6596, avg_r: 1.42, sharpe: 1.85,
          max_drawdown: 0.12, consistency: 0.71, score: 0.82,
          badge: "ELITE",
          total_staked_vmt: 450, total_earned_vmt: 1250, total_slashed_vmt: 85,
          signals_published: 5, is_provider: true,
        }).eq("id", profileId);
        updateLog("Update profile metrics", "success", "ELITE badge · 66% winrate · 0.82 score");
      } catch (e: any) {
        updateLog("Update profile metrics", "error", e.message);
        throw e;
      }

      // 9. PnL history snapshots
      addLog("Seed PnL history", "pending");
      try {
        const now = Date.now();
        const pnlSnapshots = Array.from({ length: 16 }, (_, i) => ({
          trader_id: profileId,
          source: i % 2 === 0 ? "hyperliquid" : "binance",
          equity: 20000 + Math.sin(i * 0.5) * 5000 + i * 800,
          unrealized_pnl: (Math.sin(i * 0.7) + 0.3) * 2000,
          realized_pnl_24h: (Math.sin(i * 1.1) + 0.2) * 1200,
          open_positions: Math.floor(Math.random() * 5) + 1,
          roi_pct: (Math.sin(i * 0.5) + 0.3) * 15,
          snapshot_at: new Date(now - (16 - i) * 3600_000 * 4).toISOString(),
        }));
        await supabase.from("trader_pnl_history").insert(pnlSnapshots);
        updateLog("Seed PnL history", "success", `${pnlSnapshots.length} snapshots`);
      } catch (e: any) {
        updateLog("Seed PnL history", "error", e.message);
      }

      // 10. Stake events for equity curve
      addLog("Seed equity curve", "pending");
      try {
        const stakeEvents = [
          { trader_id: profileId, type: "stake", amount_vmt: 100, reason: "signal stake" },
          { trader_id: profileId, type: "reward", amount_vmt: 250, reason: "signal win payout" },
          { trader_id: profileId, type: "stake", amount_vmt: 150, reason: "signal stake" },
          { trader_id: profileId, type: "slash", amount_vmt: -85, reason: "signal loss slash" },
          { trader_id: profileId, type: "reward", amount_vmt: 320, reason: "signal win payout" },
          { trader_id: profileId, type: "stake", amount_vmt: 200, reason: "signal stake" },
          { trader_id: profileId, type: "reward", amount_vmt: 180, reason: "signal win payout" },
          { trader_id: profileId, type: "slash", amount_vmt: -60, reason: "signal loss slash" },
          { trader_id: profileId, type: "payout", amount_vmt: 680, reason: "escrow payout" },
          { trader_id: profileId, type: "stake", amount_vmt: 300, reason: "signal stake" },
          { trader_id: profileId, type: "reward", amount_vmt: 420, reason: "signal win payout" },
          { trader_id: profileId, type: "payout", amount_vmt: 550, reason: "escrow payout" },
        ];
        await supabase.from("stake_events").insert(stakeEvents);
        updateLog("Seed equity curve", "success", `${stakeEvents.length} events`);
      } catch (e: any) {
        updateLog("Seed equity curve", "error", e.message);
      }
    },
    onSuccess: () => {
      setIsDemo(true);
      setDemoFlag(true);
      toast.success("🎬 Demo mode activated — all pages seeded!");
      qc.invalidateQueries();
    },
    onError: (e: any) => toast.error(`Demo seed failed: ${e.message}`),
  });

  const clearDemo = useMutation({
    mutationFn: async () => {
      setLogs([]);
      setShowLog(true);

      // 1. Delete demo signals (by author_id, demo seeded ones)
      addLog("Remove demo signals", "pending");
      try {
        const { data: mySignals } = await supabase
          .from("signals")
          .select("id")
          .eq("author_id", profileId);
        if (mySignals && mySignals.length > 0) {
          const ids = mySignals.map((s) => s.id);
          // Delete related attestations, escrows, purchases first
          for (const id of ids) {
            await supabase.from("signal_attestations").delete().eq("signal_id", id);
            await supabase.from("signal_escrow").delete().eq("signal_id", id);
            await supabase.from("signal_purchases").delete().eq("signal_id", id);
          }
          await supabase.from("signals").delete().eq("author_id", profileId);
        }
        updateLog("Remove demo signals", "success", `${mySignals?.length ?? 0} signals removed`);
      } catch (e: any) {
        updateLog("Remove demo signals", "error", e.message);
      }

      // 2. Delete demo positions
      addLog("Remove demo positions", "pending");
      try {
        await supabase.from("trader_positions").delete().eq("trader_id", profileId);
        updateLog("Remove demo positions", "success");
      } catch (e: any) {
        updateLog("Remove demo positions", "error", e.message);
      }

      // 3. Delete demo verifications
      addLog("Remove demo verifications", "pending");
      try {
        await supabase.from("trader_verifications").delete().eq("trader_id", profileId);
        updateLog("Remove demo verifications", "success");
      } catch (e: any) {
        updateLog("Remove demo verifications", "error", e.message);
      }

      // 4. Delete PnL history
      addLog("Remove PnL history", "pending");
      try {
        await supabase.from("trader_pnl_history").delete().eq("trader_id", profileId);
        updateLog("Remove PnL history", "success");
      } catch (e: any) {
        updateLog("Remove PnL history", "error", e.message);
      }

      // 5. Delete stake events
      addLog("Remove stake events", "pending");
      try {
        await supabase.from("stake_events").delete().eq("trader_id", profileId);
        updateLog("Remove stake events", "success");
      } catch (e: any) {
        updateLog("Remove stake events", "error", e.message);
      }

      // 6. Delete demo proposals
      addLog("Remove demo proposals", "pending");
      try {
        // Delete votes on proposals first
        const { data: myProposals } = await supabase
          .from("proposals")
          .select("id")
          .eq("proposer_id", profileId);
        if (myProposals && myProposals.length > 0) {
          for (const p of myProposals) {
            await supabase.from("votes").delete().eq("proposal_id", p.id);
          }
          await supabase.from("proposals").delete().eq("proposer_id", profileId);
        }
        updateLog("Remove demo proposals", "success", `${myProposals?.length ?? 0} proposals removed`);
      } catch (e: any) {
        updateLog("Remove demo proposals", "error", e.message);
      }

      // 7. Delete demo rooms & intel events
      addLog("Remove demo rooms", "pending");
      try {
        const { data: myRooms } = await supabase
          .from("rooms")
          .select("id")
          .eq("owner_id", profileId);
        if (myRooms && myRooms.length > 0) {
          for (const r of myRooms) {
            await supabase.from("intel_events").delete().eq("room_id", r.id);
            await supabase.from("room_memberships").delete().eq("room_id", r.id);
          }
          await supabase.from("rooms").delete().eq("owner_id", profileId);
        }
        updateLog("Remove demo rooms", "success");
      } catch (e: any) {
        updateLog("Remove demo rooms", "error", e.message);
      }

      // 8. Remove demo leaderboard profiles
      addLog("Remove demo traders", "pending");
      try {
        for (const p of DEMO_LEADERBOARD_PROFILES) {
          await supabase.from("profiles").delete().eq("handle", p.handle);
        }
        updateLog("Remove demo traders", "success");
      } catch (e: any) {
        updateLog("Remove demo traders", "error", e.message);
      }

      // 9. Reset own profile
      addLog("Reset profile", "pending");
      try {
        await supabase.from("profiles").update({
          verified_trader: false, verification_tier: "WALLET_ONLY", last_verified_at: null,
          total_trades: 0, wins: 0, losses: 0, winrate: 0, avg_r: 0, sharpe: 0,
          max_drawdown: 0, consistency: 0, score: 0, badge: "NEW",
          total_staked_vmt: 0, total_earned_vmt: 0, total_slashed_vmt: 0,
          signals_published: 0, is_provider: false,
        }).eq("id", profileId);
        updateLog("Reset profile", "success");
      } catch (e: any) {
        updateLog("Reset profile", "error", e.message);
      }
    },
    onSuccess: () => {
      setIsDemo(false);
      setDemoFlag(false);
      setReplayPlaying(false);
      setReplayIndex(-1);
      if (replayRef.current) clearInterval(replayRef.current);
      toast.success("🧹 Demo data fully cleared across all tables!");
      qc.invalidateQueries();
    },
    onError: (e: any) => toast.error(`Clear failed: ${e.message}`),
  });

  // ─── Replay Controls ──────────────────────────────────────────
  const startReplay = () => {
    setReplayPlaying(true);
    setReplayIndex(0);
    if (replayRef.current) clearInterval(replayRef.current);
    replayRef.current = setInterval(() => {
      setReplayIndex((prev) => {
        if (prev >= replayData.length - 1) {
          if (replayRef.current) clearInterval(replayRef.current);
          setReplayPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, 600);
  };

  const pauseReplay = () => {
    setReplayPlaying(false);
    if (replayRef.current) clearInterval(replayRef.current);
  };

  const scrubReplay = (idx: number) => {
    pauseReplay();
    setReplayIndex(idx);
  };

  const replayVisible = replayIndex >= 0 ? replayData.slice(0, replayIndex + 1) : replayData;

  return (
    <div className="terminal-frame mb-8">
      <div className="bg-background p-4">
        {/* Header */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Beaker className="h-4 w-4 text-amber" />
            <span className="font-mono text-[10px] uppercase tracking-widest text-amber">// demo_mode</span>
            {isDemo && (
              <span className="ml-2 inline-flex items-center gap-1 border border-amber/30 bg-amber/10 px-2 py-0.5 font-mono text-[9px] uppercase tracking-widest text-amber">
                active
              </span>
            )}
          </div>
          <div className="flex gap-2">
            {!isDemo ? (
              <button
                onClick={() => seedDemo.mutate()}
                disabled={seedDemo.isPending}
                className="inline-flex items-center gap-1.5 border border-amber bg-amber/10 px-3 py-1.5 font-mono text-[10px] uppercase tracking-widest text-amber hover:bg-amber hover:text-primary-foreground disabled:opacity-40"
              >
                {seedDemo.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : <Beaker className="h-3 w-3" />}
                activate demo
              </button>
            ) : (
              <button
                onClick={() => clearDemo.mutate()}
                disabled={clearDemo.isPending}
                className="inline-flex items-center gap-1.5 border border-bear bg-bear/10 px-3 py-1.5 font-mono text-[10px] uppercase tracking-widest text-bear hover:bg-bear hover:text-primary-foreground disabled:opacity-40"
              >
                {clearDemo.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : <Trash2 className="h-3 w-3" />}
                reset demo
              </button>
            )}
          </div>
        </div>

        <div className="mt-2 font-mono text-[10px] text-muted-foreground">
          // seeds all pages: profile, signals, feed, leaderboard, rooms, governance · reset clears ALL demo data
        </div>

        {/* Replay Controls */}
        {isDemo && (
          <div className="mt-4 border border-border bg-surface-2 p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="font-mono text-[9px] uppercase tracking-widest text-neon">// equity_replay</span>
              <div className="flex items-center gap-2">
                {replayPlaying ? (
                  <button onClick={pauseReplay} className="text-amber hover:text-foreground">
                    <Pause className="h-3.5 w-3.5" />
                  </button>
                ) : (
                  <button onClick={startReplay} className="text-neon hover:text-foreground">
                    <Play className="h-3.5 w-3.5" />
                  </button>
                )}
                <button
                  onClick={() => scrubReplay(replayData.length - 1)}
                  className="text-muted-foreground hover:text-foreground"
                >
                  <SkipForward className="h-3.5 w-3.5" />
                </button>
                <span className="font-mono text-[9px] text-muted-foreground">
                  {replayIndex >= 0 ? replayIndex + 1 : replayData.length}/{replayData.length}
                </span>
              </div>
            </div>
            <ReplayCurve points={replayVisible} />
            <input
              type="range"
              min={0}
              max={replayData.length - 1}
              value={replayIndex >= 0 ? replayIndex : replayData.length - 1}
              onChange={(e) => scrubReplay(Number(e.target.value))}
              className="mt-2 w-full accent-amber"
            />
            {replayIndex >= 0 && replayData[replayIndex] && (
              <div className="mt-1 flex items-center justify-between font-mono text-[9px] text-muted-foreground">
                <span>{new Date(replayData[replayIndex].t).toLocaleTimeString()}</span>
                <span className={replayData[replayIndex].bal >= 0 ? "text-bull" : "text-bear"}>
                  {replayData[replayIndex].bal.toFixed(0)} VMT
                </span>
                <span className="uppercase text-amber">{replayData[replayIndex].type}</span>
              </div>
            )}
          </div>
        )}

        {/* Event Log */}
        {logs.length > 0 && (
          <div className="mt-3">
            <button
              onClick={() => setShowLog(!showLog)}
              className="flex w-full items-center justify-between font-mono text-[9px] uppercase tracking-widest text-muted-foreground hover:text-foreground"
            >
              <span>// event_log · {logs.length} steps</span>
              {showLog ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
            </button>
            {showLog && (
              <div className="mt-2 max-h-64 overflow-y-auto border border-border bg-surface-2 p-2 space-y-1">
                {logs.map((log, i) => (
                  <div key={i} className="flex items-start gap-2 font-mono text-[10px]">
                    <span className="shrink-0 text-muted-foreground">
                      {new Date(log.ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
                    </span>
                    {log.status === "pending" && <Clock className="h-3 w-3 shrink-0 mt-0.5 text-amber animate-pulse" />}
                    {log.status === "success" && <CheckCircle2 className="h-3 w-3 shrink-0 mt-0.5 text-bull" />}
                    {log.status === "error" && <XCircle className="h-3 w-3 shrink-0 mt-0.5 text-bear" />}
                    <span className={log.status === "error" ? "text-bear" : log.status === "success" ? "text-foreground" : "text-amber"}>
                      {log.step}
                    </span>
                    {log.detail && (
                      <span className="text-muted-foreground">— {log.detail}</span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// ─── REPLAY CURVE SVG ──────────────────────────────────────────

function ReplayCurve({ points }: { points: { t: number; bal: number }[] }) {
  if (!points || points.length < 2) {
    return (
      <div className="h-16 border border-border bg-background grid place-items-center font-mono text-[10px] text-muted-foreground">
        // press play to start replay
      </div>
    );
  }
  const w = 320;
  const h = 80;
  const xs = points.map((p) => p.t);
  const ys = points.map((p) => p.bal);
  const xMin = Math.min(...xs);
  const xMax = Math.max(...xs);
  const yMin = Math.min(...ys, 0);
  const yMax = Math.max(...ys, 1);
  const sx = (x: number) => ((x - xMin) / Math.max(1, xMax - xMin)) * w;
  const sy = (y: number) => h - ((y - yMin) / Math.max(0.0001, yMax - yMin)) * h;
  const d = points
    .map((p, i) => `${i === 0 ? "M" : "L"} ${sx(p.t).toFixed(1)} ${sy(p.bal).toFixed(1)}`)
    .join(" ");
  const last = points[points.length - 1];
  const first = points[0];
  const up = last.bal >= first.bal;
  const stroke = up ? "var(--bull)" : "var(--bear)";
  const fillD = `${d} L ${sx(last.t).toFixed(1)} ${h} L ${sx(first.t).toFixed(1)} ${h} Z`;

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="block w-full border border-border bg-background">
      <line x1={0} y1={sy(0)} x2={w} y2={sy(0)} stroke="currentColor" className="text-border" strokeDasharray="2 2" />
      <path d={fillD} fill={up ? "var(--bull)" : "var(--bear)"} opacity={0.08} />
      <path d={d} fill="none" stroke={stroke} strokeWidth={1.5} />
      <circle cx={sx(last.t)} cy={sy(last.bal)} r={3} fill={stroke} className="animate-pulse" />
    </svg>
  );
}
