import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { TrendingUp, TrendingDown, Activity, RefreshCw } from "lucide-react";
import { useBinanceResync } from "@/hooks/use-binance-resync";

interface LivePnlWidgetProps {
  profileId: string;
}

// DB poll matches the auto-resync write cadence so UI sees new positions
// within ~2s of them being written by the resync driver.
const DB_POLL_MS = 2_000;

function binanceWsBase(network?: string | null) {
  return network === "testnet"
    ? "wss://stream.binancefuture.com"
    : "wss://fstream.binance.com";
}

export function LivePnlWidget({ profileId }: LivePnlWidgetProps) {
  // Sync driver is shared with /signals and PublishModal so every
  // verify-binance call in the app funnels through a single global lock.
  // Before this switch, LivePnlWidget had its own concurrent loop that
  // could race with the other two paths and leave trader_positions in a
  // partial state (e.g. the BTC position briefly missing right after a
  // navigation from /profile to /signals).
  const { syncing: resyncing, lastResyncAt, hasActiveBinance } =
    useBinanceResync(profileId);

  const { data: positions } = useQuery({
    queryKey: ["live-positions", profileId],
    queryFn: async () => {
      const { data } = await supabase
        .from("trader_positions")
        .select("*")
        .eq("trader_id", profileId)
        .eq("is_open", true)
        .order("unrealized_pnl", { ascending: false });
      return data ?? [];
    },
    refetchInterval: DB_POLL_MS,
  });

  // Live mark prices via Binance WebSocket aggTrade streams. Each network
  // (mainnet/testnet) gets ONE combined-stream connection that fans out
  // updates for all symbols. Sub-second tick updates — truly live, no polling.
  const [liveMarks, setLiveMarks] = useState<Record<string, number>>({});
  const wsRefs = useRef<Map<string, WebSocket>>(new Map());

  const liveMarkKey = (positions ?? [])
    .filter((p: any) => p.source === "binance" && !(p.raw as any)?.__demo__)
    .map((p: any) => `${p.network ?? "mainnet"}:${p.pair}`)
    .sort()
    .join(",");

  useEffect(() => {
    if (!liveMarkKey) return;

    // Group symbols by network so each network has one combined WebSocket.
    const byNetwork: Record<string, string[]> = {};
    for (const combo of liveMarkKey.split(",").filter(Boolean)) {
      const [net, sym] = combo.split(":");
      (byNetwork[net] ||= []).push(sym);
    }

    const sockets: WebSocket[] = [];

    for (const [network, symbols] of Object.entries(byNetwork)) {
      const streams = symbols
        .map((s) => `${s.toLowerCase()}@aggTrade`)
        .join("/");
      const url = `${binanceWsBase(network)}/stream?streams=${streams}`;

      const ws = new WebSocket(url);
      sockets.push(ws);
      wsRefs.current.set(network, ws);

      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          // Combined-stream format: { stream: "btcusdt@aggTrade", data: {...} }
          const data = msg?.data ?? msg;
          const sym: string | undefined = data?.s;
          const priceStr: string | undefined = data?.p;
          if (!sym || !priceStr) return;
          const price = parseFloat(priceStr);
          if (Number.isNaN(price)) return;
          const combo = `${network}:${sym}`;
          setLiveMarks((prev) =>
            prev[combo] === price ? prev : { ...prev, [combo]: price },
          );
        } catch {
          // malformed message — ignore tick
        }
      };

      ws.onerror = () => {
        // Connection error — React effect cleanup will reconnect on next render
        // when liveMarkKey changes. For long-lived errors, the WS will close
        // and stay closed until user reloads or positions list changes.
      };
    }

    return () => {
      for (const ws of sockets) {
        try { ws.close(); } catch { /* noop */ }
      }
      wsRefs.current.clear();
    };
  }, [liveMarkKey]);

  // Resolve a position's effective live PnL using the freshest last-price.
  // Formula: (lastPrice − entry) × size for LONG, sign-flipped for SHORT.
  // This matches Binance Demo app + API `unRealizedProfit` semantics.
  // Falls back to DB-stored values if live price isn't available yet.
  function resolveLive(p: any) {
    const combo = `${p.network ?? "mainnet"}:${p.pair}`;
    const livePrice = liveMarks[combo];
    const displayPrice = livePrice ?? Number(p.mark_price);
    const size = Number(p.size);
    const entry = Number(p.entry_price);
    const margin = Number(p.margin);
    const direction = p.direction;

    let pnl: number;
    if (livePrice != null && entry > 0 && size > 0) {
      pnl =
        direction === "LONG"
          ? (livePrice - entry) * size
          : (entry - livePrice) * size;
    } else {
      pnl = Number(p.unrealized_pnl);
    }
    const pnlPct = margin > 0 ? (pnl / margin) * 100 : Number(p.unrealized_pnl_pct);
    return { markPrice: displayPrice, pnl, pnlPct, isLive: livePrice != null };
  }

  // Resync loop + verification presence check are both owned by
  // useBinanceResync now. Nothing to do locally — the hook mounted above
  // drives the 5s cadence and invalidates ["live-positions", profileId]
  // on every successful sync. Keeping this comment as a signpost for the
  // next person wondering where the Binance polling lives.

  const liveRows = (positions ?? []).map((p) => ({ p, ...resolveLive(p) }));
  const totalPnl = liveRows.reduce((s, r) => s + r.pnl, 0);
  const totalMargin = liveRows.reduce((s, r) => s + Number(r.p.margin), 0);
  const pnlPct = totalMargin > 0 ? (totalPnl / totalMargin) * 100 : 0;
  const anyLive = liveRows.some((r) => r.isLive);

  if (!positions || positions.length === 0) {
    return (
      <div className="terminal-frame mb-8">
        <div className="bg-background p-6">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <Activity className="h-4 w-4 text-muted-foreground" />
              <span className="font-mono text-[10px] uppercase tracking-widest text-neon">// live_positions</span>
            </div>
            {hasActiveBinance && (
              <div className="inline-flex items-center gap-1.5 font-mono text-[9px] uppercase tracking-widest text-neon">
                <span className="relative flex h-1.5 w-1.5">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-neon opacity-75" />
                  <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-neon" />
                </span>
                watching binance · 5s
              </div>
            )}
          </div>
          <div className="font-mono text-xs text-muted-foreground">
            {hasActiveBinance
              ? "// no open positions · auto-detect on next trade"
              : "// no open positions · verify exchange to sync"}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="terminal-frame mb-8">
      <div className="bg-background p-6">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-neon" />
            <span className="font-mono text-[10px] uppercase tracking-widest text-neon">// live_positions</span>
          </div>
          <div className="flex items-center gap-3">
            <span className={`font-mono text-sm font-bold ${totalPnl >= 0 ? "text-bull" : "text-bear"}`}>
              {totalPnl >= 0 ? "+" : ""}{totalPnl.toFixed(2)} USD
            </span>
            <span className={`font-mono text-[10px] ${pnlPct >= 0 ? "text-bull" : "text-bear"}`}>
              ({pnlPct >= 0 ? "+" : ""}{pnlPct.toFixed(2)}%)
            </span>
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-neon opacity-75" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-neon" />
            </span>
          </div>
        </div>

        <div className="grid gap-px bg-border">
          <div className="grid grid-cols-8 gap-px bg-border">
            {["pair", "dir", "size", "entry", "mark", "lev", "uPnL", "uPnL%"].map((h) => (
              <div key={h} className="bg-surface-2 px-2 py-1.5 font-mono text-[8px] uppercase tracking-widest text-muted-foreground">
                {h}
              </div>
            ))}
          </div>
          {liveRows.map(({ p, markPrice, pnl, pnlPct: pnlP, isLive }) => {
            const Icon = p.direction === "LONG" ? TrendingUp : TrendingDown;
            return (
              <div key={p.id} className="grid grid-cols-8 gap-px bg-border">
                <div className="bg-background px-2 py-1.5 font-mono text-xs font-semibold text-foreground">{p.pair}</div>
                <div className={`bg-background px-2 py-1.5 font-mono text-xs font-bold ${p.direction === "LONG" ? "text-bull" : "text-bear"}`}>
                  <Icon className="inline h-3 w-3 mr-0.5" />{p.direction}
                </div>
                <div className="bg-background px-2 py-1.5 font-mono text-xs text-foreground">{Number(p.size).toFixed(4)}</div>
                <div className="bg-background px-2 py-1.5 font-mono text-xs text-muted-foreground">${Number(p.entry_price).toFixed(2)}</div>
                <div
                  className={`bg-background px-2 py-1.5 font-mono text-xs ${
                    isLive ? "text-neon" : "text-foreground"
                  }`}
                  title={isLive ? "live mark · public Binance feed" : "cached mark from last resync"}
                >
                  ${markPrice.toFixed(2)}
                </div>
                <div className="bg-background px-2 py-1.5 font-mono text-xs text-muted-foreground">{Number(p.leverage)}x</div>
                <div className={`bg-background px-2 py-1.5 font-mono text-xs font-semibold ${pnl >= 0 ? "text-bull" : "text-bear"}`}>
                  {pnl >= 0 ? "+" : ""}{pnl.toFixed(2)}
                </div>
                <div className={`bg-background px-2 py-1.5 font-mono text-xs ${pnlP >= 0 ? "text-bull" : "text-bear"}`}>
                  {pnlP >= 0 ? "+" : ""}{pnlP.toFixed(2)}%
                </div>
              </div>
            );
          })}
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-3 font-mono text-[9px] text-muted-foreground">
          <span>
            // {anyLive ? "ws live" : "db poll 2s"} · auto-resync 5s · {positions.length} open · sources:{" "}
            {[...new Set(positions.map((p) => p.source))].join(", ")}
          </span>
          {resyncing ? (
            <span className="inline-flex items-center gap-1 text-neon">
              <RefreshCw className="h-2.5 w-2.5 animate-spin" /> syncing
            </span>
          ) : lastResyncAt ? (
            <span className="text-muted-foreground/60">
              last resync: {Math.max(1, Math.round((Date.now() - lastResyncAt) / 1000))}s ago
            </span>
          ) : null}
          {anyLive && (
            <span className="inline-flex items-center gap-1 text-neon">
              <span className="relative flex h-1.5 w-1.5">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-neon opacity-75" />
                <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-neon" />
              </span>
              live
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
