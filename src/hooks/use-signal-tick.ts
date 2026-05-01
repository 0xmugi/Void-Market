/**
 * Client-side tick driver. Calls /hooks/tick-signals every 30s while the user
 * is on /feed or /signals. Stand-in for proper Worker cron (deferred).
 */
import { useEffect } from "react";

export function useSignalTick(enabled = true, intervalMs = 30_000) {
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const run = () => {
      if (cancelled) return;
      fetch("/hooks/tick-signals", { method: "POST" }).catch(() => {});
    };
    run();
    const i = setInterval(run, intervalMs);
    return () => {
      cancelled = true;
      clearInterval(i);
    };
  }, [enabled, intervalMs]);
}
