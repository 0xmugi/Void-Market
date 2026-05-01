import { useAccount, useConnect, useDisconnect } from "wagmi";
import { ARBITRUM_SEPOLIA_ID, getVmtBalance, fmtVmt, shortAddr } from "@/lib/web3";
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  Wallet,
  Zap,
  LogOut,
  Copy,
  Check,
  X,
  Coins,
  Loader2,
  ExternalLink,
  Search,
  QrCode,
  ChevronRight,
} from "lucide-react";
import { toast } from "sonner";
import { updateMyWallet } from "@/lib/anon-auth";
import type { Hex } from "viem";

export function ConnectWallet({ compact = false }: { compact?: boolean }) {
  const { address, isConnected, chainId } = useAccount();
  const { connectors, connect, isPending, variables } = useConnect();
  const { disconnect } = useDisconnect();
  const pendingConnectorId = isPending ? variables?.connector && ("id" in variables.connector ? variables.connector.id : undefined) : undefined;
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [vmt, setVmt] = useState<number | null>(null);

  useEffect(() => {
    if (address) {
      updateMyWallet(address).catch(() => {});
    }
  }, [address]);

  useEffect(() => {
    if (!address || chainId !== ARBITRUM_SEPOLIA_ID) {
      setVmt(null);
      return;
    }
    let cancelled = false;
    const load = () =>
      getVmtBalance(address as Hex)
        .then((b) => !cancelled && setVmt(b))
        .catch(() => !cancelled && setVmt(0));
    load();
    const t = setInterval(load, 20_000);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, [address, chainId]);

  if (!isConnected) {
    return (
      <>
        <button
          onClick={() => setOpen(true)}
          className="group relative inline-flex items-center gap-2 border border-neon bg-neon/10 px-4 py-2 font-mono text-xs uppercase tracking-widest text-neon transition hover:bg-neon hover:text-primary-foreground"
        >
          <Zap className="h-3.5 w-3.5" />
          {compact ? "connect" : "connect wallet"}
          <span className="absolute -right-px -top-px h-2 w-2 bg-neon" />
        </button>
        {open && (
          <ConnectModal
            connectors={connectors}
            onSelect={(c) => {
              connect({ connector: c });
            }}
            onClose={() => setOpen(false)}
            pendingConnectorId={pendingConnectorId as string | undefined}
          />
        )}
      </>
    );
  }

  const copy = () => {
    if (!address) return;
    navigator.clipboard.writeText(address);
    setCopied(true);
    toast.success("address copied");
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="flex items-center gap-2">
      <div
        title="VMT balance"
        className="hidden items-center gap-2 border border-neon/40 bg-neon/5 px-3 py-2 font-mono text-xs text-neon md:flex"
      >
        <Coins className="h-3.5 w-3.5" />
        <span>{vmt === null ? "…" : fmtVmt(vmt)}</span>
        <span className="text-[9px] uppercase tracking-widest text-muted-foreground">vmt</span>
      </div>
      <button
        onClick={copy}
        className="inline-flex items-center gap-2 border border-border bg-surface px-3 py-2 font-mono text-xs text-foreground hover:border-neon"
      >
        <Wallet className="h-3.5 w-3.5 text-neon" />
        {shortAddr(address)}
        {copied ? <Check className="h-3 w-3 text-neon" /> : <Copy className="h-3 w-3 opacity-50" />}
      </button>
      <button
        onClick={() => disconnect()}
        title="disconnect"
        className="border border-border bg-surface p-2 text-muted-foreground hover:border-bear hover:text-bear"
      >
        <LogOut className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
//  Connector helpers
// ---------------------------------------------------------------------------
//
// Wagmi v2 with EIP-6963 multi-injected discovery surfaces every browser
// extension wallet that announces itself (MetaMask, Rabby, Phantom, Brave,
// Coinbase, ...). Plus we add WalletConnect manually for mobile / desktop
// QR sign-in. The modal below splits these into two visual sections —
// "installed" (extensions) and "other" (WalletConnect, future SDKs).

const POPULAR_WALLETS = [
  "metamask",
  "rabby",
  "coinbase",
  "phantom",
  "brave",
  "trust",
  "okx",
  "walletconnect",
] as const;

function normalise(name: string) {
  return name.toLowerCase().replace(/\s+/g, "");
}

function useFilteredConnectors(connectors: readonly any[]) {
  return useMemo(() => {
    const seen = new Set<string>();
    const filtered = connectors.filter((c) => {
      // Hide the generic "Injected" placeholder if it still slips through.
      if (c.id === "injected" && /^injected$/i.test(c.name)) return false;
      const key = normalise(c.name);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    return filtered.sort((a, b) => {
      const ai = POPULAR_WALLETS.findIndex((p) => normalise(a.name).includes(p));
      const bi = POPULAR_WALLETS.findIndex((p) => normalise(b.name).includes(p));
      if (ai === -1 && bi === -1) return a.name.localeCompare(b.name);
      if (ai === -1) return 1;
      if (bi === -1) return -1;
      return ai - bi;
    });
  }, [connectors]);
}

/** Whether a connector represents an installed browser extension (EIP-6963). */
function isInjectedConnector(c: any): boolean {
  // Wagmi marks every EIP-6963-discovered wallet with type === "injected"
  // and assigns the announced rdns as the connector id (e.g. "io.metamask").
  return c?.type === "injected";
}

function WalletIcon({ connector }: { connector: any }) {
  const icon = connector.icon as string | undefined;
  if (icon) {
    return (
      <img
        src={icon}
        alt=""
        className="h-8 w-8 shrink-0 rounded-sm border border-border bg-surface object-cover"
        onError={(e) => {
          // Hide broken icons but leave the slot so layout is stable.
          (e.target as HTMLImageElement).style.visibility = "hidden";
        }}
      />
    );
  }
  // Fallback: first letter on a neon tile (only used if a connector has no
  // icon — rare with EIP-6963 since most wallets ship a valid data URI).
  const initial = (connector.name?.[0] ?? "?").toUpperCase();
  return (
    <div className="flex h-8 w-8 shrink-0 items-center justify-center border border-neon/40 bg-neon/10 font-mono text-sm text-neon">
      {initial}
    </div>
  );
}

function ConnectModal({
  connectors,
  onSelect,
  onClose,
  pendingConnectorId,
}: {
  connectors: readonly any[];
  onSelect: (c: any) => void;
  onClose: () => void;
  pendingConnectorId?: string;
}) {
  const filtered = useFilteredConnectors(connectors);
  const [search, setSearch] = useState("");

  // Split connectors into two visual buckets.
  const detected = useMemo(() => filtered.filter(isInjectedConnector), [filtered]);
  const external = useMemo(() => filtered.filter((c) => !isInjectedConnector(c)), [filtered]);

  // Search only narrows detected wallets — `external` is small (just WC).
  const visibleDetected = useMemo(() => {
    if (!search.trim()) return detected;
    const q = search.toLowerCase();
    return detected.filter((c) => c.name.toLowerCase().includes(q));
  }, [detected, search]);

  // Show the search box only when there are enough detected wallets to
  // benefit from filtering. Below the threshold the list fits fine on screen.
  const showSearch = detected.length >= 5;

  if (typeof document === "undefined") return null;
  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-background/80 p-3 backdrop-blur-sm sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="terminal-frame neon-glow relative flex w-full max-w-[440px] max-h-[90dvh] flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          onClick={onClose}
          aria-label="close"
          className="absolute right-2.5 top-2.5 z-10 border border-border bg-surface p-1 text-muted-foreground transition hover:border-bear hover:text-bear"
        >
          <X className="h-3.5 w-3.5" />
        </button>

        {/* Header (fixed) */}
        <div className="shrink-0 px-5 pt-5 pb-3 sm:px-6 sm:pt-6">
          <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
            <span className="h-1.5 w-1.5 animate-pulse bg-neon" />
            VOID_MARKET :: handshake
          </div>
          <div className="neon-text mt-1 font-mono text-base font-bold sm:text-lg">
            CONNECT WALLET
          </div>
          <p className="mt-1.5 font-mono text-[10.5px] leading-snug text-muted-foreground">
            Sign in with your address — no email, no kyc, no signup. Your
            wallet is the only identity we keep.
          </p>
          <div className="pixel-divider mt-3" />
        </div>

        {/* Search */}
        {showSearch && (
          <div className="shrink-0 px-5 pb-2 sm:px-6">
            <div className="flex items-center gap-2 border border-border bg-surface-2 px-2.5 py-1.5">
              <Search className="h-3.5 w-3.5 text-muted-foreground" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="search wallets..."
                className="flex-1 bg-transparent font-mono text-[12px] text-foreground placeholder:text-muted-foreground/60 focus:outline-none"
              />
              {search && (
                <button
                  onClick={() => setSearch("")}
                  className="text-muted-foreground hover:text-foreground"
                  aria-label="clear search"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Scrollable wallet list */}
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-2 sm:px-6">
          {filtered.length === 0 ? (
            <NoWalletsFound />
          ) : (
            <div className="space-y-4">
              {/* Detected (browser extensions) */}
              {detected.length > 0 && (
                <Section
                  label={
                    search
                      ? `installed · ${visibleDetected.length}/${detected.length}`
                      : `installed · ${detected.length}`
                  }
                >
                  {visibleDetected.length === 0 ? (
                    <div className="border border-dashed border-border bg-surface-2 px-3 py-4 text-center font-mono text-[11px] text-muted-foreground">
                      no wallet matches "{search}"
                    </div>
                  ) : (
                    visibleDetected.map((c) => (
                      <WalletRow
                        key={c.uid}
                        connector={c}
                        installed
                        loading={pendingConnectorId === c.id}
                        disabled={!!pendingConnectorId}
                        onClick={() => onSelect(c)}
                      />
                    ))
                  )}
                </Section>
              )}

              {/* External / SDK options */}
              {external.length > 0 && (
                <Section
                  label={detected.length > 0 ? "other options" : "wallet options"}
                >
                  {external.map((c) => (
                    <WalletRow
                      key={c.uid}
                      connector={c}
                      sublabel={
                        normalise(c.name).includes("walletconnect")
                          ? "scan QR with mobile wallet"
                          : undefined
                      }
                      iconSlot={
                        normalise(c.name).includes("walletconnect") ? (
                          <div className="flex h-8 w-8 shrink-0 items-center justify-center border border-neon/40 bg-neon/10 text-neon">
                            <QrCode className="h-4 w-4" />
                          </div>
                        ) : undefined
                      }
                      loading={pendingConnectorId === c.id}
                      disabled={!!pendingConnectorId}
                      onClick={() => onSelect(c)}
                    />
                  ))}
                </Section>
              )}
            </div>
          )}
        </div>

        {/* Footer (fixed) */}
        <div className="shrink-0 flex items-center justify-between gap-2 border-t border-border px-5 py-2.5 sm:px-6">
          <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
            <span className="h-1.5 w-1.5 animate-pulse bg-neon" />
            arb-sepolia
          </div>
          <a
            href="https://ethereum.org/en/wallets/find-wallet/"
            target="_blank"
            rel="noreferrer"
            className="flex items-center gap-1 font-mono text-[10px] uppercase tracking-widest text-muted-foreground transition hover:text-neon"
          >
            need a wallet? <ExternalLink className="h-2.5 w-2.5" />
          </a>
        </div>
      </div>
    </div>,
    document.body,
  );
}

// ---------------------------------------------------------------------------
//  Modal subcomponents
// ---------------------------------------------------------------------------

function Section({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <div className="mb-1.5 flex items-center gap-2 font-mono text-[9px] uppercase tracking-[0.18em] text-muted-foreground">
        <span>// {label}</span>
        <span className="h-px flex-1 bg-border" />
      </div>
      <div className="space-y-1">{children}</div>
    </div>
  );
}

function WalletRow({
  connector,
  installed,
  sublabel,
  iconSlot,
  loading,
  disabled,
  onClick,
}: {
  connector: any;
  installed?: boolean;
  sublabel?: string;
  iconSlot?: React.ReactNode;
  loading?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="group relative flex w-full items-center justify-between border border-border bg-surface-2 px-3 py-2.5 text-left transition hover:border-neon hover:bg-neon/5 disabled:cursor-not-allowed disabled:opacity-40"
    >
      {/* Left accent bar — appears on hover for a subtle terminal feel */}
      <span
        aria-hidden
        className="absolute inset-y-0 left-0 w-0.5 origin-bottom scale-y-0 bg-neon transition-transform group-hover:scale-y-100"
      />

      <span className="flex min-w-0 items-center gap-3">
        {iconSlot ?? <WalletIcon connector={connector} />}
        <span className="flex min-w-0 flex-col">
          <span className="truncate font-mono text-[13px] text-foreground group-hover:text-neon">
            {connector.name}
          </span>
          {sublabel ? (
            <span className="truncate font-mono text-[9px] uppercase tracking-widest text-muted-foreground">
              {sublabel}
            </span>
          ) : installed ? (
            <span className="flex items-center gap-1 font-mono text-[9px] uppercase tracking-widest text-bull">
              <span className="h-1 w-1 animate-pulse bg-bull" />
              installed
            </span>
          ) : null}
        </span>
      </span>

      <span className="shrink-0 pl-2 font-mono text-[10px] uppercase tracking-widest text-muted-foreground group-hover:text-neon">
        {loading ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin text-neon" />
        ) : (
          <ChevronRight className="h-4 w-4" />
        )}
      </span>
    </button>
  );
}

function NoWalletsFound() {
  return (
    <div className="flex flex-col items-center gap-3 border border-dashed border-border bg-surface-2 px-4 py-8 text-center">
      <Wallet className="h-8 w-8 text-muted-foreground" />
      <div className="font-mono text-xs text-foreground">No wallet detected</div>
      <p className="max-w-[300px] font-mono text-[11px] leading-relaxed text-muted-foreground">
        Install a browser-extension wallet to continue. MetaMask is the most
        widely supported option.
      </p>
      <div className="flex flex-wrap items-center justify-center gap-2">
        <a
          href="https://metamask.io/download/"
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-2 border border-neon bg-neon/10 px-3 py-1.5 font-mono text-[11px] uppercase tracking-widest text-neon transition hover:bg-neon hover:text-primary-foreground"
        >
          install metamask <ExternalLink className="h-3 w-3" />
        </a>
        <a
          href="https://rabby.io/"
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-2 border border-border bg-surface px-3 py-1.5 font-mono text-[11px] uppercase tracking-widest text-muted-foreground transition hover:border-neon hover:text-neon"
        >
          install rabby <ExternalLink className="h-3 w-3" />
        </a>
      </div>
    </div>
  );
}
