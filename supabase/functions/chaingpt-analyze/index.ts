/**
 * Edge Function: chaingpt-analyze
 *
 * Server-side proxy to the ChainGPT Web3 LLM API.
 *
 * Why a proxy:
 *  - Per ChainGPT best-practices, the API key must never ship to the browser.
 *  - We can apply rate-limiting, content-filtering, and credit accounting in
 *    one place before relaying the call.
 *
 * Configure in Supabase: `supabase secrets set CHAINGPT_API_KEY=sk-...`
 *
 * Request body (POST):
 *   {
 *     "signalId": "uuid",
 *     "preview": "ETH long thesis: ...",
 *     "pair": "ETH",
 *     "direction": "LONG",
 *     "entry": 3500,
 *     "target": 3820,
 *     "stop": 3380,
 *     "timeframe": "24H",
 *     "confidence": 75
 *   }
 *
 * Response (200):
 *   {
 *     "status": true,
 *     "analysis": "...markdown...",
 *     "credits_used": 0.5
 *   }
 */

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const CHAINGPT_ENDPOINT = "https://api.chaingpt.org/chat/stream";

interface AnalyzeRequest {
  signalId?: string;
  preview?: string;
  pair?: string;
  direction?: "LONG" | "SHORT";
  entry?: number;
  target?: number;
  stop?: number;
  timeframe?: string;
  confidence?: number;
}

// Deterministic fallback analysis. Used when the ChainGPT API key is not
// configured OR the upstream call fails — we always return 200 with this
// payload + `mock: true` so the UI never breaks the publish flow. The
// caller can render a small "fallback" pill so the trader knows they're
// looking at a heuristic, not a Web3 LLM.
function buildFallbackAnalysis(req: AnalyzeRequest, reason: string): string {
  const dir = req.direction ?? "?";
  const entry = req.entry ?? null;
  const target = req.target ?? null;
  const stop = req.stop ?? null;
  const rr =
    entry && target && stop
      ? dir === "LONG"
        ? Math.abs(target - entry) / Math.max(0.0001, Math.abs(entry - stop))
        : Math.abs(entry - target) / Math.max(0.0001, Math.abs(stop - entry))
      : 0;
  const stopDist =
    entry && stop ? Math.abs((stop - entry) / entry) * 100 : 0;
  const tgtDist =
    entry && target ? Math.abs((target - entry) / entry) * 100 : 0;

  const flags: string[] = [];
  if (rr < 1) flags.push(`R:R below 1 (${rr.toFixed(2)}) — risk exceeds reward`);
  else if (rr < 1.5) flags.push(`R:R thin (${rr.toFixed(2)}) — limited margin for adverse fills`);
  if (stopDist > 10) flags.push(`stop very wide (${stopDist.toFixed(1)}%) — high single-trade risk`);
  if (stopDist < 0.5 && stopDist > 0) flags.push(`stop very tight (${stopDist.toFixed(2)}%) — slippage-prone`);
  if (tgtDist > 50) flags.push(`target very far (${tgtDist.toFixed(1)}%) — moonshot territory`);
  if ((req.confidence ?? 0) > 90) flags.push("self-stated confidence > 90% — overconfidence flag");

  const previewLen = (req.preview ?? "").length;
  const previewQuality =
    previewLen < 80
      ? "very short — no real thesis, treat as low-information"
      : previewLen < 200
        ? "short — basic thesis only"
        : previewLen < 500
          ? "moderate — actionable summary"
          : "detailed — substantial reasoning provided";

  const consistencyScore = Math.max(
    20,
    Math.min(
      90,
      50 + Math.round(rr * 10) - flags.length * 8 + Math.min(20, previewLen / 25),
    ),
  );

  return [
    `**Setup math** — ${dir} ${req.pair ?? "?"} on ${req.timeframe ?? "?"}.`,
    entry ? `Entry $${entry}, target $${target ?? "—"}, stop $${stop ?? "—"}.` : "",
    rr ? `R:R ${rr.toFixed(2)} · stop ${stopDist.toFixed(1)}% · target ${tgtDist.toFixed(1)}%.` : "",
    "",
    `**Thesis quality** — preview is ${previewQuality}.`,
    "",
    flags.length > 0 ? `**Flags** —\n${flags.map((f) => `- ${f}`).join("\n")}` : "**Flags** — none material.",
    "",
    `**Heuristic consistency score** — ${consistencyScore}/100 that the public preview is consistent with a serious trader.`,
    "",
    `_⚠ Heuristic fallback · ${reason}. Configure \`CHAINGPT_API_KEY\` in Supabase secrets for live Web3 LLM analysis._`,
  ]
    .filter(Boolean)
    .join("\n");
}

