import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  BookOpen,
  Compass,
  Lock,
  ShieldCheck,
  Activity,
  Trophy,
  Vote,
  Droplet,
  Cpu,
  KeyRound,
  Eye,
  Hash,
  GitBranch,
  Zap,
  Database,
  Code as CodeIcon,
  TrendingUp,
  Search,
  ChevronRight,
  Menu,
  X,
} from "lucide-react";

/**
 * /docs — full GitBook-style documentation route.
 *
 * The whole site is rendered as one long-scroll page with a left sidebar
 * (table-of-contents) and an active-section highlight tied to the current
 * scroll position. We deliberately keep all docs as in-tree React (not
 * MDX) so we can reference live config (CONTRACTS addresses, scoring
 * formulas) without going stale.
 */
export const Route = createFileRoute("/docs")({
  head: () => ({
    meta: [
      { title: "Docs — VOID MARKET" },
      {
        name: "description",
        content:
          "Full documentation of VOID MARKET: architecture, scoring, commit-reveal, iExec Nox confidential stake, exchange verification, ChainGPT triage.",
      },
    ],
  }),
  component: DocsPage,
});

// ────────────────────────────────────────────────────────────────────────────
// Section registry — drives the left-sidebar TOC and the active-section
// scroll highlight. Keep order = render order in the page.
// ────────────────────────────────────────────────────────────────────────────

interface Section {
  id: string;
  label: string;
  icon: typeof BookOpen; // any lucide icon — they all share the same prop signature
  group: string;
}

const SECTIONS: Section[] = [
  { id: "intro", label: "What is VOID MARKET", icon: Compass, group: "Start" },
  { id: "quickstart", label: "Quick start", icon: Zap, group: "Start" },
  { id: "architecture", label: "Architecture", icon: GitBranch, group: "Start" },

  { id: "publish", label: "Publish a signal", icon: Activity, group: "Trader flow" },
  { id: "stake", label: "Confidential stake (Nox)", icon: Lock, group: "Trader flow" },
  { id: "commit-reveal", label: "Commit-reveal scheme", icon: Hash, group: "Trader flow" },
  { id: "reveal", label: "Reveal & verification", icon: Eye, group: "Trader flow" },

  { id: "feed", label: "Feed", icon: BookOpen, group: "Buyer flow" },
  { id: "buy", label: "Buy a signal", icon: KeyRound, group: "Buyer flow" },
  { id: "decrypt", label: "Decrypt payload", icon: KeyRound, group: "Buyer flow" },

  { id: "scoring", label: "Trader scoring", icon: TrendingUp, group: "Reputation" },
  { id: "winrate", label: "Winrate & R-multiple", icon: TrendingUp, group: "Reputation" },
  { id: "badges", label: "Badges", icon: ShieldCheck, group: "Reputation" },
  { id: "verification", label: "Exchange verification", icon: ShieldCheck, group: "Reputation" },

  { id: "exchanges", label: "Binance / DEX APIs", icon: Database, group: "Integrations" },
  { id: "chaingpt", label: "ChainGPT AI triage", icon: Cpu, group: "Integrations" },
  { id: "iexec", label: "iExec Nox", icon: Lock, group: "Integrations" },

  { id: "contracts", label: "Smart contracts", icon: CodeIcon, group: "Protocol" },
  { id: "oracle", label: "Outcome oracle", icon: Activity, group: "Protocol" },
  { id: "escrow", label: "Escrow split rules", icon: Trophy, group: "Protocol" },
  { id: "governance", label: "Governance", icon: Vote, group: "Protocol" },

  { id: "faucet", label: "VMT faucet", icon: Droplet, group: "Reference" },
  { id: "addresses", label: "Contract addresses", icon: Hash, group: "Reference" },
  { id: "endpoints", label: "Edge function endpoints", icon: Database, group: "Reference" },
  { id: "glossary", label: "Glossary", icon: BookOpen, group: "Reference" },
];

const SIDEBAR_GROUPS = Array.from(
  new Map(SECTIONS.map((s) => [s.group, true])).keys(),
);

// ────────────────────────────────────────────────────────────────────────────
// Page
// ────────────────────────────────────────────────────────────────────────────

