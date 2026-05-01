import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { ShieldCheck, Activity, Crown, Coins } from "lucide-react";
import { PageHeader } from "./feed";
import {
  BADGE_STYLES,
  type Badge,
  stakeTier,
  STAKE_TIER_STYLES,
  verificationFreshness,
  FRESHNESS_STYLES,
} from "@/lib/scoring";

export const Route = createFileRoute("/leaderboard")({
  head: () => ({
    meta: [
      { title: "Leaderboard — VOID MARKET" },
      {
        name: "description",
        content: "Top verified traders ranked by composite score, winrate, and verification tier.",
      },
    ],
  }),
  component: LeaderboardPage,
});

function LeaderboardPage() {
  const { data: traders, isLoading } = useQuery({
    queryKey: ["leaderboard"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("profiles")
        .select("id, handle, score, winrate, avg_r, sharpe, max_drawdown, total_trades, wins, losses, badge, verification_tier, verified_trader, wallet_address, total_staked_vmt, last_verified_at")
        .gt("total_trades", 0)
        .order("score", { ascending: false })
        .limit(100);
      if (error) throw error;
      return data ?? [];
    },
    refetchInterval: 30_000,
  });

  return (
    <div className="mx-auto max-w-[1600px] px-4 py-8 lg:px-6">
      <PageHeader
        eyebrow="// ranking_index"
        title="LEADERBOARD"
        sub="composite score · oracle-verified outcomes · auto-refresh 30s"
      />

      {isLoading ? (
        <div className="grid gap-px bg-border">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="h-16 animate-pulse bg-surface" />
          ))}
        </div>
      ) : !traders || traders.length === 0 ? (
        <div className="terminal-frame flex flex-col items-center justify-center gap-3 py-20 text-center">
          <Activity className="h-8 w-8 text-neon-dim" />
          <div className="font-mono text-sm text-muted-foreground">// no ranked traders yet</div>
        </div>
      ) : (
        <>
          {/* Top 3 podium */}
          <div className="mb-8 grid gap-px bg-border md:grid-cols-3">
            {traders.slice(0, 3).map((t, i) => (
              <PodiumCard key={t.id} trader={t} rank={i + 1} />
            ))}
          </div>

          {/* Table */}
          <div className="terminal-frame overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-border bg-surface-2">
                  {["#", "trader", "tier", "stake", "score", "winrate", "avg R", "sharpe", "drawdown", "trades", "W/L"].map((h) => (
                    <th key={h} className="px-3 py-2.5 text-left font-mono text-[9px] uppercase tracking-widest text-muted-foreground">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {traders.map((t, i) => (
                  <TraderRow key={t.id} trader={t} rank={i + 1} />
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

function PodiumCard({ trader, rank }: { trader: any; rank: number }) {
  const badge = (trader.badge as Badge) || "NEW";
  const badgeStyle = BADGE_STYLES[badge];
  const rankColors = ["text-amber", "text-muted-foreground", "text-orange-400"];
  const tierLabel = trader.verification_tier?.replace(/_/g, " ") ?? "WALLET ONLY";
  const stTier = stakeTier(Number(trader.total_staked_vmt) || 0);
  const stStyle = STAKE_TIER_STYLES[stTier];
  const freshness = verificationFreshness(trader.last_verified_at);
  const freshStyle = FRESHNESS_STYLES[freshness];

  return (
    <div className="relative bg-background p-5">
      <div className="absolute right-3 top-3 flex items-center gap-1">
        <Crown className={`h-4 w-4 ${rankColors[rank - 1]}`} />
        <span className={`font-mono text-lg font-bold ${rankColors[rank - 1]}`}>#{rank}</span>
      </div>

      <div className="mb-3 flex items-center gap-3">
        <div className="grid h-10 w-10 place-items-center border border-neon bg-neon/10 font-mono text-sm font-bold text-neon">
          {trader.handle.slice(5, 7).toUpperCase()}
        </div>
        <div>
          <div className="font-mono text-sm font-bold text-foreground">{trader.handle}</div>
          <div className={`inline-flex items-center gap-1 border px-1.5 py-px font-mono text-[8px] uppercase tracking-widest ${badgeStyle.border} ${badgeStyle.bg} ${badgeStyle.color}`}>
            {badge !== "NEW" && <ShieldCheck className="h-2 w-2" />}
            {badgeStyle.label}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-px bg-border">
        <MiniStat label="score" value={Number(trader.score).toFixed(2)} accent />
        <MiniStat label="winrate" value={`${(Number(trader.winrate) * 100).toFixed(1)}%`} />
        <MiniStat label="avg R" value={Number(trader.avg_r).toFixed(2)} />
        <MiniStat label="trades" value={String(trader.total_trades)} />
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-2">
        {trader.verified_trader && (
          <span className="inline-flex items-center gap-1 font-mono text-[8px] uppercase tracking-widest text-bull">
            <ShieldCheck className="h-2.5 w-2.5" /> {tierLabel}
          </span>
        )}
        {stTier !== "WALLET_ONLY" && (
          <span className={`inline-flex items-center gap-1 border px-1.5 py-px font-mono text-[8px] uppercase tracking-widest ${stStyle.border} ${stStyle.bg} ${stStyle.color}`}>
            <Coins className="h-2 w-2" /> {stStyle.label}
          </span>
        )}
        {trader.verified_trader && (
          <span className="inline-flex items-center gap-1">
            <span className={`inline-block h-1.5 w-1.5 rounded-full ${freshStyle.bg}`} />
            <span className={`font-mono text-[8px] uppercase tracking-widest ${freshStyle.color}`}>{freshStyle.label}</span>
          </span>
        )}
      </div>
    </div>
  );
}

function TraderRow({ trader, rank }: { trader: any; rank: number }) {
  const badge = (trader.badge as Badge) || "NEW";
  const badgeStyle = BADGE_STYLES[badge];
  const tierLabel = trader.verification_tier?.replace(/_/g, " ") ?? "WALLET ONLY";
  const tierColor = trader.verification_tier === "FULL_VERIFIED"
    ? "text-bull" : trader.verification_tier === "CEX_VERIFIED" || trader.verification_tier === "DEX_VERIFIED"
    ? "text-neon" : "text-muted-foreground";
  const stTier = stakeTier(Number(trader.total_staked_vmt) || 0);
  const stStyle = STAKE_TIER_STYLES[stTier];
  const freshness = verificationFreshness(trader.last_verified_at);
  const freshStyle = FRESHNESS_STYLES[freshness];

  return (
    <tr className="border-b border-border bg-background transition hover:bg-surface">
      <td className="px-3 py-2.5 font-mono text-xs font-bold text-muted-foreground">
        {rank <= 3 ? <Crown className={`h-3.5 w-3.5 ${rank === 1 ? "text-amber" : rank === 2 ? "text-muted-foreground" : "text-orange-400"}`} /> : rank}
      </td>
      <td className="px-3 py-2.5">
        <div className="flex items-center gap-2">
          <span className={`inline-flex items-center gap-1 border px-1 py-px font-mono text-[8px] uppercase tracking-widest ${badgeStyle.border} ${badgeStyle.bg} ${badgeStyle.color}`}>
            {badge !== "NEW" && <ShieldCheck className="h-2 w-2" />}
            {badgeStyle.label}
          </span>
          <span className="font-mono text-xs font-semibold text-foreground">{trader.handle}</span>
          {trader.verified_trader && (
            <span
              className={`inline-block h-1.5 w-1.5 rounded-full ${freshStyle.bg}`}
              title={`verification ${freshStyle.label.toLowerCase()}`}
            />
          )}
        </div>
      </td>
      <td className={`px-3 py-2.5 font-mono text-[9px] uppercase tracking-widest ${tierColor}`}>
        {tierLabel}
      </td>
      <td className="px-3 py-2.5">
        <span
          className={`inline-flex items-center gap-1 border px-1 py-px font-mono text-[8px] uppercase tracking-widest ${stStyle.border} ${stStyle.bg} ${stStyle.color}`}
          title={`${Number(trader.total_staked_vmt ?? 0).toFixed(0)} VMT staked`}
        >
          <Coins className="h-2 w-2" /> {stStyle.label}
        </span>
      </td>
      <td className="px-3 py-2.5 font-mono text-xs font-bold text-neon">{Number(trader.score).toFixed(2)}</td>
      <td className="px-3 py-2.5 font-mono text-xs text-foreground">{(Number(trader.winrate) * 100).toFixed(1)}%</td>
      <td className={`px-3 py-2.5 font-mono text-xs ${Number(trader.avg_r) >= 0 ? "text-bull" : "text-bear"}`}>{Number(trader.avg_r).toFixed(2)}</td>
      <td className="px-3 py-2.5 font-mono text-xs text-foreground">{Number(trader.sharpe).toFixed(2)}</td>
      <td className="px-3 py-2.5 font-mono text-xs text-bear">{(Number(trader.max_drawdown) * 100).toFixed(1)}%</td>
      <td className="px-3 py-2.5 font-mono text-xs text-muted-foreground">{trader.total_trades}</td>
      <td className="px-3 py-2.5 font-mono text-xs text-muted-foreground">{trader.wins}/{trader.losses}</td>
    </tr>
  );
}

function MiniStat({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="bg-background px-2 py-1.5">
      <div className="font-mono text-[8px] uppercase tracking-widest text-muted-foreground">{label}</div>
      <div className={`font-mono text-xs font-semibold ${accent ? "text-neon" : "text-foreground"}`}>{value}</div>
    </div>
  );
}
