/**
 * VOID MARKET — Risk Constraint Engine
 * Rejects unrealistic signals before they hit the orderbook of trust.
 */
import { riskReward } from "./scoring";

export interface SignalDraft {
  pair: string;
  direction: "LONG" | "SHORT";
  entry_min: number;
  entry_max: number;
  target: number;
  stop: number;
  confidence: number;
  timeframe: string;
}

export interface RiskCheck {
  ok: boolean;
  rr: number;
  errors: string[];
}

export function validateSignal(d: SignalDraft): RiskCheck {
  const errors: string[] = [];

  if (!d.pair || d.pair.length < 2) errors.push("invalid pair");
  if (d.entry_min <= 0 || d.entry_max <= 0) errors.push("entry must be positive");
  if (d.entry_max < d.entry_min) errors.push("entry_max < entry_min");
  if (d.target <= 0 || d.stop <= 0) errors.push("target/stop must be positive");
  if (d.confidence < 50 || d.confidence > 100) errors.push("confidence must be 50-100");

  const entry_avg = (d.entry_min + d.entry_max) / 2;

  if (d.direction === "LONG") {
    if (d.target <= entry_avg) errors.push("LONG target must be above entry");
    if (d.stop >= entry_avg) errors.push("LONG stop must be below entry");
  } else {
    if (d.target >= entry_avg) errors.push("SHORT target must be below entry");
    if (d.stop <= entry_avg) errors.push("SHORT stop must be above entry");
  }

  const rr = riskReward({ direction: d.direction, entry_avg, target: d.target, stop: d.stop });
  if (rr < 1) errors.push(`risk:reward ${rr.toFixed(2)} < 1.0`);

  // Stop distance sanity: > 25% from entry rejected
  const stopDist = Math.abs(entry_avg - d.stop) / entry_avg;
  if (stopDist > 0.25) errors.push(`stop too wide (${(stopDist * 100).toFixed(1)}%)`);

  // Target distance sanity: > 100% from entry rejected (no moonshots)
  const tgtDist = Math.abs(d.target - entry_avg) / entry_avg;
  if (tgtDist > 1) errors.push(`target unrealistic (${(tgtDist * 100).toFixed(1)}%)`);

  return { ok: errors.length === 0, rr, errors };
}

export function expiryFromTimeframe(timeframe: string, from = new Date()): Date {
  const tf = timeframe.toUpperCase();
  const ms: Record<string, number> = {
    "1H": 60 * 60 * 1000,
    "4H": 4 * 60 * 60 * 1000,
    "12H": 12 * 60 * 60 * 1000,
    "24H": 24 * 60 * 60 * 1000,
    "1D": 24 * 60 * 60 * 1000,
    "3D": 3 * 24 * 60 * 60 * 1000,
    "1W": 7 * 24 * 60 * 60 * 1000,
  };
  const delta = ms[tf] ?? 24 * 60 * 60 * 1000;
  return new Date(from.getTime() + delta);
}

/**
 * Anti-spam: max concurrent active signals per badge tier.
 *
 * The cap doubles as a reputation-weighted throttle: unproven authors can
 * only have a small handful of live calls out, while proven ones scale
 * with demonstrated performance. RISKY overrides: a red-flagged trader
 * is throttled HARDER than NEW so a bad actor can't churn out trash
 * calls to farm buyers. From ELITE upward the cap is removed — a trader
 * who's cleared 100+ verified trades with ≥60% WR and sharpe ≥0.6 has
 * earned the right to run a book of any size; the market (buyer demand,
 * stake requirements, time) becomes the throttle instead of a hard cap.
 *
 * Ladder (must stay monotonic by rank except RISKY):
 *   RISKY    → 1         (warning tier, near-muted)
 *   NEW      → 3         (0–9 trades, no track record)
 *   ROOKIE   → 6         (10+ trades, modest stats)
 *   VERIFIED → 12        (20+ trades, ≥50% WR, profitable)
 *   SHARP    → 25        (50+ trades, ≥55% WR, sharpe ≥0.4, low DD)
 *   ELITE    → Infinity  (100+ trades, ≥60% WR, sharpe ≥0.6, low DD)
 *   LEGEND   → Infinity  (200+ trades, ≥65% WR, sharpe ≥1.0)
 *
 * Any unknown badge falls back to NEW's cap (safe default).
 *
 * Callers that render the cap in UI should check `Number.isFinite(cap)`
 * and display "∞" / "unlimited" when false. The publish-side comparison
 * `count >= cap` handles Infinity correctly without special-casing.
 */
export function maxActiveSignals(badge: string | null | undefined): number {
  switch (badge) {
    case "LEGEND":
    case "ELITE":
      return Infinity;
    case "SHARP":
      return 25;
    case "VERIFIED":
      return 12;
    case "ROOKIE":
      return 6;
    case "RISKY":
      return 1;
    case "NEW":
    default:
      return 3;
  }
}
