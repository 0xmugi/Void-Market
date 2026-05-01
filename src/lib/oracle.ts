/**
 * VOID MARKET — Price Oracle
 *
 * Used for entry validation, live PnL, and outcome resolution.
 * Caches to public.price_ticks via the tick endpoint.
 *
 * Provider chain:
 *   1. Binance Futures public `/fapi/v1/ticker/24hr` — the venue the signals
 *      are actually executed on, 1200-weight/min free rate limit, no key.
 *      Gives us price + 24h high/low in a single call.
 *   2. CoinGecko simple-price — fallback for tickers Binance doesn't list
 *      (or if Binance itself 429s). CoinGecko's public tier is aggressive
 *      (~10-30/min), so we rely on it only as a safety net.
 *
 * Both providers are wrapped in:
 *   • in-memory TTL cache (25s) to dedupe bursty callers (multiple clients
 *     hitting /hooks/tick-signals on the same server process)
 *   • stale-while-429 fallback — if all providers rate-limit, we return the
 *     last cached quote instead of throwing, so the tick loop keeps ticking
 *     with slightly stale data rather than halting entirely
 *
 * Pair format: "BTC", "ETH", "SOL" (uppercase symbol).
 */

const COINGECKO_IDS: Record<string, string> = {
  BTC: "bitcoin",
  ETH: "ethereum",
  SOL: "solana",
  ARB: "arbitrum",
  AVAX: "avalanche-2",
  BNB: "binancecoin",
  DOGE: "dogecoin",
  LINK: "chainlink",
  MATIC: "matic-network",
  OP: "optimism",
};

// Binance Futures USDT-margined symbol map. Every ticker we list in
// COINGECKO_IDS has a liquid USDT-perp on Binance; keep them in sync.
const BINANCE_SYMBOLS: Record<string, string> = {
  BTC: "BTCUSDT",
  ETH: "ETHUSDT",
  SOL: "SOLUSDT",
  ARB: "ARBUSDT",
  AVAX: "AVAXUSDT",
  BNB: "BNBUSDT",
  DOGE: "DOGEUSDT",
  LINK: "LINKUSDT",
  MATIC: "MATICUSDT",
  OP: "OPUSDT",
};

export function knownPair(symbol: string): boolean {
  return symbol.toUpperCase() in COINGECKO_IDS;
}

export interface PriceQuote {
  pair: string;
  price: number;
  high_24h?: number;
  low_24h?: number;
  fetched_at: number;
}

// ───────────────────────── in-memory TTL cache ─────────────────────────
// The tick driver polls every 30s; the 25s TTL means back-to-back callers
// within the same tick burst share a single upstream fetch, and stale data
// from the previous tick can still satisfy a 429'd call.
const CACHE_TTL_MS = 25_000;
const STALE_MAX_MS = 5 * 60_000; // 5 min — upper bound for stale-while-429
const priceCache = new Map<string, PriceQuote>();

function cacheGetFresh(pair: string): PriceQuote | null {
  const q = priceCache.get(pair);
  if (!q) return null;
  if (Date.now() - q.fetched_at > CACHE_TTL_MS) return null;
  return q;
}

function cacheGetStale(pair: string): PriceQuote | null {
  const q = priceCache.get(pair);
  if (!q) return null;
  if (Date.now() - q.fetched_at > STALE_MAX_MS) return null;
  return q;
}

function cachePut(q: PriceQuote) {
  priceCache.set(q.pair, q);
}

// ─────────────────────────── Binance provider ──────────────────────────
async function fetchFromBinance(pairs: string[]): Promise<PriceQuote[]> {
  const out: PriceQuote[] = [];
  // Binance `/fapi/v1/ticker/24hr` accepts either no symbol (returns ALL
  // symbols — heavy) or a single `?symbol=X` param. Looping is cheap: each
  // call is weight 1, and we only ever request 1–10 symbols per tick.
  await Promise.all(
    pairs.map(async (pair) => {
      const sym = BINANCE_SYMBOLS[pair.toUpperCase()];
      if (!sym) return;
      const res = await fetch(
        `https://fapi.binance.com/fapi/v1/ticker/24hr?symbol=${sym}`,
        { headers: { accept: "application/json" } },
      );
      if (!res.ok) throw new Error(`binance ${res.status}`);
      const j = await res.json();
      const price = Number(j.lastPrice);
      if (!Number.isFinite(price) || price <= 0) return;
      const q: PriceQuote = {
        pair: pair.toUpperCase(),
        price,
        high_24h: Number(j.highPrice) || undefined,
        low_24h: Number(j.lowPrice) || undefined,
        fetched_at: Date.now(),
      };
      out.push(q);
      cachePut(q);
    }),
  );
  return out;
}

