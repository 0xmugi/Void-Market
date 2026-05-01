import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useState } from "react";
import { useAccount } from "wagmi";
import { toast } from "sonner";
import { Lock, Plus, X, Loader2, ShieldCheck, TrendingUp, TrendingDown, Minus, Check, AlertTriangle, ExternalLink, Beaker, Eye, KeyRound, Unlock, RotateCw, Trash2, Search, Filter as FilterIcon } from "lucide-react";
import { fmtVmt, purchaseSignalVMT, commitSignalOnchain, revealSignalConfidential, decryptMyStake, ARBISCAN_TX, ARBISCAN_ADDR, CONTRACTS, isConfidentialEscrowConfigured } from "@/lib/web3";
import { getMyProfile } from "@/lib/anon-auth";
import { PageHeader } from "./feed";
import { useSignalTick } from "@/hooks/use-signal-tick";
import { useBinanceResync } from "@/hooks/use-binance-resync";
import { encryptPayload, decryptPayload, decryptionKey } from "@/lib/proof";
import { buildSignalCommit } from "@/lib/signal-commit";
import { stakeRequired, riskReward, BADGE_STYLES, displayProfileScore, type Badge } from "@/lib/scoring";
import { validateSignal, expiryFromTimeframe, maxActiveSignals } from "@/lib/risk";
import {
  buildCommitMessage,
  signSignalCommit,
  serializeMessage,
  serializeDomain,
} from "@/lib/attestation";
import { useDemoMode } from "@/hooks/use-demo-mode";
import { DEMO_SIGNAL_DEFAULTS } from "@/components/DemoMode";
import { AISignalAnalysis } from "@/components/AISignalAnalysis";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export const Route = createFileRoute("/signals")({
  head: () => ({
    meta: [
      { title: "Signal Market — VOID MARKET" },
      {
        name: "description",
        content:
          "Stake-backed encrypted signals. Buyer escrow auto-released by oracle. TP=90/10, SL=80/20 refund, expired=50/50.",
      },
    ],
  }),
  component: SignalsPage,
});

// ──────────────────────────────────────────────────────────────────────────
// Filter types — exported because the feed page uses similar shapes and
// keeping the union here makes the contract explicit. Kept verbose
// (no shorthand "all"/"long") so a stale refactor can't accidentally
// stringify into a falsy value and silently disable filtering.
// ──────────────────────────────────────────────────────────────────────────
type DirFilter = "ALL" | "LONG" | "SHORT" | "NEUTRAL";
type StatusFilter = "ALL" | "pending" | "active" | "closed";
/**
 * Ownership scope — the dimension that didn't exist before. Lets a trader
 * separate THEIR own signals from the rest of the market with one click.
 *   - ALL      → no scope filter (default — everything shows)
 *   - MINE     → only signals authored by the current profile
 *   - OTHERS   → market view minus my own (default for buyer-mode browsing)
 *   - PURCHASED → signals I've already paid for and decrypted
 */
type OwnerFilter = "ALL" | "MINE" | "OTHERS" | "PURCHASED";

