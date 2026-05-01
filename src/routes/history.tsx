/**
 * /history — global signal history.
 *
 * Replaces the previous /rooms page (intel feeds were cosmetic — synthetic
 * seeds + an unused intel_events table). What traders actually need is a
 * transparent ledger of every signal that has CLOSED on the platform, with
 * its outcome, R-multiple, and on-chain commit proof, so they can:
 *
 *   1. Verify before they buy: "this trader's last 5 calls — how many won?"
 *   2. Spot-check the oracle: "the WIN outcome here — does the price tick
 *      data really show target hit before stop?"
 *   3. Audit invalidations: "INVALIDATED signals with the slash event are
 *      the only definitive misconduct evidence — show me the row."
 *
 * Distinct from /signals (the marketplace, mostly pending/active rows) and
 * /profile (per-trader personal view). This page is the global, anyone-
 * can-read truth layer.
 */
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { formatDistanceToNow } from "date-fns";
import {
  TrendingUp,
  TrendingDown,
  Minus,
  ShieldCheck,
  AlertTriangle,
  Check,
  Clock,
  ExternalLink,
  Search,
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  Ban,
} from "lucide-react";
import { useMemo, useState } from "react";
import { ARBISCAN_TX } from "@/lib/web3";
import { BADGE_STYLES, type Badge } from "@/lib/scoring";
import { PageHeader } from "./feed";

export const Route = createFileRoute("/history")({
  head: () => ({
    meta: [
      { title: "History — VOID MARKET" },
      {
        name: "description",
        content:
          "Global ledger of every closed signal. WIN/LOSS/EXPIRED/INVALIDATED outcomes with R-multiples and on-chain commit proofs.",
      },
    ],
  }),
  component: HistoryPage,
});

// ─── types & filter state ──────────────────────────────────────────────────

type Outcome = "win" | "loss" | "expired" | "invalidated";
type OutcomeFilter = "ALL" | Outcome;
type DirFilter = "ALL" | "LONG" | "SHORT" | "NEUTRAL";

const OUTCOMES: OutcomeFilter[] = [
  "ALL",
  "win",
  "loss",
  "expired",
  "invalidated",
];
const DIRECTIONS: DirFilter[] = ["ALL", "LONG", "SHORT", "NEUTRAL"];

// Outcome → cell style. Kept in one place so the chip in the filter bar,
// the cell in the table, and the count in the stats strip all stay in sync.
const OUTCOME_STYLES: Record<
  Outcome,
  { color: string; border: string; bg: string; label: string; Icon: any }
> = {
  win: {
    color: "text-bull",
    border: "border-bull/40",
    bg: "bg-bull/10",
    label: "WIN",
    Icon: Check,
  },
  loss: {
    color: "text-bear",
    border: "border-bear/40",
    bg: "bg-bear/10",
    label: "LOSS",
    Icon: AlertTriangle,
  },
  expired: {
    color: "text-muted-foreground",
    border: "border-border",
    bg: "bg-surface-2",
    label: "EXPIRED",
    Icon: Clock,
  },
  invalidated: {
    color: "text-amber",
    border: "border-amber/40",
    bg: "bg-amber/10",
    label: "INVALIDATED",
    Icon: Ban,
  },
};

// ─── page ──────────────────────────────────────────────────────────────────

