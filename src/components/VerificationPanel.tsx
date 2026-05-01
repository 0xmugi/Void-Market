import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import {
  ShieldCheck,
  Loader2,
  AlertTriangle,
  Wifi,
  WifiOff,
  Activity,
  Coins,
} from "lucide-react";
import { toast } from "sonner";
import {
  stakeTier,
  STAKE_TIER_STYLES,
  verificationFreshness,
  FRESHNESS_STYLES,
  deriveSourceTier,
  type Freshness,
} from "@/lib/scoring";

interface VerificationPanelProps {
  profileId: string;
  walletAddress?: string | null;
  verifiedTrader: boolean;
  verificationTier: string;
  totalStakedVmt?: number;
}

interface DexSource {
  source: "hyperliquid" | "gmx" | "vertex" | "synthetix";
  label: string;
  chain: string;
  description: string;
}

const DEX_SOURCES: DexSource[] = [
  {
    source: "hyperliquid",
    label: "Hyperliquid",
    chain: "Hyperliquid L1",
    description: "public perp positions",
  },
  {
    source: "gmx",
    label: "GMX v2",
    chain: "Arbitrum",
    description: "synthetics subgraph",
  },
  {
    source: "vertex",
    label: "Vertex",
    chain: "Arbitrum",
    description: "default subaccount",
  },
  {
    source: "synthetix",
    label: "Synthetix Perps",
    chain: "Optimism",
    description: "futures subgraph",
  },
];

function formatUsd(n: number | null | undefined): string {
  const v = Number(n) || 0;
  if (v >= 1_000_000) return `$${(v / 1_000_000).toFixed(2)}M`;
  if (v >= 1_000) return `$${(v / 1_000).toFixed(1)}K`;
  return `$${v.toFixed(0)}`;
}

function FreshnessDot({ freshness }: { freshness: Freshness }) {
  const style = FRESHNESS_STYLES[freshness];
  return (
    <span className="inline-flex items-center gap-1">
      <span className={`inline-block h-1.5 w-1.5 rounded-full ${style.bg}`} />
      <span className={`font-mono text-[9px] uppercase tracking-widest ${style.color}`}>
        {style.label}
      </span>
    </span>
  );
}

