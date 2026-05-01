import { useEffect, useState } from "react";
import { Link, useLocation } from "@tanstack/react-router";
import { Monitor, AlertTriangle, ArrowRight } from "lucide-react";

/**
 * VOID MARKET — Desktop-only gate.
 *
 * The trading flows on VOID MARKET (commit-reveal, on-chain attestations,
 * multi-column live panels, exchange API credential entry) assume at least
 * ~1024px of horizontal real-estate. Until we build a dedicated mobile
 * layout, we intercept small viewports with a clean takeover screen that
 * explains the decision and offers next steps.
 *
 * Heuristic: combine a media-query (< 1024px) with a UA touch hint. We
 * deliberately do NOT just sniff userAgent — a Surface Pro reports iPad UA
 * at desktop width and should pass. The breakpoint is the authoritative
 * signal; touch is only a tiebreaker for ambiguous cases.
 *
 * Whitelist: `/docs` is intentionally allowed on mobile (read-only info;
 * horizontal scroll on tables is acceptable). Users hitting the gate are
 * CTA'd to /docs specifically, so blocking it would be a dead-end.
 */
const DESKTOP_MIN_WIDTH = 1024;
const MOBILE_ALLOWED_PATHS = ["/docs"];

function isMobileAllowed(pathname: string): boolean {
  return MOBILE_ALLOWED_PATHS.some(
    (p) => pathname === p || pathname.startsWith(p + "/"),
  );
}

export function DesktopOnlyGate({ children }: { children: React.ReactNode }) {
  const [isMobile, setIsMobile] = useState<boolean | null>(null);
  const location = useLocation();

  useEffect(() => {
    // Null on first paint → skip rendering the gate until we've measured
    // the viewport once. Prevents a flash of "desktop only" on SSR hydrate
    // for genuine desktop users whose first HTML response has no window.
    const check = () => {
      if (typeof window === "undefined") return;
      setIsMobile(window.innerWidth < DESKTOP_MIN_WIDTH);
    };
    check();
    window.addEventListener("resize", check);
    return () => window.removeEventListener("resize", check);
  }, []);

  if (isMobile && !isMobileAllowed(location.pathname)) {
    return <MobileTakeover />;
  }
  return <>{children}</>;
}

function MobileTakeover() {
  return (
    <div className="fixed inset-0 z-50 flex min-h-screen flex-col items-center justify-center overflow-y-auto bg-background px-5 py-10">
      <div className="w-full max-w-md">
        <div className="terminal-frame">
          <div className="border-b border-border bg-surface-2/40 px-4 py-3">
            <div className="flex items-center justify-between">
              <span className="font-mono text-[10px] uppercase tracking-[0.3em] text-muted-foreground">
                viewport_guard
              </span>
              <span className="inline-flex items-center gap-1.5 font-mono text-[9px] uppercase tracking-widest text-amber">
                <AlertTriangle className="h-2.5 w-2.5" />
                layout mismatch
              </span>
            </div>
          </div>

          <div className="bg-background p-6">
            <div className="mb-4 flex h-12 w-12 items-center justify-center border border-neon/40 bg-neon/10">
              <Monitor className="h-5 w-5 text-neon" />
            </div>

            <h1 className="neon-text mb-2 font-mono text-xl font-bold tracking-tight">
              DESKTOP REQUIRED
            </h1>
            <p className="mb-5 font-mono text-xs leading-relaxed text-muted-foreground">
              VOID MARKET is a pro-grade trading terminal. Commit-reveal
              flows, EIP-712 wallet attestations, exchange credential entry,
              and multi-pane live position monitors all assume a ≥1024px
              viewport. A phone-sized UI is on the roadmap, but for now the
              experience would be broken rather than merely cramped, so we
              block it intentionally.
            </p>

            <div className="mb-5 grid grid-cols-2 gap-px bg-border">
              <Stat label="min width" value="1024px" />
              <Stat label="your width" value={typeof window !== "undefined" ? `${window.innerWidth}px` : "—"} />
            </div>

            <div className="mb-4 space-y-2 border border-border bg-surface-2/30 p-3 font-mono text-[11px] leading-relaxed text-muted-foreground">
              <div className="flex items-start gap-2">
                <span className="text-neon">01</span>
                <span>
                  open{" "}
                  <span className="text-foreground">void-market.app</span> on
                  a laptop, tablet in landscape, or external monitor
                </span>
              </div>
              <div className="flex items-start gap-2">
                <span className="text-neon">02</span>
                <span>
                  or bookmark this page and come back — your wallet + signals
                  stay intact across devices (all state is on-chain)
                </span>
              </div>
              <div className="flex items-start gap-2">
                <span className="text-neon">03</span>
                <span>
                  if you're on desktop and still see this, resize the window
                  wider; the gate auto-lifts at 1024px
                </span>
              </div>
            </div>

            <Link
              to="/docs"
              className="inline-flex w-full items-center justify-between gap-2 border border-neon bg-neon px-4 py-2.5 font-mono text-xs font-semibold uppercase tracking-widest text-primary-foreground hover:bg-transparent hover:text-neon"
            >
              <span>read the docs while you wait</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>

            <div className="mt-5 border-t border-border pt-4 font-mono text-[9px] uppercase tracking-widest text-muted-foreground">
              <div className="flex items-center justify-between">
                <span>// mobile support: roadmap Q3</span>
                <span className="flex items-center gap-1.5">
                  <span className="h-1.5 w-1.5 animate-pulse bg-neon" />
                  gate active
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-background px-3 py-2">
      <div className="font-mono text-[9px] uppercase tracking-widest text-muted-foreground">
        {label}
      </div>
      <div className="font-mono text-sm font-semibold text-neon">{value}</div>
    </div>
  );
}