function DocsPage() {
  const [active, setActive] = useState<string>(SECTIONS[0].id);
  const [search, setSearch] = useState("");
  // Mobile drawer state. Default closed so the page opens with content first,
  // which is what a phone user actually wants — the sidebar is 24 entries
  // long and would eat the whole first viewport before any docs load.
  const [mobileOpen, setMobileOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const filteredSections = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return SECTIONS;
    return SECTIONS.filter(
      (s) =>
        s.label.toLowerCase().includes(q) ||
        s.id.toLowerCase().includes(q) ||
        s.group.toLowerCase().includes(q),
    );
  }, [search]);

  // Scroll-spy: report the section closest to the top as active.
  useEffect(() => {
    const handler = () => {
      const ys = SECTIONS.map((s) => {
        const el = document.getElementById(s.id);
        if (!el) return { id: s.id, top: Number.POSITIVE_INFINITY };
        const r = el.getBoundingClientRect();
        return { id: s.id, top: Math.abs(r.top - 80) };
      });
      ys.sort((a, b) => a.top - b.top);
      if (ys[0]) setActive(ys[0].id);
    };
    handler();
    window.addEventListener("scroll", handler, { passive: true });
    return () => window.removeEventListener("scroll", handler);
  }, []);

  // Auto-close the mobile drawer on resize up to desktop so the state
  // doesn't get stuck (and on desktop the drawer is hidden by CSS anyway).
  useEffect(() => {
    const onResize = () => {
      if (typeof window !== "undefined" && window.innerWidth >= 1024) {
        setMobileOpen(false);
      }
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Lock body scroll while the mobile drawer is open so the page beneath
  // doesn't jostle under the fixed overlay.
  useEffect(() => {
    if (!mobileOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [mobileOpen]);

  const goto = (id: string) => {
    const el = document.getElementById(id);
    if (!el) return;
    // Bigger offset on mobile because the sticky section pill eats ~44px
    const offset = typeof window !== "undefined" && window.innerWidth < 1024 ? 120 : 70;
    const top = el.getBoundingClientRect().top + window.scrollY - offset;
    window.scrollTo({ top, behavior: "smooth" });
    setMobileOpen(false);
  };

  const activeSection = SECTIONS.find((s) => s.id === active);

  return (
    <div ref={containerRef} className="mx-auto max-w-[1600px] px-4 py-6 lg:px-6 lg:py-8">
      {/* ────────── Mobile top bar ──────────
          Sticky pill showing the active section + hamburger to open the TOC
          drawer. Hidden at lg+, where the real sidebar takes over. */}
      <div className="sticky top-0 z-30 -mx-4 mb-4 border-b border-border bg-background/95 px-4 py-2 backdrop-blur lg:hidden">
        <button
          type="button"
          onClick={() => setMobileOpen(true)}
          className="flex w-full items-center gap-3 border border-border bg-surface-2 px-3 py-2 text-left font-mono text-xs"
        >
          <Menu className="h-4 w-4 text-neon" />
          <span className="flex min-w-0 flex-1 items-center gap-2 truncate">
            <span className="text-[9px] uppercase tracking-widest text-muted-foreground">
              docs ·
            </span>
            {activeSection?.icon && (
              <activeSection.icon className="h-3 w-3 flex-shrink-0 text-neon" />
            )}
            <span className="truncate text-foreground">
              {activeSection?.label ?? "contents"}
            </span>
          </span>
          <span className="font-mono text-[9px] uppercase tracking-widest text-muted-foreground">
            open
          </span>
        </button>
      </div>

      <div className="grid gap-6 lg:grid-cols-[260px_1fr]">
        {/* ────────── Desktop sidebar ────────── */}
        <aside className="hidden lg:sticky lg:top-20 lg:block lg:max-h-[calc(100vh-6rem)] lg:overflow-y-auto">
          <SidebarPanel
            search={search}
            setSearch={setSearch}
            filteredSections={filteredSections}
            active={active}
            onGoto={goto}
          />
        </aside>

        {/* ────────── Mobile drawer overlay ────────── */}
        {mobileOpen && (
          <div className="fixed inset-0 z-40 flex lg:hidden">
            <button
              type="button"
              aria-label="close navigation"
              className="flex-1 bg-background/80 backdrop-blur-sm"
              onClick={() => setMobileOpen(false)}
            />
            <div className="w-[min(320px,85vw)] overflow-y-auto border-l border-border bg-background">
              <div className="flex items-center justify-between border-b border-border px-3 py-2">
                <span className="font-mono text-[10px] uppercase tracking-widest text-neon">
                  // void_docs · v1
                </span>
                <button
                  type="button"
                  onClick={() => setMobileOpen(false)}
                  className="text-muted-foreground hover:text-foreground"
                  aria-label="close"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <SidebarPanel
                search={search}
                setSearch={setSearch}
                filteredSections={filteredSections}
                active={active}
                onGoto={goto}
                variant="drawer"
              />
            </div>
          </div>
        )}

        {/* ────────── Main content ────────── */}
        <main className="prose-docs min-w-0 max-w-3xl">
          <DocHeader />
          <DocsBody />
        </main>
      </div>
    </div>
  );
}

/**
 * Shared sidebar body. Rendered inline on desktop inside a sticky `<aside>`,
 * and rendered inside the mobile drawer overlay. The `variant` prop only
 * changes outer chrome — search + nav layout are identical, so the user
 * learns one UI.
 */
function SidebarPanel({
  search,
  setSearch,
  filteredSections,
  active,
  onGoto,
  variant = "inline",
}: {
  search: string;
  setSearch: (v: string) => void;
  filteredSections: Section[];
  active: string;
  onGoto: (id: string) => void;
  variant?: "inline" | "drawer";
}) {
  const frame = variant === "inline" ? "terminal-frame" : "";
  return (
    <div className={`${frame} mb-4`}>
      <div className="border-b border-border bg-background p-3">
        {variant === "inline" && (
          <div className="mb-2 flex items-center gap-2 font-mono text-[10px] uppercase tracking-widest text-neon">
            <BookOpen className="h-3 w-3" /> // void_docs · v1
          </div>
        )}
        <div className="relative">
          <Search className="absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-muted-foreground" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="search docs…"
            className="w-full border border-border bg-surface-2 py-1.5 pl-7 pr-2 font-mono text-xs text-foreground placeholder:text-muted-foreground focus:border-neon focus:outline-none"
          />
        </div>
      </div>

      <nav className="bg-background p-3 font-mono text-xs">
        {SIDEBAR_GROUPS.map((group) => {
          const items = filteredSections.filter((s) => s.group === group);
          if (items.length === 0) return null;
          return (
            <div key={group} className="mb-3">
              <div className="mb-1 font-mono text-[9px] uppercase tracking-widest text-muted-foreground">
                {group}
              </div>
              {items.map((s) => {
                const isActive = active === s.id;
                return (
                  <button
                    key={s.id}
                    onClick={() => onGoto(s.id)}
                    className={`flex w-full items-center gap-2 px-2 py-1.5 text-left transition ${
                      isActive
                        ? "border-l-2 border-neon bg-neon/5 text-neon"
                        : "border-l-2 border-transparent text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    <s.icon className="h-3 w-3 flex-shrink-0" />
                    <span className="truncate">{s.label}</span>
                    {isActive && (
                      <ChevronRight className="ml-auto h-3 w-3" />
                    )}
                  </button>
                );
              })}
            </div>
          );
        })}
      </nav>
    </div>
  );
}

// ────────────────────────────────────────────────────────────────────────────
// Reusable doc atoms
// ────────────────────────────────────────────────────────────────────────────

function H2({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <h2
      id={id}
      className="mt-12 scroll-mt-20 border-l-4 border-neon pl-3 font-mono text-xl font-bold uppercase tracking-tight text-foreground"
    >
      {children}
    </h2>
  );
}

function H3({ children }: { children: React.ReactNode }) {
  return (
    <h3 className="mt-6 font-mono text-sm font-semibold uppercase tracking-widest text-neon">
      {children}
    </h3>
  );
}

function P({ children }: { children: React.ReactNode }) {
  return (
    <p className="mt-3 font-mono text-sm leading-relaxed text-foreground/90">
      {children}
    </p>
  );
}

function Code({ children }: { children: React.ReactNode }) {
  return (
    <code className="border border-border bg-surface-2 px-1 py-px font-mono text-xs text-amber">
      {children}
    </code>
  );
}

function Pre({ children }: { children: React.ReactNode }) {
  return (
    <pre className="mt-3 overflow-x-auto border border-border bg-surface-2 p-3 font-mono text-[11px] leading-relaxed text-foreground/90">
      {children}
    </pre>
  );
}

function Callout({
  variant = "info",
  children,
  title,
}: {
  variant?: "info" | "warn" | "ok";
  title?: string;
  children: React.ReactNode;
}) {
  const palette = {
    info: { border: "border-neon/40", bg: "bg-neon/5", text: "text-neon" },
    warn: { border: "border-amber/40", bg: "bg-amber/5", text: "text-amber" },
    ok: { border: "border-bull/40", bg: "bg-bull/5", text: "text-bull" },
  }[variant];
  return (
    <div className={`mt-4 border ${palette.border} ${palette.bg} p-3`}>
      {title && (
        <div
          className={`mb-1 font-mono text-[10px] uppercase tracking-widest ${palette.text}`}
        >
          // {title}
        </div>
      )}
      <div className="font-mono text-xs leading-relaxed text-foreground/90">
        {children}
      </div>
    </div>
  );
}

function Table({
  cols,
  rows,
}: {
  cols: string[];
  rows: (string | React.ReactNode)[][];
}) {
  return (
    <div className="mt-3 overflow-x-auto">
      <table className="min-w-full border-collapse border border-border font-mono text-xs">
        <thead>
          <tr className="bg-surface-2">
            {cols.map((c) => (
              <th
                key={c}
                className="border border-border px-3 py-2 text-left font-mono text-[10px] uppercase tracking-widest text-muted-foreground"
              >
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="even:bg-surface/30">
              {r.map((c, j) => (
                <td
                  key={j}
                  className="border border-border px-3 py-2 align-top text-foreground/90"
                >
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function DocHeader() {
  return (
    <div className="mb-8 border border-border bg-surface-2 p-4 sm:p-6">
      <div className="mb-2 font-mono text-[10px] uppercase tracking-widest text-neon">
        // void_market_protocol · documentation
      </div>
      <h1 className="font-mono text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
        VOID MARKET <span className="text-neon">DOCS</span>
      </h1>
      <p className="mt-3 font-mono text-xs leading-relaxed text-muted-foreground sm:text-sm">
        Verifiable trading-intelligence network. Stake-backed, commit-reveal
        proven, oracle-resolved. Confidentiality via iExec Nox. AI triage via
        ChainGPT. Source code, formulas and addresses are referenced inline —
        nothing is hand-waved.
      </p>
      <div className="mt-4 flex flex-wrap gap-2 font-mono text-[10px] uppercase tracking-widest">
        <span className="border border-neon/40 bg-neon/10 px-2 py-0.5 text-neon">
          arb sepolia
        </span>
        <span className="border border-amber/40 bg-amber/10 px-2 py-0.5 text-amber">
          iexec nox
        </span>
        <span className="border border-violet-400/40 bg-violet-400/10 px-2 py-0.5 text-violet-300">
          chaingpt
        </span>
        <span className="border border-border bg-surface px-2 py-0.5 text-muted-foreground">
          binance · hyperliquid · gmx · vertex · synthetix
        </span>
      </div>
    </div>
  );
}

// ────────────────────────────────────────────────────────────────────────────
// Doc body — split into sub-components per section group to keep file
// scannable. Each section uses the same id used in SECTIONS for scroll-spy.
// ────────────────────────────────────────────────────────────────────────────

function DocsBody() {
  return (
    <div>
      <StartSections />
      <TraderFlowSections />
      <BuyerFlowSections />
      <ReputationSections />
      <IntegrationsSections />
      <ProtocolSections />
      <ReferenceSections />
    </div>
  );
}

// ────────────────────────────────────────────────────────────────────────────
// Start group: intro / quickstart / architecture
// ────────────────────────────────────────────────────────────────────────────

function StartSections() {
  return (
    <>
      <H2 id="intro">What is VOID MARKET?</H2>
      <P>
        VOID MARKET is a verifiable trading-intelligence network. Traders
        publish stake-backed encrypted signals; buyers escrow VMT to unlock
        the full thesis; an outcome oracle resolves win / loss / expired and
        auto-splits the escrow. Every step is anchored on Arbitrum Sepolia
        and recoverable from <Code>commit_hash</Code> + <Code>salt</Code>{" "}
        without trusting the operator.
      </P>
      <P>The network solves three problems at once:</P>
      <Table
        cols={["Problem", "Solution", "Where it lives"]}
        rows={[
          [
            "Fake winrates and selective screenshots",
            "Read-only Binance + DEX API integration recomputes metrics from raw trade history",
            <Code>verify-binance / verify-hyperliquid / …</Code>,
          ],
          [
            "Trader stakes leak position size",
            "iExec Nox encrypts the stake amount client-side; only an euint256 handle hits the chain",
            <Code>ConfidentialSignalEscrow.sol</Code>,
          ],
          [
            "Pre-known outcome scams",
            "keccak256(payload, salt) anchored at publish; reveal only opens after the oracle settles",
            <Code>signal-commit.ts</Code>,
          ],
          [
            "Trust without identity",
            "Wallet attestation EIP-712 + per-trade R-multiple = anonymous track record",
            <Code>profiles.score</Code>,
          ],
        ]}
      />
      <Callout title="design north-star">
        Anonymous, non-custodial, mathematically verifiable. No KYC, no fake
        wins, no off-chain "trust me bro".
      </Callout>

      <H2 id="quickstart">Quick start</H2>
      <H3>1 · Connect a wallet on Arbitrum Sepolia</H3>
      <P>
        Top-right "connect wallet". Rabby / MetaMask / WalletConnect all work.
        Wagmi auto-prompts a chain switch with EIP-3085 fallback so the chain
        is added if missing.
      </P>
      <H3>2 · Get test VMT</H3>
      <P>
        Visit <Code>/faucet</Code>. The contract drips 1000 VMT per wallet
        every 24h. You also need ~0.001 ETH on Arb Sepolia for gas — grab it
        from <Code>sepolia-faucet.pk910.de</Code> or any public Arb Sepolia
        faucet.
      </P>
      <H3>3 · Verify your trader history (optional but unlocks score)</H3>
      <P>
        On <Code>/profile</Code> click "verify exchange". Currently supported
        sources: Binance Futures (CEX), Hyperliquid, GMX, Vertex, Synthetix
        (DEX). API keys are AES-256-GCM encrypted server-side using{" "}
        <Code>VOID_VERIFY_KEY</Code> and never leave the edge function.
      </P>
      <H3>4 · Publish or buy</H3>
      <P>
        Traders → <Code>/signals</Code> → "publish signal". Buyers →{" "}
        <Code>/feed</Code> or <Code>/signals</Code> → "buy". Detailed flow in
        the next two sections.
      </P>

      <H2 id="architecture">Architecture overview</H2>
      <P>Three planes, each independently verifiable:</P>
      <Table
        cols={["Plane", "What's there", "Trust model"]}
        rows={[
          [
            "On-chain (Arbitrum Sepolia)",
            "VmtToken (ERC-20 + faucet) and ConfidentialSignalEscrow (commit-reveal + Nox handles)",
            "trustless — anyone can re-derive commit_hash and re-execute the contract",
          ],
          [
            "Off-chain (Supabase + Edge Functions)",
            "Encrypted signal payload, profiles, attestations, exchange trade history",
            "trust-minimised — payload is AES-encrypted; metrics are recomputable from raw trades",
          ],
          [
            "Privacy layer (iExec Nox)",
            "euint256 handles for stake, deposits and aggregates",
            "trustless — Nox ACL enforces who can decrypt",
          ],
        ]}
      />
      <Pre>{`
   ┌──────────────────┐    EIP-712      ┌──────────────────┐
   │  trader wallet   │ ─ attestation ─▶│  Supabase        │
   │  (Rabby/MM)      │                 │  signals row     │
   └────────┬─────────┘                 └─────────┬────────┘
            │                                     │
            │ commitSignal(handle, hash)          │ writes
            ▼                                     ▼
   ┌──────────────────┐                 ┌──────────────────┐
   │ ConfidentialSig  │   euint256      │  iExec Nox       │
   │ nalEscrow.sol    │ ◀─── handle ────│  encrypted stake │
   └────────┬─────────┘                 └──────────────────┘
            │
            │ resolveSignal(outcome) by oracle
            ▼
   ┌──────────────────┐
   │ Buyer escrow      │ ─ split: TP=90/10 · SL=80/20 · expired=50/50
   │ release           │
   └──────────────────┘
      `}</Pre>
    </>
  );
}

// ────────────────────────────────────────────────────────────────────────────
// Trader flow: publish → stake → commit-reveal → reveal
// ────────────────────────────────────────────────────────────────────────────

function TraderFlowSections() {
  return (
    <>
      <H2 id="publish">Publishing a signal</H2>
      <P>
        On <Code>/signals</Code>, click "publish signal". The modal collects:
      </P>
      <Table
        cols={["Field", "Description", "Validated by"]}
        rows={[
          ["pair", "ticker symbol (ETH, BTC, SOL, …)", <Code>risk.ts</Code>],
          ["direction", "LONG or SHORT", "engine"],
          ["entry_min / entry_max", "scaled-in entry zone", "engine"],
          ["target", "take-profit price", "engine — must be >entry for LONG"],
          ["stop", "stop-loss price", "engine — distance ≤25% from entry"],
          ["confidence", "50–100", "drives required stake"],
          ["timeframe", "1H / 4H / 12H / 24H / 3D / 1W", "drives expiry"],
          ["title + preview", "public teaser", "displayed everywhere"],
          [
            "full_content",
            "encrypted payload — only buyers decrypt",
            "AES-GCM in DB",
          ],
        ]}
      />
      <P>The engine rejects signals with R:R &lt; 1.0, stops &gt;25% from entry, or targets &gt;100% from entry. See <Code>validateSignal()</Code>.</P>

      <H2 id="stake">Confidential stake (iExec Nox)</H2>
      <P>
        Required stake = <Code>baseStake × confidence_multiplier</Code> (50%
        higher above 60% conf, 150% higher above 80% conf). The number itself
        never goes on-chain plaintext:
      </P>
      <Pre>{`
1. UI computes stake (e.g. 150 VMT) from confidence
2. @iexec-nox/handle encrypts → externalEuint256 handle + handleProof
3. ConfidentialSignalEscrow.commitSignal(commitHash, handle, proof) runs
4. Contract stores ONLY the 32-byte handle; ACL grants decrypt to trader
      `}</Pre>
      <Callout variant="ok" title="why this matters">
        Public mempool watchers can NOT learn the stake size. They see only:
        a 32-byte commit hash and a 32-byte encrypted handle. The trader
        retains full visibility — they (and only they) can call{" "}
        <Code>decryptMyStake</Code> via the Nox ACL.
      </Callout>

      <H2 id="commit-reveal">Commit-reveal scheme</H2>
      <P>
        The "commit" anchors the trade thesis at publish-time so the trader
        can later prove the call was made <em>before</em> the outcome was
        known. The hash is computed exactly as the contract recomputes it on
        reveal:
      </P>
      <Pre>{`
salt    = randomBytes(32)
payload = abi.encode(uuidHigh, uuidLow, pair, direction, entry, target, stop, conf, timeframe)
hash    = keccak256(abi.encodePacked(payload, salt))
      `}</Pre>
      <P>
        Source: <Code>src/lib/signal-commit.ts</Code>. Both <Code>payload</Code>{" "}
        and <Code>salt</Code> are saved to Supabase but stay private until
        reveal.
      </P>

      <H2 id="reveal">Reveal &amp; verification</H2>
      <P>
        After the oracle resolves the outcome (win / loss / expired), the
        author can call <Code>revealSignal(payload, salt)</Code>. The contract
        re-derives the keccak hash and reverts if it doesn't match the
        original commit. Once accepted:
      </P>
      <ul className="ml-4 mt-3 list-disc space-y-1 font-mono text-sm text-foreground/90">
        <li>The reveal tx is anchored on Arbiscan</li>
        <li>The payload becomes publicly verifiable</li>
        <li>A "commit revealed" pill renders on the signal card</li>
        <li>Anyone can recompute keccak256(payload, salt) themselves</li>
      </ul>
      <Callout variant="info" title="why post-resolution only">
        Reveal pre-resolution would defeat the purpose. Buyers must purchase
        and rely on stake-backing during the active phase; only after the
        oracle settles does the trader prove the original call.
      </Callout>
    </>
  );
}

// ────────────────────────────────────────────────────────────────────────────
// Buyer flow: feed → buy → decrypt
// ────────────────────────────────────────────────────────────────────────────

function BuyerFlowSections() {
  return (
    <>
      <H2 id="feed">The feed</H2>
      <P>
        <Code>/feed</Code> renders the live signal stream with filter chips
        (LONG/SHORT/NEUTRAL, status, search). Each card shows: trader handle,
        badge, score, winrate, public preview, R:R, status, current outcome,
        and the verification pills (wallet attested, position verified,
        commit revealed).
      </P>
      <P>
        <Code>/signals</Code> is the trader-centric variant — same data, but
        with publish CTA, retry-commit recovery, decrypt-stake, reveal-commit
        and AI-triage actions.
      </P>

      <H2 id="buy">Buying a signal</H2>
      <P>The buy flow is one click on the card:</P>
      <Pre>{`
1. UI calls purchaseSignalVMT(signalId, priceVmt)
2. Adapter routes to depositConfidential() when the Nox escrow is configured
3. The deposit AMOUNT is encrypted via @iexec-nox/handle → euint256 handle
4. ERC-20 allowance is bumped via VmtToken.approve() if needed
5. Escrow contract receives the (handle, proof) and emits PurchaseDeposited
6. Supabase inserts a signal_purchases row, marking the signal as owned
      `}</Pre>
      <Callout title="zero plaintext on-chain">
        Even the buyer's deposit amount is encrypted. The contract aggregates
        deposits via <Code>Nox.add(...)</Code> on the encrypted side, so the
        running escrow total is also a handle, never a plaintext.
      </Callout>

      <H2 id="decrypt">Decrypting the payload</H2>
      <P>
        Buying inserts the buyer's profile id into <Code>signal_purchases</Code>{" "}
        with row-level-security gating <Code>signals.full_content</Code>.
        Decrypting in the browser:
      </P>
      <Pre>{`
1. Client fetches signals.full_content (RLS only releases it if you bought)
2. AES-GCM key derived per-signal from a deterministic seed in @/lib/proof
3. Plaintext rendered in the "decrypted_payload" terminal block
      `}</Pre>
      <Callout variant="warn" title="MVP placeholder">
        The current AES key derivation uses a deterministic placeholder for
        portability. Production flow uses iExec Nox to wrap the symmetric key
        per-buyer so the database never holds plaintext.
      </Callout>
    </>
  );
}

// ────────────────────────────────────────────────────────────────────────────
// Reputation: scoring formula, winrate, badges, exchange verification
// ────────────────────────────────────────────────────────────────────────────

function ReputationSections() {
  return (
    <>
      <H2 id="scoring">Trader scoring</H2>
      <P>
        Two independent score sources are computed and the dossier picks
        whichever has more data. Both formulas live in{" "}
        <Code>src/lib/scoring.ts</Code> and the matching SQL{" "}
        <Code>recompute_*_metrics()</Code> functions.
      </P>
      <H3>Platform score</H3>
      <P>From closed signals on VOID MARKET. Recomputed on every resolve:</P>
      <Pre>{`
score =  0.30 · avg_R           // mean R-multiple per closed trade
      +  0.25 · sharpe          // avg_R / stddev(R)
      +  0.20 · winrate         // wins / total
      +  0.15 · consistency     // 1 / (1 + stddev)
      −  0.10 · max_drawdown    // longest losing streak / total
      `}</Pre>
      <H3>Exchange score</H3>
      <P>
        Computed server-side from raw Binance income events
        (<Code>REALIZED_PNL</Code>) covering up to 6 months of history. Same
        five-component shape, but the signal is USDT PnL instead of R-multiple.
      </P>
      <H3>Display selection</H3>
      <P>
        <Code>displayProfileScore()</Code> picks: <strong>exchange</strong> if{" "}
        <Code>exchange_trades_count &gt; 0</Code>, else{" "}
        <strong>platform</strong> if any closed signal exists, else{" "}
        <em>no track record</em>. Signal cards render this with a small{" "}
        <Code>CEX</Code> or <Code>PLATFORM</Code> source pill so buyers know
        the provenance.
      </P>

      <H2 id="winrate">Winrate &amp; R-multiple</H2>
      <P>
        <Code>winrate = wins / total</Code> over closed signals. We mark a
        trade <strong>win</strong> when the live oracle hits the target,{" "}
        <strong>loss</strong> when the stop is breached, <strong>expired</strong>
        when the timeframe passes without either.
      </P>
      <P>
        R-multiple normalises PnL to risk units: a +1R win = the trade gained
        1× the original stop distance. R is computed as{" "}
        <Code>realizedR(outcome, rr)</Code> in <Code>scoring.ts</Code>.
      </P>

      <H2 id="badges">Badges</H2>
      <Table
        cols={["Badge", "Threshold", "Active signal cap", "Color"]}
        rows={[
          ["NEW", "0–9 trades, no track record yet", "3", "muted"],
          ["ROOKIE", "10+ trades, modest stats", "6", "foreground"],
          ["VERIFIED", "20+ trades, ≥50% wr, profitable", "12", "cyan"],
          ["SHARP", "50+ trades, ≥55% wr, sharpe ≥0.4, low DD", "25", "neon green"],
          ["ELITE", "100+ trades, ≥60% wr, sharpe ≥0.6, very low DD", "∞", "amber"],
          ["LEGEND", "200+ trades, ≥65% wr, sharpe ≥1.0", "∞", "magenta"],
          ["RISKY", "DD >40% or wr <30% — overrides higher tiers", "1", "red"],
        ]}
      />
      <P>
        The visible badge is the <em>merged</em> badge: highest of platform
        badge and exchange badge, with RISKY taking precedence as a warning.
        See <Code>merge_badges()</Code> SQL function. The <em>active signal
        cap</em> is the max number of pending-or-active signals a trader can
        hold concurrently — enforced in <Code>maxActiveSignals()</Code>{" "}
        (<Code>src/lib/risk.ts</Code>). Tier doubles as reputation-weighted
        anti-spam: unproven authors stay narrow, proven ones run a wider
        book, RISKY is throttled harder than NEW so bad actors can't farm
        buyers with volume.
      </P>
      <P>
        <em>Moderator override.</em> A <Code>profiles.badge_override</Code>{" "}
        column pins the display badge when set (non-null), while{" "}
        <Code>signal_badge</Code> / <Code>exchange_badge</Code> continue to
        reflect real performance. Used to whitelist known-good traders whose
        on-platform trade count hasn't caught up with their off-platform
        track record yet. Set it via SQL:{" "}
        <Code>{`UPDATE profiles SET badge_override = 'VERIFIED' WHERE id = '…'`}</Code>,
        then call <Code>recompute_exchange_metrics()</Code> to materialise
        the change into the <Code>badge</Code> column immediately. Clear
        with <Code>badge_override = NULL</Code>.
      </P>

      <H2 id="verification">Exchange verification</H2>
      <P>The verification flow:</P>
      <Pre>{`
1. User pastes a read-only API key on /profile
2. Edge function fetches /fapi/v2/account to validate
3. Credentials are AES-256-GCM encrypted with VOID_VERIFY_KEY (server-only)
4. /fapi/v2/positionRisk syncs open positions
5. /fapi/v1/income (REALIZED_PNL) backfills up to 6mo of trades
6. recompute_exchange_metrics() updates exchange_score / winrate / badge
7. profile.verification_tier is set to CEX_VERIFIED (or DEX_VERIFIED / FULL_VERIFIED)
      `}</Pre>
      <P>
        Auto-resync runs every 5 seconds while a Binance verification is
        active — open / close a position on the real exchange, see the signal
        card update within a few seconds. The DB never stores raw API
        credentials in plaintext.
      </P>
    </>
  );
}

// ────────────────────────────────────────────────────────────────────────────
// Integrations: exchanges, ChainGPT, iExec Nox
// ────────────────────────────────────────────────────────────────────────────

function IntegrationsSections() {
  return (
    <>
      <H2 id="exchanges">Binance / DEX APIs</H2>
      <Table
        cols={["Source", "Type", "API base", "Edge function"]}
        rows={[
          ["Binance Futures", "CEX", "fapi.binance.com", "verify-binance"],
          ["Hyperliquid", "DEX (perp)", "api.hyperliquid.xyz", "verify-hyperliquid"],
          ["GMX", "DEX (perp)", "subgraph.satsuma-prod.com (Arb)", "verify-gmx"],
          ["Vertex", "DEX", "gateway.prod.vertexprotocol.com", "verify-vertex"],
          ["Synthetix", "DEX (perp v2)", "Optimism subgraph", "verify-synthetix"],
        ]}
      />
      <H3>Binance endpoints used</H3>
      <ul className="ml-4 mt-3 list-disc space-y-1 font-mono text-sm text-foreground/90">
        <li><Code>GET /fapi/v2/account</Code> — wallet balance + UPnL</li>
        <li><Code>GET /fapi/v2/positionRisk</Code> — open positions</li>
        <li><Code>GET /fapi/v1/income?incomeType=REALIZED_PNL</Code> — closed-trade history</li>
      </ul>
      <P>
        Auth: <Code>X-MBX-APIKEY</Code> header + HMAC-SHA256 signature over
        the query string with <Code>recvWindow=10000</Code>.
      </P>
      <Callout variant="warn" title="api key permissions">
        Use a <em>read-only</em> Binance API key. Trading and withdrawal
        permissions must remain disabled. The function will validate against
        Futures account state — Spot-only keys will fail.
      </Callout>

      <H2 id="chaingpt">ChainGPT AI triage</H2>
      <P>
        <Code>analyze with chaingpt</Code> button on each signal card calls
        the <Code>chaingpt-analyze</Code> edge function which proxies to the
        ChainGPT Web3 LLM. The function never receives the encrypted payload
        — only the public preview + sanitised metadata.
      </P>
      <H3>Configuration</H3>
      <Pre>{`
supabase secrets set CHAINGPT_API_KEY=sk-...
supabase functions deploy chaingpt-analyze
      `}</Pre>
      <P>
        When the API key is missing OR the upstream call fails, the function
        returns a <strong>200</strong> with a deterministic heuristic
        fallback (R:R sanity, stop/target distance, preview length, flag
        scoring). The UI clearly labels these as "heuristic fallback · 0
        credits" so the trader knows to expect a real LLM only when the key
        is configured.
      </P>

      <H2 id="iexec">iExec Nox (privacy layer)</H2>
      <P>
        Nox provides confidential primitives via the{" "}
        <Code>@iexec-nox/handle</Code> SDK. We use:
      </P>
      <Table
        cols={["Primitive", "Where", "Purpose"]}
        rows={[
          ["encryptInput()", "publish + buy", "client-side encrypts a uint256 → externalEuint256 handle + handleProof"],
          ["decrypt()", "decrypt my stake / my deposit", "ACL-gated: only the authorised wallet can decrypt"],
          ["Nox.add()", "ConfidentialSignalEscrow.sol", "homomorphic addition on encrypted handles for aggregates"],
        ]}
      />
      <P>
        ACL routing in the contract grants decrypt rights to the original
        depositor / trader only. There is no operator key — the protocol
        itself can never decrypt user-locked amounts.
      </P>
    </>
  );
}

// ────────────────────────────────────────────────────────────────────────────
// Protocol: contracts, oracle, escrow split, governance
// ────────────────────────────────────────────────────────────────────────────

function ProtocolSections() {
  return (
    <>
      <H2 id="contracts">Smart contracts</H2>
      <Table
        cols={["Contract", "Purpose", "Source"]}
        rows={[
          ["VmtToken.sol", "ERC-20 + permissionless faucet (1000 VMT / 24h / wallet)", "contracts/src/VmtToken.sol"],
          [
            "ConfidentialSignalEscrow.sol",
            "Single contract holding commit-reveal + buyer deposits + Nox-encrypted aggregates + oracle resolution",
            "contracts/src/ConfidentialSignalEscrow.sol",
          ],
        ]}
      />
      <H3>ConfidentialSignalEscrow surface</H3>
      <Pre>{`
function commitSignal(
    bytes32 commitHash,
    externalEuint256 stakeHandle,
    bytes calldata stakeProof
) external returns (uint256 signalId);

function depositConfidential(
    uint256 signalId,
    externalEuint256 amountHandle,
    bytes calldata amountProof
) external;

function revealSignal(
    uint256 signalId,
    bytes calldata payload,
    bytes32 salt
) external; // only original trader

function resolveSignal(
    uint256 signalId,
    Outcome outcome
) external onlyOracle;
      `}</Pre>

      <H2 id="oracle">Outcome oracle &amp; signal lifecycle</H2>
      <P>
        Every signal travels through exactly four lifecycle states, driven
        by a dual-tick resolver (client <Code>tick-signals.ts</Code> + edge
        cron <Code>supabase/functions/tick-signals</Code>). Both ticks read
        the same Binance Futures public ticker for the signal's pair and
        apply the same state machine — whichever runs first wins.
      </P>
      <Pre>{`
PENDING          — posted, mark price not yet inside [entry_min, entry_max]
  │
  │  mark ∈ entry_zone  OR  24h range crosses it (wick-detection fallback)
  ▼
ACTIVE           — entry_filled=true, live pnl_percent updated every tick
  │
  ├── target touched      → CLOSED · outcome=win         (90 / 10 split)
  ├── stop touched        → CLOSED · outcome=loss        (20 / 80 split · 15% stake slash)
  ├── expiry_at elapses   → CLOSED · outcome=expired     (50 / 50 split · no slash)
  │
  │  (pre-entry, pending-only path):
  └── author cancels their backing limit order
                          → CLOSED · outcome=invalidated (100% buyer refund · 25% stake slash)
      `}</Pre>
      <Table
        cols={["Outcome", "Trigger", "Buyer escrow", "Author stake"]}
        rows={[
          [
            "WIN",
            "price reaches target (LONG ≥, SHORT ≤)",
            "90 % trader · 10 % protocol",
            "+5 % performance bonus",
          ],
          [
            "LOSS",
            "price reaches stop before target",
            "20 % trader · 80 % buyer refund",
            "−15 % slash",
          ],
          [
            "EXPIRED",
            "expiry_at elapses with no TP or SL hit",
            "50 / 50 split",
            "no change (chop is not misconduct)",
          ],
          [
            "INVALIDATED",
            "author cancels backing limit order before entry fills",
            "100 % buyer refund",
            "−25 % slash (harsher — misconduct)",
          ],
        ]}
      />
      <H3>Timeframe → expiry map</H3>
      <P>
        <Code>expiry_at = created_at + timeframe_duration</Code>, computed
        in <Code>expiryFromTimeframe()</Code>. Any tick where{" "}
        <Code>now &gt; expiry_at</Code> forces an{" "}
        <Code>EXPIRED</Code> close <em>before</em> any TP/SL check, so a
        chopping market can never leave a signal open indefinitely.
      </P>
      <Table
        cols={["Timeframe", "Expiry delta"]}
        rows={[
          ["1H", "+1 hour"],
          ["4H", "+4 hours"],
          ["12H", "+12 hours"],
          ["24H / 1D", "+24 hours"],
          ["3D", "+72 hours"],
          ["1W", "+168 hours"],
        ]}
      />
      <H3>Safety nets</H3>
      <P>
        Three layers guard against a signal getting stuck:
      </P>
      <Table
        cols={["Layer", "Trigger", "Role"]}
        rows={[
          [
            "client tick",
            "setInterval 30s while /signals is open",
            "fast path — resolves within 30s of a fill / TP / SL",
          ],
          [
            "edge cron",
            "Supabase pg_cron → /tick-signals every 2 min",
            "runs 24/7, independent of any browser session",
          ],
          [
            "expiry fallback",
            "now > expiry_at, checked before TP/SL on every tick",
            "guarantees eventual resolution even if a signal never hits TP or SL",
          ],
        ]}
      />
      <Callout variant="info" title="same-tick TP + SL collision">
        If an intra-tick candle touches both target and stop, the resolver
        evaluates target <em>first</em>, so TP wins. This is a small
        advantage to the trader, intentional — it protects legitimate calls
        from malicious wick-hunts on illiquid pairs. Granularity is 30 s
        (client) / 2 min (edge), not 1 s, so collisions are rare.
      </Callout>
      <H3>Capital backing</H3>
      <P>
        Each signal card shows a live <Code>match</Code> pill that the
        resolver also references: <Code>holding</Code> (author has an open
        position inside the entry zone), <Code>casting</Code> (author has a
        resting limit order inside the entry zone), <Code>no capital</Code>{" "}
        (exchange verified but nothing in zone), or <Code>unverified</Code>.
        The proximity check (±3 % around the posted entry zone) prevents an
        unrelated ETH long at $2,300 from being counted as backing for a
        separate ETH long signal at $3,480.
      </P>
      <P>
        When a signal is published with a matching limit order, its exchange
        <Code>orderId</Code> is pinned to the row as{" "}
        <Code>signals.author_order_ref</Code>. On every Binance resync the
        verify function re-checks that id; if it's gone before the position
        fills, the signal is flipped to <Code>INVALIDATED</Code>, the
        author's stake is slashed 25 %, and all held buyer escrows refund
        100 %. This is what turns "casting" from a cosmetic pill into a
        hard commitment.
      </P>

      <H3>What happens if the author exits early?</H3>
      <P>
        "Early exit" means two different things depending on lifecycle
        state — and the protocol treats them very differently.
      </P>
      <Table
        cols={[
          "Signal state",
          "Author action on exchange",
          "Detected by",
          "Effect on signal",
        ]}
        rows={[
          [
            "PENDING (entry not filled)",
            "cancel / expire the backing LIMIT order",
            "verify-binance invalidation sweep (author_order_ref missing)",
            "outcome = INVALIDATED · 100 % buyer refund · −25 % stake slash",
          ],
          [
            "PENDING (entry not filled)",
            "modify the limit order to a new price / size",
            "verify-binance (orderId changes)",
            "treated as cancel → INVALIDATED. Re-publishing a new signal is the right path, not mutating an existing one",
          ],
          [
            "ACTIVE (entry filled, holding)",
            "fully close the position before TP or SL",
            "verify-binance (position disappears from positionRisk)",
            "signal stays open, oracle keeps judging on market price. holding → no capital pill, buyers see the exit in real time",
          ],
          [
            "ACTIVE (entry filled, holding)",
            "partially close (reduce size)",
            "verify-binance (size shrinks)",
            "no protocol effect, pill still holding at the reduced size. Thesis is still live as long as any size > 0",
          ],
          [
            "ACTIVE (entry filled, holding)",
            "flip direction (close LONG, open SHORT)",
            "verify-binance (direction on the new row ≠ signal direction)",
            "signal stays open but pill goes to no capital because the match requires same direction. Oracle still resolves objectively",
          ],
        ]}
      />
      <Callout variant="info" title="why active-signal exits don't auto-invalidate">
        Once the market filled the entry the trader actually took the risk
        — whatever happens next is judged by the market, not by them. If
        they bail at +0.4 % and the tape continues to TP, the signal still
        resolves WIN and buyers collect the 90 % payout. If they bail at
        −0.5 % and the tape keeps going to SL, the signal resolves LOSS,
        the 15 % slash fires, and buyers get their 80 % refund. The
        author's own off-platform PnL is their problem, the posted thesis
        is a separate contract. The only state the pill change signals to
        buyers is <em>trust, not correctness</em> — "this trader walked
        away, weigh accordingly".
      </Callout>
      <P>
        Concretely, if your ETH long posted at entry $2,280 / target
        $2,400 / stop $2,240 is currently showing{" "}
        <Code>live · holding long @ $2,298.66</Code> and you close it on
        Binance right now:
      </P>
      <ul className="ml-5 mt-2 list-disc space-y-1 font-mono text-xs leading-relaxed text-muted-foreground">
        <li>
          Within ~5s the <Code>holding</Code> pill flips to{" "}
          <Code>no capital</Code> — buyers on <Code>/feed</Code> see it.
        </li>
        <li>
          Signal status stays <Code>ACTIVE</Code>. The oracle continues
          watching ETH price.
        </li>
        <li>
          If ETH still runs to $2,400, signal resolves <Code>WIN</Code>:
          you keep <em>both</em> your off-platform PnL (taken at your own
          exit) <em>and</em> the 90 % escrow payout + 5 % performance
          bonus.
        </li>
        <li>
          If ETH drops to $2,240 first, signal resolves <Code>LOSS</Code>:
          80 % refunded to buyers, 15 % stake slash.
        </li>
        <li>
          If the timeframe expires with neither hit, signal resolves{" "}
          <Code>EXPIRED</Code>: 50 / 50 split, no slash.
        </li>
      </ul>

      <H2 id="escrow">Escrow split rules</H2>
      <P>
        Splits are enforced in <Code>ConfidentialSignalEscrow._distribute()</Code>{" "}
        on the <em>encrypted</em> escrow total — meaning even the protocol
        cannot see the absolute amount being routed. Splits are computed
        with Nox <Code>mul()</Code> on permyriad weights (e.g. 9000 / 10000
        for the 90% case). Each split lands as a separate handle that the
        recipient can later decrypt and withdraw.
      </P>

      <H2 id="governance">Governance</H2>
      <P>
        <Code>/governance</Code> hosts proposals to change protocol params:
        base stake, oracle source, escrow split percentages, faucet drip
        rate. Voting weight = staked VMT × time-weighted average. MVP
        ships with read-only proposal listing; on-chain voting is staged for
        a follow-up release.
      </P>
    </>
  );
}

// ────────────────────────────────────────────────────────────────────────────
// Reference: faucet, addresses, endpoints, glossary
// ────────────────────────────────────────────────────────────────────────────

function ReferenceSections() {
  return (
    <>
      <H2 id="faucet">VMT faucet</H2>
      <P>
        The faucet is built into <Code>VmtToken.claimFaucet()</Code>. Each
        wallet gets <Code>FAUCET_AMOUNT</Code> (1000 VMT) per{" "}
        <Code>FAUCET_COOLDOWN</Code> (24h). The contract uses a per-wallet
        timestamp and rejects replays during cooldown.
      </P>
      <P>UI: <Code>/faucet</Code>. Auto-refresh "next claim at" countdown.</P>

      <H2 id="addresses">Contract addresses (Arbitrum Sepolia)</H2>
      <Table
        cols={["Contract", "Address (default)", "Override env"]}
        rows={[
          [
            "VmtToken",
            "0xBa3EEb08b353e658669bd45D594866d6491f19ef",
            "VITE_VMT_TOKEN",
          ],
          [
            "ConfidentialSignalEscrow",
            "0x95E596849dbF2CE8a177e015B335cC02f9245397",
            "VITE_CONFIDENTIAL_SIGNAL_ESCROW",
          ],
        ]}
      />
      <P>
        Each environment overrides via VITE env. Source of truth:{" "}
        <Code>contracts/scripts/deploy.ts</Code> output.
      </P>

      <H2 id="endpoints">Edge function endpoints</H2>
      <Table
        cols={["Function", "Method", "Purpose", "Required secret"]}
        rows={[
          ["chaingpt-analyze", "POST", "AI triage of public preview", "CHAINGPT_API_KEY (optional → fallback)"],
          ["verify-binance", "POST", "validate + sync Binance Futures", "VOID_VERIFY_KEY"],
          ["verify-hyperliquid", "POST", "validate + sync Hyperliquid", "(none — public RPC)"],
          ["verify-gmx", "POST", "validate GMX trader stats", "(subgraph public)"],
          ["verify-vertex", "POST", "validate Vertex history", "VOID_VERIFY_KEY"],
          ["verify-synthetix", "POST", "validate Synthetix v2 stats", "(subgraph public)"],
        ]}
      />
      <P>
        All functions are CORS-enabled and accept either <Code>POST</Code> or{" "}
        <Code>OPTIONS</Code> preflight. Auth via Supabase JWT for any
        function that writes user data.
      </P>

      <H2 id="glossary">Glossary</H2>
      <Table
        cols={["Term", "Definition"]}
        rows={[
          ["VMT", "VOID Market Token — the platform's ERC-20, used for stakes, deposits and faucet drips"],
          ["Nox handle", "32-byte iExec identifier referencing a confidentially-stored uint256; usable in Nox arithmetic"],
          ["euint256", "Solidity type for an iExec-encrypted uint256 — what gets stored on-chain instead of plaintext"],
          ["Commit hash", "keccak256(payload, salt) anchored at publish to bind the trade thesis"],
          ["Reveal", "Trader publishing payload + salt post-resolution so anyone can recompute the commit hash"],
          ["R-multiple", "PnL normalised to one stop-distance; +1R = trade gained 1× initial risk"],
          ["Sharpe", "avg_R / stddev(R) — risk-adjusted return"],
          ["Drawdown", "Longest losing streak as a fraction of total trades"],
          ["Attestation", "EIP-712 signed message linking a trade thesis to the trader's wallet"],
          ["Verification tier", "WALLET_ONLY / DEX_VERIFIED / CEX_VERIFIED / FULL_VERIFIED"],
        ]}
      />
      <Callout variant="info" title="contributing">
        Found a doc bug or want to deepen a section? Open a PR on{" "}
        <Code>src/routes/docs.tsx</Code>. Each section is a plain function
        component — drop new H2s, Tables and Callouts wherever they fit.
      </Callout>
    </>
  );
}
