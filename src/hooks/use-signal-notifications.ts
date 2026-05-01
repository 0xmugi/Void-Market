import { useEffect, useRef } from "react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";

/**
 * Subscribes to realtime changes on the signals table.
 * When a signal's outcome changes to 'win' or 'loss', show a toast notification.
 */
export function useSignalNotifications(profileId: string | undefined) {
  const subRef = useRef<ReturnType<typeof supabase.channel> | null>(null);

  useEffect(() => {
    if (!profileId) return;

    const channel = supabase
      .channel(`signal-alerts-${profileId}`)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "signals",
          filter: `author_id=eq.${profileId}`,
        },
        (payload) => {
          const newRow = payload.new as any;
          const oldRow = payload.old as any;

          // Only fire when outcome actually changes
          if (newRow.outcome === oldRow.outcome) return;

          if (newRow.outcome === "win") {
            toast.success(`🎯 TARGET HIT — ${newRow.pair ?? newRow.asset} ${newRow.direction}`, {
              description: `Signal "${newRow.title}" reached target! PnL: ${newRow.pnl_percent ? `+${newRow.pnl_percent}%` : "calculating..."}`,
              duration: 8000,
            });
          } else if (newRow.outcome === "loss") {
            toast.error(`🛑 STOP HIT — ${newRow.pair ?? newRow.asset} ${newRow.direction}`, {
              description: `Signal "${newRow.title}" hit stop loss. ${newRow.pnl_percent ? `${newRow.pnl_percent}%` : ""}`,
              duration: 8000,
            });
          } else if (newRow.outcome === "expired") {
            toast.warning(`⏰ EXPIRED — ${newRow.pair ?? newRow.asset} ${newRow.direction}`, {
              description: `Signal "${newRow.title}" expired without hitting target or stop.`,
              duration: 6000,
            });
          }
        }
      )
      .subscribe();

    subRef.current = channel;

    return () => {
      channel.unsubscribe();
    };
  }, [profileId]);
}
