import { Outlet, Link, createRootRoute, HeadContent, Scripts } from "@tanstack/react-router";

import appCss from "../styles.css?url";
import { AppProviders } from "@/components/AppProviders";
import { TopNav } from "@/components/TopNav";
import { Ticker } from "@/components/Ticker";
import { DesktopOnlyGate } from "@/components/DesktopOnlyGate";

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 px-4">
      <div className="font-mono text-[10px] uppercase tracking-[0.3em] text-muted-foreground">
        ERR_404 :: route_not_found
      </div>
      <h1 className="neon-text font-mono text-7xl font-bold">404</h1>
      <p className="font-mono text-sm text-muted-foreground">
        // signal lost in the void
      </p>
      <Link
        to="/"
        className="mt-4 border border-neon bg-neon/10 px-4 py-2 font-mono text-xs uppercase tracking-widest text-neon hover:bg-neon hover:text-primary-foreground"
      >
        ← return home
      </Link>
    </div>
  );
}

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "VOID MARKET — Verifiable Trading Intelligence" },
      {
        name: "description",
        content:
          "Anonymous traders. Verifiable performance. Encrypted alpha. Stake-backed signals on Arbitrum Sepolia, settled by VMT.",
      },
      { name: "author", content: "VOID MARKET" },
      { property: "og:title", content: "VOID MARKET — Verifiable Trading Intelligence" },
      {
        property: "og:description",
        content: "Anonymous traders. Verifiable performance. Encrypted alpha.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "stylesheet", href: appCss }],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
});

function RootShell({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark">
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  return (
    <AppProviders>
      {/* Desktop-only gate sits OUTSIDE the layout chrome so mobile users
          don't briefly flash the (broken) desktop layout behind the gate
          during hydrate. TopNav / Ticker / Outlet / Footer only mount
          after the viewport check decides a ≥1024px session is in play. */}
      <DesktopOnlyGate>
        <div className="flex min-h-screen flex-col">
          <TopNav />
          <Ticker />
          <main className="flex-1">
            <Outlet />
          </main>
          <Footer />
        </div>
      </DesktopOnlyGate>
    </AppProviders>
  );
}

function Footer() {
  return (
    <footer className="border-t border-border bg-surface/40 px-4 py-6 lg:px-6">
      <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
        <div className="flex items-center gap-3">
          <span className="h-1.5 w-1.5 animate-pulse bg-neon" />
          <span>net: arbitrum-sepolia</span>
          <span className="text-border">|</span>
          <span>chain: 421614</span>
          <span className="text-border">|</span>
          <span>privacy: iexec nox</span>
          <span className="text-border">|</span>
          <span>ai: chaingpt</span>
        </div>
        <div>// © void_collective · verifiable · stake-backed · zero kyc</div>
      </div>
    </footer>
  );
}
