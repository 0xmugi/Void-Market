/**
 * Edge Function: tick-signals
 *
 * Server-side mirror of the client-triggered `src/routes/hooks/tick-signals.ts`.
 * This exists so signal resolution keeps running even when NO client is on
 * /signals — the original client-interval design would silently stall
 * signals if nobody had the tab open.
 *
 * Schedule this via Supabase cron (dashboard → Database → Cron → new job
 * `select net.http_post('https://<project>.functions.supabase.co/tick-signals', ...)`
 * at `*​/2 * * * *` for 2-minute cadence) or hit it with any external
 * scheduler (GitHub Actions, Cloudflare Cron, etc).
 *
 * Invariants mirrored from the client tick:
 *   • PENDING → ACTIVE when mark ∈ entry zone (or 24h range covers it)
 *   • ACTIVE + target touched → CLOSED:win (90% trader / 10% platform)
 *   • ACTIVE + stop touched   → CLOSED:loss (80% buyer refund / 20% trader,
 *     15% stake slash)
 *   • Any + past expiry_at    → CLOSED:expired (50/50 split, no slash)
 *
 * Authorisation: protected by SUPABASE_SERVICE_ROLE_KEY. Public callers
 * should only hit the function; the function itself uses the admin key.
 */
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

// Binance Futures public endpoint — no key, generous 1200-weight/min quota.
// Same provider the /src/lib/oracle.ts client uses as primary, so prices
// agree across both tick paths.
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

interface Quote {
  pair: string;
  price: number;
  high_24h?: number;
  low_24h?: number;
}

async function fetchPrice(pair: string): Promise<Quote | null> {
  const sym = BINANCE_SYMBOLS[pair.toUpperCase()];
  if (!sym) return null;
  try {
    const res = await fetch(`https://fapi.binance.com/fapi/v1/ticker/24hr?symbol=${sym}`);
    if (!res.ok) return null;
    const j = await res.json();
    const price = Number(j.lastPrice);
    if (!Number.isFinite(price) || price <= 0) return null;
    return {
      pair: pair.toUpperCase(),
      price,
      high_24h: Number(j.highPrice) || undefined,
      low_24h: Number(j.lowPrice) || undefined,
    };
  } catch {
    return null;
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabaseAdmin = createClient(supabaseUrl, supabaseKey, {
      auth: { persistSession: false },
    });

    const now = new Date();
    const { data: signals, error } = await supabaseAdmin
      .from("signals")
      .select("*")
      .in("status", ["pending", "active"])
      .limit(500);

    if (error) throw error;
    if (!signals || signals.length === 0) {
      return new Response(JSON.stringify({ ok: true, processed: 0, transitions: 0 }), {
        status: 200,
        headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
      });
    }

    // Fan out one call per distinct pair. Dedup cache within this tick
    // keeps us at N distinct pairs worth of Binance calls, not N signals.
    const pairs = Array.from(
      new Set((signals as any[]).map((s) => String(s.pair || s.asset || "").toUpperCase()).filter(Boolean)),
    );
    const quotes = await Promise.all(pairs.map(fetchPrice));
    const pxByPair = new Map<string, Quote>();
    for (const q of quotes) {
      if (q) pxByPair.set(q.pair, q);
    }

    // Persist ticks
    if (pxByPair.size > 0) {
      await supabaseAdmin.from("price_ticks").upsert(
        Array.from(pxByPair.values()).map((q) => ({
          pair: q.pair,
          price: q.price,
          high_24h: q.high_24h,
          low_24h: q.low_24h,
          updated_at: now.toISOString(),
        })),
      );
    }

    let transitions = 0;
    for (const s of signals as any[]) {
      const pair = String(s.pair || s.asset || "").toUpperCase();
      const q = pxByPair.get(pair);
      const price = q?.price;

      // Expiry first — applies regardless of price availability
      if (s.expiry_at && new Date(s.expiry_at) <= now) {
        await closeSignal(supabaseAdmin, s, "expired", null, now);
        transitions++;
        continue;
      }

      if (price == null || !q) continue;

      if (s.status === "active" && s.entry_filled && s.entry_timestamp) {
        const entryAvg =
          ((Number(s.entry_min) || s.entry_price) + (Number(s.entry_max) || s.entry_price)) / 2;
        const pnl = s.direction === "LONG"
          ? (price - entryAvg) / entryAvg
          : (entryAvg - price) / entryAvg;
        await supabaseAdmin
          .from("signals")
          .update({ current_price: price, pnl_percent: pnl })
          .eq("id", s.id);

        const target = Number(s.target_price);
        const stop = Number(s.stop_loss);
        let outcome: "win" | "loss" | null = null;
        if (s.direction === "LONG") {
          if (price >= target) outcome = "win";
          else if (price <= stop) outcome = "loss";
        } else {
          if (price <= target) outcome = "win";
          else if (price >= stop) outcome = "loss";
        }
        if (outcome) {
          await closeSignal(supabaseAdmin, s, outcome, price, now);
          transitions++;
        }
        continue;
      }

      if (s.status === "pending") {
        const eMin = Number(s.entry_min) || Number(s.entry_price);
        const eMax = Number(s.entry_max) || Number(s.entry_price);
        const lo = Math.min(eMin, eMax);
        const hi = Math.max(eMin, eMax);
        const inRange = price >= lo && price <= hi;
        // Wick check: 24h range crossed the zone even if spot is now elsewhere.
        const wickedThrough = (q.low_24h ?? price) <= hi && (q.high_24h ?? price) >= lo;
        if (inRange || wickedThrough) {
          await supabaseAdmin
            .from("signals")
            .update({
              status: "active",
              entry_filled: true,
              entry_timestamp: now.toISOString(),
              current_price: price,
            })
            .eq("id", s.id);
          transitions++;
        }
      }
    }

    return new Response(
      JSON.stringify({
        ok: true,
        processed: signals.length,
        transitions,
        pairs_priced: pxByPair.size,
      }),
      { status: 200, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } },
    );
  } catch (e: any) {
    console.error("[tick-signals edge] error:", e);
    return new Response(JSON.stringify({ ok: false, error: e.message }), {
      status: 500,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }
});