function SignalsPage() {
  const [composing, setComposing] = useState(false);
  const { isDemo } = useDemoMode();
  useSignalTick(!isDemo, 30_000);
  const qc = useQueryClient();

  // Filter state — direction / status / ownership / free-text. All four
  // compose with AND semantics. The defaults open the page on the most
  // useful "buyer browsing the market" view: everything from everyone,
  // unfiltered. A trader who wants to audit their own published signals
  // flips OwnerFilter → "MINE" and the rest become noise-free.
  const [dirFilter, setDirFilter] = useState<DirFilter>("ALL");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("ALL");
  const [ownerFilter, setOwnerFilter] = useState<OwnerFilter>("ALL");
  const [search, setSearch] = useState("");

  // Live-position match + prefill panel both read from `trader_positions`,
  // which is only kept fresh while /profile is mounted (LivePnlWidget's
  // 5s resync). If a user opens /signals without ever visiting /profile
  // first, they'd see stale snapshots. Mount the shared resync driver
  // here so every signal card and the publish modal see near-real-time
  // Binance state.
  const { data: myProfileForResync } = useQuery({
    queryKey: ["my-profile-id-signals"],
    queryFn: () => getMyProfile(),
    staleTime: 60_000,
  });
  useBinanceResync(myProfileForResync?.id ?? null, { enabled: !isDemo });

  const { data: signals } = useQuery({
    queryKey: ["signals", "market"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("signals")
        .select(
          "*, author:profiles!signals_author_id_fkey(handle, reputation, badge, winrate, score, total_trades, exchange_badge, exchange_score, exchange_winrate, exchange_trades_count)",
        )
        .order("created_at", { ascending: false })
        .limit(40);
      if (error) throw error;
      return data ?? [];
    },
    refetchInterval: 20_000,
  });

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

  // Live position match: pull every open position for every signal-author
  // currently on screen, in one query. The SignalRow then looks up its own
  // author's positions by `author_id|pair|direction` to decide whether to
  // render a "trader is holding this position right now" pill.
  //
  // Refetch on a 5s cadence — same cadence as LivePnlWidget — so when the
  // trader closes their position on Binance the signal card downgrades
  // within a few seconds.
  const authorIds = Array.from(
    new Set((signals ?? []).map((s: any) => s.author_id).filter(Boolean)),
  );
  const { data: liveAuthorPositions } = useQuery({
    queryKey: ["author-positions", authorIds.sort().join(",")],
    enabled: authorIds.length > 0,
    queryFn: async () => {
      const { data } = await supabase
        .from("trader_positions")
        .select(
          // `order_type`, `order_price` and `order_ref` are CRITICAL for the
          // "casting" limit-order match path in findAuthorMatch. Omitting
          // them silently collapses every resting limit order into the
          // position branch where entry_price=0 fails the ±3% zone check,
          // and the card reads "no capital" even though the author has a
          // real unfilled order backing the entry zone. This was the
          // upstream cause of SHORT ETH @ $2,487 cards showing "no capital"
          // while the author had an active ETHUSDT limit short at $2,487
          // visible on their own /profile widget.
          "trader_id, pair, direction, size, leverage, entry_price, mark_price, unrealized_pnl, unrealized_pnl_pct, source, network, is_open, order_type, order_price, order_ref",
        )
        .in("trader_id", authorIds)
        .eq("is_open", true);
      return data ?? [];
    },
    refetchInterval: 5_000,
  });

  // Apply all four filters in a single pass. Pure client-side because the
  // signals query caps at 40 rows — well below the threshold where a
  // server-side filter would help. If the cap goes up, push direction +
  // status into the supabase select via .eq() and keep ownership/search
  // here (ownership needs myProfile.id which the server doesn't know).
  const myProfileId = myProfile?.id ?? null;
  const filteredSignals = (signals ?? []).filter((s: any) => {
    if (dirFilter !== "ALL" && s.direction !== dirFilter) return false;
    if (statusFilter !== "ALL" && s.status !== statusFilter) return false;
    if (ownerFilter === "MINE" && s.author_id !== myProfileId) return false;
    if (ownerFilter === "OTHERS" && s.author_id === myProfileId) return false;
    if (ownerFilter === "PURCHASED" && !myPurchases?.has(s.id)) return false;
    if (search) {
      const haystack = `${s.pair ?? ""} ${s.asset ?? ""} ${s.title ?? ""} ${s.preview ?? ""}`.toLowerCase();
      if (!haystack.includes(search.toLowerCase())) return false;
    }
    return true;
  });

  // Counts for the filter chips. Pre-compute once so we don't iterate
  // the array four times per render.
  const counts = (signals ?? []).reduce(
    (acc: Record<string, number>, s: any) => {
      acc.all++;
      if (s.author_id === myProfileId) acc.mine++;
      else acc.others++;
      if (myPurchases?.has(s.id)) acc.purchased++;
      return acc;
    },
    { all: 0, mine: 0, others: 0, purchased: 0 },
  );

  return (
    <div className="mx-auto max-w-[1600px] px-4 py-8 lg:px-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <PageHeader
          eyebrow="// signal_market"
          title="SIGNALS"
          sub="encrypted alpha · escrow settled by oracle · TP=90/10, SL=80/20 refund"
        />
        <button
          onClick={() => setComposing(true)}
          className={`mb-6 inline-flex items-center gap-2 border px-4 py-2.5 font-mono text-xs font-semibold uppercase tracking-widest ${isDemo ? "border-amber bg-amber text-primary-foreground hover:bg-transparent hover:text-amber" : "border-neon bg-neon text-primary-foreground hover:bg-transparent hover:text-neon"}`}
        >
          {isDemo ? <Beaker className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
          {isDemo ? "demo publish signal" : "publish signal"}
        </button>
      </div>

      {/* Filter bar — three chip groups + free-text search. Visual style
          mirrors /feed so the two pages feel consistent. Ownership group
          is gated on auth; if myProfileId is null (anon user not yet
          provisioned) we still render it but the MINE / PURCHASED chips
          will simply yield zero rows. */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {/* Ownership scope — placed FIRST because it's the dimension a
              trader most often wants to slice by ("show me only my own
              signals"). Counts inline so the chip is informative even
              before clicking. */}
          <div className="flex flex-wrap gap-px border border-border bg-border">
            {(
              [
                { key: "ALL", label: "all", count: counts.all },
                { key: "MINE", label: "mine", count: counts.mine },
                { key: "OTHERS", label: "others", count: counts.others },
                { key: "PURCHASED", label: "purchased", count: counts.purchased },
              ] as { key: OwnerFilter; label: string; count: number }[]
            ).map((f) => (
              <button
                key={f.key}
                onClick={() => setOwnerFilter(f.key)}
                disabled={!myProfileId && f.key !== "ALL"}
                title={
                  !myProfileId && f.key !== "ALL"
                    ? "connect / provision profile to filter by ownership"
                    : undefined
                }
                className={`bg-background px-3 py-2 font-mono text-[10px] uppercase tracking-widest transition disabled:cursor-not-allowed disabled:opacity-40 ${
                  ownerFilter === f.key
                    ? "bg-amber/20 text-amber"
                    : "text-muted-foreground hover:text-amber"
                }`}
              >
                {f.label}
                <span className="ml-1.5 opacity-60">{f.count}</span>
              </button>
            ))}
          </div>
          {/* Direction */}
          <div className="flex flex-wrap gap-px border border-border bg-border">
            {(["ALL", "LONG", "SHORT", "NEUTRAL"] as DirFilter[]).map((f) => (
              <button
                key={f}
                onClick={() => setDirFilter(f)}
                className={`bg-background px-3 py-2 font-mono text-[10px] uppercase tracking-widest transition ${
                  dirFilter === f
                    ? "bg-neon text-primary-foreground"
                    : "text-muted-foreground hover:text-neon"
                }`}
              >
                {f.toLowerCase()}
              </button>
            ))}
          </div>
          {/* Status */}
          <div className="flex flex-wrap gap-px border border-border bg-border">
            {(["ALL", "pending", "active", "closed"] as StatusFilter[]).map(
              (f) => (
                <button
                  key={f}
                  onClick={() => setStatusFilter(f)}
                  className={`bg-background px-3 py-2 font-mono text-[10px] uppercase tracking-widest transition ${
                    statusFilter === f
                      ? "bg-cyan/20 text-cyan"
                      : "text-muted-foreground hover:text-cyan"
                  }`}
                >
                  {f}
                </button>
              ),
            )}
          </div>
        </div>
        {/* Free-text search — matches against pair / asset / title /
            preview. Lowercased on both sides; substring match (no fuzzy
            scoring needed at this volume). */}
        <div className="relative w-full max-w-xs sm:w-72">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3 w-3 -translate-y-1/2 text-muted-foreground" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="// grep symbol_or_title..."
            className="w-full border border-border bg-surface py-2 pl-7 pr-3 font-mono text-xs text-foreground placeholder:text-muted-foreground focus:border-neon focus:outline-none"
          />
          {search && (
            <button
              onClick={() => setSearch("")}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              aria-label="clear search"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      {/* Active-filter summary line. Surfaces the current "X of Y" count
          + a quick "reset" button so the user can blow away every active
          filter in one click instead of touching each chip. Hidden when
          all filters are at default + no search. */}
      {(dirFilter !== "ALL" ||
        statusFilter !== "ALL" ||
        ownerFilter !== "ALL" ||
        search) && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border border-border bg-surface-2 px-3 py-1.5 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
          <span>
            <FilterIcon className="-mt-0.5 mr-1 inline h-3 w-3 text-amber" />
            showing{" "}
            <span className="text-foreground">{filteredSignals.length}</span>{" "}
            of <span className="text-foreground">{signals?.length ?? 0}</span>{" "}
            signals
          </span>
          <button
            onClick={() => {
              setDirFilter("ALL");
              setStatusFilter("ALL");
              setOwnerFilter("ALL");
              setSearch("");
            }}
            className="text-bear hover:text-foreground"
          >
            reset all
          </button>
        </div>
      )}

      <div className="grid gap-px bg-border lg:grid-cols-2">
        {filteredSignals.map((s) => (
          <SignalRow
            key={s.id}
            s={s}
            owned={myPurchases?.has(s.id) ?? false}
            myProfileId={myProfileId}
            match={findAuthorMatch(liveAuthorPositions ?? [], s)}
            authorHasExchange={
              (liveAuthorPositions ?? []).some(
                (p: any) => p.trader_id === s.author_id,
              ) ||
              Number((s.author as any)?.exchange_trades_count ?? 0) > 0
            }
          />
        ))}
      </div>
      {/* Empty state — distinct copy depending on whether the user has
          ANY signals on record vs the filters being too narrow. */}
      {filteredSignals.length === 0 && (
        <div className="border border-border bg-surface-2 p-10 text-center font-mono text-xs text-muted-foreground">
          {(signals?.length ?? 0) === 0
            ? "// no signals yet — be the first to publish"
            : "// no signals match the current filters · try widening direction / status / ownership or clear search"}
        </div>
      )}

      {composing && (
        <PublishModal
          demoMode={isDemo}
          onClose={() => setComposing(false)}
          onPublished={() => {
            qc.invalidateQueries({ queryKey: ["signals"] });
            setComposing(false);
          }}
        />
      )}
    </div>
  );
}

/**
 * Match a signal against the author's open positions OR open limit orders.
 *
 * The signal stores a coarse pair like "ETH" while exchanges use
 * "ETHUSDT" / "ETH-USDC" — we normalise both sides to the leading ticker.
 * Direction comparison is exact (LONG/SHORT).
 *
 * CRITICAL: we also enforce an entry-zone proximity check. Previously we
 * matched any author position with the same pair+direction, which gave
 * false positives (author's $2,300 ETH long showing as "match" for a
 * signal with entry zone $3,480 — completely unrelated trade). Now we
 * only accept a match if the position's entry OR the limit order's price
 * sits within the signal's entry zone widened by ±3%.
 *
 * Return shape tells the UI which kind of match was found:
 *   - "position" → author is actively holding (signal entry filled)
 *   - "limit"    → author is "casting" a limit order at the posted zone
 *                  (signal still AWAITING; author committed capital)
 *   - null       → no related position or order
 */
type AuthorMatch =
  | { kind: "position"; row: any }
  | { kind: "limit"; row: any }
  | null;

function findAuthorMatch(positions: any[], signal: any): AuthorMatch {
  if (!signal?.pair || !signal?.direction || !positions?.length) return null;
  const sigBase = String(signal.pair).toUpperCase();
  const sigDir = String(signal.direction).toUpperCase();
  const eMin = Number(signal.entry_min) || Number(signal.entry_price) || 0;
  const eMax = Number(signal.entry_max) || Number(signal.entry_price) || 0;
  if (eMin <= 0 || eMax <= 0) return null;
  // Widen the accepted zone by ±3% to tolerate slippage and round-number fills.
  const lo = Math.min(eMin, eMax) * 0.97;
  const hi = Math.max(eMin, eMax) * 1.03;

  const baseRe = /^[A-Z0-9]+/;
  const candidates = positions.filter((p: any) => {
    if (p.trader_id !== signal.author_id) return false;
    if (String(p.direction).toUpperCase() !== sigDir) return false;
    const posBase = (String(p.pair).toUpperCase().match(baseRe)?.[0] ?? "");
    const posTicker = posBase.replace(/(USDT|USDC|USD|BUSD|DAI)$/, "");
    return posTicker === sigBase || posBase === sigBase;
  });

  // Prefer an actual open position within the signal's entry zone
  const position = candidates.find((p: any) => {
    if (p.order_type && p.order_type !== "position") return false;
    const ep = Number(p.entry_price ?? 0);
    return ep >= lo && ep <= hi;
  });
  if (position) return { kind: "position", row: position };

  // Otherwise accept a resting limit order in the same zone
  const limit = candidates.find((p: any) => {
    if (p.order_type !== "limit") return false;
    const op = Number(p.order_price ?? 0);
    return op >= lo && op <= hi;
  });
  if (limit) return { kind: "limit", row: limit };

  return null;
}

/**
 * Section label — small all-caps divider with trailing hairline. Used to
 * carve a card into named regions ("trade levels", "execution") so a
 * scanning buyer immediately knows where to find what without parsing
 * every cell. The hairline also visually separates each region from the
 * one above without needing a heavy border or bg shift.
 */
function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <div className="mb-2 flex items-center gap-2">
      <span className="font-mono text-[9px] font-semibold uppercase tracking-[0.2em] text-muted-foreground/70">
        {children}
      </span>
      <span className="h-px flex-1 bg-border" />
    </div>
  );
}

/**
 * Top-right status pill on a signal card. Combines `status` + `outcome`
 * into a single high-contrast chip, giving buyers an at-a-glance read of
 * where the trade stands without parsing the cell grid below.
 *
 * Status flow:
 *   pending     → amber spinner    + AWAITING ENTRY
 *   active      → cyan pulse       + IN PROGRESS + live PnL
 *   closed/win  → bull green       + WIN
 *   closed/loss → bear red         + LOSS
 *   closed/expired     → muted     + EXPIRED
 *   closed/invalidated → bear      + INVALIDATED (slash + 100% buyer refund)
 *
 * The cyan pulse on IN PROGRESS and amber spinner on AWAITING ENTRY are
 * the only kinetic UI on the card — they make live trades pop in a list
 * of static ones without the rest of the card needing animation.
 */
function StatusPillForCard({ s }: { s: any }) {
  const status = String(s.status ?? "pending").toLowerCase();
  const outcome = String(s.outcome ?? "").toLowerCase();
  if (status === "closed") {
    if (outcome === "win") {
      return (
        <span className="inline-flex shrink-0 items-center gap-1.5 border border-bull/50 bg-bull/10 px-2.5 py-1 font-mono text-[10px] font-bold uppercase tracking-widest text-bull">
          <Check className="h-3 w-3" /> WIN
        </span>
      );
    }
    if (outcome === "loss") {
      return (
        <span className="inline-flex shrink-0 items-center gap-1.5 border border-bear/50 bg-bear/10 px-2.5 py-1 font-mono text-[10px] font-bold uppercase tracking-widest text-bear">
          <X className="h-3 w-3" /> LOSS
        </span>
      );
    }
    if (outcome === "invalidated") {
      return (
        <span
          title="author cancelled the backing limit order before fill — 25% stake slash, 100% buyer refund"
          className="inline-flex shrink-0 items-center gap-1.5 border border-bear/60 bg-bear/15 px-2.5 py-1 font-mono text-[10px] font-bold uppercase tracking-widest text-bear"
        >
          <AlertTriangle className="h-3 w-3" /> INVALIDATED
        </span>
      );
    }
    if (outcome === "expired") {
      return (
        <span className="inline-flex shrink-0 items-center gap-1.5 border border-border bg-surface-2 px-2.5 py-1 font-mono text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
          <Lock className="h-3 w-3" /> EXPIRED
        </span>
      );
    }
    return (
      <span className="inline-flex shrink-0 items-center gap-1.5 border border-border bg-surface-2 px-2.5 py-1 font-mono text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
        CLOSED
      </span>
    );
  }
  if (status === "active") {
    const pnl = Number(s.pnl_percent ?? 0) * 100;
    return (
      <span
        title={`entry filled at ${s.entry_timestamp ?? "?"} · live PnL ${pnl >= 0 ? "+" : ""}${pnl.toFixed(2)}%`}
        className="inline-flex shrink-0 items-center gap-1.5 border border-cyan/50 bg-cyan/10 px-2.5 py-1 font-mono text-[10px] font-bold uppercase tracking-widest text-cyan"
      >
        <span className="relative flex h-2 w-2">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-cyan opacity-60" />
          <span className="relative inline-flex h-2 w-2 rounded-full bg-cyan" />
        </span>
        IN PROGRESS
        <span className={pnl >= 0 ? "text-bull" : "text-bear"}>
          ({pnl >= 0 ? "+" : ""}{pnl.toFixed(2)}%)
        </span>
      </span>
    );
  }
  // pending — awaiting first-touch on entry zone
  return (
    <span
      title="signal posted but the live mark hasn't entered the entry zone yet — flips to IN PROGRESS on first touch"
      className="inline-flex shrink-0 items-center gap-1.5 border border-amber/40 bg-amber/10 px-2.5 py-1 font-mono text-[10px] font-bold uppercase tracking-widest text-amber"
    >
      <Loader2 className="h-3 w-3 animate-spin" />
      AWAITING ENTRY
    </span>
  );
}

function SignalRow({
  s,
  owned,
  myProfileId,
  match,
  authorHasExchange,
}: {
  s: any;
  owned: boolean;
  myProfileId: string | null;
  match: AuthorMatch;
  authorHasExchange: boolean;
}) {
  const { isConnected } = useAccount();
  const [busy, setBusy] = useState(false);
  const [decrypted, setDecrypted] = useState<string | null>(null);
  // Post-purchase unlock flag — flipped to true the moment a successful
  // purchase tx confirms. Together with `owned` (already-purchased
  // history) and `isAuthor` (you wrote the signal, no point hiding it
  // from yourself) this gates the decrypted-payload reveal. Replaces a
  // previous `useState(owned)` that only respected the initial owned
  // state and didn't account for the author case — meaning a publisher
  // saw their OWN signal as a blurred lock-screen until they manually
  // toggled, AND the "owned" pill out-prioritised "your signal" once
  // they did toggle. Deriving showFull from three boolean inputs keeps
  // each role coherent without overlapping state.
  const [postPurchaseUnlock, setPostPurchaseUnlock] = useState(false);
  const [purchaseTx, setPurchaseTx] = useState<string | null>(null);
  const [revealing, setRevealing] = useState(false);
  const [decryptingStake, setDecryptingStake] = useState(false);
  const [decryptedStakeVmt, setDecryptedStakeVmt] = useState<number | null>(null);
  // Modal toggle for the full thesis + AI analysis. Inline rendering of
  // the decrypted payload made unlocked cards 200–400px taller than
  // locked siblings — the list lost its rhythm. Now a uniform-height
  // CTA box stays inline; the actual content lives behind a click in
  // a centered Dialog so every card on the page is the same size.
  const [thesisOpen, setThesisOpen] = useState(false);
  const qc = useQueryClient();

  // Direction icon. Color is now applied at the chip level via the
  // border/bg/text class triplet (see HEADER ROW 1 below) for a fully
  // tinted chip rather than just colored text.
  const Icon =
    s.direction === "LONG"
      ? TrendingUp
      : s.direction === "SHORT"
        ? TrendingDown
        : Minus;

  const badge = (s.author?.badge as Badge) || "NEW";
  const badgeStyle = BADGE_STYLES[badge];
  const priceVmt = Number(s.price_vmt ?? s.price_nox ?? 0);
  const authorScore = displayProfileScore(s.author);

  // Author-only flow gates. The contract enforces "only trader can reveal" too,
  // so this is purely a UX guard.
  const isAuthor = !!myProfileId && s.author_id === myProfileId;
  // Decrypted-payload visibility. Three independent paths unlock it:
  //   - owned: buyer historically purchased (myPurchases set hit)
  //   - postPurchaseUnlock: buyer just paid in this session
  //   - isAuthor: trader wrote the thesis themselves — no secret to keep
  // Anyone outside these three sees the blurred lock screen.
  const showFull = owned || postPurchaseUnlock || isAuthor;
  const isResolved =
    s.outcome != null && String(s.outcome).toLowerCase() !== "pending";
  const alreadyRevealed = !!s.reveal_tx_hash || !!s.reveal_timestamp;
  const isAnchored = !!s.commit_tx_hash;
  const canReveal =
    isAuthor &&
    isConnected &&
    isResolved &&
    !alreadyRevealed &&
    isAnchored &&
    !!s.commit_payload &&
    !!s.salt &&
    isConfidentialEscrowConfigured();
  // Author can re-attempt the on-chain commit when the original tx failed
  // mid-publish (e.g. wallet rejection, gas underestimation). The off-chain
  // commit_hash + stake_amount are already persisted, so this is a pure
  // chain-side retry.
  const canRetryCommit =
    isAuthor &&
    isConnected &&
    !isAnchored &&
    !!s.commit_hash &&
    Number(s.stake_amount ?? 0) > 0 &&
    isConfidentialEscrowConfigured();
  const [retryingCommit, setRetryingCommit] = useState(false);

  const buy = async () => {
    if (!isConnected) {
      toast.error("connect wallet first");
      return;
    }
    setBusy(true);
    try {
      const profile = await getMyProfile();
      if (!profile) throw new Error("no profile");

      toast.loading("locking VMT in escrow...", { id: "buy" });
      const tx = await purchaseSignalVMT(s.id, priceVmt);

      // Record escrow + purchase
      await supabase.from("signal_escrow").insert({
        signal_id: s.id,
        buyer_id: profile.id,
        amount_vmt: priceVmt,
      });
      const { error } = await supabase.from("signal_purchases").insert({
        signal_id: s.id,
        buyer_id: profile.id,
        tx_hash: tx.hash,
      });
      if (error && !error.message.includes("duplicate")) throw error;

      // NOTE: signals.purchases_count is now maintained server-side by
      // the trg_signal_purchases_count_ins trigger (migration
      // 20260502030000). The previous client-side `update purchases_count`
      // call here was a no-op anyway because RLS only allows the author
      // to UPDATE signals — every buyer's increment silently vanished
      // and the count was permanently stuck at 0. The trigger runs as
      // SECURITY DEFINER and increments atomically, so we don't need
      // (and shouldn't run) any update from this side.

      // Decrypt payload client-side using deterministic key
      if (s.encrypted_payload) {
        try {
          const key = decryptionKey(s.id, profile.id);
          const plain = await decryptPayload(s.encrypted_payload, key);
          setDecrypted(plain);
        } catch {
          // fall back to raw
          setDecrypted(s.full_content);
        }
      } else {
        setDecrypted(s.full_content);
      }

      toast.success(`unlocked · escrow ${tx.hash.slice(0, 10)}…`, { id: "buy" });
      setPurchaseTx(tx.hash);
      setPostPurchaseUnlock(true);
      qc.invalidateQueries({ queryKey: ["my-purchases"] });
      qc.invalidateQueries({ queryKey: ["signals"] });
    } catch (e: any) {
      toast.error(e.message || "purchase failed", { id: "buy" });
    } finally {
      setBusy(false);
    }
  };

  const reveal = async () => {
    if (!canReveal) return;
    setRevealing(true);
    try {
      toast.loading("revealing commit on arb-sepolia...", { id: "rev" });
      const tx = await revealSignalConfidential(s.id, s.commit_payload, s.salt);
      await supabase
        .from("signals")
        .update({
          reveal_tx_hash: tx.hash,
          reveal_timestamp: new Date().toISOString(),
        })
        .eq("id", s.id);
      toast.success(`revealed · tx ${tx.hash.slice(0, 10)}…`, { id: "rev" });
      qc.invalidateQueries({ queryKey: ["signals"] });
    } catch (e: any) {
      toast.error(e?.message || "reveal failed", { id: "rev" });
    } finally {
      setRevealing(false);
    }
  };

  const handleDecryptStake = async () => {
    if (!isAuthor || !isConnected) return;
    setDecryptingStake(true);
    try {
      const vmt = await decryptMyStake(s.id);
      setDecryptedStakeVmt(vmt);
      toast.success(`stake decrypted via Nox: ${fmtVmt(vmt)} VMT`);
    } catch (e: any) {
      toast.error(
        e?.message?.includes("ACL") || e?.message?.includes("permission")
          ? "ACL denied — only the original trader can decrypt this stake"
          : e?.message || "stake decryption failed",
      );
    } finally {
      setDecryptingStake(false);
    }
  };

  const retryCommit = async () => {
    if (!canRetryCommit) return;
    setRetryingCommit(true);
    try {
      toast.loading("retrying commit on arb-sepolia...", { id: "retry" });
      const tx = await commitSignalOnchain(
        s.id,
        s.commit_hash,
        Number(s.stake_amount),
      );
      await supabase
        .from("signals")
        .update({
          commit_tx_hash: tx.hash,
          commit_block_number: tx.blockNumber || null,
          onchain_signal_id: tx.onchainSignalId
            ? Number(tx.onchainSignalId)
            : null,
        })
        .eq("id", s.id);
      toast.success(`commit anchored · tx ${tx.hash.slice(0, 10)}…`, { id: "retry" });
      qc.invalidateQueries({ queryKey: ["signals"] });
    } catch (e: any) {
      const raw: string =
        e?.shortMessage ?? e?.details ?? e?.message ?? String(e);
      const msg = raw.toLowerCase();
      const friendly =
        msg.includes("user rejected") || msg.includes("user denied")
          ? "tx rejected in wallet"
          : msg.includes("max fee per gas less than block base fee")
            ? "gas estimate stale — retry once more"
            : raw;
      toast.error(`retry failed: ${friendly}`, { id: "retry" });
    } finally {
      setRetryingCommit(false);
    }
  };

  const discardOrphan = async () => {
    if (!canRetryCommit) return;
    if (
      !confirm(
        "Discard this un-anchored signal? Off-chain attestation and stake_event rows will also be removed.",
      )
    )
      return;
    try {
      await supabase.from("stake_events").delete().eq("signal_id", s.id);
      await supabase.from("signal_attestations").delete().eq("signal_id", s.id);
      await supabase.from("signals").delete().eq("id", s.id);
      toast.success("orphan signal discarded");
      qc.invalidateQueries({ queryKey: ["signals"] });
    } catch (e: any) {
      toast.error(e?.message || "discard failed");
    }
  };

  // Direction stripe — left-edge accent gives a glance-level long/short
  // cue without a heavy chip dominating the card. Long/short/neutral
  // each map to bull / bear / amber.
  const stripeColor =
    s.direction === "LONG"
      ? "border-l-bull/60"
      : s.direction === "SHORT"
        ? "border-l-bear/60"
        : "border-l-amber/60";

  return (
    <div className={`relative bg-surface p-5 border-l-[3px] ${stripeColor}`}>
      {/* ── HEADER ROW 1 ── direction chip + pair + timeframe | status pill */}
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center gap-1 border px-2 py-1 font-mono text-[10px] font-bold uppercase tracking-widest ${
              s.direction === "LONG"
                ? "border-bull/50 bg-bull/10 text-bull"
                : s.direction === "SHORT"
                  ? "border-bear/50 bg-bear/10 text-bear"
                  : "border-amber/50 bg-amber/10 text-amber"
            }`}
          >
            <Icon className="h-3 w-3" />
            {s.direction}
          </span>
          <span className="font-mono text-base font-bold tracking-tight text-foreground">
            {s.pair ?? s.asset}
          </span>
          <span className="border border-border bg-surface-2 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-widest text-muted-foreground">
            {s.timeframe}
          </span>
        </div>
        <StatusPillForCard s={s} />
      </div>

      {/* ── HEADER ROW 2 ── tier badge + handle | score · winrate · verified */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3 font-mono text-[10px] uppercase tracking-widest">
        <div className="flex items-center gap-2">
          <span
            className={`inline-flex items-center gap-1 border px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-widest ${badgeStyle.border} ${badgeStyle.bg} ${badgeStyle.color}`}
          >
            {badge !== "NEW" && <ShieldCheck className="h-2.5 w-2.5" />}
            {badgeStyle.label}
          </span>
          <span className="text-muted-foreground">
            @{s.author?.handle ?? "anon"}
          </span>
        </div>
        <span
          className="flex flex-wrap items-center gap-2 text-muted-foreground"
          title={
            authorScore.source === "exchange"
              ? `score derived from ${authorScore.trades} verified Binance trades · winrate ${(authorScore.winrate * 100).toFixed(1)}%`
              : authorScore.source === "platform"
                ? `score derived from ${authorScore.trades} closed signals on VOID MARKET · winrate ${(authorScore.winrate * 100).toFixed(1)}%`
                : "no track record yet — score unlocks after first verified trade or closed signal"
          }
        >
          {/* Anonymity-preserving header — only score and winrate visible.
              Trade count is intentionally hidden: it leaks how seasoned the
              wallet is, and sample-size reliability is already implied by
              the score (see docs). The "verified" chip collapses CEX vs
              PLATFORM into a single trust mark; provenance stays in the
              tooltip for buyers who care to verify. */}
          {authorScore.source !== "none" ? (
            <>
              <span>
                score{" "}
                <span className="text-foreground">
                  {authorScore.score.toFixed(2)}
                </span>
              </span>
              <span className="opacity-50">·</span>
              <span
                className={
                  authorScore.winrate >= 0.55
                    ? "text-bull"
                    : authorScore.winrate >= 0.4
                      ? "text-amber"
                      : "text-bear"
                }
              >
                wr {(authorScore.winrate * 100).toFixed(1)}%
              </span>
              <span className="border border-neon/40 bg-neon/10 px-1 py-px text-[9px] text-neon">
                <ShieldCheck className="-mt-px mr-0.5 inline h-2 w-2" />
                verified
              </span>
            </>
          ) : (
            <span className="text-muted-foreground/70">no track record</span>
          )}
        </span>
      </div>

      {/* ── TITLE + PREVIEW ── thesis hook + 1–2 sentence summary. The
           preview is intentionally public-readable; full thesis sits
           behind the paywall below. Both title and preview are clamped
           (1 line / 2 lines) so cards with verbose copy don't grow
           taller than cards with terse copy — uniform grid is the rule. */}
      <h3 className="mb-1.5 line-clamp-1 font-mono text-sm font-semibold leading-snug text-foreground">
        {s.title}
      </h3>
      <p className="mb-4 line-clamp-2 font-mono text-xs leading-relaxed text-muted-foreground">
        {s.preview}
      </p>

      {/* ── TRADE LEVELS ── primary numerical data buyers care about most.
           Section label + hairline gives the eye an obvious "this is the
           levels block" cue so the card scans top→bottom in named regions
           instead of as one undifferentiated wall. Targets are bull-green,
           stops bear-red, R:R neon — the colors map to the trade math at
           a glance without reading labels. */}
      {/* Trade levels are gated behind `showFull` so non-buyers can't
           read the actual entry / target / stop / R:R. When locked we
           still render the same 4-cell grid (label preserved) but with
           a muted "•••" placeholder — this keeps card heights uniform
           across owned and non-owned cards, and keeps the section label
           meaningful as a teaser of what's behind the paywall. The big
           Lock panel rendered below ("thesis · levels · timing ·
           invalidation") explains the unlock mechanic so we don't
           duplicate that cue in every cell. */}
      <SectionLabel>trade levels</SectionLabel>
      <div className="mb-4 grid grid-cols-2 gap-px bg-border sm:grid-cols-4">
        {showFull ? (
          <>
            <Stat
              label="entry"
              value={(() => {
                const lo = Number(s.entry_min);
                const hi = Number(s.entry_max);
                const mid = Number(s.entry_price);
                if (
                  lo > 0 &&
                  hi > 0 &&
                  Math.abs(hi - lo) / Math.max(lo, hi) > 0.001
                )
                  return `$${lo.toLocaleString(undefined, { maximumFractionDigits: 2 })} – $${hi.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
                if (mid > 0)
                  return `$${mid.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
                return "—";
              })()}
            />
            <Stat
              label="target"
              value={
                s.target_price
                  ? `$${Number(s.target_price).toLocaleString(undefined, { maximumFractionDigits: 2 })}`
                  : "—"
              }
              accent="bull"
            />
            <Stat
              label="stop"
              value={
                s.stop_loss
                  ? `$${Number(s.stop_loss).toLocaleString(undefined, { maximumFractionDigits: 2 })}`
                  : "—"
              }
              accent="bear"
            />
          </>
        ) : (
          <>
            <Stat label="entry" value={<LockedValue />} />
            <Stat label="target" value={<LockedValue />} />
            <Stat label="stop" value={<LockedValue />} />
          </>
        )}
        {/* R:R stays visible for every visitor — it's a ratio, not a
             price level, so publishing it doesn't reveal the author's
             actual entry/target/stop. Keeping it public lets buyers
             filter/skim by risk-reward even before they commit to a
             purchase, which is the kind of signal-evaluation teaser
             we want the feed to encourage. */}
        <Stat
          label="R:R"
          value={
            s.risk_reward_ratio
              ? Number(s.risk_reward_ratio).toFixed(2)
              : "—"
          }
          accent
        />
      </div>

      {/* ── EXECUTION ── trust primitives + social proof.
           Status is now in the top-right pill (most-prominent state read),
           so this row focuses on:
             1. STAKE         — author's risk capital (encrypted handle for
                                buyers; decrypt button for author)
             2. LIVE MATCH    — exchange-side state proving skin-in-the-game:
                                holding (filled position), casting (resting
                                limit order), no capital, or unverified
             3. BUYERS        — social proof of how many users have already
                                paid for the thesis */}
      <SectionLabel>execution</SectionLabel>
      <div className="mb-4 grid grid-cols-3 gap-px bg-border">
        <Stat
          label={isAuthor ? "stake · your handle" : "stake · encrypted"}
          value={
            isAuthor && decryptedStakeVmt !== null ? (
              <span className="inline-flex items-center gap-1.5 text-bull">
                <Unlock className="h-3 w-3" />
                {fmtVmt(decryptedStakeVmt)} VMT
              </span>
            ) : isAuthor ? (
              <button
                type="button"
                onClick={handleDecryptStake}
                disabled={decryptingStake}
                className="inline-flex items-center gap-1.5 text-amber hover:text-amber/80 disabled:opacity-50"
                title="decrypt your encrypted stake handle via iExec Nox (ACL: trader-only)"
              >
                {decryptingStake ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <KeyRound className="h-3 w-3" />
                )}
                decrypt
              </button>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-amber/80">
                <Lock className="h-3 w-3" />
                euint256
              </span>
            )
          }
          accent={isAuthor && decryptedStakeVmt !== null ? true : false}
        />
        <Stat
          label={
            match?.kind === "position"
              ? "live · holding"
              : match?.kind === "limit"
                ? "live · casting"
                : authorHasExchange
                  ? "live · no capital"
                  : "live · n/a"
          }
          value={
            match?.kind === "position" ? (
              // Filled position within the entry zone ±3%. Show the actual
              // fill price + leverage — strongest trust mark. Source moves
              // to the tooltip to keep the cell value compact.
              <span
                className="inline-flex items-center gap-1 text-bull"
                title={`author filled ${String(match.row.direction).toLowerCase()} ${String(match.row.pair)} @ $${Number(match.row.entry_price).toFixed(2)} on ${String(match.row.source ?? "exchange")} · ${Number(match.row.leverage)}× — proximity check passed`}
              >
                <Check className="h-3 w-3" />$
                {Number(match.row.entry_price).toLocaleString(undefined, { maximumFractionDigits: 2 })}
                <span className="text-muted-foreground/70">
                  · {Number(match.row.leverage)}×
                </span>
              </span>
            ) : match?.kind === "limit" ? (
              // Resting limit order in the entry zone ±3%. Cancelling
              // pre-fill triggers a 25% stake slash and flips the signal
              // to INVALIDATED — see verify-binance invalidation sweep.
              <span
                className="inline-flex items-center gap-1 text-amber"
                title={`author has resting limit ${String(match.row.direction).toLowerCase()} ${String(match.row.pair)} @ $${Number(match.row.order_price).toFixed(2)} on ${String(match.row.source ?? "exchange")} — cancel before fill auto-invalidates the signal and slashes 25% of stake`}
              >
                <Eye className="h-3 w-3" />$
                {Number(match.row.order_price).toLocaleString(undefined, { maximumFractionDigits: 2 })}
              </span>
            ) : authorHasExchange ? (
              <span
                className="inline-flex items-center gap-1 text-bear"
                title="author has at least one exchange verified but no open position and no resting limit order within the signal's entry zone — treat as paper-only until they commit capital"
              >
                <AlertTriangle className="h-3 w-3" />
                no capital
              </span>
            ) : (
              <span
                className="inline-flex items-center gap-1 text-muted-foreground"
                title="author hasn't connected any exchange (binance / hyperliquid / gmx / vertex / synthetix) — live verification unavailable"
              >
                <Minus className="h-3 w-3" />
                unverified
              </span>
            )
          }
          accent={
            match?.kind === "position"
              ? "bull"
              : match?.kind === "limit"
                ? "amber"
                : authorHasExchange
                  ? "bear"
                  : false
          }
        />
        <Stat label="buyers" value={String(s.purchases_count ?? 0)} />
      </div>

      {/* ── TRUST BADGES ── only render if at least one is set, otherwise
           we'd ship an empty row of margin. Slightly bigger horizontal
           padding (px-2) than the verified chip in the author row so
           these stand out as a separate provenance layer. */}
      {(s.attestation_id || s.verified_position || alreadyRevealed) && (
        <div className="mb-4 flex flex-wrap gap-1.5">
          {s.attestation_id && (
            <span className="inline-flex items-center gap-1 border border-neon/40 bg-neon/10 px-2 py-0.5 font-mono text-[9px] uppercase tracking-widest text-neon">
              <ShieldCheck className="h-2.5 w-2.5" /> wallet attested
            </span>
          )}
          {s.verified_position && (
            <span className="inline-flex items-center gap-1 border border-bull/40 bg-bull/10 px-2 py-0.5 font-mono text-[9px] uppercase tracking-widest text-bull">
              <Check className="h-2.5 w-2.5" /> position verified
            </span>
          )}
          {alreadyRevealed && (
            <a
              href={s.reveal_tx_hash ? ARBISCAN_TX(s.reveal_tx_hash) : "#"}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 border border-amber/50 bg-amber/10 px-2 py-0.5 font-mono text-[9px] uppercase tracking-widest text-amber hover:bg-amber/20"
              title="commit revealed on-chain · anyone can recompute keccak256(payload, salt) and verify it matches the original commit_hash"
            >
              <Unlock className="h-2.5 w-2.5" /> commit revealed
              <ExternalLink className="h-2.5 w-2.5" />
            </a>
          )}
        </div>
      )}

      {/* ── DETAILS PANEL ── exactly ONE box renders here in EVERY card,
           with a fixed visual footprint so the list scans as a uniform
           grid. Two states:

           (a) LOCKED   — anyone pre-purchase. Blurred filler line behind
                          a clean overlay listing the section names + the
                          refund guarantee. The buy button in the footer
                          is the unlock CTA.
           (b) UNLOCKED — author / buyer / post-resolution. A compact
                          ribbon with a "read full details" button. Click
                          opens the centered Dialog defined at the bottom
                          of this component, where the actual thesis,
                          trust banner, and AI analysis live.

           Critically, NEITHER inline state expands when content grows —
           the formatted payload, AI analysis, and verification details
           all live in the modal. This keeps every card on /signals the
           same height regardless of thesis length, AI expansion, or
           number of trust badges. */}
      {showFull ? (
        <div className="mb-4 flex items-center justify-between gap-3 border border-neon/40 bg-neon/5 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2 font-mono text-[10px] uppercase tracking-widest text-neon">
            <Unlock className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">
              {isAuthor ? "your thesis · plaintext" : "thesis unlocked"}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setThesisOpen(true)}
            className="inline-flex shrink-0 items-center gap-1.5 border border-neon bg-neon px-3 py-1.5 font-mono text-[11px] font-semibold uppercase tracking-widest text-background transition-colors hover:bg-neon/80"
            title="open the full thesis, trust banner and AI analysis in a centered dialog"
          >
            <Eye className="h-3 w-3" />
            read details
          </button>
        </div>
      ) : (
        // Locked preview — single short blurred line behind a clean overlay.
        // The overlay carries the actual information (Lock icon, section
        // list, refund guarantee). Same outer dimensions as the unlocked
        // CTA above so the two states swap in/out cleanly.
        <div className="relative mb-4 overflow-hidden border border-border bg-surface-2">
          <div className="select-none p-4 blur-[3px]">
            <div className="mb-1 font-mono text-[9px] uppercase tracking-widest text-neon">
              ▓▓▓▓▓▓
            </div>
            <p className="font-mono text-xs leading-relaxed text-muted-foreground">
              ████ ████████ ███ ████████ ███ ██████ ██████ ███ ███████ ██████.
            </p>
          </div>
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-background/85 px-4 text-center">
            <Lock className="h-5 w-5 text-neon" />
            <div className="font-mono text-[10px] font-semibold uppercase tracking-[0.2em] text-foreground">
              thesis · levels · timing · invalidation
            </div>
            <div className="font-mono text-[9px] uppercase tracking-widest text-muted-foreground/70">
              unlocks on purchase · 80–100% refund on LOSS / INVALIDATED
            </div>
          </div>
        </div>
      )}

      {/* ── FOOTER ── strict left/right split:
           LEFT  → on-chain provenance (commit tx hash, optional purchase tx)
           RIGHT → action buttons (retry/discard for orphan, reveal post-resolution,
                   then the CTA chain: your-signal / owned / resolving / buy)
           Buyers count + outcome are intentionally NOT here — they're already
           rendered in the execution grid (buyers) and top-right pill
           (outcome), so duplicating them here would just add noise. */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
          {s.commit_tx_hash ? (
            <a
              href={ARBISCAN_TX(s.commit_tx_hash)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 hover:text-neon"
              title="commit tx on arbiscan"
            >
              commit: {String(s.commit_tx_hash).slice(0, 10)}…
              {s.onchain_signal_id != null && (
                <span className="opacity-70">· #{String(s.onchain_signal_id)}</span>
              )}
              <ExternalLink className="h-2.5 w-2.5" />
            </a>
          ) : s.commit_hash ? (
            <span
              className="inline-flex items-center gap-1 text-bear/80"
              title="off-chain hash only — on-chain commit failed or is still in progress"
            >
              <AlertTriangle className="h-2.5 w-2.5" />
              not anchored on-chain
            </span>
          ) : null}
          {purchaseTx && (
            <a
              href={ARBISCAN_TX(purchaseTx)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-neon hover:underline"
              title="purchase tx on arbiscan"
            >
              tx: {purchaseTx.slice(0, 10)}…
              <ExternalLink className="h-2.5 w-2.5" />
            </a>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* Author-only: retry the on-chain commit when the original
              publish flow inserted the off-chain rows but the chain leg
              failed (wallet rejection, gas race, RPC hiccup). Sits
              first so it's the most prominent recovery action. */}
          {canRetryCommit && (
            <>
              <button
                disabled={retryingCommit}
                onClick={retryCommit}
                className="inline-flex items-center gap-1.5 border border-bear bg-bear/10 px-3 py-1.5 font-mono text-[11px] font-semibold uppercase tracking-widest text-bear hover:bg-bear hover:text-background disabled:opacity-50"
                title="re-anchor this signal's commit on Arbitrum Sepolia"
              >
                {retryingCommit ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <RotateCw className="h-3 w-3" />
                )}
                retry commit
              </button>
              <button
                disabled={retryingCommit}
                onClick={discardOrphan}
                className="inline-flex items-center gap-1.5 border border-border bg-surface-2 px-2.5 py-1.5 font-mono text-[11px] uppercase tracking-widest text-muted-foreground hover:border-bear hover:text-bear disabled:opacity-50"
                title="permanently delete this un-anchored signal"
              >
                <Trash2 className="h-3 w-3" />
                discard
              </button>
            </>
          )}
          {/* Author-only: reveal commit after the oracle has resolved the
              outcome. Reveal makes payload + salt public so anyone can
              re-derive the commit hash and verify the trade was committed
              before the outcome was known. */}
          {canReveal && (
            <button
              disabled={revealing}
              onClick={reveal}
              className="inline-flex items-center gap-1.5 border border-amber bg-amber/10 px-3 py-1.5 font-mono text-[11px] font-semibold uppercase tracking-widest text-amber hover:bg-amber hover:text-background disabled:opacity-50"
              title="reveal payload + salt on-chain · proves commit was set before outcome"
            >
              {revealing ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Eye className="h-3 w-3" />
              )}
              reveal commit
            </button>
          )}
          {/* Author-only: hint when reveal isn't unlocked yet (outcome still
              pending). Helps the trader understand the gating. */}
          {isAuthor && !alreadyRevealed && !isResolved && (
            <span
              className="inline-flex items-center gap-1.5 border border-border bg-surface-2 px-3 py-1.5 font-mono text-[11px] uppercase tracking-widest text-muted-foreground"
              title="reveal unlocks once the oracle resolves win/loss/expired"
            >
              <Lock className="h-3 w-3" /> reveal · post-resolution
            </span>
          )}
          {/* CTA precedence — checked in trust-order:
              1. isAuthor          → "your signal" pin (you wrote it, can't buy from yourself)
              2. owned/just-bought → "owned" check pill (purchase confirmed)
              3. myProfileId null  → skeleton (profile still resolving — avoids flashing
                                     a buy button to the author for a frame)
              4. default           → buy button with VMT price
              The previous order put owned/showFull FIRST, so an author whose
              showFull flipped true (e.g. they revealed) saw "owned" instead of
              "your signal" — confusing self-attribution. */}
          {isAuthor ? (
            <span className="inline-flex items-center gap-1.5 border border-amber/40 bg-amber/5 px-3 py-1.5 font-mono text-[11px] uppercase tracking-widest text-amber/80">
              <ShieldCheck className="h-3 w-3" /> your signal
            </span>
          ) : owned || postPurchaseUnlock ? (
            <span className="inline-flex items-center gap-1.5 border border-neon/50 bg-neon/10 px-3 py-1.5 font-mono text-[11px] uppercase tracking-widest text-neon">
              <Check className="h-3 w-3" /> owned
            </span>
          ) : myProfileId === null ? (
            // Profile query in flight — render a placeholder instead of
            // the buy button. Eliminates the brief flash where an author
            // sees "buy · X VMT" on their own signal before isAuthor
            // resolves true.
            <span className="inline-flex items-center gap-1.5 border border-border bg-surface-2 px-3 py-1.5 font-mono text-[11px] uppercase tracking-widest text-muted-foreground">
              <Loader2 className="h-3 w-3 animate-spin" /> resolving…
            </span>
          ) : (
            <button
              disabled={busy}
              onClick={buy}
              className="inline-flex items-center gap-2 border border-neon bg-neon px-4 py-1.5 font-mono text-[11px] font-semibold uppercase tracking-widest text-primary-foreground transition hover:bg-transparent hover:text-neon disabled:opacity-50"
              title={`pay ${fmtVmt(priceVmt)} VMT to escrow and unlock the full thesis. Refunded 80–100% if the signal LOSSes or is INVALIDATED.`}
            >
              {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Lock className="h-3 w-3" />}
              buy · {fmtVmt(priceVmt)} VMT
            </button>
          )}
        </div>
      </div>

      {/* ── THESIS DETAILS DIALOG ──
           All the heavy content that used to bloat the inline card lives
           here: full formatted thesis, post-purchase trust banner,
           verification breadcrumbs, and the AI analysis tool.

           Mounts only when showFull (so non-buyers can't even render the
           DOM) and only opens on explicit click — no auto-pop on
           purchase, the buyer sees a "thesis unlocked" toast and clicks
           "read details" when ready. */}
      {showFull && (
        <Dialog open={thesisOpen} onOpenChange={setThesisOpen}>
          <DialogContent className="max-h-[85vh] w-[92vw] max-w-2xl overflow-y-auto border-neon/40 bg-surface p-0 sm:rounded-none">
            {/* Header — pair + direction chip + timeframe, mirrors the
                signal-card header so the buyer's mental model carries
                across. The full title + preview sits in the description
                so screen readers announce them as the dialog summary. */}
            <DialogHeader className="border-b border-border bg-surface-2 px-5 py-4">
              <DialogTitle className="flex items-center gap-2 font-mono text-sm uppercase tracking-widest">
                <span
                  className={`inline-flex items-center gap-1 border px-2 py-0.5 text-[10px] ${
                    s.direction === "LONG"
                      ? "border-bull/50 bg-bull/10 text-bull"
                      : s.direction === "SHORT"
                        ? "border-bear/50 bg-bear/10 text-bear"
                        : "border-amber/50 bg-amber/10 text-amber"
                  }`}
                >
                  <Icon className="h-3 w-3" />
                  {s.direction}
                </span>
                <span className="text-foreground">{s.pair ?? s.asset}</span>
                <span className="border border-border bg-surface px-1.5 py-0.5 text-[9px] text-muted-foreground">
                  {s.timeframe}
                </span>
              </DialogTitle>
              <DialogDescription className="pt-1 font-mono text-xs leading-relaxed text-foreground">
                {s.title}
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-5 px-5 py-5">
              {/* Trust banner — strongest provenance signal, surfaced
                  first inside the dialog so a buyer who just unlocked
                  immediately sees "this isn't paper — author has skin
                  in the game right now" before reading the thesis. */}
              {match?.kind === "position" && (
                <div className="flex items-start gap-2 border border-bull/40 bg-bull/5 px-3 py-2">
                  <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-bull" />
                  <div className="font-mono text-[11px] leading-relaxed text-bull">
                    <span className="font-semibold uppercase tracking-widest">
                      author holding
                    </span>
                    <span className="text-bull/80">
                      {" "}
                      · {String(match.row.direction).toLowerCase()} @ $
                      {Number(match.row.entry_price).toLocaleString(undefined, {
                        maximumFractionDigits: 2,
                      })}{" "}
                      · {Number(match.row.leverage)}× ·{" "}
                      {String(match.row.source ?? "exchange")}
                    </span>
                  </div>
                </div>
              )}
              {match?.kind === "limit" && (
                <div className="flex items-start gap-2 border border-amber/40 bg-amber/5 px-3 py-2">
                  <Eye className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber" />
                  <div className="font-mono text-[11px] leading-relaxed text-amber">
                    <span className="font-semibold uppercase tracking-widest">
                      author casting
                    </span>
                    <span className="text-amber/80">
                      {" "}
                      · resting limit{" "}
                      {String(match.row.direction).toLowerCase()} @ $
                      {Number(match.row.order_price).toLocaleString(undefined, {
                        maximumFractionDigits: 2,
                      })}{" "}
                      on {String(match.row.source ?? "exchange")} · cancelling
                      pre-fill auto-invalidates
                    </span>
                  </div>
                </div>
              )}

              {/* Full thesis. formatPayload styles ALL-CAPS section headers
                  as h-labels and flows the rest as paragraphs. Same source
                  as before — just rendered in the dialog instead of
                  inline. */}
              <div>
                <SectionLabel>thesis</SectionLabel>
                <div className="space-y-1">
                  {formatPayload(decrypted ?? s.full_content ?? "")}
                </div>
              </div>

              {/* AI analysis (ChainGPT). Public-preview only — never sees
                  the encrypted payload, so it's safe to render inside
                  the unlocked dialog or anywhere else. Lives here because
                  its expanded result panel is tall enough to break the
                  uniform card grid if rendered inline. */}
              <div>
                <SectionLabel>ai analysis</SectionLabel>
                <AISignalAnalysis
                  input={{
                    signalId: s.id,
                    preview: s.preview ?? "",
                    pair: s.pair ?? s.asset,
                    direction: s.direction,
                    entry:
                      Number(s.entry_price ?? s.entry_min ?? 0) || undefined,
                    target: Number(s.target_price ?? 0) || undefined,
                    stop: Number(s.stop_loss ?? 0) || undefined,
                    timeframe: s.timeframe,
                    confidence: Number(s.confidence ?? 0) || undefined,
                  }}
                />
              </div>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

/**
 * Render a decrypted thesis payload with light typographic hierarchy.
 *
 * The publish modal accepts free-form text but most authors structure
 * their thesis with ALL-CAPS section headers (THESIS, LEVELS, TIMING,
 * INVALIDATION, POSITION SIZING, EXECUTION NOTES, RISK DISCLOSURE).
 * Without any formatting these collapse into a wall of monospace text
 * that buyers struggle to skim — exactly the "jelek" UX the user
 * complained about.
 *
 * Heuristic: a line counts as a header when it's 4–50 chars long, all
 * caps (letters / digits / spaces / parens / hyphens), and contains at
 * least one letter. This catches every header in the wild without false
 * positives on bare ticker symbols ("ETH" / "BTC" are 3 chars and skip
 * the >=4 gate).
 *
 * Anything else flows into a paragraph block, preserving the original
 * line breaks via whitespace-pre-wrap so bulleted lists stay aligned.
 */
function formatPayload(text: string): React.ReactNode[] {
  if (!text) return [];
  const isHeader = (s: string): boolean => {
    if (s.length < 4 || s.length > 50) return false;
    if (!/^[A-Z0-9 ()/\-+]+$/.test(s)) return false;
    if (!/[A-Z]/.test(s)) return false;
    return true;
  };
  const nodes: React.ReactNode[] = [];
  const lines = text.split("\n");
  let buffer: string[] = [];
  let blockKey = 0;
  const flushParagraph = () => {
    // Drop trailing blank lines so headers don't carry orphaned whitespace.
    while (buffer.length && buffer[buffer.length - 1].trim() === "") buffer.pop();
    while (buffer.length && buffer[0].trim() === "") buffer.shift();
    if (buffer.length === 0) return;
    nodes.push(
      <p
        key={`p-${blockKey++}`}
        className="font-mono text-xs leading-relaxed text-foreground whitespace-pre-wrap"
      >
        {buffer.join("\n")}
      </p>,
    );
    buffer = [];
  };
  for (const line of lines) {
    if (isHeader(line.trim())) {
      flushParagraph();
      nodes.push(
        <div
          key={`h-${blockKey++}`}
          className="mt-3 mb-1 font-mono text-[10px] font-semibold uppercase tracking-widest text-neon first:mt-0"
        >
          {line.trim()}
        </div>,
      );
    } else {
      buffer.push(line);
    }
  }
  flushParagraph();
  return nodes;
}

/**
 * Generic stat cell — two-line layout (label · value) used across both
 * the signal cards and the publish modal validation panel.
 *
 * Typography is intentionally tight: a 9px ALL-CAPS label with wide
 * tracking sits above a 13px semibold value. The wider tracking on the
 * label gives the eye an obvious "this is a label" cue without needing
 * a heavier border or bg color.
 *
 * Accent values:
 *   true / "neon"   → neon green (R:R, validation)
 *   "bull"          → bull green (target, position match)
 *   "bear"          → bear red   (stop, no-capital, loss)
 *   "amber"         → amber      (limit-order match, decrypt button)
 *   default         → foreground (entry, neutral data)
 */
/**
 * Placeholder rendered inside the trade-levels grid cells for non-buyers.
 * Three dots in a muted tone keep the cell visually present (so every
 * card on the page shares the same height — see the uniform-grid rule
 * in the SignalRow comments) while making it unmistakable that the
 * number is deliberately hidden pending purchase. Not an icon because
 * the adjacent Locked Details panel already has the lock icon cue.
 */
function LockedValue() {
  return (
    <span className="inline-flex items-center gap-1 text-muted-foreground/50">
      <Lock className="h-3 w-3" />
      <span className="tracking-[0.3em]">•••</span>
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
  accent?: boolean | string;
}) {
  const cls =
    accent === true
      ? "text-neon"
      : accent === "bear"
        ? "text-bear"
        : accent === "bull"
          ? "text-bull"
          : accent === "amber"
            ? "text-amber"
            : accent
              ? "text-neon"
              : "text-foreground";
  return (
    <div className="bg-background px-3 py-2.5">
      <div className="font-mono text-[9px] uppercase tracking-[0.18em] text-muted-foreground/80">
        {label}
      </div>
      <div className={`mt-1 font-mono text-[13px] font-semibold leading-tight ${cls}`}>
        {value}
      </div>
    </div>
  );
}

function PublishModal({
  onClose,
  onPublished,
  demoMode,
}: {
  onClose: () => void;
  onPublished: () => void;
  demoMode?: boolean;
}) {
  const { isConnected } = useAccount();
  const defaults = demoMode ? DEMO_SIGNAL_DEFAULTS : null;
  const [form, setForm] = useState({
    pair: defaults?.pair ?? "ETH",
    direction: (defaults?.direction ?? "LONG") as "LONG" | "SHORT",
    title: defaults?.title ?? "",
    preview: defaults?.preview ?? "",
    full_content: defaults?.full_content ?? "",
    entry_min: defaults?.entry_min ?? "",
    entry_max: defaults?.entry_max ?? "",
    target_price: defaults?.target_price ?? "",
    stop_loss: defaults?.stop_loss ?? "",
    confidence: defaults?.confidence ?? 70,
    price_vmt: defaults?.price_vmt ?? 50,
    timeframe: defaults?.timeframe ?? "24H",
  });

  const draft = {
    pair: form.pair,
    direction: form.direction,
    entry_min: Number(form.entry_min) || 0,
    entry_max: Number(form.entry_max) || Number(form.entry_min) || 0,
    target: Number(form.target_price) || 0,
    stop: Number(form.stop_loss) || 0,
    confidence: form.confidence,
    timeframe: form.timeframe,
  };
  const validation = validateSignal(draft);
  const requiredStake = stakeRequired(form.confidence);
  const rrComputed = validation.rr;

  // Author live-position pre-check. Buyers trust signals more when the
  // trader is currently exposed to the same call they're posting. We
  // batch-fetch the trader's open positions across ALL connected sources
  // (binance, hyperliquid, gmx, vertex, synthetix) and look for one that
  // matches the form's pair + direction. The result drives an advisory
  // panel in the modal — it does NOT block publish, since paper signals
  // are still valid (just less trusted).
  const { data: myProfileForCheck } = useQuery({
    queryKey: ["my-profile-id-publish"],
    queryFn: () => getMyProfile(),
    staleTime: 60_000,
  });
  // Force a fresh Binance resync the instant the modal opens so the
  // prefill panel reflects the trader's ACTUAL current state — not
  // whatever was last written to `trader_positions` (could be stale by
  // up to ~5s even with the background driver running). Also keeps the
  // driver alive while the modal is mounted regardless of route.
  const {
    syncing: prefillSyncing,
    hasActiveBinance,
    lastResyncAt: prefillLastResyncAt,
    trigger: triggerResync,
  } = useBinanceResync(myProfileForCheck?.id ?? null, { enabled: !demoMode });
  const { data: myOpenPositions } = useQuery({
    queryKey: ["my-open-positions", myProfileForCheck?.id],
    enabled: !!myProfileForCheck?.id,
    queryFn: async () => {
      const { data } = await supabase
        .from("trader_positions")
        .select(
          // `size` must be selected — the prefill filter below rejects rows
          // with size<=0 to drop stale zero-size entries. Without it, every
          // filled position (e.g. an actual BTC long) gets silently dropped
          // and the panel only surfaces limit orders.
          "id, trader_id, pair, direction, size, leverage, source, is_open, entry_price, order_type, order_price, order_ref",
        )
        .eq("trader_id", myProfileForCheck!.id)
        .eq("is_open", true);
      return data ?? [];
    },
    refetchInterval: 5_000,
  });
  // Feed the form's entry zone into the matcher so the proximity check
  // (±3% around entry_min/entry_max) applies here too. Without it, a
  // publisher with an unrelated open position on the same pair+direction
  // would see a green "match" panel that has nothing to do with the
  // signal they're about to publish.
  const ownMatch = myOpenPositions
    ? findAuthorMatch(myOpenPositions as any[], {
        author_id: myProfileForCheck?.id,
        pair: form.pair,
        direction: form.direction,
        entry_min: Number(form.entry_min) || 0,
        entry_max: Number(form.entry_max) || Number(form.entry_min) || 0,
      })
    : null;
  const hasAnyExchangeConnected = (myOpenPositions ?? []).length > 0 ||
    Boolean(myProfileForCheck && (myProfileForCheck as any).verification_tier &&
      (myProfileForCheck as any).verification_tier !== "WALLET_ONLY");

  // Candidates the trader can prefill from. We collapse "noise" rows
  // (stale zero-size entries, non-USDT-perp pairs we can't normalise)
  // and sort so an already-filled position outranks a resting limit order,
  // which outranks anything else — buyers prefer stronger commitment signals.
  const prefillCandidates = (myOpenPositions ?? [])
    .filter((p: any) => {
      const pair = String(p.pair ?? "");
      if (!pair) return false;
      if (p.order_type === "limit") {
        return Number(p.order_price ?? 0) > 0;
      }
      return Number(p.entry_price ?? 0) > 0 && Number(p.size ?? 0) > 0;
    })
    .sort((a: any, b: any) => {
      const aRank = a.order_type === "limit" ? 1 : 0;
      const bRank = b.order_type === "limit" ? 1 : 0;
      return aRank - bRank;
    });

  /**
   * Apply a live position / open limit order to the form.
   *
   * For a FILLED position: entry zone centered on the actual fill price
   * (±0.5%). Tight because we know the trade is live at that exact price —
   * anything wider would make the signal "match" entries the author never
   * actually took.
   *
   * For a RESTING limit order: entry zone centered on the limit price
   * (±0.5% above for LONG, ±0.5% below for SHORT). Just enough slippage to
   * cover the taker print when the order fills.
   *
   * Leaves target/stop/title/preview untouched so the trader writes the
   * thesis. author_order_ref binding happens automatically in publish()
   * via findAuthorMatch once these values are in the form.
   */
  function applyPrefill(row: any) {
    const rawPair = String(row.pair ?? "").toUpperCase();
    // Normalise "ETHUSDT" / "ETH-USDC" etc → "ETH"
    const base = (rawPair.match(/^[A-Z0-9]+/)?.[0] ?? rawPair)
      .replace(/(USDT|USDC|USD|BUSD|DAI)$/, "") || rawPair;
    const direction = String(row.direction ?? "LONG").toUpperCase() as "LONG" | "SHORT";
    const isLimit = row.order_type === "limit";
    const anchor = isLimit ? Number(row.order_price) : Number(row.entry_price);
    if (!anchor || anchor <= 0) return;

    // 0.5% band around the anchor. toFixed keeps the cents-digit the user
    // sees in the inputs clean instead of a 10-digit float.
    const lo = (anchor * 0.995).toFixed(2);
    const hi = (anchor * 1.005).toFixed(2);

    setForm((f) => ({
      ...f,
      pair: base,
      direction,
      entry_min: lo,
      entry_max: hi,
    }));
    toast.success(
      `prefilled from ${isLimit ? "open limit order" : "live position"} — ${direction} ${base} @ $${Number(anchor).toLocaleString(undefined, { maximumFractionDigits: 2 })}`,
    );
  }

  const publish = useMutation({
    mutationFn: async () => {
      if (!isConnected) throw new Error("connect wallet");
      if (!validation.ok) throw new Error(validation.errors[0]);
      const profile = await getMyProfile();
      if (!profile) throw new Error("no profile");
      if (!form.title || !form.preview || !form.full_content) throw new Error("fill required fields");

      // Anti-spam check
      const { count } = await supabase
        .from("signals")
        .select("*", { count: "exact", head: true })
        .eq("author_id", profile.id)
        .in("status", ["pending", "active"]);
      // Tier-weighted slot cap — see src/lib/risk.ts maxActiveSignals for
      // the full ladder. ELITE+ returns Infinity (no cap) so this check
      // short-circuits for proven authors. The comparison `count >= cap`
      // with cap=Infinity is always false, so no special-casing needed —
      // the guard below just never fires for ELITE/LEGEND.
      const limit = maxActiveSignals(profile.badge);
      if ((count ?? 0) >= limit) {
        const shown = Number.isFinite(limit) ? String(limit) : "∞";
        throw new Error(
          `max ${shown} active signals for ${profile.badge ?? "NEW"} tier`,
        );
      }

      // Contract-aligned commit: keccak256(abi.encodePacked(payload, salt))
      // where `payload` is the ABI-encoded trade params and `salt` is 32
      // random bytes. The legacy SHA-256-over-string commit could never
      // satisfy `revealSignal()` in the Solidity contract.
      const ts = Math.floor(Date.now() / 1000);
      const { payload, salt, commitHash: hash } = buildSignalCommit({
        pair: form.pair,
        direction: form.direction,
        entryMin: draft.entry_min,
        entryMax: draft.entry_max,
        target: draft.target,
        stop: draft.stop,
        timestampSec: ts,
      });

      const expiry = expiryFromTimeframe(form.timeframe).toISOString();

      // STEP 1 — wallet attestation (EIP-712). Must sign BEFORE we touch the DB
      // or the chain. The signature pins this exact trade to this exact wallet.
      toast.loading("waiting for wallet attestation...", { id: "pub" });
      const commitMsg = buildCommitMessage({
        pair: form.pair,
        direction: form.direction,
        entry_min: draft.entry_min,
        entry_max: draft.entry_max,
        target: draft.target,
        stop: draft.stop,
      });
      const attestation = await signSignalCommit(commitMsg);

      // STEP 2 — insert the signal
      const { data, error } = await supabase
        .from("signals")
        .insert({
          author_id: profile.id,
          pair: form.pair.toUpperCase(),
          asset: form.pair.toUpperCase(),
          direction: form.direction,
          title: form.title,
          preview: form.preview,
          full_content: form.full_content,
          entry_min: draft.entry_min,
          entry_max: draft.entry_max,
          entry_price: draft.entry_min,
          target_price: draft.target,
          stop_loss: draft.stop,
          confidence: form.confidence,
          price_vmt: form.price_vmt,
          price_nox: form.price_vmt,
          timeframe: form.timeframe,
          status: "pending",
          // Defense-in-depth. The migration 20260502020000 drops the legacy
          // DEFAULT 'PENDING' on signals.outcome, which was violating the
          // new signals_outcome_check constraint (allowed set is NULL |
          // win | loss | expired | invalidated). If that migration hasn't
          // been applied yet on a target env, explicitly setting null
          // here bypasses the stale default and keeps publish working.
          // Once every env has the migration this line becomes a no-op.
          outcome: null,
          stake_amount: requiredStake,
          commit_hash: hash,
          commit_payload: payload,
          salt,
          verified: true,
          risk_reward_ratio: rrComputed,
          expiry_at: expiry,
          // Bind the backing limit-order ref if the author has a resting
          // order in the entry zone. The verify-binance resync sweep will
          // use this to auto-invalidate the signal if the order is cancelled
          // before it fills (25% stake slash, outcome='invalidated').
          // For 'position' matches there's nothing to bind — the position
          // is already filled, no cancellation risk. For 'unverified' /
          // 'no capital' we simply store null.
          author_order_ref:
            ownMatch?.kind === "limit" ? String(ownMatch.row.order_ref ?? "") || null : null,
        })
        .select()
        .single();
      if (error) throw error;

      // STEP 3 — persist attestation row, linked to signal
      const { data: attRow, error: attErr } = await supabase
        .from("signal_attestations")
        .insert({
          signal_id: data.id,
          trader_id: profile.id,
          signer_wallet: attestation.signer.toLowerCase(),
          typed_data_hash: attestation.typedDataHash,
          signature: attestation.signature,
          domain: serializeDomain(attestation.domain),
          message: serializeMessage(attestation.message),
          pair: commitMsg.pair,
          direction: commitMsg.direction,
          entry_min: draft.entry_min,
          entry_max: draft.entry_max,
          nonce: attestation.nonce,
          deadline: new Date(attestation.deadline * 1000).toISOString(),
          // position_verified stays false until CEX/DEX sync confirms it (Phase 3/4)
          position_verified: false,
        })
        .select()
        .single();
      if (attErr) throw attErr;

      // Link attestation back to signal
      await supabase
        .from("signals")
        .update({ attestation_id: attRow.id, position_source: "attestation" })
        .eq("id", data.id);

      // Encrypt payload with placeholder server-key (per-buyer key derived at purchase)
      const cipher = await encryptPayload(form.full_content, `vm::pub::${data.id}`);
      await supabase.from("signals").update({ encrypted_payload: cipher }).eq("id", data.id);

      // Record stake event
      await supabase.from("stake_events").insert({
        signal_id: data.id,
        trader_id: profile.id,
        type: "stake",
        amount_vmt: requiredStake,
        reason: `publish stake @ confidence ${form.confidence}%`,
      });

      // STEP 4 — anchor the commit on-chain. If this fails (wallet rejection,
      // gas underestimation, RPC hiccup, ...) we MUST roll back the
      // off-chain rows we created above; otherwise the signal lingers in
      // Supabase with no on-chain proof and the buyer side starts trusting
      // an un-anchored commit. The rollback covers signals row + the
      // attestation row + the stake_event row inserted earlier.
      toast.loading("anchoring commit on arb-sepolia...", { id: "pub" });
      let tx: Awaited<ReturnType<typeof commitSignalOnchain>>;
      try {
        tx = await commitSignalOnchain(data.id, hash, requiredStake);
      } catch (chainErr: any) {
        await supabase.from("stake_events").delete().eq("signal_id", data.id);
        await supabase
          .from("signal_attestations")
          .delete()
          .eq("signal_id", data.id);
        await supabase.from("signals").delete().eq("id", data.id);

        const raw: string =
          chainErr?.shortMessage ?? chainErr?.details ?? chainErr?.message ?? String(chainErr);
        const msg = raw.toLowerCase();
        const friendly =
          msg.includes("user rejected") || msg.includes("user denied")
            ? "tx rejected in wallet — nothing was published"
            : msg.includes("max fee per gas less than block base fee")
              ? "gas estimate stale — please retry (network base fee just spiked)"
              : msg.includes("insufficient funds")
                ? "wallet has insufficient ETH for gas on Arbitrum Sepolia"
                : `commit failed: ${raw}`;
        throw new Error(friendly);
      }
      toast.success(
        `committed · tx ${tx.hash.slice(0, 10)}…${tx.onchainSignalId ? ` · id #${tx.onchainSignalId}` : ""}`,
        { id: "pub" },
      );

      // Persist on-chain commit metadata
      await supabase
        .from("signals")
        .update({
          commit_tx_hash: tx.hash,
          commit_block_number: tx.blockNumber || null,
          onchain_signal_id: tx.onchainSignalId ? Number(tx.onchainSignalId) : null,
        })
        .eq("id", data.id);

      await supabase
        .from("profiles")
        .update({
          signals_published: (profile.signals_published ?? 0) + 1,
          total_staked_vmt: (profile.total_staked_vmt ?? 0) + requiredStake,
          is_provider: true,
          wallet_address: attestation.signer.toLowerCase(),
        })
        .eq("id", profile.id);
    },
    onSuccess: onPublished,
    onError: (e: any) => toast.error(e.message || "publish failed"),
  });

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-background/80 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="terminal-frame neon-glow w-[min(640px,100%)] my-10"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-border p-5">
          <div>
            <div className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
              new_broadcast
            </div>
            <div className="neon-text font-mono text-base">PUBLISH SIGNAL · STAKE-BACKED</div>
          </div>
          <button onClick={onClose} className="text-muted-foreground hover:text-foreground">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          {/* Prefill from live capital.
              The shared useBinanceResync hook (mounted above) fires an
              immediate fetch on modal open and keeps `trader_positions`
              within 5s of Binance ground truth — so open positions AND
              resting limit orders all surface here. Clicking a
              card auto-populates pair / direction / entry zone; target /
              stop / thesis are the trader's job, and author_order_ref is
              auto-bound on publish via findAuthorMatch.

              We always render the panel when a Binance verification
              exists, even if there are zero candidates right now — so
              the trader can see the sync is alive and wait for a fresh
              fill/order to appear in real time without refreshing. */}
          {(hasActiveBinance || prefillCandidates.length > 0) && (
            <div className="border border-neon/30 bg-neon/5 p-3">
              <div className="mb-2 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-widest text-neon">
                  <Check className="h-3 w-3" />
                  // prefill from live capital
                </div>
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 font-mono text-[9px] uppercase tracking-widest text-muted-foreground">
                    {prefillSyncing ? (
                      <>
                        <Loader2 className="h-2.5 w-2.5 animate-spin" />
                        syncing binance
                      </>
                    ) : (
                      <>
                        <span className="relative flex h-1.5 w-1.5">
                          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-neon opacity-75" />
                          <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-neon" />
                        </span>
                        {prefillCandidates.length} open ·{" "}
                        {/* Surface the freshness of the snapshot explicitly.
                            Traders who just closed a position on Binance
                            expect it to vanish from this list within ~5s —
                            this counter tells them whether the row they're
                            looking at is <1s fresh or 4s old (i.e. could
                            include a trade they already closed, catching up
                            on the next tick). */}
                        {prefillLastResyncAt
                          ? `fresh ${Math.max(
                              0,
                              Math.floor((Date.now() - prefillLastResyncAt) / 1000),
                            )}s ago`
                          : "auto-resync 5s"}
                      </>
                    )}
                  </span>
                  {/* Manual resync button. Useful when the auto-interval
                      hasn't picked up a just-opened Binance position yet,
                      or when the trader just toggled permissions on their
                      API key and wants to force the edge function to
                      re-read. Disabled while a sync is already in flight
                      (the global lock would swallow parallel calls anyway
                      — the disabled state is just to avoid confusing the
                      user with a noop click). */}
                  <button
                    type="button"
                    onClick={() => triggerResync()}
                    disabled={prefillSyncing}
                    className="inline-flex items-center gap-1 border border-border bg-surface-2 px-2 py-0.5 font-mono text-[9px] uppercase tracking-widest text-muted-foreground hover:border-neon hover:text-neon disabled:opacity-50"
                    title="force re-read from binance now"
                  >
                    <RotateCw
                      className={`h-2.5 w-2.5 ${prefillSyncing ? "animate-spin" : ""}`}
                    />
                    refresh
                  </button>
                </div>
              </div>
              {prefillCandidates.length === 0 && (
                <p className="font-mono text-[10px] leading-relaxed text-muted-foreground">
                  no open positions or resting limit orders right now. open a
                  trade on binance or place a limit order — it'll appear here
                  within 5s, no refresh needed.
                </p>
              )}
              {/* Grid is disabled + dimmed while a resync is in flight.
                  Rationale: the rows reflect the PREVIOUS snapshot and may
                  include a position the trader just closed on Binance.
                  Letting them click a stale card would prefill the form
                  with a trade they no longer hold, which is exactly the
                  prefill-accuracy bug this panel exists to prevent. Once
                  the sync completes (~500ms–2s later) the grid un-dims. */}
              <div
                className={`grid gap-2 transition-opacity sm:grid-cols-2 ${
                  prefillSyncing ? "pointer-events-none opacity-40" : ""
                }`}
                aria-busy={prefillSyncing}
              >
                {prefillCandidates.map((p: any) => {
                  const isLimit = p.order_type === "limit";
                  const anchor = isLimit
                    ? Number(p.order_price)
                    : Number(p.entry_price);
                  const rawPair = String(p.pair ?? "").toUpperCase();
                  const base =
                    (rawPair.match(/^[A-Z0-9]+/)?.[0] ?? rawPair).replace(
                      /(USDT|USDC|USD|BUSD|DAI)$/,
                      "",
                    ) || rawPair;
                  const dir = String(p.direction).toUpperCase();
                  return (
                    <button
                      key={p.id ?? `${p.source}-${p.pair}-${p.direction}-${p.order_type ?? "position"}-${anchor}`}
                      type="button"
                      onClick={() => applyPrefill(p)}
                      disabled={prefillSyncing}
                      className={`group flex items-center justify-between gap-3 border bg-background px-3 py-2 text-left transition-colors disabled:cursor-wait ${
                        isLimit
                          ? "border-amber/30 hover:border-amber"
                          : "border-bull/30 hover:border-bull"
                      }`}
                    >
                      <div className="min-w-0">
                        <div
                          className={`flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-widest ${
                            isLimit ? "text-amber" : "text-bull"
                          }`}
                        >
                          {isLimit ? (
                            <Eye className="h-2.5 w-2.5" />
                          ) : (
                            <Check className="h-2.5 w-2.5" />
                          )}
                          {isLimit ? "casting" : "holding"} · {String(p.source ?? "exchange")}
                        </div>
                        <div className="mt-0.5 truncate font-mono text-xs text-foreground">
                          <span className={dir === "LONG" ? "text-bull" : "text-bear"}>
                            {dir}
                          </span>{" "}
                          {base}
                          <span className="text-muted-foreground"> @ </span>
                          ${Number(anchor).toLocaleString(undefined, { maximumFractionDigits: 2 })}
                          {!isLimit && Number(p.leverage ?? 0) > 1 && (
                            <span className="text-muted-foreground"> · {Number(p.leverage)}x</span>
                          )}
                        </div>
                      </div>
                      <span className="shrink-0 font-mono text-[10px] uppercase tracking-widest text-muted-foreground group-hover:text-foreground">
                        use →
                      </span>
                    </button>
                  );
                })}
              </div>
              <p className="mt-2 font-mono text-[10px] leading-relaxed text-muted-foreground">
                clicks fill <span className="text-foreground">pair</span>,{" "}
                <span className="text-foreground">direction</span>, and{" "}
                <span className="text-foreground">entry zone</span> (±0.5% band
                around the actual price). target · stop · thesis still up to
                you.
              </p>
            </div>
          )}

          <div className="grid grid-cols-3 gap-2">
            <Field label="pair">
              <input
                value={form.pair}
                onChange={(e) => setForm({ ...form, pair: e.target.value })}
                className={inputCls}
              />
            </Field>
            <Field label="direction">
              <select
                value={form.direction}
                onChange={(e) => setForm({ ...form, direction: e.target.value as any })}
                className={inputCls}
              >
                <option>LONG</option>
                <option>SHORT</option>
              </select>
            </Field>
            <Field label="timeframe">
              <select
                value={form.timeframe}
                onChange={(e) => setForm({ ...form, timeframe: e.target.value })}
                className={inputCls}
              >
                <option>1H</option>
                <option>4H</option>
                <option>12H</option>
                <option>24H</option>
                <option>3D</option>
                <option>1W</option>
              </select>
            </Field>
          </div>

          <Field label="title">
            <input
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              placeholder="ETH long — gamma squeeze setup"
              className={inputCls}
            />
          </Field>

          <Field label="public preview (visible to all)">
            <textarea
              value={form.preview}
              onChange={(e) => setForm({ ...form, preview: e.target.value })}
              rows={2}
              placeholder="thesis teaser — what's the angle?"
              className={inputCls}
            />
          </Field>

          <Field label="full payload (AES-encrypted, only buyers see)">
            <textarea
              value={form.full_content}
              onChange={(e) => setForm({ ...form, full_content: e.target.value })}
              rows={5}
              placeholder="full thesis, levels, timing, invalidation..."
              className={inputCls}
            />
          </Field>

          <div className="grid grid-cols-4 gap-2">
            <Field label="entry min $">
              <input value={form.entry_min} onChange={(e) => setForm({ ...form, entry_min: e.target.value })} className={inputCls} />
            </Field>
            <Field label="entry max $">
              <input value={form.entry_max} onChange={(e) => setForm({ ...form, entry_max: e.target.value })} className={inputCls} />
            </Field>
            <Field label="target $">
              <input value={form.target_price} onChange={(e) => setForm({ ...form, target_price: e.target.value })} className={inputCls} />
            </Field>
            <Field label="stop $">
              <input value={form.stop_loss} onChange={(e) => setForm({ ...form, stop_loss: e.target.value })} className={inputCls} />
            </Field>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <Field label={`conviction · ${form.confidence}%`}>
              <input
                type="range"
                min={50}
                max={100}
                value={form.confidence}
                onChange={(e) => setForm({ ...form, confidence: Number(e.target.value) })}
                className="w-full accent-neon"
              />
            </Field>
            <Field label="price (VMT)">
              <input
                type="number"
                value={form.price_vmt}
                onChange={(e) => setForm({ ...form, price_vmt: Number(e.target.value) })}
                className={inputCls}
              />
            </Field>
          </div>

          {/* Risk + stake summary */}
          <div className="grid grid-cols-3 gap-px bg-border">
            <Stat label="R:R required" value={validation.ok ? rrComputed.toFixed(2) : "—"} accent />
            <Stat label="stake required" value={`${fmtVmt(requiredStake)} VMT`} accent />
            <Stat label="status" value={validation.ok ? "VALID" : "INVALID"} accent={validation.ok ? true : "bear"} />
          </div>

          {/* Nox / commit-reveal explainer — makes the privacy guarantees
              and the post-publish reveal flow explicit before the user
              signs anything. */}
          <div className="border border-amber/30 bg-amber/5 p-3">
            <div className="mb-1 flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-widest text-amber">
              <ShieldCheck className="h-3 w-3" /> // confidential pipeline
            </div>
            <ul className="ml-3 list-disc space-y-1 font-mono text-[11px] leading-relaxed text-muted-foreground">
              <li>
                <span className="text-amber">stake amount</span> encrypted
                client-side via{" "}
                <span className="text-amber">@iexec-nox/handle</span> →
                ConfidentialSignalEscrow stores only a 32-byte{" "}
                <code className="text-amber">euint256</code> handle
              </li>
              <li>
                <span className="text-neon">commit-reveal:</span> on publish we
                anchor{" "}
                <code className="text-neon">
                  keccak256(payload, salt)
                </code>
                ; reveal opens after the oracle resolves so anyone can verify
                the trade was committed pre-outcome
              </li>
              <li>
                full payload kept off-chain (AES-GCM in DB, gated by purchase);
                only the encrypted stake handle and commit hash hit the chain
              </li>
            </ul>
          </div>

          {/* Live capital pre-check — proximity-aware.
              Reads the trader's positions AND open limit orders, then
              checks them against the form's entry zone ±3%. Four states:
                ✓ matching open position in zone  → "holding"  (green)
                ≋ matching limit order in zone    → "casting"  (amber)
                ⚠ exchange connected, nothing in zone          (bear)
                — no exchange connected                        (neutral)
              The panel never blocks publish, but it's now loud about what
              buyers will see — and surfaces a redirect to /profile so the
              trader can connect an exchange or place a limit order before
              submitting. */}
          {form.pair && form.direction && (
            <div
              className={`border p-3 ${
                ownMatch?.kind === "position"
                  ? "border-bull/40 bg-bull/5"
                  : ownMatch?.kind === "limit"
                    ? "border-amber/40 bg-amber/5"
                    : hasAnyExchangeConnected
                      ? "border-bear/30 bg-bear/5"
                      : "border-border bg-surface-2/50"
              }`}
            >
              <div
                className={`mb-1 flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-widest ${
                  ownMatch?.kind === "position"
                    ? "text-bull"
                    : ownMatch?.kind === "limit"
                      ? "text-amber"
                      : hasAnyExchangeConnected
                        ? "text-bear"
                        : "text-muted-foreground"
                }`}
              >
                {ownMatch?.kind === "position" ? (
                  <Check className="h-3 w-3" />
                ) : ownMatch?.kind === "limit" ? (
                  <Eye className="h-3 w-3" />
                ) : hasAnyExchangeConnected ? (
                  <AlertTriangle className="h-3 w-3" />
                ) : (
                  <Minus className="h-3 w-3" />
                )}
                // live capital check
              </div>
              <p className="font-mono text-[11px] leading-relaxed text-muted-foreground">
                {ownMatch?.kind === "position" ? (
                  <>
                    you are <span className="text-bull">holding {String(form.direction).toLowerCase()}</span>{" "}
                    {form.pair} @{" "}
                    <span className="text-bull">
                      ${Number(ownMatch.row.entry_price).toLocaleString(undefined, { maximumFractionDigits: 2 })}
                    </span>{" "}
                    on{" "}
                    <span className="text-bull">{String(ownMatch.row.source ?? "exchange")}</span>{" "}
                    ({Number(ownMatch.row.leverage)}x) — within your entry
                    zone. buyers will see a live <b>HOLDING</b> pill on this
                    signal. size hidden for privacy.
                  </>
                ) : ownMatch?.kind === "limit" ? (
                  <>
                    you have a <span className="text-amber">resting limit {String(form.direction).toLowerCase()}</span>{" "}
                    on {form.pair} @{" "}
                    <span className="text-amber">
                      ${Number(ownMatch.row.order_price).toLocaleString(undefined, { maximumFractionDigits: 2 })}
                    </span>{" "}
                    on{" "}
                    <span className="text-amber">{String(ownMatch.row.source ?? "exchange")}</span>{" "}
                    — buyers will see a live <b>CASTING</b> pill. this order
                    ref will be bound to the signal; if you{" "}
                    <b className="text-bear">cancel before the fill</b>, the
                    signal auto-flips to <b>INVALIDATED</b> and 25% of your
                    stake is slashed.
                  </>
                ) : hasAnyExchangeConnected ? (
                  <>
                    you have an exchange connected but no{" "}
                    <span className="text-bear">{String(form.direction).toLowerCase()}</span>{" "}
                    position <em>or</em> resting limit order for {form.pair}{" "}
                    inside your entry zone{" "}
                    <span className="text-bear">
                      ${Number(form.entry_min || 0).toLocaleString()}–${Number(form.entry_max || form.entry_min || 0).toLocaleString()}
                    </span>
                    . you can still publish as a paper signal — buyers will
                    see <b>NO CAPITAL</b> and likely skip.{" "}
                    <a
                      href="/profile"
                      className="text-neon underline decoration-dotted hover:text-neon/80"
                      onClick={(e) => {
                        // Let react-router catch this; we don't have a
                        // programmatic navigate helper here
                        e.currentTarget.setAttribute("data-navigating", "1");
                      }}
                    >
                      open /profile
                    </a>{" "}
                    → place a limit order at your entry, then come back and
                    re-open this form to bind it.
                  </>
                ) : (
                  <>
                    no exchange verified yet — buyers will see{" "}
                    <b>UNVERIFIED</b> and treat this as a paper call.{" "}
                    <a
                      href="/profile"
                      className="text-neon underline decoration-dotted hover:text-neon/80"
                    >
                      open /profile
                    </a>{" "}
                    → connect binance / hyperliquid / gmx / vertex /
                    synthetix first to unlock live verification.
                  </>
                )}
              </p>
            </div>
          )}

          {!validation.ok && (
            <div className="border border-bear/40 bg-bear/5 p-3 font-mono text-[11px] text-bear">
              <div className="mb-1 flex items-center gap-1.5 font-bold uppercase tracking-widest">
                <AlertTriangle className="h-3 w-3" /> risk engine rejected
              </div>
              <ul className="ml-3 list-disc space-y-0.5">
                {validation.errors.map((er, i) => (
                  <li key={i}>{er}</li>
                ))}
              </ul>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-border p-5">
          <div className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
            // commit-reveal · payload encrypted · stake locked
          </div>
          <button
            disabled={publish.isPending || !validation.ok}
            onClick={() => publish.mutate()}
            className="inline-flex items-center gap-2 border border-neon bg-neon px-5 py-2 font-mono text-xs font-semibold uppercase tracking-widest text-primary-foreground hover:bg-transparent hover:text-neon disabled:opacity-50"
          >
            {publish.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Lock className="h-3.5 w-3.5" />}
            commit & broadcast
          </button>
        </div>
      </div>
    </div>
  );
}

const inputCls =
  "w-full border border-border bg-surface-2 px-3 py-2 font-mono text-xs text-foreground placeholder:text-muted-foreground focus:border-neon focus:outline-none";

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <div className="mb-1 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
        {label}
      </div>
      {children}
    </label>
  );
}
