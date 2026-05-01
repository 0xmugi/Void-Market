/**
 * VOID MARKET — Verified Trader Scoring
 *
 * All metrics are pure functions over closed signal outcomes.
 * No subjective input. No manual PnL. Mirrors the SQL `recompute_trader_metrics`.
 */

export type SignalOutcome = "win" | "loss" | "expired" | "pending" | null;

export interface ClosedSignal {
  outcome: SignalOutcome;
  r_multiple: number | null; // +RR on win, -1 on loss
  created_at: string;
}

export interface TraderMetrics {
  total_trades: number;
  wins: number;
  losses: number;
  winrate: number;
  avg_r: number;
  sharpe: number;
  max_drawdown: number; // fraction of total trades that were the longest losing streak
  consistency: number;
  score: number;
  badge: Badge;
}

export type Badge =
  | "NEW"        // 0-9 trades, no track record yet
  | "ROOKIE"     // 10+ trades, modest stats
  | "VERIFIED"   // 20+ trades, ≥50% wr, profitable
  | "SHARP"      // 50+ trades, ≥55% wr, sharpe ≥0.5, low DD
  | "ELITE"      // 100+ trades, ≥60% wr, sharpe ≥1, very low DD
  | "LEGEND"     // 200+ trades, ≥65% wr, sharpe ≥1.5, $10k+ PnL
  | "RISKY";     // any tier with red flags (DD >40% or wr <30%)

