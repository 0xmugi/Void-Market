/**
 * Edge Function: verify-binance
 *
 * Accepts a Binance read-only API key + secret, encrypts them with AES-256-GCM
 * using the VOID_VERIFY_KEY secret, saves to trader_verifications, then fetches
 * current open positions from Binance Futures and upserts them into trader_positions.
 */
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// ---------- AES-256-GCM encrypt/decrypt helpers ----------

async function deriveKey(secret: string): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret.padEnd(32, "0").slice(0, 32)),
    { name: "PBKDF2" },
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: enc.encode("void-verify-salt"), iterations: 100_000, hash: "SHA-256" },
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

async function encrypt(plaintext: string, secret: string): Promise<string> {
  const key = await deriveKey(secret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const enc = new TextEncoder();
  const cipherBuf = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(plaintext));
  const cipher = new Uint8Array(cipherBuf);
  // iv (12) + cipher
  const combined = new Uint8Array(iv.length + cipher.length);
  combined.set(iv);
  combined.set(cipher, iv.length);
  return btoa(String.fromCharCode(...combined));
}

async function decrypt(encryptedB64: string, secret: string): Promise<string> {
  const key = await deriveKey(secret);
  const binary = atob(encryptedB64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  const iv = bytes.slice(0, 12);
  const cipher = bytes.slice(12);
  const plainBuf = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, cipher);
  return new TextDecoder().decode(plainBuf);
}

// ---------- Binance API helpers ----------

const BINANCE_MAINNET_BASE = "https://fapi.binance.com";
const BINANCE_TESTNET_BASE = "https://testnet.binancefuture.com";

function binanceBase(testnet: boolean): string {
  return testnet ? BINANCE_TESTNET_BASE : BINANCE_MAINNET_BASE;
}