export function VerificationPanel({
  profileId,
  walletAddress,
  verifiedTrader,
  verificationTier,
  totalStakedVmt = 0,
}: VerificationPanelProps) {
  const qc = useQueryClient();
  const [binanceKey, setBinanceKey] = useState("");
  const [binanceSecret, setBinanceSecret] = useState("");
  const [label, setLabel] = useState("");
  const [binanceTestnet, setBinanceTestnet] = useState(false);
  const [showForm, setShowForm] = useState(false);

  const { data: verifications } = useQuery({
    queryKey: ["verifications", profileId],
    queryFn: async () => {
      const { data } = await supabase
        .from("trader_verifications")
        .select("*")
        .eq("trader_id", profileId)
        .order("created_at", { ascending: false });
      return data ?? [];
    },
    refetchInterval: 10_000,
  });

  const verifyBinance = useMutation({
    mutationFn: async (params: { resync?: boolean } = {}) => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error("not authenticated");

      const requestBody = params.resync
        ? { resync: true }
        : {
            api_key: binanceKey.trim(),
            api_secret: binanceSecret.trim(),
            account_label: label.trim() || undefined,
            testnet: binanceTestnet,
          };

      const res = await fetch(
        `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/verify-binance`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify(requestBody),
        },
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "verification failed");
      return json;
    },
    onSuccess: (data, vars) => {
      const verb = vars?.resync ? "re-synced" : "verified";
      toast.success(`Binance ${verb} · ${data.positions_synced} positions · ${data.network ?? "mainnet"}`);
      if (!vars?.resync) {
        setBinanceKey("");
        setBinanceSecret("");
        setLabel("");
        setShowForm(false);
      }
      qc.invalidateQueries({ queryKey: ["verifications", profileId] });
      qc.invalidateQueries({ queryKey: ["my-profile"] });
      qc.invalidateQueries({ queryKey: ["live-positions", profileId] });
    },
    onError: (e: any) => toast.error(e.message),
  });

  // Derive aggregate state
  const activeVerifications = (verifications ?? []).filter(
    (v: any) => v.status === "active",
  );
  const activeSources = activeVerifications.map((v: any) => v.source);
  const sourceTier = deriveSourceTier(activeSources);
  const stTier = stakeTier(totalStakedVmt);
  const stStyle = STAKE_TIER_STYLES[stTier];

  // Strength meter — sum the largest equity-ish field per source
  const totalEquity = activeVerifications.reduce((sum: number, v: any) => {
    const meta = v.metadata ?? {};
    const candidates = [
      Number(meta.account_value) || 0,
      Number(meta.total_notional_usd) || 0,
      Number(meta.total_margin_used) || 0,
      Number(meta.total_margin_usd) || 0,
    ];
    return sum + Math.max(...candidates, 0);
  }, 0);

  // Latest sync across all active sources
  const latestSync = activeVerifications
    .map((v: any) => v.last_synced_at)
    .filter(Boolean)
    .sort()
    .pop() as string | undefined;
  const overallFreshness = verificationFreshness(latestSync);

  const binanceVerification = verifications?.find((v: any) => v.source === "binance");

  const tierColor =
    sourceTier === "FULL_VERIFIED"
      ? "text-bull"
      : sourceTier === "CEX_VERIFIED" || sourceTier === "DEX_VERIFIED"
        ? "text-neon"
        : "text-muted-foreground";

  return (
    <div className="terminal-frame mb-8">
      <div className="bg-background p-6">
        {/* HEADER */}
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className={`h-4 w-4 ${verifiedTrader ? "text-neon" : "text-muted-foreground"}`} />
            <span className="font-mono text-[10px] uppercase tracking-widest text-neon">
              // verification_status
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <span
              className={`inline-flex items-center gap-1 border px-2 py-0.5 font-mono text-[10px] uppercase tracking-widest ${stStyle.color} ${stStyle.border} ${stStyle.bg}`}
              title={`Stake tier — ${totalStakedVmt} VMT at risk`}
            >
              <Coins className="h-3 w-3" /> {stStyle.label}
            </span>
            <span className={`font-mono text-[10px] uppercase tracking-widest ${tierColor}`}>
              {sourceTier.replace(/_/g, " ")}
            </span>
            <FreshnessDot freshness={overallFreshness} />
          </div>
        </div>

        {/* STRENGTH METER */}
        <div className="mb-4 grid grid-cols-3 gap-px border border-border bg-border">
          <div className="bg-background p-3">
            <div className="font-mono text-[9px] uppercase tracking-widest text-muted-foreground">
              verified equity
            </div>
            <div className="font-mono text-sm font-bold text-neon">{formatUsd(totalEquity)}</div>
          </div>
          <div className="bg-background p-3">
            <div className="font-mono text-[9px] uppercase tracking-widest text-muted-foreground">
              active sources
            </div>
            <div className="font-mono text-sm font-bold text-foreground">
              {activeVerifications.length}
              <span className="text-muted-foreground"> / {DEX_SOURCES.length + 1}</span>
            </div>
          </div>
          <div className="bg-background p-3">
            <div className="font-mono text-[9px] uppercase tracking-widest text-muted-foreground">
              stake at risk
            </div>
            <div className="font-mono text-sm font-bold text-amber">
              {Number(totalStakedVmt).toFixed(0)}
              <span className="ml-1 text-[10px] text-muted-foreground">VMT</span>
            </div>
          </div>
        </div>

        {/* SOURCE GRID */}
        <div className="grid gap-px border border-border bg-border md:grid-cols-2 lg:grid-cols-3">
          <BinanceCard
            verification={binanceVerification}
            verifyMutation={verifyBinance}
            showForm={showForm}
            setShowForm={setShowForm}
            label={label}
            setLabel={setLabel}
            apiKey={binanceKey}
            setApiKey={setBinanceKey}
            apiSecret={binanceSecret}
            setApiSecret={setBinanceSecret}
            testnet={binanceTestnet}
            setTestnet={setBinanceTestnet}
          />
          {DEX_SOURCES.map((s) => (
            <DexSourceCard
              key={s.source}
              meta={s}
              walletAddress={walletAddress}
              verification={verifications?.find((v: any) => v.source === s.source)}
              profileId={profileId}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Source cards
// ─────────────────────────────────────────────────────────────────────────────

function BinanceCard({
  verification,
  verifyMutation,
  showForm,
  setShowForm,
  label,
  setLabel,
  apiKey,
  setApiKey,
  apiSecret,
  setApiSecret,
  testnet,
  setTestnet,
}: {
  verification: any;
  verifyMutation: {
    mutate: (params: { resync?: boolean }) => void;
    isPending: boolean;
  };
  showForm: boolean;
  setShowForm: (v: boolean) => void;
  label: string;
  setLabel: (v: string) => void;
  apiKey: string;
  setApiKey: (v: string) => void;
  apiSecret: string;
  setApiSecret: (v: string) => void;
  testnet: boolean;
  setTestnet: (v: boolean) => void;
}) {
  const isActive = verification?.status === "active";
  const isTestnet = verification?.metadata?.network === "testnet";
  const freshness = verificationFreshness(verification?.last_synced_at);

  return (
    <div className="bg-background p-4">
      <div className="mb-2 flex items-center justify-between">
        <div className="flex items-center gap-2">
          {isActive ? (
            <Wifi className="h-3.5 w-3.5 text-bull" />
          ) : (
            <WifiOff className="h-3.5 w-3.5 text-muted-foreground" />
          )}
          <div>
            <div className="flex items-center gap-1.5">
              <span className="font-mono text-xs font-bold text-foreground">Binance Futures</span>
              {isActive && isTestnet && (
                <span className="border border-amber/50 bg-amber/10 px-1 py-px font-mono text-[8px] uppercase tracking-widest text-amber">
                  testnet
                </span>
              )}
            </div>
            <div className="font-mono text-[9px] text-muted-foreground">CEX · API key</div>
          </div>
        </div>
        {isActive ? (
          <FreshnessDot freshness={freshness} />
        ) : (
          <button
            onClick={() => setShowForm(!showForm)}
            className="font-mono text-[10px] uppercase tracking-widest text-neon hover:underline"
          >
            {showForm ? "cancel" : "connect"}
          </button>
        )}
      </div>

      {verification && (
        <div className="space-y-1 font-mono text-[10px] text-muted-foreground">
          {verification.account_label && <div>label: {verification.account_label}</div>}
          <div>
            synced:{" "}
            {verification.last_synced_at
              ? new Date(verification.last_synced_at).toLocaleString()
              : "never"}
          </div>
          {verification.last_error && (
            <div className="flex items-start gap-1 text-bear">
              <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
              <span className="break-all">{verification.last_error}</span>
            </div>
          )}
        </div>
      )}

      {showForm && (
        <div className="mt-3 space-y-2">
          {import.meta.env.DEV && (
            <label className="flex cursor-pointer items-center gap-2 border border-amber/30 bg-amber/5 px-3 py-1.5 font-mono text-[10px] uppercase tracking-widest text-muted-foreground hover:border-amber/40">
              <input
                type="checkbox"
                checked={testnet}
                onChange={(e) => setTestnet(e.target.checked)}
                className="accent-amber"
              />
              <span className={testnet ? "text-amber" : ""}>
                testnet endpoint
              </span>
              <span className="ml-auto text-[8px] text-muted-foreground/60">
                dev only · testnet.binancefuture.com
              </span>
            </label>
          )}
          {!isActive && (
            <input
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="account label (optional)"
              className="w-full border border-border bg-surface-2 px-3 py-1.5 font-mono text-xs text-foreground placeholder:text-muted-foreground focus:border-neon focus:outline-none"
            />
          )}
          <input
            type="password"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder="API key (read-only)"
            className="w-full border border-border bg-surface-2 px-3 py-1.5 font-mono text-xs text-foreground placeholder:text-muted-foreground focus:border-neon focus:outline-none"
          />
          <input
            type="password"
            value={apiSecret}
            onChange={(e) => setApiSecret(e.target.value)}
            placeholder="API secret"
            className="w-full border border-border bg-surface-2 px-3 py-1.5 font-mono text-xs text-foreground placeholder:text-muted-foreground focus:border-neon focus:outline-none"
          />
          <button
            disabled={!apiKey || !apiSecret || verifyMutation.isPending}
            onClick={() => verifyMutation.mutate({})}
            className="inline-flex items-center gap-1.5 border border-neon bg-neon/10 px-3 py-1.5 font-mono text-[10px] uppercase tracking-widest text-neon hover:bg-neon hover:text-primary-foreground disabled:opacity-40"
          >
            {verifyMutation.isPending ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <ShieldCheck className="h-3 w-3" />
            )}
            {isActive ? "re-verify" : "verify"}
          </button>
          <div className="font-mono text-[9px] text-muted-foreground">
            credentials encrypted AES-256-GCM · never stored in plaintext
            {testnet && <span className="ml-2 text-amber">· testnet faucet: testnet.binancefuture.com</span>}
          </div>
        </div>
      )}

      {isActive && !showForm && (
        <div className="mt-2 flex items-center gap-3">
          <button
            disabled={verifyMutation.isPending}
            onClick={() => verifyMutation.mutate({ resync: true })}
            className="inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-widest text-neon hover:underline disabled:opacity-40"
          >
            {verifyMutation.isPending ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : null}
            re-sync positions
          </button>
          <button
            onClick={() => setShowForm(true)}
            className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground hover:text-amber"
          >
            rotate keys
          </button>
        </div>
      )}
    </div>
  );
}

function DexSourceCard({
  meta,
  walletAddress,
  verification,
  profileId,
}: {
  meta: DexSource;
  walletAddress?: string | null;
  verification: any;
  profileId: string;
}) {
  const qc = useQueryClient();
  const verify = useMutation({
    mutationFn: async () => {
      if (!walletAddress) throw new Error("connect wallet first");
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error("not authenticated");
      const res = await fetch(
        `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/verify-${meta.source}`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({ wallet_address: walletAddress }),
        },
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "verification failed");
      return json;
    },
    onSuccess: (data) => {
      toast.success(`${meta.label} verified · ${data.positions_synced ?? 0} positions synced`);
      qc.invalidateQueries({ queryKey: ["verifications", profileId] });
      qc.invalidateQueries({ queryKey: ["my-profile"] });
    },
    onError: (e: any) => toast.error(e.message),
  });

  const isActive = verification?.status === "active";
  const isError = verification?.status === "error";
  const freshness = verificationFreshness(verification?.last_synced_at);
  const positions = Number(verification?.metadata?.open_positions ?? 0);
  const notional = Number(
    verification?.metadata?.total_notional_usd ?? verification?.metadata?.account_value ?? 0,
  );

  return (
    <div className="bg-background p-4">
      <div className="mb-2 flex items-center justify-between">
        <div className="flex items-center gap-2">
          {isActive ? (
            <Wifi className="h-3.5 w-3.5 text-bull" />
          ) : isError ? (
            <AlertTriangle className="h-3.5 w-3.5 text-bear" />
          ) : (
            <WifiOff className="h-3.5 w-3.5 text-muted-foreground" />
          )}
          <div>
            <div className="font-mono text-xs font-bold text-foreground">{meta.label}</div>
            <div className="font-mono text-[9px] text-muted-foreground">{meta.chain}</div>
          </div>
        </div>
        {isActive ? (
          <FreshnessDot freshness={freshness} />
        ) : (
          <button
            disabled={!walletAddress || verify.isPending}
            onClick={() => verify.mutate()}
            className="font-mono text-[10px] uppercase tracking-widest text-neon hover:underline disabled:opacity-40"
          >
            {verify.isPending ? "verifying…" : "connect"}
          </button>
        )}
      </div>

      {verification ? (
        <div className="space-y-1 font-mono text-[10px] text-muted-foreground">
          <div className="flex items-center gap-2">
            <Activity className="h-3 w-3" />
            <span>
              {positions} open · {formatUsd(notional)}
            </span>
          </div>
          <div>
            synced:{" "}
            {verification.last_synced_at
              ? new Date(verification.last_synced_at).toLocaleString()
              : "never"}
          </div>
          {verification.last_error && (
            <div className="flex items-start gap-1 text-bear">
              <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
              <span className="break-all">{verification.last_error}</span>
            </div>
          )}
        </div>
      ) : (
        <div className="font-mono text-[10px] text-muted-foreground">
          {walletAddress ? `// ${meta.description}` : "// connect wallet first"}
        </div>
      )}

      {isActive && (
        <button
          disabled={verify.isPending}
          onClick={() => verify.mutate()}
          className="mt-2 inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-widest text-muted-foreground hover:text-neon"
        >
          {verify.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
          re-sync
        </button>
      )}
    </div>
  );
}