export function computeMetrics(signals: ClosedSignal[]): TraderMetrics {
  const closed = signals.filter((s) => s.outcome === "win" || s.outcome === "loss" || s.outcome === "expired");
  const wins = closed.filter((s) => s.outcome === "win").length;
  const losses = closed.filter((s) => s.outcome === "loss").length;
  const total = closed.length;

  const rs = closed.map((s) => s.r_multiple ?? 0);
  const avg_r = rs.length ? rs.reduce((a, b) => a + b, 0) / rs.length : 0;
  const variance =
    rs.length ? rs.reduce((acc, r) => acc + (r - avg_r) ** 2, 0) / rs.length : 0;
  const stddev = Math.sqrt(variance);
  const sharpe = stddev > 0 ? avg_r / stddev : 0;
  const consistency = stddev > 0 ? 1 / (1 + stddev) : 0;

  const sorted = [...closed].sort(
    (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime(),
  );
  let cur = 0;
  let maxStreak = 0;
  for (const s of sorted) {
    if (s.outcome === "loss") {
      cur += 1;
      if (cur > maxStreak) maxStreak = cur;
    } else if (s.outcome === "win") {
      cur = 0;
    }
  }
  const max_drawdown = total > 0 ? maxStreak / total : 0;
  const winrate = total > 0 ? wins / total : 0;

  const score =
    0.30 * avg_r +
    0.25 * sharpe +
    0.20 * winrate +
    0.15 * consistency -
    0.10 * max_drawdown;

  return {
    total_trades: total,
    wins,
    losses,
    winrate,
    avg_r,
    sharpe,
    max_drawdown,
    consistency,
    score,
    badge: assignBadge({ total, winrate, avg_r, max_drawdown }),
  };
}

export function assignBadge(p: {
  total: number;
  winrate: number;
  avg_r: number;
  max_drawdown: number;
}): Badge {
  if (p.total < 10) return "NEW";
  if (p.max_drawdown > 0.4 || p.winrate < 0.3) return "RISKY";
  if (p.total >= 200 && p.winrate >= 0.65 && p.avg_r >= 1.0 && p.max_drawdown < 0.10) return "LEGEND";
  if (p.total >= 100 && p.winrate >= 0.6 && p.avg_r >= 0.6 && p.max_drawdown < 0.15) return "ELITE";
  if (p.total >= 50 && p.winrate >= 0.55 && p.avg_r >= 0.4 && p.max_drawdown < 0.25) return "SHARP";
  if (p.total >= 20 && p.winrate >= 0.5 && p.avg_r >= 0) return "VERIFIED";
  return "ROOKIE";
}

/**
 * Stake required for a signal. Higher confidence = higher stake required.
 * Base stake set by platform. Production: read from contract config.
 */
export function stakeRequired(confidence: number, baseStake = 100): number {
  let mult = 1;
  if (confidence >= 80) mult = 2.5;
  else if (confidence >= 60) mult = 1.5;
  return Math.round(baseStake * mult);
}

/**
 * Risk-reward derived from prices. Used by risk engine + display.
 */
export function riskReward(p: {
  direction: "LONG" | "SHORT";
  entry_avg: number;
  target: number;
  stop: number;
}): number {
  const reward = p.direction === "LONG" ? p.target - p.entry_avg : p.entry_avg - p.target;
  const risk = p.direction === "LONG" ? p.entry_avg - p.stop : p.stop - p.entry_avg;
  if (risk <= 0) return 0;
  return reward / risk;
}

/**
 * R-multiple realized when a closed signal hits TP or SL.
 */
export function realizedR(p: {
  outcome: "win" | "loss";
  rr: number;
}): number {
  return p.outcome === "win" ? p.rr : -1;
}

export const BADGE_STYLES: Record<Badge, { color: string; border: string; bg: string; label: string }> = {
  NEW:      { color: "text-muted-foreground", border: "border-border",       bg: "bg-surface-2",   label: "NEW" },
  ROOKIE:   { color: "text-foreground",       border: "border-foreground/30", bg: "bg-foreground/5", label: "ROOKIE" },
  VERIFIED: { color: "text-cyan",             border: "border-cyan/40",      bg: "bg-cyan/10",     label: "VERIFIED" },
  SHARP:    { color: "text-neon",             border: "border-neon/40",      bg: "bg-neon/10",     label: "SHARP" },
  ELITE:    { color: "text-amber",            border: "border-amber/40",     bg: "bg-amber/10",    label: "ELITE" },
  LEGEND:   { color: "text-magenta",          border: "border-magenta/50",   bg: "bg-magenta/15",  label: "LEGEND" },
  RISKY:    { color: "text-bear",             border: "border-bear/40",      bg: "bg-bear/10",     label: "RISKY" },
};

/**
 * Ordered tier ranks. Higher = more trust. Used for badge upgrade logic
 * (a high-tier badge from one source shouldn't get downgraded by another).
 * RISKY has special precedence — it's a warning state that overrides higher tiers.
 */
export const BADGE_RANK: Record<Badge, number> = {
  NEW: 0,
  ROOKIE: 1,
  VERIFIED: 2,
  SHARP: 3,
  ELITE: 4,
  LEGEND: 5,
  RISKY: -1, // warning — handled specially
};

// ─────────────────────────────────────────────────────────────────────────────
// Hybrid score selector: a trader's authoritative score depends on whether
// they have CEX/DEX-verified trade history. If they do, that's a stronger
// signal than the (often-thin) on-platform signal track record. The same
// rule the profile page uses — extracted here so signal cards, leaderboards
// and feeds all agree on the number.
// ─────────────────────────────────────────────────────────────────────────────

export interface ProfileScoreInput {
  score?: number | null;
  winrate?: number | null;
  total_trades?: number | null;
  badge?: string | null;
  exchange_score?: number | null;
  exchange_winrate?: number | null;
  exchange_trades_count?: number | null;
  exchange_badge?: string | null;
}

export type ScoreSource = "exchange" | "platform" | "none";

export interface DisplayProfileScore {
  score: number;
  winrate: number;
  trades: number;
  source: ScoreSource;
}

/**
 * Pick the score, winrate, and trade count that best represents a trader.
 *
 *  - `exchange` wins when the trader has any verified CEX trades (most trust)
 *  - `platform` is used when there's at least one closed signal on VOID MARKET
 *  - `none` returned for brand-new traders with no track record either side
 */
export function displayProfileScore(
  p: ProfileScoreInput | null | undefined,
): DisplayProfileScore {
  if (!p) return { score: 0, winrate: 0, trades: 0, source: "none" };

  const exTrades = Number(p.exchange_trades_count ?? 0);
  if (exTrades > 0) {
    return {
      score: Number(p.exchange_score ?? 0),
      winrate: Number(p.exchange_winrate ?? 0),
      trades: exTrades,
      source: "exchange",
    };
  }
  const platTrades = Number(p.total_trades ?? 0);
  if (platTrades > 0 || Number(p.score ?? 0) !== 0) {
    return {
      score: Number(p.score ?? 0),
      winrate: Number(p.winrate ?? 0),
      trades: platTrades,
      source: "platform",
    };
  }
  return { score: 0, winrate: 0, trades: 0, source: "none" };
}

// ─────────────────────────────────────────────────────────────────────────────
// Stake-tier (Tier 4): "skin in the game" trust ladder. Independent from
// source-based verification (CEX/DEX) — a trader can be DEX_VERIFIED with
// BRONZE stake or WALLET_ONLY with DIAMOND stake. Both axes shown side-by-side.
// ─────────────────────────────────────────────────────────────────────────────

export type StakeTier = "WALLET_ONLY" | "BRONZE" | "SILVER" | "GOLD" | "DIAMOND";

export const STAKE_TIER_THRESHOLDS: Record<StakeTier, number> = {
  WALLET_ONLY: 0,
  BRONZE: 10,
  SILVER: 100,
  GOLD: 1_000,
  DIAMOND: 10_000,
};

export function stakeTier(stakeVmt: number): StakeTier {
  const v = Number(stakeVmt) || 0;
  if (v >= STAKE_TIER_THRESHOLDS.DIAMOND) return "DIAMOND";
  if (v >= STAKE_TIER_THRESHOLDS.GOLD) return "GOLD";
  if (v >= STAKE_TIER_THRESHOLDS.SILVER) return "SILVER";
  if (v >= STAKE_TIER_THRESHOLDS.BRONZE) return "BRONZE";
  return "WALLET_ONLY";
}

export const STAKE_TIER_STYLES: Record<StakeTier, { color: string; border: string; bg: string; label: string }> = {
  WALLET_ONLY: { color: "text-muted-foreground", border: "border-border", bg: "bg-surface-2", label: "WALLET ONLY" },
  BRONZE: { color: "text-orange-300", border: "border-orange-300/40", bg: "bg-orange-300/10", label: "BRONZE" },
  SILVER: { color: "text-zinc-200", border: "border-zinc-200/40", bg: "bg-zinc-200/10", label: "SILVER" },
  GOLD: { color: "text-amber", border: "border-amber/40", bg: "bg-amber/10", label: "GOLD" },
  DIAMOND: { color: "text-cyan", border: "border-cyan/50", bg: "bg-cyan/15", label: "DIAMOND" },
};

// ─────────────────────────────────────────────────────────────────────────────
// Verification freshness: signals.last_verified_at staleness.
// Encourages re-syncing CEX/DEX positions periodically.
// ─────────────────────────────────────────────────────────────────────────────

export type Freshness = "fresh" | "stale" | "expired" | "never";

export const FRESHNESS_FRESH_DAYS = 7;
export const FRESHNESS_EXPIRY_DAYS = 30;

export function verificationFreshness(lastVerifiedAt: string | null | undefined): Freshness {
  if (!lastVerifiedAt) return "never";
  const ts = new Date(lastVerifiedAt).getTime();
  if (Number.isNaN(ts)) return "never";
  const ageDays = (Date.now() - ts) / 86_400_000;
  if (ageDays <= FRESHNESS_FRESH_DAYS) return "fresh";
  if (ageDays <= FRESHNESS_EXPIRY_DAYS) return "stale";
  return "expired";
}

export const FRESHNESS_STYLES: Record<Freshness, { color: string; bg: string; label: string }> = {
  fresh: { color: "text-bull", bg: "bg-bull", label: "FRESH" },
  stale: { color: "text-amber", bg: "bg-amber", label: "STALE" },
  expired: { color: "text-bear", bg: "bg-bear", label: "EXPIRED" },
  never: { color: "text-muted-foreground", bg: "bg-muted", label: "NEVER" },
};

// ─────────────────────────────────────────────────────────────────────────────
// Source-tier (Tier 1): combined verification level across all integrated
// CEX + DEX sources. Higher = more trust signals proven.
// ─────────────────────────────────────────────────────────────────────────────

export type VerificationSource =
  | "binance"
  | "hyperliquid"
  | "gmx"
  | "vertex"
  | "synthetix"
  | "onchain_wallet";

export const CEX_SOURCES: VerificationSource[] = ["binance"];
export const DEX_SOURCES: VerificationSource[] = ["hyperliquid", "gmx", "vertex", "synthetix"];

export function deriveSourceTier(activeSources: string[]): "FULL_VERIFIED" | "CEX_VERIFIED" | "DEX_VERIFIED" | "WALLET_ONLY" {
  const hasCex = activeSources.some((s) => CEX_SOURCES.includes(s as VerificationSource));
  const hasDex = activeSources.some((s) => DEX_SOURCES.includes(s as VerificationSource));
  if (hasCex && hasDex) return "FULL_VERIFIED";
  if (hasCex) return "CEX_VERIFIED";
  if (hasDex) return "DEX_VERIFIED";
  return "WALLET_ONLY";
}
