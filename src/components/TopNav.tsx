import { Link } from "@tanstack/react-router";
import { ConnectWallet } from "./ConnectWallet";
import { NetworkBadge } from "./NetworkBadge";
import { Activity, Radio, Vote, User, Menu, X, Trophy, Droplet, BookOpen, History as HistoryIcon } from "lucide-react";
import { useState } from "react";

// Nav order is intentional. The first three slots are the trader's daily
// loop: live stream → marketplace → outcome ledger. Then the trust /
// support pages, then docs, profile pinned last so it's always reachable.
//
// History replaced the old /rooms entry — rooms was an intel-feed concept
// backed by mostly-synthetic data. The global history view is what
// traders actually use to vet authors before buying ("show me your last
// five closed signals"), so it earned the slot.
const NAV = [
  { to: "/feed", label: "feed", icon: Radio },
  { to: "/signals", label: "signals", icon: Activity },
  { to: "/history", label: "history", icon: HistoryIcon },
  { to: "/leaderboard", label: "ranks", icon: Trophy },
  { to: "/governance", label: "gov", icon: Vote },
  { to: "/faucet", label: "faucet", icon: Droplet },
  { to: "/docs", label: "docs", icon: BookOpen },
  { to: "/profile", label: "profile", icon: User },
] as const;

export function TopNav() {
  const [open, setOpen] = useState(false);

  return (
    <header className="sticky top-0 z-40 border-b border-border bg-background/80 backdrop-blur-md">
      <div className="mx-auto flex h-14 max-w-[1600px] items-center justify-between px-4 lg:px-6">
        <Link to="/" className="group flex items-center gap-3">
          <div className="relative">
            <div className="grid h-8 w-8 place-items-center border border-neon bg-neon/10 font-mono text-xs font-bold text-neon">
              ⊟
            </div>
            <span className="absolute -right-1 -top-1 h-1.5 w-1.5 animate-pulse bg-neon" />
          </div>
          <div className="leading-tight">
            <div className="font-mono text-sm font-bold tracking-tight text-foreground">
              VOID<span className="text-neon">·</span>MARKET
            </div>
            <div className="font-mono text-[9px] uppercase tracking-[0.2em] text-muted-foreground">
              verifiable trading intelligence
            </div>
          </div>
        </Link>

        <nav className="hidden items-center gap-1 lg:flex">
          {NAV.map((item) => (
            <Link
              key={item.to}
              to={item.to}
              className="group relative flex items-center gap-2 px-3 py-2 font-mono text-xs uppercase tracking-widest text-muted-foreground transition hover:text-neon"
              activeProps={{ className: "!text-neon" }}
            >
              <item.icon className="h-3.5 w-3.5" />
              {item.label}
              <span className="absolute inset-x-3 bottom-1 hidden h-px bg-neon group-[.\\!text-neon]:block" />
            </Link>
          ))}
        </nav>

        <div className="flex items-center gap-2">
          <NetworkBadge />
          <ConnectWallet compact />
          <button
            onClick={() => setOpen((o) => !o)}
            className="border border-border bg-surface p-2 text-foreground lg:hidden"
            aria-label="menu"
          >
            {open ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {open && (
        <div className="border-t border-border bg-surface lg:hidden">
          <nav className="grid grid-cols-2 gap-px bg-border">
            {NAV.map((item) => (
              <Link
                key={item.to}
                to={item.to}
                onClick={() => setOpen(false)}
                className="flex items-center gap-2 bg-background px-4 py-3 font-mono text-xs uppercase tracking-widest text-muted-foreground"
                activeProps={{ className: "!text-neon !bg-neon/5" }}
              >
                <item.icon className="h-3.5 w-3.5" />
                {item.label}
              </Link>
            ))}
          </nav>
        </div>
      )}
    </header>
  );
}
