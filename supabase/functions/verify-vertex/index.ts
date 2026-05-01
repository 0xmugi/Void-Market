/**
 * Edge Function: verify-vertex
 *
 * Fetches a wallet's default subaccount from Vertex Protocol's public
 * archive API (Arbitrum). No credentials needed.
 *
 * The subaccount in Vertex is wallet (20 bytes) + name (12 bytes, default
 * = ASCII "default" padded with zeros). We hardcode the default subaccount
 * for the MVP — non-default sub-accounts can be added later.
 *
 * Configurable env:
 *   - VERTEX_API_URL  override the public archive endpoint if needed.
 */
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const DEFAULT_API_URL = "https://archive.prod.vertexprotocol.com/v1";

/** Build the 32-byte default subaccount id. */
function buildDefaultSubaccount(wallet: string): string {
  const w = wallet.toLowerCase().replace(/^0x/, "");
  // "default" in ASCII hex → 64 65 66 61 75 6c 74, then right-pad to 12 bytes
  const nameHex = "64656661756c74" + "00".repeat(5); // 14 hex chars + 10 zero hex chars = 24 hex (12 bytes)
  return `0x${w}${nameHex}`;
}

async function fetchVertexSummary(subaccount: string, apiUrl: string) {
  const res = await fetch(apiUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      subaccount_info: { subaccount },
    }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Vertex API error ${res.status}: ${body.slice(0, 200)}`);
  }

  const json = await res.json();
  return json?.data ?? json;
}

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
    const apiUrl = Deno.env.get("VERTEX_API_URL") || DEFAULT_API_URL;

    const supabaseUser = createClient(
      supabaseUrl,
      Deno.env.get("SUPABASE_ANON_KEY") ?? supabaseKey,
      {
        global: { headers: { Authorization: `Bearer ${token}` } },
        auth: { persistSession: false },
      },
    );

    const { data: { user }, error: authError } = await supabaseUser.auth.getUser(token);
    if (authError || !user) {
      return new Response(JSON.stringify({ error: "Invalid token" }), {
        status: 401,
        headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
      });
    }

    const supabaseAdmin = createClient(supabaseUrl, supabaseKey, {
      auth: { persistSession: false },
    });

    const { data: profile } = await supabaseAdmin
      .from("profiles")
      .select("id, wallet_address, verification_tier")
      .eq("user_id", user.id)
      .single();

    if (!profile) {
      return new Response(JSON.stringify({ error: "Profile not found" }), {
        status: 404,
        headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
      });
    }

    const body = await req.json();
    const walletAddress = (body.wallet_address || profile.wallet_address || "")
      .trim()
      .toLowerCase();

    if (!walletAddress || !/^0x[a-f0-9]{40}$/.test(walletAddress)) {
      return new Response(
        JSON.stringify({ error: "Valid wallet_address required" }),
        {
          status: 400,
          headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
        },
      );
    }

    const subaccount = buildDefaultSubaccount(walletAddress);

    let info: any;
    try {
      info = await fetchVertexSummary(subaccount, apiUrl);
    } catch (e: any) {
      await supabaseAdmin.from("trader_verifications").upsert(
        {
          trader_id: profile.id,
          source: "vertex",
          wallet_address: walletAddress,
          status: "error",
          last_error: e.message,
          tier: "DEX_VERIFIED",
        },
        { onConflict: "trader_id,source", ignoreDuplicates: false },
      );
      return new Response(
        JSON.stringify({ error: `Vertex API failed: ${e.message}` }),
        {
          status: 400,
          headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
        },
      );
    }

    // Vertex returns balances arrays; perp positions are perp_balances with non-zero amount.
    const perpBalances = info?.perp_balances ?? info?.perpBalances ?? [];
    const openPositions = perpBalances.filter((b: any) => {
      const amt = Number(b?.balance?.amount ?? b?.amount ?? 0);
      return amt !== 0;
    });

    const totalNotional = openPositions.reduce((sum: number, b: any) => {
      const amt = Math.abs(Number(b?.balance?.amount ?? b?.amount ?? 0));
      const px = Number(b?.balance?.v_quote_balance ?? b?.v_quote_balance ?? 0);
      return sum + amt * Math.abs(px) / 1e18;
    }, 0);

    // Upsert verification
    const { data: existing } = await supabaseAdmin
      .from("trader_verifications")
      .select("id")
      .eq("trader_id", profile.id)
      .eq("source", "vertex")
      .single();

    const verPayload = {
      trader_id: profile.id,
      source: "vertex",
      wallet_address: walletAddress,
      status: "active",
      tier: "DEX_VERIFIED",
      last_synced_at: new Date().toISOString(),
      last_error: null,
      metadata: {
        open_positions: openPositions.length,
        total_notional_usd: totalNotional,
        chain: "arbitrum",
        subaccount,
      },
    };

    let verificationId: string;
    if (existing) {
      await supabaseAdmin
        .from("trader_verifications")
        .update(verPayload)
        .eq("id", existing.id);
      verificationId = existing.id;
    } else {
      const { data: newVer } = await supabaseAdmin
        .from("trader_verifications")
        .insert(verPayload)
        .select("id")
        .single();
      verificationId = newVer?.id ?? "";
    }

    // Close stale snapshots, insert current
    await supabaseAdmin
      .from("trader_positions")
      .update({ is_open: false, closed_at: new Date().toISOString() })
      .eq("trader_id", profile.id)
      .eq("source", "vertex")
      .eq("is_open", true);

    const positionRows = openPositions.map((b: any) => {
      const amt = Number(b?.balance?.amount ?? b?.amount ?? 0) / 1e18;
      const direction = amt >= 0 ? "LONG" : "SHORT";
      return {
        trader_id: profile.id,
        verification_id: verificationId,
        source: "vertex",
        pair: `PRODUCT_${b?.product_id ?? "?"}`,
        direction,
        size: Math.abs(amt),
        entry_price: null,
        mark_price: null,
        leverage: null,
        unrealized_pnl: 0,
        unrealized_pnl_pct: 0,
        margin: 0,
        is_open: true,
        raw: b,
      };
    });

    if (positionRows.length > 0) {
      await supabaseAdmin.from("trader_positions").insert(positionRows);
    }

    const hasCex = profile.verification_tier === "CEX_VERIFIED" ||
      profile.verification_tier === "FULL_VERIFIED";
    const newTier = hasCex ? "FULL_VERIFIED" : "DEX_VERIFIED";

    await supabaseAdmin
      .from("profiles")
      .update({
        verified_trader: true,
        verification_tier: newTier,
        last_verified_at: new Date().toISOString(),
        wallet_address: walletAddress,
      })
      .eq("id", profile.id);

    return new Response(
      JSON.stringify({
        success: true,
        verification_tier: newTier,
        positions_synced: openPositions.length,
        total_notional_usd: totalNotional,
      }),
      {
        status: 200,
        headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
      },
    );
  } catch (err: any) {
    console.error("verify-vertex error:", err);
    return new Response(
      JSON.stringify({ error: err.message || "Internal error" }),
      {
        status: 500,
        headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
      },
    );
  }
});
