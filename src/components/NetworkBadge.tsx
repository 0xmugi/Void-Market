import { useAccount, useSwitchChain } from "wagmi";
import { ARBITRUM_SEPOLIA_ID } from "@/lib/web3";
import { AlertTriangle, Loader2 } from "lucide-react";
import { toast } from "sonner";

/**
 * NetworkBadge
 *
 * Sits in the top nav as a persistent chain indicator. When the wallet is on
 * the right chain (Arbitrum Sepolia) it shows a subtle green pill. When the
 * wallet is on the *wrong* chain (e.g. Ethereum mainnet for a user who just
 * opened Rabby on L1) it renders a prominent red action button that triggers
 * an auto-switch. Wagmi's `useSwitchChain` internally calls
 * `wallet_switchEthereumChain`, and if the chain is not yet installed in the
 * wallet (error code 4902) it follows up with `wallet_addEthereumChain` —
 * all the user has to do is approve the popup.
 */

// Human names for the chainIds we commonly bump into, used only to improve
// the wrong-chain hover tooltip. Unknown ids fall back to `chain #<id>`.
const CHAIN_NAMES: Record<number, string> = {
  1: "Ethereum",
  10: "Optimism",
  56: "BNB",
  137: "Polygon",
  8453: "Base",
  42161: "Arbitrum One",
  43114: "Avalanche",
  84532: "Base Sepolia",
  421614: "Arb Sepolia",
  11155111: "Sepolia",
};

function chainLabel(id?: number) {
  if (!id) return "unknown network";
  return CHAIN_NAMES[id] ?? `chain #${id}`;
}

export function NetworkBadge() {
  // useAccount surfaces the wallet's *actual* chain via the connector and
  // updates immediately on `chainChanged` events. useChainId can lag or
  // fall back to the wagmi config's first chain — useless for detecting a
  // wrong-network state.
  const { isConnected, chainId } = useAccount();
  const { switchChainAsync, isPending } = useSwitchChain();

  // Nothing to show if no wallet is connected.
  if (!isConnected) return null;

  const wrongChain = chainId !== undefined && chainId !== ARBITRUM_SEPOLIA_ID;

  // Happy path — correct chain. A subtle pill so the user can see the current
  // network at a glance. Hidden on very small screens to save space.
  if (!wrongChain) {
    return (
      <div
        title="Connected to Arbitrum Sepolia"
        className="hidden items-center gap-1.5 border border-neon/30 bg-neon/5 px-2.5 py-2 font-mono text-[10px] uppercase tracking-widest text-neon sm:flex"
      >
        <span className="h-1.5 w-1.5 animate-pulse bg-neon" />
        arb-sepolia
      </div>
    );
  }

  // Wrong-chain path — prominent switch button. Loading + toast feedback so
  // the user gets clear signal during the wallet popup dance.
  const handleSwitch = async () => {
    try {
      toast.loading("switching to arb-sepolia...", { id: "chain-switch" });
      await switchChainAsync({ chainId: ARBITRUM_SEPOLIA_ID });
      toast.success("connected to arb-sepolia", { id: "chain-switch" });
    } catch (err: any) {
      const raw: string =
        err?.shortMessage ?? err?.details ?? err?.message ?? String(err);
      const msg = raw.toLowerCase();

      if (msg.includes("user rejected") || msg.includes("user denied")) {
        toast.error("network switch rejected", { id: "chain-switch" });
      } else if (
        msg.includes("chain not configured") ||
        msg.includes("unrecognized chain")
      ) {
        toast.error(
          "your wallet could not add Arb Sepolia — add it manually",
          { id: "chain-switch" },
        );
      } else {
        toast.error(raw, { id: "chain-switch" });
      }
    }
  };

  return (
    <button
      type="button"
      onClick={handleSwitch}
      disabled={isPending}
      title={`Currently on ${chainLabel(chainId)}. Click to auto-switch to Arbitrum Sepolia.`}
      className="group inline-flex items-center gap-1.5 border border-bear bg-bear/10 px-2 py-2 font-mono text-[10px] uppercase tracking-widest text-bear transition hover:bg-bear hover:text-background disabled:cursor-wait disabled:opacity-60 sm:gap-2 sm:px-3"
    >
      {isPending ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
      ) : (
        <AlertTriangle className="h-3.5 w-3.5 animate-pulse" />
      )}
      <span className="hidden sm:inline">
        {isPending ? "switching..." : "switch to arb-sepolia"}
      </span>
      <span className="sm:hidden">{isPending ? "..." : "switch net"}</span>
    </button>
  );
}