function HistoryPage() {
  const [outcome, setOutcome] = useState<OutcomeFilter>("ALL");
  const [direction, setDirection] = useState<DirFilter>("ALL");
  const [search, setSearch] = useState("");

  // Pull every closed signal globally. We intentionally don't paginate yet
  // (limit 200 is plenty for a young platform) — once volume warrants it
  // we'll switch to cursor-based + virtualised rows.
  const { data: rows, isLoading } = useQuery({
    queryKey: ["history", "global"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("signals")
        .select(
          "id, pair, asset, direction, title, entry_price, target_price, stop_loss, " +
            "outcome, r_multiple, exit_timestamp, created_at, status, timeframe, " +
            "stake_amount, commit_tx_hash, commit_hash, onchain_signal_id, " +
            "author:profiles!signals_author_id_fkey(handle, badge, score)",
        )
        .eq("status", "closed")
        .in("outcome", ["win", "loss", "expired", "invalidated"])
        .order("exit_timestamp", { ascending: false, nullsFirst: false })
        .order("created_at", { ascending: false })
        .limit(200);
      if (error) throw error;
      // Supabase's TS inference for foreign-key joins with explicit column
      // lists sometimes degrades to a GenericStringError union — the runtime
      // shape is fine (the rest of the codebase, e.g. signals.tsx + feed.tsx,
      // also casts to any[] for the same reason). Schema discipline lives
      // in the migrations; this cast is purely a typing escape hatch.
      return (data ?? []) as any[];
    },
    refetchInterval: 30_000,
  });

  // Aggregate stats — derived from the FULL fetched set (not the filtered
  // view) so the % numbers describe the whole platform, not just whatever
  // the user is currently looking at. Filtering would be misleading
  // ("100% winrate" on a single-row filter is not interesting).
  const stats = useMemo(() => {
    const list = rows ?? [];
    const total = list.length;
    const wins = list.filter((r) => r.outcome === "win").length;
    const losses = list.filter((r) => r.outcome === "loss").length;
    const expired = list.filter((r) => r.outcome === "expired").length;
    const invalidated = list.filter((r) => r.outcome === "invalidated").length;
    const decided = wins + losses; // INVALIDATED + EXPIRED don't count toward winrate
    const winrate = decided > 0 ? wins / decided : 0;
    const avgR =
      list.length > 0
        ? list
            .filter((r) => r.r_multiple != null && r.outcome !== "invalidated")
            .reduce((acc, r) => acc + Number(r.r_multiple ?? 0), 0) /
          Math.max(
            1,
            list.filter(
              (r) => r.r_multiple != null && r.outcome !== "invalidated",
            ).length,
          )
        : 0;
    return { total, wins, losses, expired, invalidated, winrate, avgR };
  }, [rows]);

  const filtered = useMemo(() => {
    return (rows ?? []).filter((r) => {
      if (outcome !== "ALL" && r.outcome !== outcome) return false;
      if (direction !== "ALL" && r.direction !== direction) return false;
      if (search) {
        const q = search.toLowerCase();
        const blob = `${r.pair ?? ""} ${r.asset ?? ""} ${r.title ?? ""} ${
          r.author?.handle ?? ""
        }`.toLowerCase();
        if (!blob.includes(q)) return false;
      }
      return true;
    });
  }, [rows, outcome, direction, search]);

  return (
    <div className="mx-auto max-w-[1600px] px-4 py-8 lg:px-6">
      <PageHeader
        eyebrow="// global_ledger"
        title="HISTORY"
        sub="every closed signal · oracle-resolved · auto-refresh 30s"
      />

      {/* Stats strip — global numbers at a glance. Mirrors the leaderboard's
          podium pattern but flat (no podium since this is event-level, not
          trader-ranked). */}
      <div className="mb-6 grid grid-cols-2 gap-px bg-border md:grid-cols-5">
        <Stat label="closed signals" value={String(stats.total)} accent />
        <Stat
          label="winrate"
          value={`${(stats.winrate * 100).toFixed(1)}%`}
          accent={stats.winrate >= 0.5 ? "bull" : "bear"}
          sub={`${stats.wins} W · ${stats.losses} L`}
        />
        <Stat
          label="avg R"
          value={`${stats.avgR >= 0 ? "+" : ""}${stats.avgR.toFixed(2)}`}
          accent={stats.avgR >= 0 ? "bull" : "bear"}
        />
        <Stat
          label="expired"
          value={String(stats.expired)}
          sub="entry never filled"
        />
        <Stat
          label="invalidated"
          value={String(stats.invalidated)}
          accent="amber"
          sub="author misconduct"
        />
      </div>

      {/* Filter bar — outcome pills + direction pills + free-text search.
          Outcome filter is the primary axis (most users coming here want
          "show me WIN signals" or "show me INVALIDATED slashes"), so it
          sits leftmost with the most visual weight. */}
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="flex flex-wrap gap-px border border-border bg-border">
          {OUTCOMES.map((o) => {
            const selected = outcome === o;
            const style = o === "ALL" ? null : OUTCOME_STYLES[o as Outcome];
            return (
              <button
                key={o}
                onClick={() => setOutcome(o)}
                className={`bg-background px-3 py-1.5 font-mono text-[10px] uppercase tracking-widest transition ${
                  selected
                    ? style
                      ? `${style.color} ${style.bg}`
                      : "bg-neon text-primary-foreground"
                    : "text-muted-foreground hover:text-neon"
                }`}
              >
                {o === "ALL" ? "all" : style!.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap gap-px border border-border bg-border">
          {DIRECTIONS.map((d) => (
            <button
              key={d}
              onClick={() => setDirection(d)}
              className={`bg-background px-3 py-1.5 font-mono text-[10px] uppercase tracking-widest transition ${
                direction === d
                  ? "bg-neon text-primary-foreground"
                  : "text-muted-foreground hover:text-neon"
              }`}
            >
              {d.toLowerCase()}
            </button>
          ))}
        </div>

        <div className="relative ml-auto w-full max-w-xs">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="pair / asset / handle"
            className="w-full border border-border bg-surface-2 py-1.5 pl-8 pr-3 font-mono text-xs text-foreground placeholder:text-muted-foreground/60 focus:border-neon focus:outline-none"
          />
        </div>
      </div>

      {/* Table or empty state. */}
      {isLoading ? (
        <div className="grid gap-px bg-border">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="h-12 animate-pulse bg-surface" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="terminal-frame flex flex-col items-center justify-center gap-3 py-20 text-center">
          <Activity className="h-8 w-8 text-neon-dim" />
          <div className="font-mono text-sm text-muted-foreground">
            // no signals match this filter
          </div>
        </div>
      ) : (
        <div className="terminal-frame overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b border-border bg-surface-2">
                {[
                  "time",
                  "pair",
                  "dir",
                  "author",
                  "entry",
                  "exit",
                  "R",
                  "outcome",
                  "proof",
                ].map((h) => (
                  <th
                    key={h}
                    className="whitespace-nowrap px-3 py-2.5 text-left font-mono text-[9px] uppercase tracking-widest text-muted-foreground"
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtered.map((r) => (
                <HistoryRow key={r.id} r={r} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ─── row ───────────────────────────────────────────────────────────────────

function HistoryRow({ r }: { r: any }) {
  const outcome = r.outcome as Outcome;
  const style = OUTCOME_STYLES[outcome];
  const dirIcon =
    r.direction === "LONG"
      ? TrendingUp
      : r.direction === "SHORT"
        ? TrendingDown
        : Minus;
  const DirIcon = dirIcon;
  const dirColor =
    r.direction === "LONG"
      ? "text-bull"
      : r.direction === "SHORT"
        ? "text-bear"
        : "text-amber";

  const badge = (r.author?.badge as Badge) || "NEW";
  const badgeStyle = BADGE_STYLES[badge];
  const exitTs = r.exit_timestamp ? new Date(r.exit_timestamp) : null;
  const created = new Date(r.created_at);
  const heldFor = exitTs
    ? Math.round((exitTs.getTime() - created.getTime()) / (1000 * 60 * 60))
    : null;

  // R-multiple — only meaningful for win/loss/expired. INVALIDATED's
  // -1 marker is a slash flag, not a trade outcome, so we render a dash
  // rather than a misleading number.
  const rValue =
    outcome === "invalidated" || r.r_multiple == null
      ? null
      : Number(r.r_multiple);

  return (
    <tr className="border-b border-border bg-background transition hover:bg-surface">
      {/* Time — primary chronological cue. Show "Xh ago" for skim, with
          full ISO in title for forensic auditing. */}
      <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[10px] text-muted-foreground">
        <span title={(exitTs ?? created).toISOString()}>
          {formatDistanceToNow(exitTs ?? created, { addSuffix: true })}
        </span>
        {heldFor != null && (
          <div className="text-muted-foreground/60" title="hold duration">
            held {heldFor}h
          </div>
        )}
      </td>

      {/* Pair + timeframe stacked. */}
      <td className="whitespace-nowrap px-3 py-2.5">
        <div className="font-mono text-xs font-semibold text-foreground">
          {r.pair ?? r.asset}
        </div>
        <div className="font-mono text-[9px] uppercase tracking-widest text-muted-foreground">
          {r.timeframe}
        </div>
      </td>

      {/* Direction — bold tinted chip, matches /signals card convention. */}
      <td className="whitespace-nowrap px-3 py-2.5">
        <span
          className={`inline-flex items-center gap-1 font-mono text-[10px] font-bold uppercase tracking-widest ${dirColor}`}
        >
          <DirIcon className="h-3 w-3" />
          {r.direction}
        </span>
      </td>

      {/* Author — handle + badge chip. Truncated handle keeps row tight on
          mobile; full handle restored via title attr. */}
      <td className="whitespace-nowrap px-3 py-2.5">
        <div className="flex items-center gap-2">
          <span
            className={`inline-flex items-center gap-1 border px-1 py-px font-mono text-[8px] uppercase tracking-widest ${badgeStyle.border} ${badgeStyle.bg} ${badgeStyle.color}`}
          >
            {badge !== "NEW" && <ShieldCheck className="h-2 w-2" />}
            {badgeStyle.label}
          </span>
          <span
            className="max-w-[12ch] truncate font-mono text-xs text-foreground"
            title={r.author?.handle ?? "anon"}
          >
            @{r.author?.handle ?? "anon"}
          </span>
        </div>
      </td>

      {/* Entry — numeric. Show "—" when entry never filled (typical for
          INVALIDATED rows since the limit was cancelled pre-fill). */}
      <td className="whitespace-nowrap px-3 py-2.5 font-mono text-xs text-foreground">
        {r.entry_price
          ? `$${Number(r.entry_price).toLocaleString(undefined, {
              maximumFractionDigits: 2,
            })}`
          : "—"}
      </td>

      {/* Exit — for WIN show target hit, for LOSS show stop hit, for
          EXPIRED show "expiry", for INVALIDATED show "n/a". */}
      <td className="whitespace-nowrap px-3 py-2.5 font-mono text-xs text-foreground">
        {outcome === "win" && r.target_price
          ? `$${Number(r.target_price).toLocaleString(undefined, {
              maximumFractionDigits: 2,
            })}`
          : outcome === "loss" && r.stop_loss
            ? `$${Number(r.stop_loss).toLocaleString(undefined, {
                maximumFractionDigits: 2,
              })}`
            : outcome === "expired"
              ? "expiry"
              : "—"}
      </td>

      {/* R-multiple — bull green positive, bear red negative, dash for
          INVALIDATED. Arrow icon reinforces direction-of-PnL. */}
      <td className="whitespace-nowrap px-3 py-2.5 font-mono text-xs">
        {rValue == null ? (
          <span className="text-muted-foreground">—</span>
        ) : rValue >= 0 ? (
          <span className="inline-flex items-center gap-1 text-bull">
            <ArrowUpRight className="h-3 w-3" />+{rValue.toFixed(2)}R
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 text-bear">
            <ArrowDownRight className="h-3 w-3" />
            {rValue.toFixed(2)}R
          </span>
        )}
      </td>

      {/* Outcome chip — strongest visual cue, leftmost-pinned on mobile
          via column ordering. */}
      <td className="whitespace-nowrap px-3 py-2.5">
        <span
          className={`inline-flex items-center gap-1 border px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase tracking-widest ${style.border} ${style.bg} ${style.color}`}
        >
          <style.Icon className="h-2.5 w-2.5" />
          {style.label}
        </span>
      </td>

      {/* On-chain proof. Two states:
          - commit_tx_hash present → arbiscan link, full audit trail
          - commit_hash only       → off-chain hash; the publish flow's
                                     on-chain leg never landed. Marked
                                     with a warning chip so a buyer can
                                     tell the difference at a glance.
          - neither                → seed/dummy data, dash. */}
      <td className="whitespace-nowrap px-3 py-2.5">
        {r.commit_tx_hash ? (
          <a
            href={ARBISCAN_TX(r.commit_tx_hash)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 font-mono text-[10px] text-neon hover:underline"
            title="commit tx on arbiscan"
          >
            {String(r.commit_tx_hash).slice(0, 8)}…
            <ExternalLink className="h-2.5 w-2.5" />
          </a>
        ) : r.commit_hash ? (
          <span
            className="inline-flex items-center gap-1 font-mono text-[10px] text-amber/80"
            title="off-chain hash only — on-chain commit failed or never landed"
          >
            <AlertTriangle className="h-2.5 w-2.5" />
            off-chain
          </span>
        ) : (
          <span className="font-mono text-[10px] text-muted-foreground">
            —
          </span>
        )}
      </td>
    </tr>
  );
}

// ─── stat cell ─────────────────────────────────────────────────────────────

function Stat({
  label,
  value,
  sub,
  accent,
}: {
  label: string;
  value: string;
  sub?: string;
  accent?: boolean | "bull" | "bear" | "amber";
}) {
  const accentClass =
    accent === true
      ? "text-neon"
      : accent === "bull"
        ? "text-bull"
        : accent === "bear"
          ? "text-bear"
          : accent === "amber"
            ? "text-amber"
            : "text-foreground";
  return (
    <div className="bg-background px-3 py-2.5">
      <div className="font-mono text-[9px] uppercase tracking-[0.18em] text-muted-foreground">
        {label}
      </div>
      <div className={`mt-0.5 font-mono text-sm font-semibold ${accentClass}`}>
        {value}
      </div>
      {sub && (
        <div className="font-mono text-[9px] uppercase tracking-widest text-muted-foreground/70">
          {sub}
        </div>
      )}
    </div>
  );
}