function buildPrompt(req: AnalyzeRequest): string {
  const lines: string[] = [
    "You are a senior crypto trading analyst reviewing a stake-backed signal posted on the VOID MARKET protocol (Arbitrum Sepolia, confidential token via iExec Nox).",
    "Be concise (max 220 words), markdown-formatted, and rigorously objective.",
    "Do NOT give financial advice or price predictions. Focus on:",
    "1) thesis quality (what's the angle?)",
    "2) risk/reward sanity (is the R:R math defensible?)",
    "3) red flags (overlevered, vague invalidation, ToS-vague language, bait phrasing)",
    "4) historical analogs (1-2 prior comparable setups in BTC/ETH price action, if any)",
    "5) confidence score 0-100 on whether the public preview looks consistent with a serious trader.",
    "",
    "--- SIGNAL DATA ---",
  ];
  if (req.pair) lines.push(`Pair: ${req.pair}`);
  if (req.direction) lines.push(`Direction: ${req.direction}`);
  if (req.entry != null) lines.push(`Entry: $${req.entry}`);
  if (req.target != null) lines.push(`Target: $${req.target}`);
  if (req.stop != null) lines.push(`Stop: $${req.stop}`);
  if (req.timeframe) lines.push(`Timeframe: ${req.timeframe}`);
  if (req.confidence != null) lines.push(`Trader-stated confidence: ${req.confidence}%`);
  lines.push("");
  lines.push("Public preview (encrypted full thesis is gated):");
  lines.push((req.preview ?? "(no preview provided)").slice(0, 2000));
  lines.push("");
  lines.push("Return your analysis now.");
  return lines.join("\n");
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: CORS_HEADERS });
  }
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "method_not_allowed" }), {
      status: 405,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  let body: AnalyzeRequest;
  try {
    body = await req.json();
  } catch {
    return new Response(JSON.stringify({ error: "invalid_json" }), {
      status: 400,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  // Helper that always returns a 200 with the heuristic payload — used both
  // when the API key is missing AND when the upstream call fails. This way
  // the UI is never blocked by infra config and the trader still gets a
  // useful (clearly-labelled) breakdown.
  const fallbackResponse = (reason: string, status = 200) =>
    new Response(
      JSON.stringify({
        status: true,
        analysis: buildFallbackAnalysis(body, reason),
        credits_used: 0,
        model: "fallback_heuristic",
        mock: true,
        hint: reason,
      }),
      {
        status,
        headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
      },
    );

  const apiKey = Deno.env.get("CHAINGPT_API_KEY");
  if (!apiKey) {
    return fallbackResponse(
      "ChainGPT API key not configured on the edge function",
    );
  }

  const question = buildPrompt(body);

  let upstream: Response;
  try {
    upstream = await fetch(CHAINGPT_ENDPOINT, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "general_assistant",
        question,
        chatHistory: "off",
      }),
    });
  } catch (e: any) {
    return fallbackResponse(`ChainGPT network error: ${e?.message ?? "fetch failed"}`);
  }

  if (!upstream.ok) {
    const errText = await upstream.text().catch(() => "");
    return fallbackResponse(
      `ChainGPT upstream ${upstream.status} — ${errText.slice(0, 200) || "no detail"}`,
    );
  }

  // ChainGPT's /chat/stream returns either a JSON blob (if not consumed as
  // a stream) or a text/event-stream. We treat it as text and try JSON
  // first; if it's a streamed response we concatenate the chunks.
  const raw = await upstream.text();
  let analysis = "";

  try {
    const parsed = JSON.parse(raw) as { status?: boolean; data?: { bot?: string } };
    analysis = parsed?.data?.bot ?? "";
  } catch {
    // Streamed response — best-effort concat (chunks separated by newlines)
    analysis = raw
      .split(/\r?\n/)
      .map((line) => line.replace(/^data:\s*/, "").trim())
      .filter((line) => line.length > 0 && line !== "[DONE]")
      .join("");
  }

  if (!analysis) {
    return fallbackResponse("ChainGPT returned an empty analysis (check credits)");
  }

  return new Response(
    JSON.stringify({
      status: true,
      analysis,
      credits_used: 0.5,
      model: "general_assistant",
      mock: false,
    }),
    {
      status: 200,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    },
  );
});