// ─────────────────────────── CoinGecko fallback ────────────────────────
async function fetchFromCoingecko(pairs: string[]): Promise<PriceQuote[]> {
  const ids = pairs
    .map((p) => COINGECKO_IDS[p.toUpperCase()])
    .filter(Boolean)
    .join(",");
  if (!ids) return [];

  const res = await fetch(
    `https://api.coingecko.com/api/v3/simple/price?ids=${ids}&vs_currencies=usd&include_24hr_high=true&include_24hr_low=true`,
    { headers: { accept: "application/json" } },
  );
  if (!res.ok) throw new Error(`coingecko ${res.status}`);
  const json = (await res.json()) as Record<
    string,
    { usd: number; usd_24h_high?: number; usd_24h_low?: number }
  >;

  const out: PriceQuote[] = [];
  for (const pair of pairs) {
    const id = COINGECKO_IDS[pair.toUpperCase()];
    if (!id || !json[id]) continue;
    const q: PriceQuote = {
      pair: pair.toUpperCase(),
      price: json[id].usd,
      high_24h: json[id].usd_24h_high,
      low_24h: json[id].usd_24h_low,
      fetched_at: Date.now(),
    };
    out.push(q);
    cachePut(q);
  }
  return out;
}

// ───────────────────────────── public API ──────────────────────────────
export async function fetchPrices(pairs: string[]): Promise<PriceQuote[]> {
  if (pairs.length === 0) return [];
  const upper = pairs.map((p) => p.toUpperCase());

  // 1. Serve fresh cache hits immediately
  const missing: string[] = [];
  const fromCache: PriceQuote[] = [];
  for (const p of upper) {
    const hit = cacheGetFresh(p);
    if (hit) fromCache.push(hit);
    else missing.push(p);
  }
  if (missing.length === 0) return fromCache;

  // 2. Try Binance first for the missing pairs
  try {
    const fresh = await fetchFromBinance(missing);
    const covered = new Set(fresh.map((q) => q.pair));
    const stillMissing = missing.filter((p) => !covered.has(p));
    // If Binance covered everything, we're done.
    if (stillMissing.length === 0) return [...fromCache, ...fresh];

    // 3. CoinGecko for the leftovers (rare — only when BINANCE_SYMBOLS lacks a mapping)
    try {
      const cg = await fetchFromCoingecko(stillMissing);
      return [...fromCache, ...fresh, ...cg];
    } catch (e) {
      // Fall through to stale-cache rescue for whatever coingecko didn't cover
      const rescued = stillMissing
        .map((p) => cacheGetStale(p))
        .filter((q): q is PriceQuote => q !== null);
      if (rescued.length > 0) return [...fromCache, ...fresh, ...rescued];
      // If we have partial Binance data, return what we have rather than throwing
      if (fresh.length > 0 || fromCache.length > 0) return [...fromCache, ...fresh];
      throw e;
    }
  } catch (binErr) {
    // Binance failed entirely — try CoinGecko as a full fallback
    try {
      const cg = await fetchFromCoingecko(missing);
      return [...fromCache, ...cg];
    } catch (cgErr) {
      // Both providers down. Serve stale cache if we have any; otherwise bubble.
      const rescued = missing
        .map((p) => cacheGetStale(p))
        .filter((q): q is PriceQuote => q !== null);
      if (rescued.length > 0 || fromCache.length > 0) {
        return [...fromCache, ...rescued];
      }
      // Preserve the original error shape the tick driver logs
      throw new Error(`oracle ${(binErr as Error).message} / ${(cgErr as Error).message}`);
    }
  }
}

export async function fetchPrice(pair: string): Promise<PriceQuote | null> {
  const [q] = await fetchPrices([pair]);
  return q ?? null;
}
