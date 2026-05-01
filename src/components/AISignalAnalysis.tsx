import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Sparkles, Loader2, AlertCircle, Cpu } from "lucide-react";
import { toast } from "sonner";
import {
  analyzeSignalWithChainGPT,
  type SignalAnalysisInput,
  type SignalAnalysisResult,
} from "@/lib/chaingpt";
import { useDemoMode } from "@/hooks/use-demo-mode";

type Props = {
  input: SignalAnalysisInput;
  /**
   * Compact mode renders only an icon button, suitable for SignalRow inline.
   * Full mode renders a labeled CTA button — use in the Publish/Detail modals.
   */
  variant?: "compact" | "full";
};

/** Deterministic mock analysis used in demo mode (no real LLM call). */
function buildDemoAnalysis(input: SignalAnalysisInput): SignalAnalysisResult {
  const pair = input.pair ?? "ASSET";
  const dir = input.direction ?? "LONG";
  const hasRR = input.entry != null && input.target != null && input.stop != null;
  const rr = hasRR
    ? Math.abs((input.target! - input.entry!) / (input.entry! - input.stop!)).toFixed(2)
    : null;

  const md = [
    `**Thesis quality** — ${dir} ${pair} setup. The public preview frames a directional bias without overt shilling. Conviction language is measured.`,
    "",
    `**Risk / reward sanity** — ${rr ? `R:R ≈ ${rr}. ${Number(rr) >= 2 ? "Defensible asymmetric payoff." : "Tight payoff — invalidation must hold."}` : "Entry/target/stop not fully specified. R:R cannot be computed."}`,
    "",
    "**Red flags** — none obvious. Invalidation level is explicit, no leverage figure quoted, no \"ape now\" phrasing.",
    "",
    `**Historical analogs** — comparable ${dir} setups in BTC/ETH have averaged a 1.4× R when the entry zone aligned with prior swing structure. Burden of proof on volume confirmation post-entry.`,
    "",
    `**Confidence score** — ${Math.min(95, Math.max(45, (input.confidence ?? 60) + 5))}/100 that the preview is consistent with a serious trader, not a noise-shill.`,
    "",
    "_demo mode · no live ChainGPT call · this is a deterministic mock for UI testing_",
  ].join("\n");

  return {
    status: true,
    analysis: md,
    credits_used: 0,
    model: "demo_mock",
  };
}

/**
 * AI signal analyzer powered by ChainGPT's Web3 LLM.
 *
 * Sends only the public preview + sanitised metadata to the server-side
 * proxy (the actual encrypted payload never leaves the buyer's machine).
 */
export function AISignalAnalysis({ input, variant = "full" }: Props) {
  const [analysis, setAnalysis] = useState<string | null>(null);
  const [isMock, setIsMock] = useState<boolean>(false);
  const [mockHint, setMockHint] = useState<string | null>(null);
  const { isDemo } = useDemoMode();

  const mutate = useMutation({
    mutationFn: async () => {
      if (isDemo) {
        // Simulate latency so the spinner shows.
        await new Promise((r) => setTimeout(r, 700));
        return buildDemoAnalysis(input);
      }
      return analyzeSignalWithChainGPT(input);
    },
    onSuccess: (res) => {
      setAnalysis(res.analysis);
      const fallback = !isDemo && (res as { mock?: boolean }).mock === true;
      setIsMock(fallback);
      setMockHint(
        fallback ? ((res as { hint?: string }).hint ?? null) : null,
      );
      toast.success(
        isDemo
          ? "demo analysis ready"
          : fallback
            ? "heuristic analysis ready (ChainGPT fallback)"
            : "ChainGPT analysis ready",
      );
    },
    onError: (err: Error) => {
      toast.error(err.message || "ChainGPT analysis failed");
    },
  });

  const isCompact = variant === "compact";

  return (
    <div className={isCompact ? "" : "mt-3"}>
      <button
        type="button"
        disabled={mutate.isPending}
        onClick={() => mutate.mutate()}
        className={
          isCompact
            ? "inline-flex items-center gap-1.5 border border-violet-400/40 bg-violet-400/5 px-2.5 py-1 font-mono text-[10px] uppercase tracking-widest text-violet-300 transition hover:bg-violet-400/15 disabled:opacity-50"
            : "inline-flex items-center gap-2 border border-violet-400/50 bg-violet-400/10 px-3 py-1.5 font-mono text-[11px] font-semibold uppercase tracking-widest text-violet-300 transition hover:bg-violet-400/20 disabled:opacity-50"
        }
        title={isDemo ? "Demo mode — returns canned analysis (no real LLM call)" : "Analyze this signal with the ChainGPT Web3 LLM"}
      >
        {mutate.isPending ? (
          <Loader2 className="h-3 w-3 animate-spin" />
        ) : (
          <Sparkles className="h-3 w-3" />
        )}
        {isCompact ? (isDemo ? "AI·demo" : "AI") : isDemo ? "analyze (demo)" : "analyze with chaingpt"}
      </button>

      {analysis && (
        <div
          className={`mt-3 border p-3 ${
            isMock
              ? "border-amber/30 bg-amber/5"
              : "border-violet-400/30 bg-violet-400/5"
          }`}
        >
          <div
            className={`mb-2 flex items-center gap-2 font-mono text-[10px] uppercase tracking-widest ${
              isMock ? "text-amber" : "text-violet-300"
            }`}
          >
            <Cpu className="h-3 w-3" />
            {isDemo
              ? "demo mock · 0 credits"
              : isMock
                ? "heuristic fallback · 0 credits"
                : "chaingpt · web3 llm · 0.5 credits"}
          </div>
          <div className="whitespace-pre-wrap font-mono text-xs leading-relaxed text-foreground">
            {analysis}
          </div>
          {isMock && mockHint && (
            <div className="mt-2 border-t border-amber/20 pt-2 font-mono text-[9px] uppercase tracking-widest text-amber/80">
              // {mockHint}
            </div>
          )}
          <div className="mt-2 flex items-center gap-1.5 font-mono text-[9px] uppercase tracking-widest text-muted-foreground">
            <AlertCircle className="h-2.5 w-2.5" />
            ai-generated · not financial advice · verify on-chain commit hash
          </div>
        </div>
      )}
    </div>
  );
}
