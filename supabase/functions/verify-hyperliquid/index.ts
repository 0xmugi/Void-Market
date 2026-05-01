/**
 * Edge Function: verify-hyperliquid
 *
 * Fetches open perp positions from Hyperliquid's public API using the trader's
 * wallet address. No credentials needed — Hyperliquid positions are public.
 * Syncs results to trader_positions and updates trader_verifications.
 */
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const HL_INFO_URL = "https://api.hyperliquid.xyz/info";

async function fetchHyperliquidPositions(walletAddress: string) {
  const res = await fetch(HL_INFO_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      type: "clearinghouseState",
      user: walletAddress,
    }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Hyperliquid API error ${res.status}: ${body}`);
  }

  return res.json();
}

async function fetchHyperliquidAccountValue(walletAddress: string) {
  const res = await fetch(HL_INFO_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      type: "clearinghouseState",
      user: walletAddress,
    }),
  });

  if (!res.ok) return null;
  const data = await res.json();
  return data?.marginSummary ?? null;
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
    const walletAddress = (body.wallet_address || profile.wallet_address || "").trim().toLowerCase();

    if (!walletAddress || !/^0x[a-f0-9]{40}$/.test(walletAddress)) {
      return new Response(JSON.stringify({ error: "Valid wallet_address required" }), {
        status: 400,
        headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
      });
    }

    // Fetch positions from Hyperliquid
    let hlState: any;
    try {
      hlState = await fetchHyperliquidPositions(walletAddress);
    } catch (e: any) {
      // Save error to verification record
      await supabaseAdmin.from("trader_verifications").upsert(
        {
          trader_id: profile.id,
          source: "hyperliquid",
          wallet_address: walletAddress,
          status: "error",
          last_error: e.message,
          tier: "DEX_VERIFIED",
        },
        { onConflict: "trader_id,source", ignoreDuplicates: false },
      );
      return new Response(JSON.stringify({ error: `Hyperliquid API failed: ${e.message}` }), {
        status: 400,
        headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
      });
    }

    const assetPositions: any[] = hlState?.assetPositions ?? [];
    const openPositions = assetPositions.filter(
      (ap: any) => ap.position && parseFloat(ap.position.szi) !== 0,
    );

    const marginSummary = hlState?.marginSummary ?? {};

    // Upsert verification
    const { data: existing } = await supabaseAdmin
      .from("trader_verifications")
      .select("id")
      .eq("trader_id", profile.id)
      .eq("source", "hyperliquid")
      .single();

    const verPayload = {
      trader_id: profile.id,
      source: "hyperliquid",
      wallet_address: walletAddress,
      status: "active",
      tier: "DEX_VERIFIED",
      last_synced_at: new Date().toISOString(),
      last_error: null,
      metadata: {
        account_value: marginSummary.accountValue,
        total_margin_used: marginSummary.totalMarginUsed,
        total_ntl_pos: marginSummary.totalNtlPos,
      },
    };

    let verificationId: string;
    if (existing) {
      await supabaseAdmin.from("trader_verifications").update(verPayload).eq("id", existing.id);
      verificationId = existing.id;
    } else {
      const { data: newVer } = await supabaseAdmin
        .from("trader_verifications")
        .insert(verPayload)
        .select("id")
        .single();
      verificationId = newVer?.id ?? "";
    }

    // Close old positions
    await supabaseAdmin
      .from("trader_positions")
      .update({ is_open: false, closed_at: new Date().toISOString() })
      .eq("trader_id", profile.id)
      .eq("source", "hyperliquid")
      .eq("is_open", true);

    // Insert current positions
    const positionRows = openPositions.map((ap: any) => {
      const p = ap.position;
      const szi = parseFloat(p.szi);
      return {
        trader_id: profile.id,
        verification_id: verificationId,
        source: "hyperliquid",
        pair: p.coin,
        direction: szi > 0 ? "LONG" : "SHORT",
        size: Math.abs(szi),
        entry_price: parseFloat(p.entryPx),
        mark_price: parseFloat(p.positionValue) / Math.abs(szi),
        leverage: parseFloat(p.leverage?.value ?? "1"),
        unrealized_pnl: parseFloat(p.unrealizedPnl),
        unrealized_pnl_pct: parseFloat(p.returnOnEquity) * 100,
        margin: parseFloat(p.marginUsed ?? "0"),
        is_open: true,
        raw: ap,
      };
    });

    if (positionRows.length > 0) {
      await supabaseAdmin.from("trader_positions").insert(positionRows);
    }

    // Determine new tier
    const hasBinance = profile.verification_tier === "CEX_VERIFIED" ||
      profile.verification_tier === "FULL_VERIFIED";
    const newTier = hasBinance ? "FULL_VERIFIED" : "DEX_VERIFIED";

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
        account_value: marginSummary.accountValue,
      }),
      {
        status: 200,
        headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
      },
    );
  } catch (err: any) {
    console.error("verify-hyperliquid error:", err);
    return new Response(
      JSON.stringify({ error: err.message || "Internal error" }),
      {
        status: 500,
        headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
      },
    );
  }
});
