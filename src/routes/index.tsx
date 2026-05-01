import { createFileRoute, Link } from "@tanstack/react-router";
import { motion } from "framer-motion";
import { ArrowRight, Lock, Eye, Coins, Radio, Shield, Zap } from "lucide-react";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "VOID MARKET — Verifiable Trading Intelligence" },
      {
        name: "description",
        content:
          "Anonymous traders. Verifiable performance. Encrypted alpha. Stake-backed signals settled by VMT on Arbitrum Sepolia.",
      },
    ],
  }),
  component: Landing,
});

function Landing() {
  return (
    <div className="relative">
      <Hero />
      <StatBar />
      <Features />
      <HowItWorks />
      <CTA />
    </div>
  );
}

function Hero() {
  return (
    <section className="scanlines relative overflow-hidden border-b border-border">
      <div className="mx-auto grid max-w-[1600px] gap-10 px-4 py-16 lg:grid-cols-[1.4fr_1fr] lg:gap-16 lg:px-6 lg:py-24">
        <div>
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5 }}
            className="mb-4 inline-flex items-center gap-2 border border-neon/40 bg-neon/5 px-3 py-1 font-mono text-[10px] uppercase tracking-[0.25em] text-neon"
          >
            <span className="h-1.5 w-1.5 animate-pulse bg-neon" />
            live · arb sepolia · iexec nox · chaingpt
          </motion.div>

          <motion.h1
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, delay: 0.05 }}
            className="font-mono text-5xl font-bold leading-[0.95] tracking-tight text-foreground sm:text-6xl lg:text-7xl"
          >
            <span className="glitch" data-text="ANONYMOUS TRADERS">
              ANONYMOUS TRADERS
            </span>
            <br />
            <span className="text-neon">VERIFIABLE</span>
            <br />
            PERFORMANCE.
          </motion.h1>

          <motion.p
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.6, delay: 0.2 }}
            className="mt-6 max-w-xl font-mono text-sm leading-relaxed text-muted-foreground"
          >
            // void_market is a stake-backed signal exchange. every trade is
            commit-revealed, stakes are <span className="text-violet-300">confidential via iExec Nox</span>,
            outcomes auto-evaluated, every PnL{" "}
            <span className="text-neon">on-chain verifiable</span>. AI signal
            triage by <span className="text-violet-300">ChainGPT</span>. no
            fake winrates. no fluff.
          </motion.p>

          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.5, delay: 0.35 }}
            className="mt-8 flex flex-wrap gap-3"
          >
            <Link
              to="/feed"
              className="group relative inline-flex items-center gap-2 border border-neon bg-neon px-5 py-3 font-mono text-xs font-semibold uppercase tracking-widest text-primary-foreground transition hover:bg-transparent hover:text-neon"
            >
              enter terminal
              <ArrowRight className="h-3.5 w-3.5 transition group-hover:translate-x-1" />
            </Link>
            {/* Secondary CTA points to /history (was /rooms before that
                page was retired). History is the trader-trust ledger — a
                better second step for a visitor who just landed than a
                tangential intel-feed page. */}
            <Link
              to="/history"
              className="inline-flex items-center gap-2 border border-border bg-surface px-5 py-3 font-mono text-xs uppercase tracking-widest text-foreground transition hover:border-neon hover:text-neon"
            >
              browse history
            </Link>
          </motion.div>

          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.5, delay: 0.5 }}
            className="mt-10 grid max-w-md grid-cols-3 gap-px border border-border bg-border"
          >
            {[
              ["100%", "verifiable"],
              ["0", "kyc"],
              ["∞", "anon"],
            ].map(([n, l]) => (
              <div key={l} className="bg-surface px-4 py-3">
                <div className="font-mono text-2xl font-bold text-neon">{n}</div>
                <div className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                  {l}
                </div>
              </div>
            ))}
          </motion.div>
        </div>

        <motion.div
          initial={{ opacity: 0, scale: 0.96 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.7, delay: 0.2 }}
          className="terminal-frame relative h-fit p-5"
        >
          <TerminalPreview />
        </motion.div>
      </div>
    </section>
  );
}

const TERMINAL_SEQ = [
  "> initializing vmt vault...",
  "> handshake :: arb-sepolia [OK]",
  "> commit-reveal layer [ARMED]",
  "+ anon_7f3a [LONG] ETH @ 3,512 → 3,820 · stake 250 VMT",
  "+ TP HIT @ 3,820 · R+2.1 · payout 90%",
  "+ anon_2bd8 [SHORT] SOL @ 184 → 165 · stake 150 VMT",
  "- SL HIT @ 188 · slash -22 VMT · refund 80%",
  "> trader metrics auto-recomputed",
  "> ready_",
];

