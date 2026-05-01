/**
 * VOID MARKET — Shared Binance resync driver.
 *
 * Keeps `trader_positions` fresh by hitting the /verify-binance edge
 * function on a 5s interval. Originally lived inside LivePnlWidget which
 * meant `trader_positions` went stale whenever the user wasn't on
 * /profile — breaking the prefill panel and live-position match on
 * /signals. This hook lifts the logic so any route that depends on
 * live position state (currently /signals and /profile) can participate.
 *
 * Single source of truth for resync semantics:
 *   • Only runs when the user has an ACTIVE binance verification
 *   • Fires once on mount, then every 5s while mounted
 *   • Invalidates the ["live-positions", profileId] query on success so
 *     every consumer (LivePnlWidget, prefill panel, signal card) refetches
 *   • `trigger()` returns a promise so callers can `await` a fresh sync
 *     before rendering (publish modal uses this on open)
 *
 * Rate limit budget: 40 weight per call × (60s/5s) = 480 weight/min,
 * well under Binance's 2400/min futures quota.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

const AUTO_RESYNC_MS = 5_000;

// Module-level singleton lock. Multiple hook instances can co-exist
// (LivePnlWidget on /profile + SignalsPage + PublishModal — a user
// navigating between them often mounts two at once). Without this lock,
// each instance's concurrency guard is per-ref and they race: instance A
// clears the is_open rows, instance B also clears (no-op), both insert,
// one wins the unique key — leaving a garbled snapshot until the NEXT
// tick reconciles. The lock funnels every trigger through a single
// in-flight promise so the edge function only ever runs one sync at a
// time across the whole app, and subsequent callers either await the
// in-flight result (when useful) or silently skip.
let inFlightSync: Promise<void> | null = null;

export interface BinanceResyncState {
  /** Whether the user has an active binance verification the driver can poll. */
  hasActiveBinance: boolean;
  /** True while a resync call is in-flight. */
  syncing: boolean;
  /** Epoch ms of the most recent successful resync, or null. */
  lastResyncAt: number | null;
  /**
   * One-shot manual resync. Safe to call even while background loop runs —
   * only one request is in flight at a time (gated by `syncing`).
   */
  trigger: () => Promise<void>;
}

export function useBinanceResync(
  profileId: string | null | undefined,
  options?: { enabled?: boolean; intervalMs?: number },
): BinanceResyncState {
  const qc = useQueryClient();
  const enabled = options?.enabled ?? true;
  const intervalMs = options?.intervalMs ?? AUTO_RESYNC_MS;

  const [syncing, setSyncing] = useState(false);
  const [lastResyncAt, setLastResyncAt] = useState<number | null>(null);

  // Verification presence check — short-circuits the whole driver if the
  // user hasn't connected Binance yet. Cached for 30s since verification
  // rarely changes mid-session.
  const { data: hasActiveBinance = false } = useQuery({
    queryKey: ["has-active-binance", profileId],
    enabled: !!profileId,
    queryFn: async () => {
      const { data } = await supabase
        .from("trader_verifications")
        .select("id, status")
        .eq("trader_id", profileId!)
        .eq("source", "binance")
        .limit(1);
      const v = data?.[0];
      return !!(v && v.status === "active");
    },
    refetchInterval: 30_000,
  });

  // Latest profile id in a ref so the stable `trigger` callback doesn't
  // need to re-create whenever the caller's profileId prop flips (which
  // happens on auth round-trips). `syncing` no longer needs a ref — the
  // module-level `inFlightSync` promise is the source of truth for
  // concurrency across all hook instances.
  const profileIdRef = useRef(profileId);
  profileIdRef.current = profileId;

  const trigger = useCallback(async () => {
    const id = profileIdRef.current;
    if (!id) return;
    // Hitch onto the global in-flight sync if one's already running —
    // awaiting the same promise keeps cache-invalidation consistent for
    // every caller and avoids double RPC weight. If no sync is in
    // flight, we mint a new promise and claim the lock.
    if (inFlightSync) {
      await inFlightSync;
      return;
    }
    setSyncing(true);
    inFlightSync = (async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session) return;
        const res = await fetch(
          `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/verify-binance`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${session.access_token}`,
            },
            body: JSON.stringify({ resync: true }),
          },
        );
        if (res.ok) {
          setLastResyncAt(Date.now());
          qc.invalidateQueries({ queryKey: ["live-positions", id] });
          // /signals uses this key for prefill + match. Invalidate both.
          qc.invalidateQueries({ queryKey: ["my-open-positions", id] });
          qc.invalidateQueries({ queryKey: ["author-positions"] });
        }
      } catch {
        // Network blip — next tick (or next manual trigger) retries
      }
    })();
    try {
      await inFlightSync;
    } finally {
      inFlightSync = null;
      setSyncing(false);
    }
  }, [qc]);

  useEffect(() => {
    if (!enabled || !hasActiveBinance || !profileId) return;
    let cancelled = false;
    const run = () => {
      if (cancelled) return;
      void trigger();
    };
    // Kick off immediately on mount so consumers see fresh data before the
    // first interval fires. This is what the publish modal depends on.
    run();
    const id = setInterval(run, intervalMs);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [enabled, hasActiveBinance, profileId, intervalMs, trigger]);

  return { hasActiveBinance, syncing, lastResyncAt, trigger };
}
