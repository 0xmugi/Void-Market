/**
 * Edge Function: verify-gmx
 *
 * Fetches open perp positions from GMX v2 (Arbitrum) for a given wallet
 * address using the GMX synthetics subgraph. No credentials needed —
 * positions are public on-chain data.
 *
 * Configurable env (set via `supabase secrets set`):
 *   - GMX_SUBGRAPH_URL  override URL when the public endpoint changes or
 *                       when you bring your own The Graph API key.
 *
 * Defaults to a known public Goldsky mirror of the GMX v2 stats subgraph.
 * If your deploy fails because the URL is stale, override with the secret.
 */
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const DEFAULT_SUBGRAPH_URL =
  "https://api.goldsky.com/api/public/project_clxm0wvb47vd701wx05c5e4se/subgraphs/synthetics-arbitrum-stats/2.0.4/gn";

const POSITIONS_QUERY = `
  query OpenPositions($account: String!) {
    positions(
      first: 50
      where: { account: $account, sizeInUsd_gt: "0" }
      orderBy: sizeInUsd
      orderDirection: desc
    ) {
      id
      account
      market
      collateralToken
      isLong
      sizeInUsd
      sizeInTokens
      collateralAmount
      realizedPnlUsd
      entryPrice
    }
  }
`;

async function fetchGmxPositions(walletAddress: string, subgraphUrl: string) {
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
    throw new Error(`GMX subgraph error ${res.status}: ${body.slice(0, 200)}`);
  }

  const json = await res.json();
  if (json.errors?.length) {
    throw new Error(
      `GMX subgraph errors: ${json.errors.map((e: any) => e.message).join("; ").slice(0, 300)}`,
    );
  }
  return (json.data?.positions ?? []) as any[];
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
    const subgraphUrl = Deno.env.get("GMX_SUBGRAPH_URL") || DEFAULT_SUBGRAPH_URL;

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
      positions = await fetchGmxPositions(walletAddress, subgraphUrl);
    } catch (e: any) {
      await supabaseAdmin.from("trader_verifications").upsert(
        {
          trader_id: profile.id,
          source: "gmx",
          wallet_address: walletAddress,
          status: "error",
          last_error: e.message,
          tier: "DEX_VERIFIED",
        },
        { onConflict: "trader_id,source", ignoreDuplicates: false },
      );
      return new Response(
        JSON.stringify({ error: `GMX subgraph failed: ${e.message}` }),
        {
          status: 400,
          headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
        },
      );
    }

    // Aggregate exposure
    const totalNotional = positions.reduce(
      (sum, p) => sum + Number(p.sizeInUsd || 0) / 1e30,
      0,
    );
    const totalCollateral = positions.reduce(
      (sum, p) => sum + Number(p.collateralAmount || 0) / 1e6, // USDC 6 decimals approx
      0,
    );

    // Upsert verification
    const { data: existing } = await supabaseAdmin
      .from("trader_verifications")
      .select("id")
      .eq("trader_id", profile.id)
      .eq("source", "gmx")
      .single();

    const verPayload = {
      trader_id: profile.id,
      source: "gmx",
      wallet_address: walletAddress,
      status: "active",
      tier: "DEX_VERIFIED",
      last_synced_at: new Date().toISOString(),
      last_error: null,
      metadata: {
        open_positions: positions.length,
        total_notional_usd: totalNotional,
        total_collateral_usd: totalCollateral,
        chain: "arbitrum",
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

    // Close stale positions, insert current snapshot
    await supabaseAdmin
      .from("trader_positions")
      .update({ is_open: false, closed_at: new Date().toISOString() })
      .eq("trader_id", profile.id)
      .eq("source", "gmx")
      .eq("is_open", true);

    const positionRows = positions.map((p) => {
      const sizeUsd = Number(p.sizeInUsd || 0) / 1e30;
      const sizeTokens = Number(p.sizeInTokens || 0) / 1e18;
      const entry = Number(p.entryPrice || 0) / 1e30;
      const collateral = Number(p.collateralAmount || 0) / 1e6;
      const realized = Number(p.realizedPnlUsd || 0) / 1e30;
      return {
        trader_id: profile.id,
        verification_id: verificationId,
        source: "gmx",
        pair: (p.market || "").slice(0, 12),
        direction: p.isLong ? "LONG" : "SHORT",
        size: sizeTokens,
        entry_price: entry || null,
        mark_price: sizeTokens > 0 ? sizeUsd / sizeTokens : null,
        leverage: collateral > 0 ? sizeUsd / collateral : null,
        unrealized_pnl: 0,
        unrealized_pnl_pct: 0,
        margin: collateral,
        realized_pnl: realized,
        is_open: true,
        raw: p,
      };
    });

    if (positionRows.length > 0) {
      await supabaseAdmin.from("trader_positions").insert(positionRows);
    }

    // Promote tier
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
    console.error("verify-gmx error:", err);
    return new Response(
      JSON.stringify({ error: err.message || "Internal error" }),
      {
        status: 500,
        headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
      },
    );
  }
});
