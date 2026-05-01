/**
 * VOID MARKET — Server-side tick driver.
 *
 * Called by client interval (and later by Cloudflare cron) to:
 *  1. Fetch oracle prices for all unique pairs of pending/active signals
 *  2. Persist to price_ticks
 *  3. Apply entry validation (transition pending → active when entry zone touched)
 *  4. Apply first-touch outcome resolution (active → closed:win|loss)
 *  5. Apply expiry rule (active → closed:expired with 50/50 split)
 *  6. Release escrow rows + emit stake_events (slash on loss, payout on win)
 *
 * Uses the service-role admin client to bypass RLS for system-level updates.
 */
import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { fetchPrices } from "@/lib/oracle";

function envSkipResponse() {
  return new Response(
    JSON.stringify({
      ok: true,
      skipped: true,
      reason:
        "Server env vars missing. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env to enable signal resolution.",
    }),
    {
      status: 200,
      headers: { "Content-Type": "application/json" },
    },
  );
}

function hasServerEnv() {
  return !!process.env.SUPABASE_URL && !!process.env.SUPABASE_SERVICE_ROLE_KEY;
}

export const Route = createFileRoute("/hooks/tick-signals")({
  server: {
    handlers: {
      POST: async () => {
        if (!hasServerEnv()) return envSkipResponse();
        try {
          const result = await tick();
          return new Response(JSON.stringify({ ok: true, ...result }), {
            headers: { "Content-Type": "application/json" },
          });
        } catch (e: any) {
          console.error("[tick-signals] error:", e);
          return new Response(JSON.stringify({ ok: false, error: e.message }), {
            status: 500,
            headers: { "Content-Type": "application/json" },
          });
        }
      },
      GET: async () => {
        if (!hasServerEnv()) return envSkipResponse();
        try {
          const result = await tick();
          return new Response(JSON.stringify({ ok: true, ...result }), {
            headers: { "Content-Type": "application/json" },
          });
        } catch (e: any) {
          return new Response(JSON.stringify({ ok: false, error: e.message }), {
            status: 500,
            headers: { "Content-Type": "application/json" },
          });
        }
      },
    },
  },
});

async function tick() {
  const now = new Date();

  // Pull every signal that may need transition (pending or active)
  const { data: signals, error } = await supabaseAdmin
    .from("signals")
    .select("*")
    .in("status", ["pending", "active"])
    .limit(200);
  if (error) throw error;
  if (!signals || signals.length === 0) {
    return { processed: 0, transitions: 0 };
  }

  // Distinct pairs
  const pairs = Array.from(new Set(signals.map((s: any) => (s.pair || s.asset || "").toUpperCase()).filter(Boolean)));
  let quotes: Awaited<ReturnType<typeof fetchPrices>> = [];
  try {
    quotes = await fetchPrices(pairs);
  } catch (e) {
    console.warn("[tick] oracle fetch failed:", e);
  }
  const pxByPair = new Map(quotes.map((q) => [q.pair, q]));

  // Persist ticks
  if (quotes.length) {
    await supabaseAdmin.from("price_ticks").upsert(
      quotes.map((q) => ({
        pair: q.pair,
        price: q.price,
        high_24h: q.high_24h,
        low_24h: q.low_24h,
        updated_at: new Date(q.fetched_at).toISOString(),
      })),
    );
  }

  let transitions = 0;
  for (const s of signals as any[]) {
    const pair = (s.pair || s.asset || "").toUpperCase();
    const q = pxByPair.get(pair);
    const price = q?.price;

    // EXPIRY check first — applies regardless of price availability
    if (s.expiry_at && new Date(s.expiry_at) <= now) {
      await closeSignal(s, "expired", null, now);
      transitions++;
      continue;
    }

    if (price == null || !q) continue;

    // Update live price + pnl on active signals
    if (s.status === "active" && s.entry_filled && s.entry_timestamp) {
      const entryAvg = ((Number(s.entry_min) || s.entry_price) + (Number(s.entry_max) || s.entry_price)) / 2;
      const pnl = s.direction === "LONG" ? (price - entryAvg) / entryAvg : (entryAvg - price) / entryAvg;
      await supabaseAdmin
        .from("signals")
        .update({ current_price: price, pnl_percent: pnl })
        .eq("id", s.id);

      // FIRST-TOUCH outcome resolution.
      // IMPORTANT: use current spot price ONLY. Using rolling 24h high/low here
      // would let traders exploit a recent wick that occurred BEFORE entry_timestamp,
      // and creates win/loss tie-break ambiguity when both bounds are crossed in
      // the same window. Per-tick spot guarantees monotonic, time-ordered resolution.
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
        await closeSignal(s, outcome, price, now);
        transitions++;
      }
      continue;
    }

    // PENDING → ACTIVE: entry validation
    if (s.status === "pending") {
      const eMin = Number(s.entry_min) || Number(s.entry_price);
      const eMax = Number(s.entry_max) || Number(s.entry_price);
      const lo = Math.min(eMin, eMax);
      const hi = Math.max(eMin, eMax);
      const inRange = price >= lo && price <= hi;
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

  return { processed: signals.length, transitions, quotes: quotes.length };
}

/**
 * Close a signal: write outcome, compute R, settle escrow rows, emit stake events.
 */
async function closeSignal(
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

  // Settle every escrow row for this signal
  const { data: escrows } = await supabaseAdmin
    .from("signal_escrow")
    .select("*")
    .eq("signal_id", s.id)
    .eq("status", "held");

  for (const e of escrows ?? []) {
    const amount = Number(e.amount_vmt);
    if (outcome === "win") {
      // 90% to trader, 10% platform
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
      // 80% buyer refund, 20% trader (also stake slash)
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

  // Stake slash on loss / reward on win (10-20% of stake)
  const stake = Number(s.stake_amount) || 0;
  if (outcome === "loss" && stake > 0) {
    const slashAmt = stake * 0.15;
    await supabaseAdmin.from("stake_events").insert({
      signal_id: s.id,
      trader_id: s.author_id,
      type: "slash",
      amount_vmt: -slashAmt,
      reason: "SL hit — 15% stake slash",
    });
  } else if (outcome === "win" && stake > 0) {
    // Reward: stake returned + reputation
    await supabaseAdmin.from("stake_events").insert({
      signal_id: s.id,
      trader_id: s.author_id,
      type: "reward",
      amount_vmt: stake * 0.05,
      reason: "TP hit — performance bonus",
    });
  }

  // Recompute trader metrics AFTER all stake_events inserts so that
  // total_earned_vmt aggregates the just-settled escrow + reward/slash.
  // The DB trigger already fires on outcome update, but it runs BEFORE
  // these inserts. This second pass ensures the dossier is in sync.
  await supabaseAdmin
    .rpc("recompute_trader_metrics", { _trader_id: s.author_id })
    .then(() => {}, () => {});
}