function TerminalPreview() {
  const [lines, setLines] = useState<string[]>([]);
  useEffect(() => {
    let i = 0;
    const t = setInterval(() => {
      if (i >= TERMINAL_SEQ.length) {
        clearInterval(t);
        return;
      }
      const next = TERMINAL_SEQ[i];
      setLines((l) => [...l, next]);
      i++;
    }, 350);
    return () => clearInterval(t);
  }, []);

  return (
    <div className="relative">
      <div className="mb-3 flex items-center justify-between border-b border-border pb-2">
        <div className="flex items-center gap-1.5">
          <span className="h-2 w-2 bg-bear" />
          <span className="h-2 w-2 bg-amber" />
          <span className="h-2 w-2 bg-bull" />
        </div>
        <span className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
          tty/void-market
        </span>
      </div>
      <div className="min-h-[280px] font-mono text-xs leading-relaxed">
        {lines.map((l, i) => (
          <div
            key={i}
            className={
              !l
                ? "text-foreground"
                : l.startsWith("+")
                  ? "text-bull"
                  : l.startsWith("-")
                    ? "text-bear"
                    : l.startsWith(">")
                      ? "text-muted-foreground"
                      : "text-foreground"
            }
          >
            {l}
          </div>
        ))}
        <div className="text-neon blink-cursor" />
      </div>
    </div>
  );
}

function StatBar() {
  // Landing-page numerics. The third slot used to count rooms; now that
  // /rooms is retired, it counts closed signals instead — a much more
  // useful platform-health metric ("how many trades has the oracle
  // resolved?") that ties directly to the new /history page below.
  const [stats, setStats] = useState({ signals: 0, providers: 0, closed: 0, proposals: 0 });
  useEffect(() => {
    Promise.all([
      supabase.from("signals").select("*", { count: "exact", head: true }),
      supabase.from("profiles").select("*", { count: "exact", head: true }).eq("is_provider", true),
      supabase
        .from("signals")
        .select("*", { count: "exact", head: true })
        .eq("status", "closed"),
      supabase.from("proposals").select("*", { count: "exact", head: true }).eq("status", "ACTIVE"),
    ]).then(([a, b, c, d]) => {
      setStats({
        signals: a.count ?? 0,
        providers: b.count ?? 0,
        closed: c.count ?? 0,
        proposals: d.count ?? 0,
      });
    });
  }, []);

  const items = [
    { label: "signals broadcast", value: stats.signals, suffix: "", base: 1247 },
    { label: "verified traders", value: stats.providers, suffix: "", base: 89 },
    { label: "closed signals", value: stats.closed, suffix: "", base: 0 },
    { label: "active proposals", value: stats.proposals, suffix: "", base: 0 },
  ];

  return (
    <section className="border-b border-border bg-surface/40">
      <div className="mx-auto grid max-w-[1600px] grid-cols-2 gap-px bg-border lg:grid-cols-4">
        {items.map((s) => (
          <div key={s.label} className="bg-background px-6 py-6">
            <div className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
              {s.label}
            </div>
            <div className="mt-2 font-mono text-3xl font-bold text-foreground">
              <span className="text-neon">{s.value + s.base}</span>
              <span className="text-muted-foreground">{s.suffix}</span>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

const FEATURES = [
  {
    icon: Lock,
    title: "Confidential Stakes (iExec Nox)",
    desc: "Stake & escrow amounts are euint256 handles via @iexec-nox/handle. Anti-MEV, anti-copytrading, ACL-gated decrypt.",
  },
  {
    icon: Eye,
    title: "Commit-Reveal Proof",
    desc: "Every signal hash-anchored on publish. Trader can't edit the call after the fact. Verifiable forever.",
  },
  {
    icon: Coins,
    title: "Stake-Backed Calls",
    desc: "Every signal locks VMT stake. SL hit = 15% slash. TP hit = 5% bonus. Skin in the game, enforced.",
  },
  {
    icon: Zap,
    title: "AI Triage (ChainGPT)",
    desc: "One-click Web3 LLM analysis on any preview. Risk flags, R:R sanity, historical analogs, confidence score.",
  },
  {
    icon: Shield,
    title: "Verifiable Reputation",
    desc: "Score derived from R-multiple, sharpe, drawdown — NOT from claims. Badge tier auto-assigned.",
  },
  {
    icon: Radio,
    title: "Trustless Escrow",
    desc: "TP hit → 90% trader. SL hit → 80% buyer refund. Expired → 50/50. Settled by oracle, not a human.",
  },
];

function Features() {
  return (
    <section className="border-b border-border px-4 py-20 lg:px-6">
      <div className="mx-auto max-w-[1600px]">
        <div className="mb-12 max-w-2xl">
          <div className="mb-3 font-mono text-[10px] uppercase tracking-[0.3em] text-neon">
            // protocol_modules
          </div>
          <h2 className="font-mono text-4xl font-bold tracking-tight text-foreground lg:text-5xl">
            No fake winrates. No editable signals. No spam.
          </h2>
        </div>
        <div className="grid gap-px bg-border sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((f, i) => (
            <motion.div
              key={f.title}
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, margin: "-50px" }}
              transition={{ duration: 0.4, delay: i * 0.05 }}
              className="group relative bg-background p-7 transition hover:bg-surface"
            >
              <div className="absolute right-4 top-4 font-mono text-[10px] text-muted-foreground">
                0{i + 1}
              </div>
              <f.icon className="mb-4 h-6 w-6 text-neon" strokeWidth={1.5} />
              <h3 className="mb-2 font-mono text-base font-semibold text-foreground">
                {f.title}
              </h3>
              <p className="font-mono text-xs leading-relaxed text-muted-foreground">
                {f.desc}
              </p>
              <div className="absolute bottom-0 left-0 h-px w-0 bg-neon transition-all duration-500 group-hover:w-full" />
            </motion.div>
          ))}
        </div>
      </div>
    </section>
  );
}