/**
 * Close a signal. Keeps symmetry with the client-side closeSignal in
 * src/routes/hooks/tick-signals.ts — any divergence would let a signal be
 * settled twice with different payouts.
 */
async function closeSignal(
  supabaseAdmin: any,
  s: any,
  outcome: "win" | "loss" | "expired",
  exitPrice: number | null,
  now: Date,
) {
  const rr = Number(s.risk_reward_ratio) || 1;
  const r_multiple = outcome === "win" ? rr : outcome === "loss" ? -1 : 0;

  await supabaseAdmin
    .from("signals")
    .update({
      status: "closed",
      outcome,
      r_multiple,
      exit_timestamp: now.toISOString(),
      ...(exitPrice != null ? { current_price: exitPrice } : {}),
    })
    .eq("id", s.id);

  const { data: escrows } = await supabaseAdmin
    .from("signal_escrow")
    .select("*")
    .eq("signal_id", s.id)
    .eq("status", "held");

  for (const e of escrows ?? []) {
    const amount = Number(e.amount_vmt);
    if (outcome === "win") {
      const payout = amount * 0.9;
      await supabaseAdmin.from("signal_escrow").update({
        status: "released",
        released_to: "trader",
        payout_amount: payout,
        released_at: now.toISOString(),
      }).eq("id", e.id);
      await supabaseAdmin.from("stake_events").insert({
        signal_id: s.id,
        trader_id: s.author_id,
        type: "payout",
        amount_vmt: payout,
        reason: `win 90% of ${amount} VMT`,
      });
    } else if (outcome === "loss") {
      const refund = amount * 0.8;
      const traderTake = amount * 0.2;
      await supabaseAdmin.from("signal_escrow").update({
        status: "refunded",
        released_to: "buyer",
        refund_amount: refund,
        payout_amount: traderTake,
        released_at: now.toISOString(),
      }).eq("id", e.id);
      await supabaseAdmin.from("stake_events").insert({
        signal_id: s.id,
        trader_id: s.author_id,
        type: "payout",
        amount_vmt: traderTake,
        reason: `loss 20% of ${amount} VMT`,
      });
    } else {
      // expired: 50/50
      const half = amount * 0.5;
      await supabaseAdmin.from("signal_escrow").update({
        status: "split",
        released_to: "split",
        refund_amount: half,
        payout_amount: half,
        released_at: now.toISOString(),
      }).eq("id", e.id);
    }
  }

  const stake = Number(s.stake_amount) || 0;
  if (outcome === "loss" && stake > 0) {
    await supabaseAdmin.from("stake_events").insert({
      signal_id: s.id,
      trader_id: s.author_id,
      type: "slash",
      amount_vmt: -stake * 0.15,
      reason: "SL hit — 15% stake slash",
    });
  } else if (outcome === "win" && stake > 0) {
    await supabaseAdmin.from("stake_events").insert({
      signal_id: s.id,
      trader_id: s.author_id,
      type: "reward",
      amount_vmt: stake * 0.05,
      reason: "TP hit — performance bonus",
    });
  }

  await supabaseAdmin
    .rpc("recompute_trader_metrics", { _trader_id: s.author_id })
    .then(() => {}, () => {});
}
