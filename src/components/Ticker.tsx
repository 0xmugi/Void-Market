import { useEffect, useState } from "react";

const TICKERS = [
  { sym: "BTC", px: 67_842, chg: 1.24 },
  { sym: "ETH", px: 3_512, chg: -0.42 },
  { sym: "SOL", px: 184, chg: 4.18 },
  { sym: "ARB", px: 0.82, chg: -2.11 },
  { sym: "VMT", px: 12.4, chg: 8.92 },
  { sym: "DOGE", px: 0.142, chg: 0.68 },
  { sym: "WIF", px: 2.31, chg: -3.4 },
  { sym: "PEPE", px: 0.0000089, chg: 12.4 },
  { sym: "AVAX", px: 28.4, chg: 0.91 },
  { sym: "LINK", px: 14.2, chg: -1.02 },
];

export function Ticker() {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const i = setInterval(() => setTick((t) => t + 1), 1800);
    return () => clearInterval(i);
  }, []);

  const items = TICKERS.map((t) => ({
    ...t,
    px: t.px * (1 + (Math.sin(tick + t.sym.length) * 0.0008)),
  }));

  return (
    <div className="overflow-hidden border-y border-border bg-surface/60 py-2">
      <div className="ticker flex w-max gap-8 whitespace-nowrap font-mono text-[11px]">
        {[...items, ...items].map((t, i) => (
          <span key={i} className="inline-flex items-center gap-2">
            <span className="text-muted-foreground">{t.sym}</span>
            <span className="text-foreground">
              ${t.px < 1 ? t.px.toFixed(t.px < 0.001 ? 7 : 4) : t.px.toFixed(2)}
            </span>
            <span className={t.chg >= 0 ? "text-bull" : "text-bear"}>
              {t.chg >= 0 ? "▲" : "▼"} {Math.abs(t.chg).toFixed(2)}%
            </span>
            <span className="text-border">·</span>
          </span>
        ))}
      </div>
    </div>
  );
}