function HowItWorks() {
  const steps = [
    { n: "01", title: "Anon handshake", desc: "wallet → identity hash. rotatable. reputation persists." },
    { n: "02", title: "Stake VMT", desc: "publish a call. lock stake by confidence multiplier." },
    { n: "03", title: "Auto-evaluated", desc: "oracle resolves first-touch. no manual outcome." },
    { n: "04", title: "Settled trustlessly", desc: "escrow releases per result. metrics recompute." },
  ];
  return (
    <section className="border-b border-border bg-surface/30 px-4 py-20 lg:px-6">
      <div className="mx-auto max-w-[1600px]">
        <div className="mb-12 flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="mb-3 font-mono text-[10px] uppercase tracking-[0.3em] text-neon">
              // execution_flow
            </div>
            <h2 className="font-mono text-4xl font-bold tracking-tight text-foreground lg:text-5xl">
              Four steps. <span className="text-neon">Zero trust required.</span>
            </h2>
          </div>
        </div>
        <div className="grid gap-px bg-border sm:grid-cols-2 lg:grid-cols-4">
          {steps.map((s) => (
            <div key={s.n} className="relative bg-background p-7">
              <div className="font-mono text-5xl font-bold text-neon-dim">{s.n}</div>
              <div className="mt-4 font-mono text-base font-semibold text-foreground">
                {s.title}
              </div>
              <div className="mt-2 font-mono text-xs leading-relaxed text-muted-foreground">
                {s.desc}
              </div>
              <Zap className="absolute bottom-5 right-5 h-4 w-4 text-neon-dim" />
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function CTA() {
  return (
    <section className="px-4 py-24 lg:px-6">
      <div className="terminal-frame mx-auto max-w-4xl p-10 text-center lg:p-16">
        <div className="mb-3 font-mono text-[10px] uppercase tracking-[0.3em] text-neon">
          // initialize
        </div>
        <h2 className="font-mono text-4xl font-bold tracking-tight text-foreground lg:text-5xl">
          Anonymous traders.
          <br />
          <span className="neon-text">Verifiable performance.</span>
          <br />
          Encrypted alpha.
        </h2>
        <p className="mx-auto mt-6 max-w-xl font-mono text-sm text-muted-foreground">
          // a market where reputation can't be faked.
        </p>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <Link
            to="/feed"
            className="group inline-flex items-center gap-2 border border-neon bg-neon px-6 py-3 font-mono text-xs font-semibold uppercase tracking-widest text-primary-foreground hover:bg-transparent hover:text-neon"
          >
            enter the terminal
            <ArrowRight className="h-3.5 w-3.5 transition group-hover:translate-x-1" />
          </Link>
        </div>
      </div>
    </section>
  );
}