async function signBinance(queryString: string, apiSecret: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(apiSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(queryString));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function binanceFuturesPositions(apiKey: string, apiSecret: string, testnet: boolean) {
  const timestamp = Date.now();
  const qs = `timestamp=${timestamp}&recvWindow=10000`;
  const signature = await signBinance(qs, apiSecret);
  const url = `${binanceBase(testnet)}/fapi/v2/positionRisk?${qs}&signature=${signature}`;

  const res = await fetch(url, {
    headers: { "X-MBX-APIKEY": apiKey },
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Binance API error ${res.status}: ${body}`);
  }

  return res.json();
}

/**
 * Fetch all currently-open limit orders across all symbols — the resting
 * bids/offers the trader is using to get filled at a specific entry level.
 * We surface them on signal cards so buyers can verify that a pre-entry
 * signal is actually backed by real capital.
 *
 * Endpoint weight: 40 (all symbols). Called inline with positions sync.
 */
async function binanceFuturesOpenOrders(apiKey: string, apiSecret: string, testnet: boolean) {
  const timestamp = Date.now();
  const qs = `timestamp=${timestamp}&recvWindow=10000`;
  const signature = await signBinance(qs, apiSecret);
  const url = `${binanceBase(testnet)}/fapi/v1/openOrders?${qs}&signature=${signature}`;
  const res = await fetch(url, { headers: { "X-MBX-APIKEY": apiKey } });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Binance openOrders error ${res.status}: ${body}`);
  }
  return res.json();
}

async function binanceFuturesAccount(apiKey: string, apiSecret: string, testnet: boolean) {
  const timestamp = Date.now();
  const qs = `timestamp=${timestamp}&recvWindow=10000`;
  const signature = await signBinance(qs, apiSecret);
  const url = `${binanceBase(testnet)}/fapi/v2/account?${qs}&signature=${signature}`;

  const res = await fetch(url, {
    headers: { "X-MBX-APIKEY": apiKey },
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Binance account error ${res.status}: ${body}`);
  }

  return res.json();
}

/**
 * Realized-PnL income fetching.
 *
 * Two modes:
 *   1. Full backfill (`fromTime = null`):
 *      Walks backwards through Binance's ~6-month retained history using
 *      the `endTime` cursor. Up to 50 calls @ 30 weight = 1500 weight.
 *      Used on initial verification or when caller forces full re-sync.
 *
 *   2. Incremental (`fromTime = <unix ms>`):
 *      Single call with `startTime` parameter to fetch ONLY new events
 *      since last sync. Used by 5s auto-resync — keeps weight cost at
 *      ~30 per resync regardless of trade history depth.
 *
 * Each event has a unique `tranId` used for dedup at insert time.
 */
const INCOME_LOOKBACK_MS = 180 * 24 * 60 * 60 * 1000; // 6 months
const INCOME_MAX_CALLS = 50;
const INCOME_PAGE_LIMIT = 1000;

async function binanceFuturesIncome(
  apiKey: string,
  apiSecret: string,
  testnet: boolean,
  fromTime: number | null,
): Promise<any[]> {
  // Incremental mode: single forward fetch from checkpoint
  if (fromTime !== null) {
    const timestamp = Date.now();
    const qs = [
      "incomeType=REALIZED_PNL",
      `startTime=${fromTime}`,
      `limit=${INCOME_PAGE_LIMIT}`,
      `timestamp=${timestamp}`,
      "recvWindow=10000",
    ].join("&");
    const signature = await signBinance(qs, apiSecret);
    const url = `${binanceBase(testnet)}/fapi/v1/income?${qs}&signature=${signature}`;
    const res = await fetch(url, { headers: { "X-MBX-APIKEY": apiKey } });
    if (!res.ok) {
      const body = await res.text();
      throw new Error(`Binance income error ${res.status}: ${body}`);
    }
    const batch = await res.json();
    return Array.isArray(batch) ? batch : [];
  }

  // Full backfill mode: paginate backwards through 6 months
  const all: any[] = [];
  const startFloor = Date.now() - INCOME_LOOKBACK_MS;
  let endTime: number | null = null;

  for (let i = 0; i < INCOME_MAX_CALLS; i++) {
    const timestamp = Date.now();
    const params = [
      "incomeType=REALIZED_PNL",
      `limit=${INCOME_PAGE_LIMIT}`,
      `timestamp=${timestamp}`,
      "recvWindow=10000",
    ];
    if (endTime !== null) params.push(`endTime=${endTime}`);
    const qs = params.join("&");
    const signature = await signBinance(qs, apiSecret);
    const url = `${binanceBase(testnet)}/fapi/v1/income?${qs}&signature=${signature}`;

    const res = await fetch(url, { headers: { "X-MBX-APIKEY": apiKey } });
    if (!res.ok) {
      const body = await res.text();
      if (i === 0) throw new Error(`Binance income error ${res.status}: ${body}`);
      console.warn(`[binance income] page ${i} failed:`, body);
      break;
    }

    const batch = await res.json();
    if (!Array.isArray(batch) || batch.length === 0) break;

    all.push(...batch);
    if (batch.length < INCOME_PAGE_LIMIT) break;

    const oldestTime = batch.reduce(
      (min: number, e: any) => Math.min(min, Number(e.time) || min),
      Infinity,
    );
    if (!Number.isFinite(oldestTime) || oldestTime <= startFloor) break;
    endTime = oldestTime - 1;
  }

  return all;
}

// ---------- Main handler ----------

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  try {
    // Auth: require Bearer token
    const authHeader = req.headers.get("authorization") ?? "";
    if (!authHeader.startsWith("Bearer ")) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
      });
    }
    const token = authHeader.replace("Bearer ", "");

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const voidVerifyKey = Deno.env.get("VOID_VERIFY_KEY");

    if (!voidVerifyKey) {
      throw new Error("VOID_VERIFY_KEY not configured");
    }

    // Create user-scoped client for auth check
    const supabaseUser = createClient(supabaseUrl, Deno.env.get("SUPABASE_ANON_KEY") ?? supabaseKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false },
    });

    const { data: { user }, error: authError } = await supabaseUser.auth.getUser(token);
    if (authError || !user) {
      return new Response(JSON.stringify({ error: "Invalid token" }), {
        status: 401,
        headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
      });
    }

    // Admin client for writes
    const supabaseAdmin = createClient(supabaseUrl, supabaseKey, {
      auth: { persistSession: false },
    });

    // Get trader profile
    const { data: profile } = await supabaseAdmin
      .from("profiles")
      .select("id")
      .eq("user_id", user.id)
      .single();

    if (!profile) {
      return new Response(JSON.stringify({ error: "Profile not found" }), {
        status: 404,
        headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
      });
    }

    const body = await req.json();
    let api_key: string | undefined = body.api_key;
    let api_secret: string | undefined = body.api_secret;
    let account_label: string | undefined = body.account_label;
    let testnet = Boolean(body.testnet);
    const isResync = Boolean(body.resync);

    // RESYNC mode: load encrypted creds from DB, no re-entry needed
    if (isResync) {
      const { data: existingForResync } = await supabaseAdmin
        .from("trader_verifications")
        .select("encrypted_credentials, metadata, account_label")
        .eq("trader_id", profile.id)
        .eq("source", "binance")
        .single();

      if (!existingForResync?.encrypted_credentials) {
        return new Response(
          JSON.stringify({ error: "No existing verification to resync. Connect first." }),
          { status: 404, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } },
        );
      }

      try {
        const decrypted = JSON.parse(
          await decrypt(existingForResync.encrypted_credentials, voidVerifyKey),
        );
        api_key = decrypted.api_key;
        api_secret = decrypted.api_secret;
        testnet = existingForResync.metadata?.network === "testnet";
        // preserve user-set label across resync
        account_label = account_label || existingForResync.account_label || undefined;
      } catch (e: any) {
        return new Response(
          JSON.stringify({ error: `decrypt failed: ${e.message}` }),
          { status: 500, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } },
        );
      }
    }

    const network = testnet ? "testnet" : "mainnet";

    // Testnet allowlist: default-deny in prod. Set DEV_TESTNET_USERS to comma-separated user UUIDs.
    if (testnet) {
      const allowed = (Deno.env.get("DEV_TESTNET_USERS") ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      if (allowed.length === 0 || !allowed.includes(user.id)) {
        return new Response(
          JSON.stringify({
            error:
              "testnet endpoint disabled in production. Ask the operator to add your user_id to DEV_TESTNET_USERS.",
          }),
          { status: 403, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } },
        );
      }
    }

    if (!api_key || !api_secret) {
      return new Response(JSON.stringify({ error: "api_key and api_secret required" }), {
        status: 400,
        headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
      });
    }

    // 1. Test Binance API connectivity by fetching account info
    let accountInfo: any;
    try {
      accountInfo = await binanceFuturesAccount(api_key, api_secret, testnet);
    } catch (e: any) {
      return new Response(JSON.stringify({ error: `Binance ${network} API validation failed: ${e.message}` }), {
        status: 400,
        headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
      });
    }

    // 2. Encrypt credentials
    const encryptedCreds = await encrypt(
      JSON.stringify({ api_key, api_secret }),
      voidVerifyKey,
    );

    // 3. Upsert trader_verifications
    const { data: verification, error: verErr } = await supabaseAdmin
      .from("trader_verifications")
      .upsert(
        {
          trader_id: profile.id,
          source: "binance",
          account_label: account_label || "Binance Futures",
          encrypted_credentials: encryptedCreds,
          status: "active",
          tier: "CEX_VERIFIED",
          last_synced_at: new Date().toISOString(),
          metadata: {
            account_value: parseFloat(accountInfo.totalWalletBalance ?? "0"),
            total_wallet_balance: accountInfo.totalWalletBalance,
            total_unrealized_profit: accountInfo.totalUnrealizedProfit,
            available_balance: accountInfo.availableBalance,
            network,
          },
        },
        { onConflict: "trader_id,source", ignoreDuplicates: false },
      )
      .select()
      .single();

    if (verErr) {
      // If upsert fails due to no unique constraint, do insert-or-update manually
      const { data: existing } = await supabaseAdmin
        .from("trader_verifications")
        .select("id")
        .eq("trader_id", profile.id)
        .eq("source", "binance")
        .single();

      if (existing) {
        await supabaseAdmin
          .from("trader_verifications")
          .update({
            encrypted_credentials: encryptedCreds,
            account_label: account_label || "Binance Futures",
            status: "active",
            tier: "CEX_VERIFIED",
            last_synced_at: new Date().toISOString(),
            metadata: {
              account_value: parseFloat(accountInfo.totalWalletBalance ?? "0"),
              total_wallet_balance: accountInfo.totalWalletBalance,
              total_unrealized_profit: accountInfo.totalUnrealizedProfit,
              available_balance: accountInfo.availableBalance,
              network,
            },
          })
          .eq("id", existing.id);
      } else {
        await supabaseAdmin.from("trader_verifications").insert({
          trader_id: profile.id,
          source: "binance",
          account_label: account_label || "Binance Futures",
          encrypted_credentials: encryptedCreds,
          status: "active",
          tier: "CEX_VERIFIED",
          last_synced_at: new Date().toISOString(),
          metadata: {
            account_value: parseFloat(accountInfo.totalWalletBalance ?? "0"),
            total_wallet_balance: accountInfo.totalWalletBalance,
            total_unrealized_profit: accountInfo.totalUnrealizedProfit,
            available_balance: accountInfo.availableBalance,
            network,
          },
        });
      }
    }

    // 4. Fetch open positions and sync to trader_positions
    const positions = await binanceFuturesPositions(api_key, api_secret, testnet);

    // Filter only positions with non-zero amounts
    const openPositions = (positions as any[]).filter(
      (p) => parseFloat(p.positionAmt) !== 0,
    );

    // Get verification id
    const { data: verRecord } = await supabaseAdmin
      .from("trader_verifications")
      .select("id")
      .eq("trader_id", profile.id)
      .eq("source", "binance")
      .single();

    const verificationId = verRecord?.id;

    // Close old positions AND old open orders not in current set. We
    // clear BOTH order_type='position' and 'limit' rows so the next
    // insert is the complete fresh snapshot. The tick loop reads this
    // state to decide signal validity, so it must be atomic per sync.
    await supabaseAdmin
      .from("trader_positions")
      .update({ is_open: false, closed_at: new Date().toISOString() })
      .eq("trader_id", profile.id)
      .eq("source", "binance")
      .eq("is_open", true);

    // Upsert current positions
    const positionRows = openPositions.map((p: any) => {
      const positionAmt = parseFloat(p.positionAmt);
      const size = Math.abs(positionAmt);
      const entryPrice = parseFloat(p.entryPrice);
      const markPrice = parseFloat(p.markPrice);
      const leverage = parseFloat(p.leverage) || 1;
      const breakEvenPrice = p.breakEvenPrice ? parseFloat(p.breakEvenPrice) : null;

      // Margin: prefer explicit fields, else compute from notional/leverage.
      // Cross-margin positions return 0 for isolatedMargin so fallback matters.
      const explicitMargin =
        parseFloat(p.isolatedMargin || "0") || parseFloat(p.initialMargin || "0");
      const computedMargin = (size * markPrice) / leverage;
      const margin = explicitMargin > 0 ? explicitMargin : computedMargin;

      // PnL: use API's `unRealizedProfit` directly. This is gross
      // (markPrice − entry) × size — the same formula that Binance Demo app,
      // the API field itself, and most exchange UIs display. Break-even is
      // kept stored on the row for analytics but does NOT drive display.
      const direction = positionAmt > 0 ? "LONG" : "SHORT";
      const upnl = parseFloat(p.unRealizedProfit);

      // ROI = unrealized_pnl / margin (matches Binance UI's PNL(ROI%) column).
      const upnlPct = margin > 0 ? (upnl / margin) * 100 : 0;

      return {
        trader_id: profile.id,
        verification_id: verificationId,
        source: "binance",
        pair: p.symbol,
        direction,
        size,
        entry_price: entryPrice,
        mark_price: markPrice,
        break_even_price: breakEvenPrice,
        leverage,
        unrealized_pnl: upnl,
        unrealized_pnl_pct: upnlPct,
        margin,
        network,
        order_type: "position",
        is_open: true,
        raw: p,
      };
    });

    if (positionRows.length > 0) {
      await supabaseAdmin.from("trader_positions").insert(positionRows);
    }

    // 4b. Fetch & sync open limit orders — trader is waiting for fills at
    // specific prices. These back pre-entry signals. Wrapped in try/catch
    // because some API keys may only have read-positions permission, not
    // read-orders.
    //
    // CRITICAL: openOrdersFetchSucceeded gates the invalidation sweep below.
    // If the fetch fails (rate limit, transient network error, missing
    // permission, Binance 5xx, …), we have NO ground truth about which
    // limit orders are live — and falling through to the sweep with an
    // empty live-set would falsely INVALIDATE every pending signal that
    // has author_order_ref bound. That's a misconduct slash + 100% buyer
    // refund triggered by our infra hiccup, not by the trader. Ouch.
    //
    // The sweep ONLY runs when we have an authoritative empty/non-empty
    // open-orders snapshot; on any failure we leave existing pending
    // signals untouched.
    let open_orders_synced = 0;
    let openOrdersFetchSucceeded = false;
    try {
      const orders = await binanceFuturesOpenOrders(api_key, api_secret, testnet);
      // Mark success the moment the fetch returns, even if zero orders —
      // an empty array is still authoritative ground truth.
      openOrdersFetchSucceeded = true;

      // Only LIMIT orders that haven't been (fully) filled. Exclude TP/SL
      // reduce-only orders — those track an already-open position, not a
      // pending entry, and would double-count on the signal card.
      const limitOrders = (orders as any[]).filter((o) => {
        const type = String(o.type ?? "").toUpperCase();
        const reduceOnly = Boolean(o.reduceOnly);
        const status = String(o.status ?? "").toUpperCase();
        return (
          type === "LIMIT" &&
          !reduceOnly &&
          (status === "NEW" || status === "PARTIALLY_FILLED")
        );
      });

      const orderRows = limitOrders.map((o: any) => {
        // Binance semantics: side=BUY  → LONG entry
        //                   side=SELL → SHORT entry
        const direction = String(o.side).toUpperCase() === "BUY" ? "LONG" : "SHORT";
        const origQty = parseFloat(o.origQty) || 0;
        const executedQty = parseFloat(o.executedQty) || 0;
        const remaining = Math.max(origQty - executedQty, 0);
        return {
          trader_id: profile.id,
          verification_id: verificationId,
          source: "binance",
          pair: o.symbol,
          direction,
          // size = remaining (unfilled) quantity so partial fills are obvious
          size: remaining,
          entry_price: 0,
          mark_price: 0,
          leverage: 1,
          unrealized_pnl: 0,
          unrealized_pnl_pct: 0,
          margin: 0,
          network,
          order_type: "limit",
          order_price: parseFloat(o.price) || 0,
          order_ref: String(o.orderId),
          is_open: true,
          raw: o,
        };
      });

      if (orderRows.length > 0) {
        await supabaseAdmin.from("trader_positions").insert(orderRows);
        open_orders_synced = orderRows.length;
      }
    } catch (e: any) {
      console.warn("[verify-binance] open orders sync skipped:", e.message);
      // openOrdersFetchSucceeded stays false → invalidation sweep skipped.
    }

    // 4c. Invalidate any still-pending signals whose author_order_ref is
    // now missing. This catches "author cancelled the limit order that
    // backed the signal before it filled" — a form of rug we flip to
    // outcome='invalidated' so buyers get refunded and the author's
    // reputation takes the hit. Only applies while the signal is
    // still in `pending` status (entry not yet filled on-market).
    //
    // Gated on openOrdersFetchSucceeded — see CRITICAL note above.
    if (!openOrdersFetchSucceeded) {
      console.warn(
        "[verify-binance] invalidation sweep skipped — open-orders fetch failed; cannot tell live from cancelled",
      );
    } else try {
      // Note: `else try { ... } catch { ... }` is valid syntax (the try-catch
      // is a single statement, and `else` accepts a single statement). Used
      // here to avoid re-indenting the entire 70-line body when the only
      // change is gating execution on openOrdersFetchSucceeded.
      const { data: pendingWithOrders } = await supabaseAdmin
        .from("signals")
        .select("id, author_order_ref, status, stake_amount")
        .eq("author_id", profile.id)
        .eq("status", "pending")
        .not("author_order_ref", "is", null);

      if (pendingWithOrders && pendingWithOrders.length > 0) {
        const { data: liveOrders } = await supabaseAdmin
          .from("trader_positions")
          .select("order_ref")
          .eq("trader_id", profile.id)
          .eq("source", "binance")
          .eq("order_type", "limit")
          .eq("is_open", true);
        const liveOrderRefs = new Set(
          (liveOrders ?? []).map((r: any) => String(r.order_ref)),
        );

        for (const sig of pendingWithOrders as any[]) {
          if (!liveOrderRefs.has(String(sig.author_order_ref))) {
            // Author cancelled the backing limit order pre-entry → invalidate.
            const nowIso = new Date().toISOString();
            await supabaseAdmin
              .from("signals")
              .update({
                status: "closed",
                outcome: "invalidated",
                r_multiple: -1,
                exit_timestamp: nowIso,
              })
              .eq("id", sig.id);
            // Stake slash (25% — harsher than a normal loss because this
            // is outright misconduct, not a failed trade).
            await supabaseAdmin.from("stake_events").insert({
              signal_id: sig.id,
              trader_id: profile.id,
              type: "slash",
              amount_vmt: -Number(sig.stake_amount ?? 0) * 0.25,
              reason: "author cancelled backing limit order pre-entry — 25% stake slash",
            });
            // Buyer-side fairness: refund 100% of every held escrow row.
            // Normal loss pays 80% refund / 20% trader take — but here the
            // signal never got a chance to play out, so buyers get the
            // whole stake back.
            const { data: escrows } = await supabaseAdmin
              .from("signal_escrow")
              .select("id, amount_vmt")
              .eq("signal_id", sig.id)
              .eq("status", "held");
            for (const esc of escrows ?? []) {
              await supabaseAdmin
                .from("signal_escrow")
                .update({
                  status: "refunded",
                  released_to: "buyer",
                  refund_amount: Number(esc.amount_vmt ?? 0),
                  payout_amount: 0,
                  released_at: nowIso,
                })
                .eq("id", esc.id);
            }
          }
        }
      }
    } catch (e: any) {
      console.warn("[verify-binance] signal invalidation skipped:", e.message);
    }

    // 5. Fetch & sync realized PnL history (closed trades) for metrics.
    // Wrapped: if income fetch fails (rate-limit, permission), positions
    // sync still succeeds.
    //
    // Use the most recent stored trade_time as a checkpoint so subsequent
    // resyncs only pull NEW events. First-ever sync (no checkpoint) does
    // a full 6-month backfill.
    let trades_synced = 0;
    try {
      const { data: lastTrade } = await supabaseAdmin
        .from("exchange_trades")
        .select("trade_time")
        .eq("trader_id", profile.id)
        .eq("source", "binance")
        .order("trade_time", { ascending: false })
        .limit(1)
        .maybeSingle();

      // +1 ms to avoid re-fetching the exact same boundary event
      const fromTime = lastTrade?.trade_time
        ? new Date(lastTrade.trade_time).getTime() + 1
        : null;

      const incomeEvents = await binanceFuturesIncome(
        api_key,
        api_secret,
        testnet,
        fromTime,
      );
      const tradeRows = (incomeEvents as any[])
        .filter((e) => e.incomeType === "REALIZED_PNL" && e.tranId)
        .map((e) => ({
          trader_id: profile.id,
          source: "binance",
          network,
          symbol: e.symbol,
          realized_pnl: parseFloat(e.income),
          asset: e.asset || "USDT",
          trade_time: new Date(Number(e.time)).toISOString(),
          external_id: String(e.tranId),
          raw: e,
        }));

      if (tradeRows.length > 0) {
        // ON CONFLICT (trader_id, source, external_id) DO NOTHING
        const { error: insErr } = await supabaseAdmin
          .from("exchange_trades")
          .upsert(tradeRows, {
            onConflict: "trader_id,source,external_id",
            ignoreDuplicates: true,
          });
        if (insErr) console.warn("exchange_trades upsert warn:", insErr.message);
        trades_synced = tradeRows.length;
      }

      // Recompute aggregate metrics regardless of whether new rows landed
      await supabaseAdmin.rpc("recompute_exchange_metrics", {
        _trader_id: profile.id,
      });
    } catch (e: any) {
      console.warn("[verify-binance] income sync skipped:", e.message);
    }

    // 6. Update profile verification status
    await supabaseAdmin
      .from("profiles")
      .update({
        verified_trader: true,
        verification_tier: "CEX_VERIFIED",
        last_verified_at: new Date().toISOString(),
      })
      .eq("id", profile.id);

    return new Response(
      JSON.stringify({
        success: true,
        verification_tier: "CEX_VERIFIED",
        positions_synced: openPositions.length,
        open_orders_synced,
        trades_synced,
        account_balance: accountInfo.totalWalletBalance,
        network,
      }),
      {
        status: 200,
        headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
      },
    );
  } catch (err: any) {
    console.error("verify-binance error:", err);
    return new Response(
      JSON.stringify({ error: err.message || "Internal error" }),
      {
        status: 500,
        headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
      },
    );
  }
});
