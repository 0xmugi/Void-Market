/**
 * Edge Function: verify-synthetix
 *
 * Fetches open Synthetix Perps v2 positions on Optimism for a wallet
 * via the public subgraph. No credentials needed.
 *
 * Configurable env:
 *   - SYNTHETIX_SUBGRAPH_URL  override (e.g. for The Graph paid endpoint
 *                             with API key when public mirror is rate-limited).
 */
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const DEFAULT_SUBGRAPH_URL =
  "https://api.thegraph.com/subgraphs/name/synthetix-perps/perps";

const POSITIONS_QUERY = `
  query OpenPositions($account: String!) {
    futuresPositions(
      first: 50
      where: { account: $account, isOpen: true }
      orderBy: openTimestamp
      orderDirection: desc
    ) {
      id
      account
      market { asset marketKey }
      isLong
      size
      avgEntryPrice
      margin
      lastPrice
      realizedPnl
      unrealizedPnl
      openTimestamp
    }
  }
`;

async function fetchSynthetixPositions(
  walletAddress: string,
  subgraphUrl: string,
) {
  const res = await fetch(subgraphUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      query: POSITIONS_QUERY,
      variables: { account: walletAddress.toLowerCase() },
    }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(
      `Synthetix subgraph error ${res.status}: ${body.slice(0, 200)}`,
    );
  }

  const json = await res.json();
  if (json.errors?.length) {
    throw new Error(
      `Synthetix subgraph errors: ${json.errors.map((e: any) => e.message).join("; ").slice(0, 300)}`,
    );
  }
  return (json.data?.futuresPositions ?? []) as any[];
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
    const subgraphUrl =
      Deno.env.get("SYNTHETIX_SUBGRAPH_URL") || DEFAULT_SUBGRAPH_URL;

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

    let positions: any[];
    try {
      positions = await fetchSynthetixPositions(walletAddress, subgraphUrl);
    } catch (e: any) {
      await supabaseAdmin.from("trader_verifications").upsert(
        {
          trader_id: profile.id,
          source: "synthetix",
          wallet_address: walletAddress,
          status: "error",
          last_error: e.message,
          tier: "DEX_VERIFIED",
        },
        { onConflict: "trader_id,source", ignoreDuplicates: false },
      );
      return new Response(
        JSON.stringify({ error: `Synthetix subgraph failed: ${e.message}` }),
        {
          status: 400,
          headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
        },
      );
    }

    // Aggregate
    const totalNotional = positions.reduce((sum, p) => {
      const sz = Math.abs(Number(p.size || 0)) / 1e18;
      const px = Number(p.lastPrice || p.avgEntryPrice || 0) / 1e18;
      return sum + sz * px;
    }, 0);
    const totalMargin = positions.reduce(
      (sum, p) => sum + Math.abs(Number(p.margin || 0)) / 1e18,
      0,
    );

    const { data: existing } = await supabaseAdmin
      .from("trader_verifications")
      .select("id")
      .eq("trader_id", profile.id)
      .eq("source", "synthetix")
      .single();

    const verPayload = {
      trader_id: profile.id,
      source: "synthetix",
      wallet_address: walletAddress,
      status: "active",
      tier: "DEX_VERIFIED",
      last_synced_at: new Date().toISOString(),
      last_error: null,
      metadata: {
        open_positions: positions.length,
        total_notional_usd: totalNotional,
        total_margin_usd: totalMargin,
        chain: "optimism",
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

    await supabaseAdmin
      .from("trader_positions")
      .update({ is_open: false, closed_at: new Date().toISOString() })
      .eq("trader_id", profile.id)
      .eq("source", "synthetix")
      .eq("is_open", true);

    const positionRows = positions.map((p) => {
      const sz = Number(p.size || 0) / 1e18;
      const entry = Number(p.avgEntryPrice || 0) / 1e18;
      const last = Number(p.lastPrice || 0) / 1e18;
      const margin = Number(p.margin || 0) / 1e18;
      const unrealized = Number(p.unrealizedPnl || 0) / 1e18;
      const realized = Number(p.realizedPnl || 0) / 1e18;
      return {
        trader_id: profile.id,
        verification_id: verificationId,
        source: "synthetix",
        pair: p.market?.asset || p.market?.marketKey || "UNKNOWN",
        direction: p.isLong ? "LONG" : "SHORT",
        size: Math.abs(sz),
        entry_price: entry || null,
        mark_price: last || null,
        leverage: margin > 0 ? Math.abs(sz * (last || entry)) / margin : null,
        unrealized_pnl: unrealized,
        unrealized_pnl_pct: margin > 0 ? unrealized / margin : 0,
        margin,
        realized_pnl: realized,
        is_open: true,
        raw: p,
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
        positions_synced: positions.length,
        total_notional_usd: totalNotional,
      }),
      {
        status: 200,
        headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
      },
    );
  } catch (err: any) {
    console.error("verify-synthetix error:", err);
    return new Response(
      JSON.stringify({ error: err.message || "Internal error" }),
      {
        status: 500,
        headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
      },
    );
  }
});
