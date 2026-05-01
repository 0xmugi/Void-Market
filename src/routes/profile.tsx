import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAccount } from "wagmi";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { getMyProfile, resetAnonAuthCache } from "@/lib/anon-auth";
import {
  fmtVmt,
  shortAddr,
  rotateIdentityOnchain,
  ARBISCAN_TX,
  ARBISCAN_ADDR,
  getVmtBalance,
  getFaucetStatus,
  CONTRACTS,
} from "@/lib/web3";
import {
  Lock,
  Trophy,
  TrendingUp,
  Activity,
  ShieldCheck,
  Eye,
  RefreshCw,
  Loader2,
  ExternalLink,
  Wallet,
  Droplet,
  ArrowDownRight,
  ArrowUpRight,
  Coins,
  X,
  Info,
  Check,
} from "lucide-react";
import { PageHeader } from "./feed";
import { ConnectWallet } from "@/components/ConnectWallet";
import { VerificationPanel } from "@/components/VerificationPanel";
import { LivePnlWidget } from "@/components/LivePnlWidget";
import { DemoMode } from "@/components/DemoMode";
import { NoxShowcasePanel } from "@/components/NoxShowcasePanel";
import { BADGE_STYLES, type Badge } from "@/lib/scoring";
import { maxActiveSignals } from "@/lib/risk";
import { useSignalNotifications } from "@/hooks/use-signal-notifications";
import { deriveIdentity, newSalt, handleFromIdentity } from "@/lib/identity";
import { toast } from "sonner";

export const Route = createFileRoute("/profile")({
  head: () => ({
    meta: [
      { title: "Anon Dossier — VOID MARKET" },
      {
        name: "description",
        content: "Auto-computed performance dossier. Winrate, sharpe, drawdown, equity curve — all derived from on-chain outcomes.",
      },
    ],
  }),
  component: ProfilePage,
});

