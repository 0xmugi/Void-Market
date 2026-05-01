import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { formatDistanceToNow } from "date-fns";
import { TrendingUp, TrendingDown, Minus, Eye, Lock, Activity, ShieldCheck, AlertTriangle, Clock } from "lucide-react";
import { fmtVmt } from "@/lib/web3";
import { useState } from "react";
import { useSignalTick } from "@/hooks/use-signal-tick";
import { useDemoMode } from "@/hooks/use-demo-mode";
import { BADGE_STYLES, type Badge } from "@/lib/scoring";
import { getMyProfile } from "@/lib/anon-auth";

export const Route = createFileRoute("/feed")({
  head: () => ({
    meta: [
      { title: "Alpha Terminal — VOID MARKET" },
      {
        name: "description",
        content:
          "Live verifiable signal stream. Every trade stake-backed, oracle-resolved, commit-reveal proven.",
      },
    ],
  }),
  component: FeedPage,
});

type Filter = "ALL" | "LONG" | "SHORT" | "NEUTRAL";
type StatusFilter = "ALL" | "active" | "pending" | "closed";

function FeedPage() {
  const { isDemo } = useDemoMode();
  useSignalTick(!isDemo, 30_000);
  const [filter, setFilter] = useState<Filter>("ALL");
  const [status, setStatus] = useState<StatusFilter>("ALL");
  const [search, setSearch] = useState("");

  // Identify the current user so each card can decide whether its
  // trade levels (entry / target / stop / R:R) render as real numbers
  // or as locked placeholders. Two inputs:
  //   - myProfile.id     → flag the author's own signals (always visible
  //                         to the trader who wrote them)
  //   - myPurchases set  → flag signals this wallet already bought
  // Everyone else sees "•••" in those cells, clicks the card, lands on
  // /signals where the buy flow lives.
  const { data: myProfile } = useQuery({
    queryKey: ["my-profile-id"],
    queryFn: () => getMyProfile(),
    staleTime: 60_000,
  });
  const { data: myPurchases } = useQuery({
    queryKey: ["my-purchases", myProfile?.id],
    enabled: !!myProfile?.id,
    queryFn: async () => {
      if (!myProfile) return new Set<string>();
      const { data } = await supabase
        .from("signal_purchases")
        .select("signal_id")
        .eq("buyer_id", myProfile.id);
      return new Set((data ?? []).map((p) => p.signal_id));
    },
  });

  const { data: signals, isLoading } = useQuery({
    queryKey: ["signals", "feed"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("signals")
        .select("*, author:profiles!signals_author_id_fkey(handle, reputation, is_provider, badge, winrate, score)")
        .order("created_at", { ascending: false })
        .limit(60);
      if (error) throw error;
      return data ?? [];
    },
    refetchInterval: 15_000,
  });

  const filtered = (signals ?? []).filter((s) => {
    if (filter !== "ALL" && s.direction !== filter) return false;
    if (status !== "ALL" && s.status !== status) return false;
    if (search && !`${s.pair ?? s.asset} ${s.title}`.toLowerCase().includes(search.toLowerCase())) return false;
    return true;
  });

  return (
    <div className="mx-auto max-w-[1600px] px-4 py-8 lg:px-6">
      <PageHeader
        eyebrow="// live_stream"
        title="ALPHA TERMINAL"
        sub="commit-revealed · oracle-resolved · auto-refresh 15s"
      />

      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          <div className="flex flex-wrap gap-px border border-border bg-border">
            {(["ALL", "LONG", "SHORT", "NEUTRAL"] as Filter[]).map((f) => (
              <button
                key={f}
                onClick={() => setFilter(f)}
                className={`bg-background px-4 py-2 font-mono text-xs uppercase tracking-widest transition ${
                  filter === f ? "bg-neon text-primary-foreground" : "text-muted-foreground hover:text-neon"
                }`}
              >
                {f.toLowerCase()}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-px border border-border bg-border">
            {(["ALL", "pending", "active", "closed"] as StatusFilter[]).map((f) => (
              <button
                key={f}
                onClick={() => setStatus(f)}
                className={`bg-background px-3 py-2 font-mono text-[10px] uppercase tracking-widest transition ${
                  status === f ? "bg-cyan/20 text-cyan" : "text-muted-foreground hover:text-cyan"
                }`}
              >
                {f}
              </button>
            ))}
          </div>
        </div>
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="// grep symbol_or_title..."
          className="w-full max-w-xs border border-border bg-surface px-3 py-2 font-mono text-xs text-foreground placeholder:text-muted-foreground focus:border-neon focus:outline-none sm:w-72"
        />
      </div>

      {isLoading ? (
        <div className="grid gap-px bg-border md:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-48 animate-pulse bg-surface" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState />
      ) : (
        <div className="grid gap-px bg-border md:grid-cols-2 xl:grid-cols-3">
          {filtered.map((s) => (
            <SignalCard
              key={s.id}
              s={s}
              owned={myPurchases?.has(s.id) ?? false}
              isAuthor={!!myProfile?.id && s.author_id === myProfile.id}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function SignalCard({
  s,
  owned,
  isAuthor,
}: {
  s: any;
  owned: boolean;
  isAuthor: boolean;
}) {
  // Trade levels are visible only to the signal's author (who wrote
  // them) or to a buyer who has already purchased. Everyone else sees
  // a locked placeholder so this public feed stops leaking the exact
  // prices behind the paywall.
  const canView = owned || isAuthor;
  const dirColor =
    s.direction === "LONG"
      ? "text-bull border-bull/40 bg-bull/5"
      : s.direction === "SHORT"
        ? "text-bear border-bear/40 bg-bear/5"
        : "text-amber border-amber/40 bg-amber/5";
  const Icon = s.direction === "LONG" ? TrendingUp : s.direction === "SHORT" ? TrendingDown : Minus;

  const pnl = Number(s.pnl_percent ?? 0);
  const pnlPct = (pnl * 100).toFixed(2);
  const pnlColor = pnl > 0 ? "text-bull" : pnl < 0 ? "text-bear" : "text-muted-foreground";

  const badge = (s.author?.badge as Badge) || "NEW";
  const badgeStyle = BADGE_STYLES[badge];

  return (
    <Link
      to="/signals"
      className="group relative block bg-background p-5 transition hover:bg-surface"
    >
      <div className="absolute right-3 top-3 flex items-center gap-2">
        <StatusPill status={s.status} outcome={s.outcome} />
        <span className="font-mono text-[9px] uppercase tracking-widest text-muted-foreground">
          #{s.id.slice(0, 6)}
        </span>
      </div>

      <div className="mb-3 flex items-center gap-2">
        <span className={`inline-flex items-center gap-1.5 border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-widest ${dirColor}`}>
          <Icon className="h-3 w-3" />
          {s.direction}
        </span>
        <span className="font-mono text-xs font-bold text-foreground">{s.pair ?? s.asset}</span>
        <span className="ml-auto font-mono text-[10px] text-muted-foreground">
          {s.timeframe}
        </span>
      </div>

      <h3 className="mb-2 line-clamp-2 font-mono text-sm font-semibold text-foreground transition group-hover:text-neon">
        {s.title}
      </h3>
      <p className="mb-4 line-clamp-2 font-mono text-xs leading-relaxed text-muted-foreground">
        {s.preview}
      </p>

      <div className="mb-3 grid grid-cols-3 gap-px bg-border">
        {canView ? (
          <>
            <Stat label="entry" value={s.entry_price ? `$${s.entry_price}` : "—"} />
            <Stat label="target" value={s.target_price ? `$${s.target_price}` : "—"} />
            <Stat label="stop" value={s.stop_loss ? `$${s.stop_loss}` : "—"} />
          </>
        ) : (
          <>
            <Stat label="entry" value={<LockedValue />} />
            <Stat label="target" value={<LockedValue />} />
            <Stat label="stop" value={<LockedValue />} />
          </>
        )}
      </div>

      <div className="mb-3 grid grid-cols-3 gap-px bg-border">
        <Stat label="live PnL" value={`${pnl >= 0 ? "+" : ""}${pnlPct}%`} accent={pnlColor} />
        {/* R:R is a ratio, not a price — publishing it doesn't leak the
             author's actual levels, so it stays visible to every visitor
             for at-a-glance risk/reward filtering. */}
        <Stat label="R:R" value={s.risk_reward_ratio ? `${Number(s.risk_reward_ratio).toFixed(2)}` : "—"} />
        <Stat label="stake" value={`${fmtVmt(s.stake_amount ?? 0)} VMT`} />
      </div>

      <div className="mb-3">
        <div className="mb-1 flex items-center justify-between font-mono text-[9px] uppercase tracking-widest text-muted-foreground">
          <span>conviction</span>
          <span className="text-neon">{s.confidence}%</span>
        </div>
        <div className="h-1 overflow-hidden bg-surface-2">
          <div
            className="h-full bg-neon"
            style={{
              width: `${s.confidence}%`,
              boxShadow: "0 0 8px var(--neon)",
            }}
          />
        </div>
      </div>

      <div className="flex items-center justify-between border-t border-border pt-3 font-mono text-[10px]">
        <div className="flex items-center gap-2 text-muted-foreground">
          <span className={`inline-flex items-center gap-1 border px-1.5 py-px text-[8px] uppercase tracking-widest ${badgeStyle.border} ${badgeStyle.bg} ${badgeStyle.color}`}>
            {badge !== "NEW" && <ShieldCheck className="h-2.5 w-2.5" />}
            {badgeStyle.label}
          </span>
          <span className="text-foreground">{s.author?.handle ?? "anon"}</span>
        </div>
        <div className="flex items-center gap-3 text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <Eye className="h-3 w-3" /> {s.views}
          </span>
          <span className="inline-flex items-center gap-1 text-neon">
            <Lock className="h-3 w-3" /> {fmtVmt(s.price_vmt ?? s.price_nox)} VMT
          </span>
        </div>
      </div>

      {(s.attestation_id || s.verified_position) && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {s.attestation_id && (
            <span className="inline-flex items-center gap-1 border border-neon/40 bg-neon/10 px-1.5 py-px font-mono text-[8px] uppercase tracking-widest text-neon">
              <ShieldCheck className="h-2 w-2" /> attested
            </span>
          )}
          {s.verified_position && (
            <span className="inline-flex items-center gap-1 border border-bull/40 bg-bull/10 px-1.5 py-px font-mono text-[8px] uppercase tracking-widest text-bull">
              <ShieldCheck className="h-2 w-2" /> pos verified
            </span>
          )}
        </div>
      )}
      <div className="mt-2 font-mono text-[9px] uppercase tracking-widest text-muted-foreground">
        {formatDistanceToNow(new Date(s.created_at), { addSuffix: true })}
      </div>
    </Link>
  );
}

function StatusPill({ status, outcome }: { status: string; outcome?: string | null }) {
  if (status === "closed") {
    if (outcome === "win") return <Pill icon={ShieldCheck} color="bull">WIN</Pill>;
    if (outcome === "loss") return <Pill icon={AlertTriangle} color="bear">LOSS</Pill>;
    return <Pill icon={Clock} color="muted">EXPIRED</Pill>;
  }
  if (status === "active") return <Pill icon={Activity} color="cyan">LIVE</Pill>;
  return <Pill icon={Clock} color="muted">PENDING</Pill>;
}

function Pill({ icon: Icon, color, children }: { icon: any; color: "bull" | "bear" | "cyan" | "muted"; children: React.ReactNode }) {
  const cls: Record<string, string> = {
    bull: "border-bull/40 bg-bull/10 text-bull",
    bear: "border-bear/40 bg-bear/10 text-bear",
    cyan: "border-cyan/40 bg-cyan/10 text-cyan",
    muted: "border-border bg-surface-2 text-muted-foreground",
  };
  return (
    <span className={`inline-flex items-center gap-1 border px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase tracking-widest ${cls[color]}`}>
      <Icon className="h-2.5 w-2.5" /> {children}
    </span>
  );
}

function Stat({
  label,
  value,
  accent,
}: {
  label: string;
  value: React.ReactNode;
  accent?: string;
}) {
  return (
    <div className="bg-background px-2 py-1.5">
      <div className="font-mono text-[9px] uppercase tracking-widest text-muted-foreground">
        {label}
      </div>
      <div className={`font-mono text-xs font-semibold ${accent ?? "text-foreground"}`}>{value}</div>
    </div>
  );
}

/**
 * Feed-scoped locked placeholder used inside trade-level Stat cells.
 * Renders a small lock icon + ••• in a muted tone so the cell keeps
 * the same height as a normal data cell (uniform grid across owned /
 * unowned cards). Clicking anywhere on the card navigates to /signals
 * where the buy flow lives — no dedicated unlock CTA needed here.
 */
function LockedValue() {
  return (
    <span className="inline-flex items-center gap-1 text-muted-foreground/50">
      <Lock className="h-3 w-3" />
      <span className="tracking-[0.3em]">•••</span>
    </span>
  );
}

function EmptyState() {
  return (
    <div className="terminal-frame flex flex-col items-center justify-center gap-3 py-20 text-center">
      <Activity className="h-8 w-8 text-neon-dim" />
      <div className="font-mono text-sm text-muted-foreground">// no signals on this filter</div>
      <Link
        to="/signals"
        className="mt-2 border border-neon bg-neon/10 px-4 py-2 font-mono text-xs uppercase tracking-widest text-neon hover:bg-neon hover:text-primary-foreground"
      >
        publish first signal →
      </Link>
    </div>
  );
}

export function PageHeader({
  eyebrow,
  title,
  sub,
}: {
  eyebrow: string;
  title: string;
  sub: string;
}) {
  return (
    <div className="mb-8 border-b border-border pb-6">
      <div className="font-mono text-[10px] uppercase tracking-[0.3em] text-neon">
        {eyebrow}
      </div>
      <h1 className="mt-2 font-mono text-4xl font-bold tracking-tight text-foreground lg:text-5xl">
        {title}
      </h1>
      <div className="mt-2 font-mono text-xs text-muted-foreground">{sub}</div>
    </div>
  );
}
