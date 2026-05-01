import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState, useEffect } from "react";
import { useAccount } from "wagmi";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Droplet,
  Coins,
  Clock,
  Loader2,
  ExternalLink,
  ShieldCheck,
  Lock,
  Copy,
  Check,
} from "lucide-react";

import { PageHeader } from "./feed";
import { ConnectWallet } from "@/components/ConnectWallet";
import {
  CONTRACTS,
  ARBISCAN_TX,
  ARBISCAN_ADDR,
  claimVmtFaucet,
  getFaucetStatus,
  getVmtBalance,
  fmtVmt,
  shortAddr,
  type FaucetStatus,
} from "@/lib/web3";
import type { Hex } from "viem";

export const Route = createFileRoute("/faucet")({
  head: () => ({
    meta: [
      { title: "VMT Faucet — VOID MARKET" },
      {
        name: "description",
        content:
          "Claim 1000 VMT per wallet every 24 hours to start staking signals and unlocking alpha on VOID MARKET.",
      },
    ],
  }),
  component: FaucetPage,
});

function FaucetPage() {
  const { address, isConnected } = useAccount();
  const qc = useQueryClient();
  const [lastTxHash, setLastTxHash] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // ─────────────────────────────────────────────────────────────────────────
  // Queries — refresh every 10s so the countdown ticker stays fresh enough.
  // ─────────────────────────────────────────────────────────────────────────

  const faucetQuery = useQuery<FaucetStatus | null>({
    queryKey: ["faucet-status", address],
    enabled: !!address,
    refetchInterval: 10_000,
    queryFn: async () => {
      if (!address) return null;
      return getFaucetStatus(address as Hex);
    },
  });

  const balanceQuery = useQuery<number>({
    queryKey: ["vmt-balance", address],
    enabled: !!address,
    refetchInterval: 10_000,
    queryFn: async () => {
      if (!address) return 0;
      return getVmtBalance(address as Hex);
    },
  });

  // ─────────────────────────────────────────────────────────────────────────
  // Second-resolution countdown timer (decouples UI ticking from react-query
  // so we don't trigger a network call every second).
  // ─────────────────────────────────────────────────────────────────────────

  const [nowTick, setNowTick] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const t = setInterval(() => setNowTick(Math.floor(Date.now() / 1000)), 1_000);
    return () => clearInterval(t);
  }, []);

  const status = faucetQuery.data;
  const secondsUntilNext = useMemo(() => {
    if (!status) return 0;
    if (status.nextClaimAt === 0) return 0;
    return Math.max(0, status.nextClaimAt - nowTick);
  }, [status, nowTick]);

  const canClaim = Boolean(status?.canClaim) && secondsUntilNext === 0;

  // ─────────────────────────────────────────────────────────────────────────
  // Claim mutation
  // ─────────────────────────────────────────────────────────────────────────

  const claim = useMutation({
    mutationFn: async () => {
      if (!isConnected) throw new Error("connect wallet first");
      const tx = await claimVmtFaucet();
      return tx;
    },
    onMutate: () => {
      toast.loading("claiming 1000 VMT from faucet...", { id: "faucet" });
    },
    onSuccess: (tx) => {
      setLastTxHash(tx.hash);
      toast.success(
        `+${fmtVmt(status?.amount ?? 1000)} VMT · tx ${tx.hash.slice(0, 10)}…`,
        { id: "faucet" },
      );
      qc.invalidateQueries({ queryKey: ["faucet-status", address] });
      qc.invalidateQueries({ queryKey: ["vmt-balance", address] });
    },
    onError: (e: any) => {
      const raw = e?.message ?? String(e);
      const lower = raw.toLowerCase();
      // CooldownActive(uint256) selector prefix
      if (raw.includes("CooldownActive") || lower.includes("cooldown")) {
        toast.error("cooldown still active — check countdown", { id: "faucet" });
      } else if (lower.includes("network switch rejected") || lower.includes("switch to arbitrum")) {
        toast.error("please approve the network switch in your wallet", { id: "faucet" });
      } else if (lower.includes("user rejected") || lower.includes("user denied")) {
        toast.error("transaction rejected", { id: "faucet" });
      } else {
        toast.error(raw, { id: "faucet" });
      }
    },
  });

  async function copyAddr() {
    try {
      await navigator.clipboard.writeText(CONTRACTS.VMT_TOKEN);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("clipboard unavailable");
    }
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Render
  // ─────────────────────────────────────────────────────────────────────────

  return (
    <div className="mx-auto max-w-4xl px-4 py-8 lg:px-6">
      <PageHeader
        eyebrow="// vmt_faucet"
        title="FAUCET"
        sub="Claim 1000 VMT every 24 hours · on-chain · testnet only"
      />

      {/* Hero card */}
      <div className="terminal-frame mb-6 grid gap-px bg-border md:grid-cols-[1.2fr_1fr]">
        {/* Left: balance + claim */}
        <div className="bg-background p-6">
          <div className="mb-5 flex items-center gap-2">
            <Droplet className="h-4 w-4 text-neon" />
            <span className="font-mono text-[10px] uppercase tracking-widest text-neon">
              // live_balance
            </span>
          </div>

          {isConnected ? (
            <>
              <div className="mb-1 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                // your VMT
              </div>
              <div className="flex items-baseline gap-2">
                <Coins className="h-5 w-5 text-neon" />
                <span className="font-mono text-4xl font-bold text-foreground tabular-nums">
                  {balanceQuery.isLoading
                    ? "…"
                    : fmtVmt(balanceQuery.data ?? 0)}
                </span>
                <span className="font-mono text-sm text-muted-foreground">
                  VMT
                </span>
              </div>
              <div className="mt-1 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                {shortAddr(address)}
              </div>
            </>
          ) : (
            <div className="border border-amber/30 bg-amber/5 p-4 font-mono text-xs text-amber">
              // connect a wallet to see your VMT balance and claim
            </div>
          )}

          {/* Claim button */}
          <div className="mt-6">
            {!isConnected ? (
              <ConnectWallet />
            ) : (
              <button
                type="button"
                onClick={() => claim.mutate()}
                disabled={!canClaim || claim.isPending || faucetQuery.isLoading}
                className={`group inline-flex w-full items-center justify-center gap-3 border px-6 py-4 font-mono text-sm uppercase tracking-widest transition ${
                  canClaim
                    ? "border-neon bg-neon/10 text-neon hover:bg-neon hover:text-primary-foreground"
                    : "border-border bg-surface-2 text-muted-foreground"
                } disabled:cursor-not-allowed disabled:opacity-50`}
              >
                {claim.isPending ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    claiming...
                  </>
                ) : canClaim ? (
                  <>
                    <Droplet className="h-4 w-4" />
                    claim {fmtVmt(status?.amount ?? 1000)} VMT
                  </>
                ) : (
                  <>
                    <Clock className="h-4 w-4" />
                    cooldown · {formatCountdown(secondsUntilNext)}
                  </>
                )}
              </button>
            )}
          </div>

          {/* Last claim tx */}
          {lastTxHash && (
            <div className="mt-4 border border-bull/30 bg-bull/5 p-3">
              <div className="mb-1 font-mono text-[10px] uppercase tracking-widest text-bull">
                ✓ last claim confirmed
              </div>
              <a
                href={ARBISCAN_TX(lastTxHash)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-mono text-xs text-bull hover:underline"
              >
                tx {lastTxHash.slice(0, 10)}…{lastTxHash.slice(-6)}
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          )}
        </div>

        {/* Right: faucet stats + cooldown */}
        <div className="bg-background p-6">
          <div className="mb-5 flex items-center gap-2">
            <Clock className="h-4 w-4 text-amber" />
            <span className="font-mono text-[10px] uppercase tracking-widest text-amber">
              // cooldown_state
            </span>
          </div>

          {/* Cooldown visual */}
          <div className="mb-4">
            <div className="mb-1 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
              // next claim in
            </div>
            <div className="font-mono text-3xl font-bold tabular-nums text-foreground">
              {canClaim ? (
                <span className="text-bull">READY</span>
              ) : (
                formatCountdown(secondsUntilNext)
              )}
            </div>
            <div className="mt-1 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
              {canClaim
                ? "you are eligible to claim now"
                : status?.nextClaimAt
                  ? `unlocks at ${new Date(status.nextClaimAt * 1000).toLocaleString()}`
                  : "—"}
            </div>

            {/* Progress bar */}
            {!canClaim && status && status.cooldownSec > 0 && (
              <div className="mt-3 h-1 w-full bg-surface-2">
                <div
                  className="h-full bg-amber transition-all"
                  style={{
                    width: `${Math.max(0, Math.min(100, ((status.cooldownSec - secondsUntilNext) / status.cooldownSec) * 100))}%`,
                  }}
                />
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-px bg-border">
            <Stat
              label="per claim"
              value={fmtVmt(status?.amount ?? 1000)}
              sub="VMT"
            />
            <Stat
              label="cooldown"
              value={status?.cooldownSec ? formatDuration(status.cooldownSec) : "24h"}
              sub="per wallet"
            />
            <Stat
              label="total minted"
              value={fmtVmt(status?.faucetTotal ?? 0)}
              sub="VMT via faucet"
            />
            <Stat
              label="last claim"
              value={
                status?.lastClaimAt
                  ? timeAgo(status.lastClaimAt * 1000)
                  : "never"
              }
              sub="this wallet"
            />
          </div>
        </div>
      </div>

      {/* What is VMT */}
      <div className="terminal-frame mb-6 bg-background p-6">
        <div className="mb-3 flex items-center gap-2">
          <Coins className="h-4 w-4 text-neon" />
          <span className="font-mono text-[10px] uppercase tracking-widest text-neon">
            // what_is_vmt
          </span>
        </div>
        <div className="space-y-2 font-mono text-[12px] leading-relaxed text-muted-foreground">
          <p>
            <span className="text-foreground">VMT (Void Market Token)</span> is
            the native ERC-20 that powers stakes, buys, and payouts across
            VOID MARKET. It is a plain ERC-20 on Arbitrum Sepolia — the
            confidentiality layer is applied at the accounting level via
            iExec Nox <span className="text-amber">euint256</span> handles
            inside <span className="text-amber">ConfidentialSignalEscrow</span>.
          </p>
          <p>
            This faucet lets any wallet mint{" "}
            <span className="text-neon">1,000 VMT per 24 hours</span>, so
            hackathon judges and new traders can participate without begging
            for tokens. Rate-limited on-chain by{" "}
            <span className="text-amber">lastFaucetAt[msg.sender]</span>.
          </p>
        </div>
      </div>

      {/* Contract inspector */}
      <div className="terminal-frame mb-6 bg-background p-6">
        <div className="mb-3 flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-neon-dim" />
          <span className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
            // contract_info
          </span>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          <InfoRow
            label="token address"
            value={CONTRACTS.VMT_TOKEN}
            isAddress
            onCopy={copyAddr}
            copied={copied}
          />
          <InfoRow label="symbol" value="VMT" />
          <InfoRow label="decimals" value="18" />
          <InfoRow label="network" value="Arbitrum Sepolia · chainId 421614" />
        </div>

        <div className="mt-4 flex flex-wrap gap-2 font-mono text-[10px] uppercase tracking-widest">
          <a
            href={ARBISCAN_ADDR(CONTRACTS.VMT_TOKEN)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 border border-border bg-surface-2 px-3 py-1.5 text-muted-foreground hover:border-neon hover:text-neon"
          >
            <ExternalLink className="h-3 w-3" />
            view VmtToken on Arbiscan
          </a>
          <a
            href={ARBISCAN_ADDR(CONTRACTS.CONFIDENTIAL_SIGNAL_ESCROW)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 border border-amber/40 bg-amber/10 px-3 py-1.5 text-amber hover:bg-amber hover:text-background"
          >
            <Lock className="h-3 w-3" />
            view ConfidentialSignalEscrow
          </a>
        </div>
      </div>

      {/* Nox attribution footer */}
      <div className="flex flex-wrap items-center justify-center gap-3 border-t border-border pt-6 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
        <span className="inline-flex items-center gap-1.5 border border-amber/40 bg-amber/5 px-3 py-1 text-amber">
          <Lock className="h-3 w-3" />
          Powered by iExec Nox · euint256 confidential tokens
        </span>
        <span>// VmtToken.sol · ConfidentialSignalEscrow.sol</span>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// UI subcomponents
// ─────────────────────────────────────────────────────────────────────────────

function Stat({
  label,
  value,
  sub,
}: {
  label: string;
  value: string;
  sub: string;
}) {
  return (
    <div className="bg-background px-3 py-3">
      <div className="font-mono text-[9px] uppercase tracking-widest text-muted-foreground">
        // {label}
      </div>
      <div className="mt-0.5 font-mono text-base font-bold text-foreground tabular-nums">
        {value}
      </div>
      <div className="font-mono text-[9px] uppercase tracking-widest text-muted-foreground/70">
        {sub}
      </div>
    </div>
  );
}

function InfoRow({
  label,
  value,
  isAddress,
  onCopy,
  copied,
}: {
  label: string;
  value: string;
  isAddress?: boolean;
  onCopy?: () => void;
  copied?: boolean;
}) {
  return (
    <div className="flex items-center justify-between border border-border bg-surface-2 px-3 py-2">
      <div className="flex flex-col">
        <span className="font-mono text-[9px] uppercase tracking-widest text-muted-foreground">
          {label}
        </span>
        <span className="font-mono text-xs text-foreground">
          {isAddress ? `${value.slice(0, 10)}…${value.slice(-8)}` : value}
        </span>
      </div>
      {isAddress && onCopy && (
        <button
          type="button"
          onClick={onCopy}
          className="grid h-7 w-7 place-items-center border border-border bg-background text-muted-foreground hover:border-neon hover:text-neon"
          title="copy address"
        >
          {copied ? <Check className="h-3 w-3 text-bull" /> : <Copy className="h-3 w-3" />}
        </button>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

function formatCountdown(totalSec: number): string {
  if (totalSec <= 0) return "00:00:00";
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return [h, m, s].map((n) => String(n).padStart(2, "0")).join(":");
}

function formatDuration(totalSec: number): string {
  if (totalSec >= 3600) {
    const h = Math.round(totalSec / 3600);
    return `${h}h`;
  }
  if (totalSec >= 60) {
    const m = Math.round(totalSec / 60);
    return `${m}m`;
  }
  return `${totalSec}s`;
}

function timeAgo(ms: number): string {
  const diff = Date.now() - ms;
  if (diff < 60_000) return "just now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return `${Math.floor(diff / 86_400_000)}d ago`;
}