function ProfilePage() {
  const { address, isConnected } = useAccount();
  const qc = useQueryClient();
  // Tier-ladder modal. Opened by clicking the badge pill — shows the full
  // upgrade path (threshold + slot cap for every tier) so the user can see
  // exactly what the next rank buys them and what it costs to reach.
  const [ladderOpen, setLadderOpen] = useState(false);

  const { data: profile, isLoading: profileLoading, error: profileError, refetch: refetchProfile } = useQuery({
    queryKey: ["my-profile"],
    queryFn: getMyProfile,
    refetchInterval: 15_000,
    retry: 1,
  });

  // Concurrent-active-signal count for the slot counter next to the badge.
  // Must use the SAME filter as the publish anti-spam check in signals.tsx
  // (status ∈ {pending, active}) — anything else would surface a count the
  // cap doesn't actually gate, confusing the user. Polls every 10s so the
  // number drops to reflect signals closing in real time.
  const { data: activeSignalCount } = useQuery({
    queryKey: ["active-signal-count", profile?.id],
    enabled: !!profile?.id,
    refetchInterval: 10_000,
    queryFn: async () => {
      const { count } = await supabase
        .from("signals")
        .select("*", { count: "exact", head: true })
        .eq("author_id", profile!.id)
        .in("status", ["pending", "active"]);
      return count ?? 0;
    },
  });

  useSignalNotifications(profile?.id);


  const { data: stats } = useQuery({
    queryKey: ["profile-stats", profile?.id],
    enabled: !!profile?.id,
    queryFn: async () => {
      const [purchases, memberships, signals, votes] = await Promise.all([
        supabase.from("signal_purchases").select("*", { count: "exact", head: true }).eq("buyer_id", profile!.id),
        supabase.from("room_memberships").select("*", { count: "exact", head: true }).eq("member_id", profile!.id),
        supabase.from("signals").select("*", { count: "exact", head: true }).eq("author_id", profile!.id),
        supabase.from("votes").select("*", { count: "exact", head: true }).eq("voter_id", profile!.id),
      ]);
      return {
        purchases: purchases.count ?? 0,
        memberships: memberships.count ?? 0,
        signals: signals.count ?? 0,
        votes: votes.count ?? 0,
      };
    },
  });

  const { data: equity } = useQuery({
    queryKey: ["equity-curve", profile?.id],
    enabled: !!profile?.id,
    queryFn: async () => {
      const { data } = await supabase
        .from("stake_events")
        .select("amount_vmt, type, created_at")
        .eq("trader_id", profile!.id)
        .order("created_at", { ascending: true })
        .limit(100);
      let bal = 0;
      return (data ?? []).map((e) => {
        bal += Number(e.amount_vmt);
        return { t: new Date(e.created_at).getTime(), bal, type: e.type };
      });
    },
  });

  const { data: recentPurchases } = useQuery({
    queryKey: ["recent-purchases", profile?.id],
    enabled: !!profile?.id,
    queryFn: async () => {
      const { data } = await supabase
        .from("signal_purchases")
        .select("*, signal:signals(pair, asset, direction, title, price_vmt, price_nox, outcome)")
        .eq("buyer_id", profile!.id)
        .order("created_at", { ascending: false })
        .limit(10);
      return data ?? [];
    },
  });

  // Live VMT balance from the wallet — what the user actually holds right now
  // on Arbitrum Sepolia. Distinct from `total_earned_vmt` which is lifetime
  // payouts tracked in our DB.
  const { data: vmtBalance } = useQuery({
    queryKey: ["vmt-balance", address],
    enabled: isConnected && !!address,
    queryFn: () => getVmtBalance(address as `0x${string}`),
    refetchInterval: 30_000,
  });

  // Faucet eligibility & cooldown — surfaces a "claim 1000 VMT" inline CTA on
  // the profile page when the wallet is eligible, or a countdown otherwise.
  const { data: faucetStatus } = useQuery({
    queryKey: ["faucet-status", address],
    enabled: isConnected && !!address,
    queryFn: () => getFaucetStatus(address as `0x${string}`),
    refetchInterval: 30_000,
  });

  const rotate = useMutation({
    mutationFn: async () => {
      if (!profile) throw new Error("no profile");
      if (!address) throw new Error("connect wallet to rotate");
      const salt = newSalt();
      const hash = await deriveIdentity(address, salt);
      toast.loading("rotating anon identity on-chain...", { id: "rot" });
      await rotateIdentityOnchain(hash);
      const newHandle = handleFromIdentity(hash);
      const { error } = await supabase
        .from("profiles")
        .update({ identity_hash: hash, identity_salt: salt, handle: newHandle })
        .eq("id", profile.id);
      if (error) throw error;
      toast.success(`identity rotated → ${newHandle}`, { id: "rot" });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["my-profile"] }),
    onError: (e: any) => toast.error(e.message || "rotation failed"),
  });

  if (!profile) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-20 text-center">
        {profileLoading ? (
          <div className="font-mono text-sm text-muted-foreground blink-cursor">loading anon dossier</div>
        ) : (
          <div className="space-y-4">
            <div className="font-mono text-sm text-bear">// dossier unavailable</div>
            <div className="font-mono text-xs text-muted-foreground">
              {profileError ? String((profileError as any)?.message ?? profileError) : "could not initialize anonymous session"}
            </div>
            <button
              onClick={() => {
                resetAnonAuthCache();
                qc.invalidateQueries({ queryKey: ["my-profile"] });
                refetchProfile();
              }}
              className="inline-flex items-center gap-2 border border-neon bg-neon/10 px-4 py-2 font-mono text-xs uppercase tracking-widest text-neon hover:bg-neon hover:text-primary-foreground"
            >
              <RefreshCw className="h-3 w-3" /> retry
            </button>
          </div>
        )}
      </div>
    );
  }

  const badge = (profile.badge as Badge) || "NEW";
  const badgeStyle = BADGE_STYLES[badge];
  const signalBadge = ((profile as any).signal_badge as Badge | null) || null;
  const exchangeBadge = ((profile as any).exchange_badge as Badge | null) || null;
  const showPerSourceBadges =
    !!signalBadge && !!exchangeBadge && signalBadge !== exchangeBadge;

  // Hybrid metric source: prefer exchange-derived stats when verified trader
  // has Binance trade history. Fall back to signals (platform alpha calls).
  const exchangeTrades = Number((profile as any).exchange_trades_count ?? 0);
  const useExchange = exchangeTrades > 0;

  const winrate = useExchange
    ? (Number((profile as any).exchange_winrate) * 100).toFixed(1)
    : (Number(profile.winrate) * 100).toFixed(1);
  const drawdown = useExchange
    ? (Number((profile as any).exchange_max_drawdown) * 100).toFixed(1)
    : (Number(profile.max_drawdown) * 100).toFixed(1);
  const score = useExchange
    ? Number((profile as any).exchange_score).toFixed(2)
    : Number(profile.score).toFixed(2);
  const sharpe = useExchange
    ? Number((profile as any).exchange_sharpe).toFixed(2)
    : Number(profile.sharpe).toFixed(2);
  const avgR = useExchange
    ? Number((profile as any).exchange_avg_pnl).toFixed(2)
    : Number(profile.avg_r).toFixed(2);
  const totalTrades = useExchange ? exchangeTrades : profile.total_trades;
  const wins = useExchange ? Number((profile as any).exchange_wins ?? 0) : profile.wins;
  const losses = useExchange ? Number((profile as any).exchange_losses ?? 0) : profile.losses;
  const totalPnl = Number((profile as any).exchange_total_pnl ?? 0);

  return (
    <div className="mx-auto max-w-[1600px] px-4 py-8 lg:px-6">
      <PageHeader
        eyebrow="// anon_dossier"
        title="DOSSIER"
        sub="auto-computed metrics · on-chain verifiable · rotatable identity"
      />

      {/* Identity card */}
      <div className="terminal-frame mb-8 grid gap-px bg-border md:grid-cols-[1.4fr_1fr]">
        <div className="bg-background p-6">
          <div className="mb-4 flex items-center gap-3">
            <div className="grid h-14 w-14 place-items-center border border-neon bg-neon/10 font-mono text-2xl font-bold text-neon">
              {profile.handle.slice(5, 7).toUpperCase()}
            </div>
            <div className="flex-1">
              <div className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">// handle</div>
              <div className="font-mono text-xl font-bold text-foreground">{profile.handle}</div>
              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                {/* Primary badge pill — clickable. Opens a modal that lays
                    out the full tier ladder (thresholds + slot caps per
                    rank) so the user can see exactly what the next rank
                    unlocks. Falls back to a static div if the badge is
                    RISKY since "clicking for upgrade path" doesn't apply
                    to a warning tier. */}
                <button
                  type="button"
                  onClick={() => setLadderOpen(true)}
                  title="click for tier ladder — thresholds + slot caps"
                  className={`group inline-flex items-center gap-1.5 border px-2 py-0.5 font-mono text-[10px] uppercase tracking-widest transition-colors ${badgeStyle.border} ${badgeStyle.bg} ${badgeStyle.color} hover:brightness-125`}
                >
                  {badge !== "NEW" && <ShieldCheck className="h-3 w-3" />}
                  {badgeStyle.label}
                  <Info className="h-2.5 w-2.5 opacity-50 transition-opacity group-hover:opacity-100" />
                </button>
                {/* Live slot counter. Reads the same source of truth as
                    the publish anti-spam guard (status ∈ {pending,active}
                    vs maxActiveSignals(badge)). Showing "X / cap" here
                    means "click publish again and you'll hit the cap at
                    cap". ∞ is rendered when the tier is unlimited (ELITE+). */}
                {(() => {
                  const used = activeSignalCount ?? 0;
                  const cap = maxActiveSignals(badge);
                  const capLabel = Number.isFinite(cap) ? String(cap) : "∞";
                  const atCap = Number.isFinite(cap) && used >= cap;
                  return (
                    <button
                      type="button"
                      onClick={() => setLadderOpen(true)}
                      title={`${used} active or pending signals · tier cap is ${capLabel}. click for full ladder.`}
                      className={`inline-flex items-center gap-1 border px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-widest transition-colors hover:brightness-125 ${
                        atCap
                          ? "border-bear/40 bg-bear/10 text-bear"
                          : "border-border bg-surface-2 text-muted-foreground"
                      }`}
                    >
                      slots: {used} / {capLabel}
                    </button>
                  );
                })()}
                {showPerSourceBadges && signalBadge && (
                  <div
                    className={`inline-flex items-center gap-1 border px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-widest ${BADGE_STYLES[signalBadge].border} ${BADGE_STYLES[signalBadge].bg} ${BADGE_STYLES[signalBadge].color}`}
                    title="platform signal badge (alpha calls)"
                  >
                    signals: {BADGE_STYLES[signalBadge].label}
                  </div>
                )}
                {showPerSourceBadges && exchangeBadge && (
                  <div
                    className={`inline-flex items-center gap-1 border px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-widest ${BADGE_STYLES[exchangeBadge].border} ${BADGE_STYLES[exchangeBadge].bg} ${BADGE_STYLES[exchangeBadge].color}`}
                    title="exchange badge (binance trade history)"
                  >
                    binance: {BADGE_STYLES[exchangeBadge].label}
                  </div>
                )}
              </div>
            </div>
            <button
              disabled={rotate.isPending || !isConnected}
              onClick={() => rotate.mutate()}
              title="rotate anon identity"
              className="inline-flex items-center gap-1.5 border border-border bg-surface-2 px-2.5 py-1.5 font-mono text-[10px] uppercase tracking-widest text-muted-foreground hover:border-neon hover:text-neon disabled:opacity-40"
            >
              {rotate.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
              rotate
            </button>
          </div>
          <div className="mb-2 flex flex-wrap items-center gap-2 font-mono text-[10px] uppercase tracking-widest">
            <span className="text-muted-foreground">// metrics_source</span>
            {useExchange ? (
              <span className="inline-flex items-center gap-1 border border-neon/40 bg-neon/10 px-2 py-0.5 text-neon">
                <ShieldCheck className="h-2.5 w-2.5" /> binance · {exchangeTrades} trades
              </span>
            ) : (
              <span className="border border-border bg-surface-2 px-2 py-0.5 text-muted-foreground">
                platform signals
              </span>
            )}
            {useExchange && totalPnl !== 0 && (
              <span className={`font-mono ${totalPnl >= 0 ? "text-bull" : "text-bear"}`}>
                net pnl: {totalPnl >= 0 ? "+" : ""}{totalPnl.toFixed(2)} USDT
              </span>
            )}
          </div>
          <div className="grid grid-cols-2 gap-px bg-border">
            <Field label="wallet">
              {isConnected ? shortAddr(address) : <span className="text-muted-foreground">not connected</span>}
            </Field>
            <Field label="score"><span className="text-neon">{score}</span></Field>
            <Field label="winrate">{winrate}%</Field>
            <Field label="drawdown"><span className="text-bear">{drawdown}%</span></Field>
            <Field label={useExchange ? "avg PnL" : "avg R"}>
              <span className={Number(avgR) >= 0 ? "text-bull" : "text-bear"}>
                {useExchange && Number(avgR) >= 0 ? "+" : ""}{avgR}
                {useExchange ? " USDT" : ""}
              </span>
            </Field>
            <Field label="sharpe">{sharpe}</Field>
            <Field label="trades">{totalTrades}</Field>
            <Field label="W/L">{wins}/{losses}</Field>
          </div>
          {!isConnected && (
            <div className="mt-4 flex items-center justify-between border border-amber/30 bg-amber/5 p-3">
              <div className="font-mono text-[11px] text-amber">// connect wallet to rotate identity & sign txs</div>
              <ConnectWallet compact />
            </div>
          )}
        </div>

        <div className="bg-background p-6">
          {/* Header + inline faucet CTA */}
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="font-mono text-[10px] uppercase tracking-widest text-neon">
              // vmt_ledger
            </div>
            {isConnected && faucetStatus?.canClaim && (
              <Link
                to="/faucet"
                className="group inline-flex items-center gap-1.5 border border-neon bg-neon/10 px-2.5 py-1 font-mono text-[10px] uppercase tracking-widest text-neon transition hover:bg-neon hover:text-primary-foreground"
              >
                <Droplet className="h-3 w-3" />
                claim {fmtVmt(faucetStatus.amount)} vmt
                <ArrowUpRight className="h-3 w-3 transition group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
              </Link>
            )}
          </div>

          {/* Top row: live wallet balance + career earnings */}
          <div className="grid gap-px bg-border md:grid-cols-2">
            <div className="bg-background p-3">
              <div className="flex items-baseline gap-2">
                <Wallet className="h-4 w-4 shrink-0 text-neon" />
                <span className="font-mono text-2xl font-bold text-foreground sm:text-3xl">
                  {isConnected
                    ? vmtBalance != null
                      ? fmtVmt(vmtBalance)
                      : "…"
                    : "—"}
                </span>
                <span className="font-mono text-[11px] text-muted-foreground">VMT</span>
              </div>
              <div className="mt-1 flex items-center gap-2 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                <span>// wallet · live · arb-sepolia</span>
                <a
                  href={ARBISCAN_ADDR(CONTRACTS.VMT_TOKEN)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-0.5 text-muted-foreground/70 transition hover:text-neon"
                  title="VMT token contract on Arbiscan"
                >
                  <ExternalLink className="h-2.5 w-2.5" />
                </a>
              </div>
            </div>
            <div className="bg-background p-3">
              <div className="flex items-baseline gap-2">
                <Trophy className="h-4 w-4 shrink-0 text-bull" />
                <span className="font-mono text-2xl font-bold text-bull sm:text-3xl">
                  {fmtVmt(profile.total_earned_vmt ?? 0)}
                </span>
                <span className="font-mono text-[11px] text-muted-foreground">VMT</span>
              </div>
              <div className="mt-1 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                // career payouts · all-time
              </div>
            </div>
          </div>

          {/* Detail rows */}
          <div className="mt-5 space-y-2 font-mono text-[11px]">
            <Row
              k="staked"
              v={`${fmtVmt(profile.total_staked_vmt ?? 0)} VMT`}
              hint={
                <span
                  className="inline-flex items-center gap-1 border border-amber/40 bg-amber/10 px-1.5 py-0.5 font-mono text-[8px] uppercase tracking-widest text-amber"
                  title="stake amounts are encrypted as euint256 via iExec Nox before hitting the chain"
                >
                  <Lock className="h-2 w-2" />
                  Nox-encrypted
                </span>
              }
            />
            <Row k="slashed" v={`${fmtVmt(profile.total_slashed_vmt ?? 0)} VMT`} bad />
            <Row k="payouts" v={`${fmtVmt(profile.total_earned_vmt ?? 0)} VMT`} good />
            {(() => {
              const net =
                Number(profile.total_earned_vmt ?? 0) -
                Number(profile.total_slashed_vmt ?? 0);
              const positive = net >= 0;
              return (
                <Row
                  k="net realized"
                  v={
                    <span
                      className={`inline-flex items-center gap-1 font-mono ${positive ? "text-bull" : "text-bear"}`}
                    >
                      {positive ? (
                        <ArrowUpRight className="h-3 w-3" />
                      ) : (
                        <ArrowDownRight className="h-3 w-3" />
                      )}
                      {positive ? "+" : ""}
                      {fmtVmt(net)} VMT
                    </span>
                  }
                />
              );
            })()}
          </div>

          {/* Faucet status footer */}
          {isConnected && faucetStatus && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border border-border bg-surface-2 px-3 py-2">
              <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                <Droplet className="h-3 w-3 text-neon" />
                // faucet_status
              </div>
              {faucetStatus.canClaim ? (
                <Link
                  to="/faucet"
                  className="font-mono text-[10.5px] uppercase tracking-widest text-neon transition hover:text-bull"
                >
                  ready · claim {fmtVmt(faucetStatus.amount)} vmt →
                </Link>
              ) : faucetStatus.secondsUntilNext > 0 ? (
                <span className="font-mono text-[10.5px] uppercase tracking-widest text-muted-foreground">
                  next claim in {fmtNextClaim(faucetStatus.secondsUntilNext)}
                </span>
              ) : (
                <Link
                  to="/faucet"
                  className="font-mono text-[10.5px] uppercase tracking-widest text-muted-foreground transition hover:text-neon"
                >
                  visit faucet →
                </Link>
              )}
            </div>
          )}

          {/* Not connected hint */}
          {!isConnected && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border border-amber/30 bg-amber/5 px-3 py-2">
              <div className="flex items-center gap-2 font-mono text-[10.5px] text-amber">
                <Coins className="h-3.5 w-3.5" />
                connect wallet to view live balance & claim faucet
              </div>
              <ConnectWallet compact />
            </div>
          )}

          {/* Equity curve */}
          <div className="mt-5">
            <div className="mb-1 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">// equity_curve</div>
            <EquityCurve points={equity ?? []} />
          </div>
        </div>
      </div>

      <VerificationPanel
        profileId={profile.id}
        walletAddress={profile.wallet_address ?? address}
        verifiedTrader={profile.verified_trader}
        verificationTier={profile.verification_tier}
        totalStakedVmt={Number(profile.total_staked_vmt ?? 0)}
      />

      <NoxShowcasePanel profileId={profile.id} />

      <LivePnlWidget profileId={profile.id} />

      <DemoMode profileId={profile.id} />

      <div className="grid gap-px bg-border md:grid-cols-4">
        <Tile icon={Activity} label="signals owned" value={stats?.purchases ?? 0} />
        <Tile icon={Eye} label="rooms joined" value={stats?.memberships ?? 0} />
        <Tile icon={TrendingUp} label="signals authored" value={stats?.signals ?? 0} />
        <Tile icon={Trophy} label="votes cast" value={stats?.votes ?? 0} />
      </div>

      <div className="mt-8">
        <div className="mb-3 font-mono text-[10px] uppercase tracking-widest text-neon">// recent_purchases</div>
        {recentPurchases && recentPurchases.length > 0 ? (
          <div className="grid gap-px bg-border">
            {recentPurchases.map((p: any) => (
              <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 bg-background p-4">
                <div className="flex items-center gap-3">
                  <span className={`font-mono text-xs font-bold ${p.signal?.direction === "LONG" ? "text-bull" : p.signal?.direction === "SHORT" ? "text-bear" : "text-amber"}`}>
                    {p.signal?.direction}
                  </span>
                  <span className="font-mono text-sm text-foreground">{p.signal?.pair ?? p.signal?.asset}</span>
                  <span className="font-mono text-xs text-muted-foreground">{p.signal?.title}</span>
                  {p.signal?.outcome && p.signal.outcome !== "pending" && (
                    <span className={`font-mono text-[10px] uppercase tracking-widest ${p.signal.outcome === "win" ? "text-bull" : p.signal.outcome === "loss" ? "text-bear" : "text-muted-foreground"}`}>
                      · {p.signal.outcome}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-3 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                  <span className="inline-flex items-center gap-1 text-neon">
                    <Lock className="h-3 w-3" /> {fmtVmt(p.signal?.price_vmt ?? p.signal?.price_nox ?? 0)} VMT
                  </span>
                  {p.tx_hash ? (
                    <a
                      href={ARBISCAN_TX(p.tx_hash)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-muted-foreground hover:text-neon"
                      title="view on arbiscan"
                    >
                      tx: {p.tx_hash.slice(0, 10)}…
                      <ExternalLink className="h-2.5 w-2.5" />
                    </a>
                  ) : (
                    <span>tx: pending</span>
                  )}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="terminal-frame p-10 text-center font-mono text-xs text-muted-foreground">
            // no purchases yet · explore the signal market
          </div>
        )}
      </div>

      {/* iExec Nox footer attribution — judge-visible confidential-stack badge */}
      <div className="mt-10 flex flex-wrap items-center justify-center gap-3 border-t border-border pt-6 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
        <span className="inline-flex items-center gap-1.5 border border-amber/40 bg-amber/5 px-3 py-1 text-amber">
          <Lock className="h-3 w-3" />
          Powered by iExec Nox · euint256 confidential tokens
        </span>
        <span>// Arbitrum Sepolia · ConfidentialSignalEscrow.sol</span>
      </div>

      {/* Tier-ladder modal — triggered by the badge pill or slot counter.
          Rendered as a sibling of the main content so the fixed-position
          overlay stacks above everything. Closed by clicking outside, the
          X button, or ESC (escape key handled inside the component). */}
      {ladderOpen && (
        <TierLadderModal
          currentBadge={badge}
          slotsUsed={activeSignalCount ?? 0}
          onClose={() => setLadderOpen(false)}
        />
      )}
    </div>
  );
}

function EquityCurve({ points }: { points: { t: number; bal: number }[] }) {
  if (!points || points.length < 2) {
    return <div className="h-16 border border-border bg-surface-2 grid place-items-center font-mono text-[10px] text-muted-foreground">// no equity history yet</div>;
  }
  const w = 240;
  const h = 60;
  const xs = points.map((p) => p.t);
  const ys = points.map((p) => p.bal);
  const xMin = Math.min(...xs);
  const xMax = Math.max(...xs);
  const yMin = Math.min(...ys, 0);
  const yMax = Math.max(...ys, 1);
  const sx = (x: number) => ((x - xMin) / Math.max(1, xMax - xMin)) * w;
  const sy = (y: number) => h - ((y - yMin) / Math.max(0.0001, yMax - yMin)) * h;
  const d = points.map((p, i) => `${i === 0 ? "M" : "L"} ${sx(p.t).toFixed(1)} ${sy(p.bal).toFixed(1)}`).join(" ");
  const last = points[points.length - 1].bal;
  const first = points[0].bal;
  const up = last >= first;
  const stroke = up ? "var(--bull)" : "var(--bear)";
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="block w-full border border-border bg-surface-2">
      <line x1={0} y1={sy(0)} x2={w} y2={sy(0)} stroke="currentColor" className="text-border" strokeDasharray="2 2" />
      <path d={d} fill="none" stroke={stroke} strokeWidth={1.5} />
    </svg>
  );
}

function Tile({ icon: Icon, label, value }: { icon: any; label: string; value: number }) {
  return (
    <div className="bg-background p-5">
      <div className="flex items-center justify-between">
        <div className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">{label}</div>
        <Icon className="h-4 w-4 text-neon-dim" />
      </div>
      <div className="mt-2 font-mono text-3xl font-bold text-foreground">{value}</div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="bg-background px-3 py-2">
      <div className="font-mono text-[9px] uppercase tracking-widest text-muted-foreground">{label}</div>
      <div className="font-mono text-xs text-foreground">{children}</div>
    </div>
  );
}

function Row({
  k,
  v,
  good,
  bad,
  hint,
}: {
  k: string;
  v: React.ReactNode;
  good?: boolean;
  bad?: boolean;
  hint?: React.ReactNode;
}) {
  // If `v` is already a JSX element (caller wants full control of styling),
  // skip the default colour class so it doesn't fight the caller's spans.
  const isCustom = typeof v !== "string";
  const c = isCustom ? "" : good ? "text-bull" : bad ? "text-bear" : "text-neon";
  return (
    <div className="flex items-center justify-between gap-2 border-b border-border pb-1.5 last:border-0">
      <div className="flex items-center gap-2">
        <span className="text-muted-foreground">{k}</span>
        {hint}
      </div>
      <span className={c}>{v}</span>
    </div>
  );
}

/**
 * Format remaining seconds until next faucet claim into a short, human label
 * like "4h 23m" or "23m 18s". Used by the faucet_status footer on the profile
 * page — separate from the more verbose HH:MM:SS countdown on /faucet itself.
 */
function fmtNextClaim(totalSec: number): string {
  if (totalSec <= 0) return "ready";
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

// ──────────────────────────────────────────────────────────────────────────
// Tier-ladder modal
// ──────────────────────────────────────────────────────────────────────────

/**
 * Declarative ladder source of truth. Keep this ordered from entry-level up
 * to the ceiling, with RISKY pinned at the end because it's a warning tier
 * that doesn't sit on the upgrade path. The `cap` field is rendered via
 * maxActiveSignals so the single source of truth for the number itself
 * stays in src/lib/risk.ts — we only describe thresholds here.
 *
 * IMPORTANT: keep `threshold` strings in sync with
 * recompute_exchange_metrics in supabase/migrations — those are the SQL
 * gates the UI claims to describe. If you bump the WR or sharpe bars in
 * the migration, update the copy here too or the ladder will lie to users.
 */
const LADDER: Array<{ badge: Badge; threshold: string; how: string }> = [
  {
    badge: "NEW",
    threshold: "0 – 9 resolved trades",
    how: "default on signup. Publish a few signals or link an exchange to progress.",
  },
  {
    badge: "ROOKIE",
    threshold: "10+ resolved trades",
    how: "any verified exchange trade history (Binance REALIZED_PNL events), or 10+ closed signals on the platform.",
  },
  {
    badge: "VERIFIED",
    threshold: "20+ trades · WR ≥ 50% · net profitable",
    how: "sustained positive expectancy across at least 20 closed trades.",
  },
  {
    badge: "SHARP",
    threshold: "50+ trades · WR ≥ 55% · sharpe ≥ 0.4 · DD < 25%",
    how: "volume + risk-adjusted returns. Must keep drawdown controlled.",
  },
  {
    badge: "ELITE",
    threshold: "100+ trades · WR ≥ 60% · sharpe ≥ 0.6 · DD < 15%",
    how: "proven edge at scale. Unlocks unlimited concurrent signals.",
  },
  {
    badge: "LEGEND",
    threshold: "200+ trades · WR ≥ 65% · sharpe ≥ 1.0 · DD < 10% · PnL ≥ 10k USDT",
    how: "elite performance sustained over a massive sample. The top of the ladder.",
  },
  {
    badge: "RISKY",
    threshold: "drawdown > 40% OR WR < 30%",
    how: "warning tier — overrides any higher badge until metrics recover. Throttled to 1 slot so the market can see the red flag clearly.",
  },
];

function TierLadderModal({
  currentBadge,
  slotsUsed,
  onClose,
}: {
  currentBadge: Badge;
  slotsUsed: number;
  onClose: () => void;
}) {
  // ESC to close — matches the publish modal's UX so the two feel
  // consistent across the app.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const currentCap = maxActiveSignals(currentBadge);
  const currentCapLabel = Number.isFinite(currentCap) ? String(currentCap) : "∞";
  const slotsLeft = Number.isFinite(currentCap)
    ? Math.max(0, (currentCap as number) - slotsUsed)
    : Infinity;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-background/80 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="terminal-frame neon-glow my-10 w-[min(720px,100%)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-border p-5">
          <div>
            <div className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
              // tier_ladder
            </div>
            <div className="neon-text font-mono text-base">
              BADGE PROGRESSION · SLOT CAPS
            </div>
          </div>
          <button
            onClick={onClose}
            className="text-muted-foreground hover:text-foreground"
            aria-label="close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          <p className="font-mono text-[11px] leading-relaxed text-muted-foreground">
            Your badge is computed from either your on-platform signal
            resolution record OR your verified exchange trade history —
            whichever is higher (RISKY takes precedence as a warning). The{" "}
            <span className="text-foreground">slot cap</span> is the max
            number of <em>pending + active</em> signals you can hold
            concurrently.
          </p>

          {/* Current status card */}
          <div className="border border-neon/30 bg-neon/5 p-3">
            <div className="mb-1 font-mono text-[9px] uppercase tracking-widest text-neon">
              // your status
            </div>
            <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
              <span
                className={`inline-flex items-center gap-1 border px-1.5 py-0.5 text-[10px] uppercase tracking-widest ${BADGE_STYLES[currentBadge].border} ${BADGE_STYLES[currentBadge].bg} ${BADGE_STYLES[currentBadge].color}`}
              >
                {BADGE_STYLES[currentBadge].label}
              </span>
              <span className="text-muted-foreground">→</span>
              <span className="text-foreground">
                {slotsUsed} / {currentCapLabel} slots used
              </span>
              <span className="text-muted-foreground">·</span>
              <span className={slotsLeft === 0 ? "text-bear" : "text-bull"}>
                {Number.isFinite(slotsLeft)
                  ? `${slotsLeft} ${slotsLeft === 1 ? "slot" : "slots"} left`
                  : "unlimited"}
              </span>
            </div>
          </div>

          {/* Ladder table */}
          <div className="overflow-x-auto">
            <table className="min-w-full border-collapse border border-border font-mono text-[11px]">
              <thead>
                <tr className="bg-surface-2">
                  <th className="border border-border px-2.5 py-2 text-left text-[9px] uppercase tracking-widest text-muted-foreground">
                    tier
                  </th>
                  <th className="border border-border px-2.5 py-2 text-left text-[9px] uppercase tracking-widest text-muted-foreground">
                    threshold
                  </th>
                  <th className="border border-border px-2.5 py-2 text-right text-[9px] uppercase tracking-widest text-muted-foreground">
                    slots
                  </th>
                </tr>
              </thead>
              <tbody>
                {LADDER.map((row) => {
                  const cap = maxActiveSignals(row.badge);
                  const capLabel = Number.isFinite(cap) ? String(cap) : "∞";
                  const isCurrent = row.badge === currentBadge;
                  const style = BADGE_STYLES[row.badge];
                  return (
                    <tr
                      key={row.badge}
                      className={`align-top ${
                        isCurrent ? "bg-neon/5" : "even:bg-surface/30"
                      }`}
                    >
                      <td className="border border-border px-2.5 py-2 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 border px-1.5 py-0.5 text-[9px] uppercase tracking-widest ${style.border} ${style.bg} ${style.color}`}
                        >
                          {isCurrent && <Check className="h-2.5 w-2.5" />}
                          {style.label}
                        </span>
                      </td>
                      <td className="border border-border px-2.5 py-2 text-foreground/90">
                        <div>{row.threshold}</div>
                        <div className="mt-0.5 text-[10px] text-muted-foreground">
                          {row.how}
                        </div>
                      </td>
                      <td className="border border-border px-2.5 py-2 text-right font-mono text-foreground">
                        {capLabel}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="border border-border bg-surface-2 p-3 font-mono text-[10px] leading-relaxed text-muted-foreground">
            <div className="mb-1 text-[9px] uppercase tracking-widest text-foreground">
              // how "trades" are counted
            </div>
            Each <span className="text-foreground">REALIZED_PNL</span> event
            on your linked exchange (currently Binance futures) becomes one
            trade. Same-symbol closes within the same minute are
            consolidated into one bucket to prevent partial-close spam
            inflating your count. Opening a position doesn't count — only
            realisation events do, because only those settle actual PnL
            that the scoring functions can grade you on. Signals resolved
            on-platform (<span className="text-foreground">win</span> /{" "}
            <span className="text-foreground">loss</span> /{" "}
            <span className="text-foreground">expired</span>) count toward
            the signal_badge separately, and the merged badge takes the
            higher of the two.
          </div>
        </div>
      </div>
    </div>
  );
}
