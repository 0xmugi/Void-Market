/**
 * ChainGPT client — calls our Supabase Edge Function (`chaingpt-analyze`)
 * which holds the API key server-side and proxies to the Web3 LLM.
 *
 * Why thin: the heavy lifting (auth, prompt building, error normalisation)
 * happens in `supabase/functions/chaingpt-analyze/index.ts`. The browser
 * only sees safe, well-typed JSON.
 */

import { supabase } from "@/integrations/supabase/client";

export type SignalAnalysisInput = {
  signalId: string;
  preview: string;
  pair?: string;
  direction?: "LONG" | "SHORT";
  entry?: number;
  target?: number;
  stop?: number;
  timeframe?: string;
  confidence?: number;
};

export type SignalAnalysisResult = {
  status: true;
  analysis: string;
  credits_used: number;
  model: string;
  /** True when the edge function had to use its heuristic fallback. */
  mock?: boolean;
  /** Human-readable reason for the fallback (e.g. missing API key). */
  hint?: string;
};

export type SignalAnalysisError = {
  error: string;
  hint?: string;
  status?: number;
  detail?: string;
};

/**
 * Request a ChainGPT-powered analysis of a signal preview.
 *
 * Throws on network or upstream errors. Caller should catch and surface
 * a user-friendly toast.
 */
export async function analyzeSignalWithChainGPT(
  input: SignalAnalysisInput,
): Promise<SignalAnalysisResult> {
  const { data, error } = await supabase.functions.invoke<
    SignalAnalysisResult | SignalAnalysisError
  >("chaingpt-analyze", {
    body: input,
  });

  if (error) {
    throw new Error(error.message || "chaingpt-analyze function call failed");
  }
  if (!data) {
    throw new Error("Empty response from chaingpt-analyze");
  }
  if ("error" in data) {
    const hint = data.hint ? ` (${data.hint})` : "";
    throw new Error(`${data.error}${hint}`);
  }
  return data;
}
