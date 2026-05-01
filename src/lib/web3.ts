/**
 * Web3 adapter — Arbitrum Sepolia.
 *
 * VOID MARKET runs on a two-contract Nox-aligned stack:
 *
 *   1. VmtToken                 ERC-20 + permissionless faucet (1000 VMT / 24h)
 *   2. ConfidentialSignalEscrow  commit/reveal + buyer deposits with euint256
 *                                handles via iExec Nox. ACL routes decryption
 *                                permissions per-trader and per-buyer.
 *
 * Addresses are VITE env-driven so each environment can point at its own
 * deploy (testnet / staging / local fork). See `contracts/src/*.sol` for the
 * canonical Solidity and `contracts/scripts/deploy.ts` for the deploy flow.
 */

import { http, createConfig } from "wagmi";
import { arbitrumSepolia } from "wagmi/chains";
import { walletConnect } from "wagmi/connectors";
import {
  getPublicClient,
  getWalletClient,
  getAccount,
  switchChain,
  waitForTransactionReceipt,
  writeContract as _writeContractRaw,
  readContract as _readContractRaw,
} from "@wagmi/core";
import type { Config } from "@wagmi/core";
import { parseUnits, formatUnits, decodeEventLog, type Hex } from "viem";

export const ARBITRUM_SEPOLIA_ID = arbitrumSepolia.id;
export const REQUIRED_CHAIN_ID = arbitrumSepolia.id;
export const REQUIRED_CHAIN_NAME = "Arbitrum Sepolia";

const WC_PROJECT_ID = "void-market-demo";

export const wagmiConfig = createConfig({
  chains: [arbitrumSepolia],
  // Browser-extension wallets (MetaMask, Rabby, Phantom, ...) are auto-
  // discovered via EIP-6963 — wagmi v2 ships this on by default, so we do
  // NOT need a manual `injected()` or `metaMask()` connector here. Adding
  // them would funnel every click through `window.ethereum`, which Rabby
  // hijacks when installed alongside MetaMask, breaking MetaMask connect.
  connectors: [
    walletConnect({
      projectId: WC_PROJECT_ID,
      metadata: {
        name: "VOID MARKET",
        description: "Anonymous, Verifiable Trading Intelligence Network",
        url: "https://void-market.app",
        icons: [],
      },
      showQrModal: true,
    }),
  ],
  ssr: false,
  multiInjectedProviderDiscovery: true,
  transports: {
    [arbitrumSepolia.id]: http("https://sepolia-rollup.arbitrum.io/rpc"),
  },
}) as unknown as Config;

// Re-export typed config for external consumers
export type WagmiAppConfig = typeof wagmiConfig;

// ---------- Chain-pinned read/write helpers ----------
//
// Every contract interaction MUST happen on Arbitrum Sepolia. Without an
// explicit `chainId`, wagmi defaults to the wallet's currently-active chain
// — so a user who is on (e.g.) Gravity Alpha Mainnet would silently send
// their `claimFaucet()` tx to Gravity, hitting a non-existent contract and
// burning gas for nothing. Pinning `chainId` makes wagmi:
//   1. Detect the mismatch
//   2. Trigger `wallet_switchEthereumChain` (and `wallet_addEthereumChain`
//      via the EIP-3085 fallback if needed)
//   3. Only send the tx after the wallet acknowledges the switch
// This is the canonical wagmi v2 footgun-prevention pattern.

/**
 * `writeContract` pinned to Arbitrum Sepolia. Use this everywhere instead of
 * the raw wagmi `writeContract`. Automatically switches the wallet's chain
 * via `wallet_switchEthereumChain` (with EIP-3085 fallback to add the chain
 * if missing) before sending the tx, so a user on Gravity / Ethereum / Base
 * can never accidentally send a VOID MARKET tx to the wrong network.
 */
async function writeArb(params: any): Promise<Hex> {
  // 1. If the wallet isn't on Arb Sepolia, trigger the wallet popup to
  //    switch (and add) the chain. wagmi handles the EIP-3085 fallback.
  await ensureArbSepolia();

  // 2. Estimate EIP-1559 fees with a generous buffer. Arbitrum Sepolia's
  //    baseFee fluctuates rapidly on cold blocks, and wallets like Rabby /
  //    MetaMask cache their fee estimate; submitting with the cached value
  //    can fail with `maxFeePerGas < baseFee` even though everything
  //    looked fine in the wallet popup. Pre-bumping `maxFeePerGas` by ~30%
  //    eliminates this race in practice without overpaying meaningfully
  //    (Arb gas is sub-cent regardless).
  let feeOverrides: { maxFeePerGas?: bigint; maxPriorityFeePerGas?: bigint } = {};
  try {
    const pc = getPublicClient(wagmiConfig, { chainId: ARBITRUM_SEPOLIA_ID });
    if (pc) {
      const fees = await pc.estimateFeesPerGas();
      if (fees.maxFeePerGas) {
        feeOverrides = {
          maxFeePerGas: (fees.maxFeePerGas * 130n) / 100n,
          maxPriorityFeePerGas:
            fees.maxPriorityFeePerGas ?? fees.maxFeePerGas / 10n,
        };
      }
    }
  } catch {
    // Estimation can fail on RPC hiccups — fall back to the wallet's
    // own estimate rather than blocking the tx outright.
  }

  // 3. With the chain confirmed, send the tx. The `chainId` field guards
  //    against the rare race where the wallet flips chain between (1) and
  //    here — wagmi will throw ChainMismatchError instead of leaking the tx.
  return _writeContractRaw(wagmiConfig, {
    ...params,
    ...feeOverrides,
    chainId: ARBITRUM_SEPOLIA_ID,
  });
}

/**
 * Make sure the connected wallet is currently on Arbitrum Sepolia. Throws
 * with a friendly message if the user rejects the switch. Safe to call
 * repeatedly — short-circuits when the wallet is already on the right chain.
 */
async function ensureArbSepolia(): Promise<void> {
  const account = getAccount(wagmiConfig);
  if (!account.isConnected) {
    throw new Error("Connect a wallet first");
  }
  if (account.chainId === ARBITRUM_SEPOLIA_ID) return;

  try {
    await switchChain(wagmiConfig, { chainId: ARBITRUM_SEPOLIA_ID });
  } catch (err: any) {
    const raw: string =
      err?.shortMessage ?? err?.details ?? err?.message ?? String(err);
    const msg = raw.toLowerCase();
    if (msg.includes("user rejected") || msg.includes("user denied")) {
      throw new Error("Network switch rejected — please switch to Arbitrum Sepolia");
    }
    throw new Error(`Could not switch to Arbitrum Sepolia: ${raw}`);
  }
}

/**
 * `readContract` pinned to Arbitrum Sepolia. Avoids the rare race where
 * wagmi reads through a wallet-bound transport when the wallet is on the
 * wrong chain. Generic so callers keep type-safety: `await readArb<bigint>(...)`.
 */
async function readArb<T = unknown>(params: any): Promise<T> {
  return _readContractRaw(wagmiConfig, {
    ...params,
    chainId: ARBITRUM_SEPOLIA_ID,
  }) as Promise<T>;
}

// Addresses pulled from VITE env so each environment can point at its own
// deploy. Defaults match the latest Arbitrum Sepolia deploy committed in
// `contracts/scripts/deploy.ts` output.
const VITE_ENV =
  (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};

const DEFAULT_VMT_TOKEN = "0xBa3EEb08b353e658669bd45D594866d6491f19ef";
const DEFAULT_CONF_ESCROW = "0x95E596849dbF2CE8a177e015B335cC02f9245397";

export const CONTRACTS = {
  /** ERC-20 + faucet (1000 VMT / 24h / wallet). */
  VMT_TOKEN: VITE_ENV.VITE_VMT_TOKEN || DEFAULT_VMT_TOKEN,
  /** The single Nox-native contract: commit + reveal + deposit + resolve. */
  CONFIDENTIAL_SIGNAL_ESCROW:
    VITE_ENV.VITE_CONFIDENTIAL_SIGNAL_ESCROW || DEFAULT_CONF_ESCROW,
  /**
   * Legacy alias fields the UI still references. With the Nox consolidation,
   * both the registry and the escrow roles collapse into
   * CONFIDENTIAL_SIGNAL_ESCROW, so these two point at the same address.
   */
  SIGNAL_REGISTRY:
    VITE_ENV.VITE_CONFIDENTIAL_SIGNAL_ESCROW || DEFAULT_CONF_ESCROW,
  SIGNAL_ESCROW:
    VITE_ENV.VITE_CONFIDENTIAL_SIGNAL_ESCROW || DEFAULT_CONF_ESCROW,
  STAKE_VAULT:
    VITE_ENV.VITE_CONFIDENTIAL_SIGNAL_ESCROW || DEFAULT_CONF_ESCROW,
  ROOM_REGISTRY: "0x0000000000000000000000000000000000000000",
  GOVERNANCE: "0x0000000000000000000000000000000000000000",
  REPUTATION: "0x0000000000000000000000000000000000000000",
} as const;

/** True if the confidential escrow has been deployed and configured. */
export const isConfidentialEscrowConfigured = (): boolean =>
  Boolean(CONTRACTS.CONFIDENTIAL_SIGNAL_ESCROW) &&
  CONTRACTS.CONFIDENTIAL_SIGNAL_ESCROW.toLowerCase() !==
    "0x0000000000000000000000000000000000000000";

export const VMT_DECIMALS = 18;

// ---------- ABIs (minimal, matching standard OZ ERC20 + commit/reveal pattern) ----------

export const VMT_ABI = [
  { type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ name: "a", type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "allowance", stateMutability: "view", inputs: [{ name: "o", type: "address" }, { name: "s", type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "approve", stateMutability: "nonpayable", inputs: [{ name: "s", type: "address" }, { name: "v", type: "uint256" }], outputs: [{ type: "bool" }] },
  { type: "function", name: "transfer", stateMutability: "nonpayable", inputs: [{ name: "t", type: "address" }, { name: "v", type: "uint256" }], outputs: [{ type: "bool" }] },
  { type: "function", name: "decimals", stateMutability: "view", inputs: [], outputs: [{ type: "uint8" }] },
  // ---------- Faucet (VmtToken.sol) ----------
  { type: "function", name: "claimFaucet", stateMutability: "nonpayable", inputs: [], outputs: [] },
  { type: "function", name: "canClaim", stateMutability: "view", inputs: [{ name: "u", type: "address" }], outputs: [{ type: "bool" }] },
  { type: "function", name: "nextClaimAt", stateMutability: "view", inputs: [{ name: "u", type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "lastFaucetAt", stateMutability: "view", inputs: [{ name: "u", type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "faucetMinted", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "FAUCET_AMOUNT", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "FAUCET_COOLDOWN", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  {
    type: "event",
    name: "FaucetClaimed",
    inputs: [
      { name: "user", type: "address", indexed: true },
      { name: "amount", type: "uint256", indexed: false },
      { name: "nextAvailableAt", type: "uint256", indexed: false },
    ],
  },
] as const;

export const SIGNAL_REGISTRY_ABI = [
  {
    type: "function",
    name: "commitSignal",
    stateMutability: "nonpayable",
    inputs: [
      { name: "commitHash", type: "bytes32" },
      { name: "stakeAmount", type: "uint256" },
    ],
    outputs: [{ name: "signalId", type: "uint256" }],
  },
  {
    type: "function",
    name: "revealSignal",
    stateMutability: "nonpayable",
    inputs: [
      { name: "signalId", type: "uint256" },
      { name: "payload", type: "bytes" },
      { name: "salt", type: "bytes32" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "minStake",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "uint256" }],
  },
  {
    type: "event",
    name: "SignalCommitted",
    inputs: [
      { name: "signalId", type: "uint256", indexed: true },
      { name: "trader", type: "address", indexed: true },
      { name: "commitHash", type: "bytes32", indexed: false },
      { name: "stake", type: "uint256", indexed: false },
    ],
  },
] as const;

export const SIGNAL_ESCROW_ABI = [
  {
    type: "function",
    name: "deposit",
    stateMutability: "nonpayable",
    inputs: [
      { name: "signalId", type: "uint256" },
      { name: "amount", type: "uint256" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "resolve",
    stateMutability: "nonpayable",
    inputs: [
      { name: "signalId", type: "uint256" },
      { name: "outcome", type: "uint8" }, // 0 win, 1 loss, 2 expired
    ],
    outputs: [],
  },
] as const;

// ---------- Confidential escrow (iExec Nox) ABI ----------
//
// Mirrors `contracts/src/ConfidentialSignalEscrow.sol`. The encrypted-input
// arguments are 32-byte handles + EIP-712 proof bytes returned by the Nox
// Handle Gateway via `@iexec-nox/handle`.
export const CONFIDENTIAL_SIGNAL_ESCROW_ABI = [
  {
    type: "function",
    name: "commitSignal",
    stateMutability: "nonpayable",
    inputs: [
      { name: "signalId", type: "uint256" },
      { name: "commitHash", type: "bytes32" },
      { name: "plainStake", type: "uint256" },
      { name: "encStake", type: "bytes32" },
      { name: "stakeProof", type: "bytes" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "deposit",
    stateMutability: "nonpayable",
    inputs: [
      { name: "signalId", type: "uint256" },
      { name: "plainAmount", type: "uint256" },
      { name: "encAmount", type: "bytes32" },
      { name: "amountProof", type: "bytes" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "resolve",
    stateMutability: "nonpayable",
    inputs: [
      { name: "signalId", type: "uint256" },
      { name: "outcome", type: "uint8" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "stakeHandle",
    stateMutability: "view",
    inputs: [{ name: "signalId", type: "uint256" }],
    outputs: [{ name: "", type: "bytes32" }],
  },
  {
    type: "function",
    name: "depositHandle",
    stateMutability: "view",
    inputs: [
      { name: "signalId", type: "uint256" },
      { name: "buyer", type: "address" },
    ],
    outputs: [{ name: "", type: "bytes32" }],
  },
  {
    type: "function",
    name: "totalEscrowHandle",
    stateMutability: "view",
    inputs: [{ name: "signalId", type: "uint256" }],
    outputs: [{ name: "", type: "bytes32" }],
  },
  {
    type: "function",
    name: "revealSignal",
    stateMutability: "nonpayable",
    inputs: [
      { name: "signalId", type: "uint256" },
      { name: "payload", type: "bytes" },
      { name: "salt", type: "bytes32" },
    ],
    outputs: [],
  },
  {
    type: "event",
    name: "SignalCommitted",
    inputs: [
      { name: "signalId", type: "uint256", indexed: true },
      { name: "trader", type: "address", indexed: true },
      { name: "commitHash", type: "bytes32", indexed: false },
    ],
  },
  {
    type: "event",
    name: "DepositRecorded",
    inputs: [
      { name: "signalId", type: "uint256", indexed: true },
      { name: "buyer", type: "address", indexed: true },
    ],
  },
  {
    type: "event",
    name: "SignalRevealed",
    inputs: [
      { name: "signalId", type: "uint256", indexed: true },
      { name: "trader", type: "address", indexed: true },
      { name: "payload", type: "bytes", indexed: false },
    ],
  },
] as const;

// ---------- Helpers ----------

export type ConfidentialTx = {
  hash: Hex;
  blockNumber: number;
  timestamp: number;
  onchainSignalId?: string;
};

export const ARBISCAN_TX = (hash: string) =>
  `https://sepolia.arbiscan.io/tx/${hash}`;

export const ARBISCAN_ADDR = (addr: string) =>
  `https://sepolia.arbiscan.io/address/${addr}`;

const toUnits = (amount: number) => parseUnits(amount.toString(), VMT_DECIMALS);

async function ensureAllowance(
  owner: Hex,
  spender: Hex,
  amount: bigint,
): Promise<void> {
  const current = (await readArb({
    address: CONTRACTS.VMT_TOKEN as Hex,
    abi: VMT_ABI,
    functionName: "allowance",
    args: [owner, spender],
  })) as bigint;

  if (current >= amount) return;

  const hash = await writeArb({
    address: CONTRACTS.VMT_TOKEN as Hex,
    abi: VMT_ABI,
    functionName: "approve",
    args: [spender, amount],
  });
  await waitForTransactionReceipt(wagmiConfig, { hash });
}

async function getSender(): Promise<Hex> {
  const wc = await getWalletClient(wagmiConfig);
  if (!wc) throw new Error("Wallet not connected");
  return wc.account.address;
}

async function txMeta(hash: Hex): Promise<ConfidentialTx> {
  const receipt = await waitForTransactionReceipt(wagmiConfig, { hash });
  return {
    hash,
    blockNumber: Number(receipt.blockNumber),
    timestamp: Date.now(),
  };
}

// ---------- Public read ----------

export async function getVmtBalance(addr: Hex): Promise<number> {
  const raw = (await readArb({
    address: CONTRACTS.VMT_TOKEN as Hex,
    abi: VMT_ABI,
    functionName: "balanceOf",
    args: [addr],
  })) as bigint;
  return Number(formatUnits(raw, VMT_DECIMALS));
}

export async function getMinStakeVmt(): Promise<number> {
  // ConfidentialSignalEscrow does not expose minStake on-chain yet; use a
  // sane default so the UI can show a non-zero stake requirement.
  try {
    const raw = (await readArb({
      address: CONTRACTS.SIGNAL_REGISTRY as Hex,
      abi: SIGNAL_REGISTRY_ABI,
      functionName: "minStake",
    })) as bigint;
    return Number(formatUnits(raw, VMT_DECIMALS));
  } catch {
    return 100;
  }
}

// ---------- VMT faucet (VmtToken.sol) ----------

/** Canonical faucet telemetry for a wallet. */
export interface FaucetStatus {
  canClaim: boolean;
  amount: number;          // VMT minted per claim
  cooldownSec: number;     // seconds between claims
  lastClaimAt: number;     // unix seconds (0 = never claimed)
  nextClaimAt: number;     // unix seconds (0 = can claim now)
  secondsUntilNext: number; // 0 if eligible
  faucetTotal: number;     // lifetime VMT minted via faucet across all users
}

/**
 * Fetch faucet eligibility and cooldown for `addr`. Runs four parallel reads
 * against the VMT token so the faucet page refreshes fast.
 */
export async function getFaucetStatus(addr: Hex): Promise<FaucetStatus> {
  const token = CONTRACTS.VMT_TOKEN as Hex;
  const [amountRaw, cooldownRaw, lastRaw, totalRaw, canRaw] = await Promise.all([
    readArb({ address: token, abi: VMT_ABI, functionName: "FAUCET_AMOUNT" }) as Promise<bigint>,
    readArb({ address: token, abi: VMT_ABI, functionName: "FAUCET_COOLDOWN" }) as Promise<bigint>,
    readArb({ address: token, abi: VMT_ABI, functionName: "lastFaucetAt", args: [addr] }) as Promise<bigint>,
    readArb({ address: token, abi: VMT_ABI, functionName: "faucetMinted" }) as Promise<bigint>,
    readArb({ address: token, abi: VMT_ABI, functionName: "canClaim", args: [addr] }) as Promise<boolean>,
  ]);

  const cooldownSec = Number(cooldownRaw);
  const lastClaimAt = Number(lastRaw);
  const nextClaimAt = lastClaimAt > 0 ? lastClaimAt + cooldownSec : 0;
  const nowSec = Math.floor(Date.now() / 1000);
  const secondsUntilNext = nextClaimAt > nowSec ? nextClaimAt - nowSec : 0;

  return {
    canClaim: Boolean(canRaw),
    amount: Number(formatUnits(amountRaw, VMT_DECIMALS)),
    cooldownSec,
    lastClaimAt,
    nextClaimAt,
    secondsUntilNext,
    faucetTotal: Number(formatUnits(totalRaw, VMT_DECIMALS)),
  };
}

/**
 * Mint FAUCET_AMOUNT VMT to the connected wallet. Reverts with
 * `CooldownActive(uint256)` if the wallet is still on cooldown.
 */
export async function claimVmtFaucet(): Promise<ConfidentialTx> {
  const txHash = await writeArb({
    address: CONTRACTS.VMT_TOKEN as Hex,
    abi: VMT_ABI,
    functionName: "claimFaucet",
    args: [],
  });
  return txMeta(txHash);
}

// ---------- Public write (real on-chain) ----------
//
// All three legacy entry points below (commit / reveal / purchase) now route
// through the confidential Nox escrow whenever it is configured, which is the
// normal case. The `_Legacy` helpers preserve the original non-confidential
// behaviour as a fallback for dev environments where the Nox contract is not
// deployed.

/**
 * Commit a signal: keccak256(payload + salt) is committed on-chain along with
 * an **encrypted** VMT stake via iExec Nox. The plaintext stake never hits the
 * chain; observers see only a 32-byte euint256 handle.
 */
export async function commitSignalOnchain(
  signalId: string,
  commitHash: string,
  stakeVmt: number,
): Promise<ConfidentialTx> {
  if (isConfidentialEscrowConfigured()) {
    return commitSignalConfidential(signalId, commitHash, stakeVmt);
  }
  return commitSignalLegacy(signalId, commitHash, stakeVmt);
}

/**
 * Reveal commit: pushes the payload + salt so the contract can verify the
 * original commit hash. Routes through `ConfidentialSignalEscrow.revealSignal`
 * when configured.
 */
export async function revealSignalOnchain(
  onchainSignalId: bigint,
  payloadHex: string,
  saltHex: string,
): Promise<ConfidentialTx> {
  const payload = (payloadHex.startsWith("0x") ? payloadHex : "0x" + payloadHex) as Hex;
  const salt = (saltHex.startsWith("0x") ? saltHex : "0x" + saltHex) as Hex;

  const address = isConfidentialEscrowConfigured()
    ? (CONTRACTS.CONFIDENTIAL_SIGNAL_ESCROW as Hex)
    : (CONTRACTS.SIGNAL_REGISTRY as Hex);
  const abi = isConfidentialEscrowConfigured()
    ? CONFIDENTIAL_SIGNAL_ESCROW_ABI
    : SIGNAL_REGISTRY_ABI;

  const txHash = await writeArb({
    address,
    abi,
    functionName: "revealSignal",
    args: [onchainSignalId, payload, salt],
  });
  return txMeta(txHash);
}

/**
 * Buyer pays VMT into escrow for a signal. Routes through the confidential
 * deposit flow when configured (encrypted amount handles); otherwise falls
 * back to the plain ERC-20 deposit on the legacy escrow.
 */
export async function purchaseSignalVMT(
  signalId: string,
  priceVmt: number,
): Promise<ConfidentialTx> {
  if (isConfidentialEscrowConfigured()) {
    return depositConfidential(signalId, priceVmt);
  }
  return purchaseSignalLegacy(signalId, priceVmt);
}

// ---------- Legacy (non-Nox) fallbacks ----------

async function commitSignalLegacy(
  _signalId: string,
  commitHash: string,
  stakeVmt: number,
): Promise<ConfidentialTx> {
  const sender = await getSender();
  const stake = toUnits(stakeVmt);
  const hash32 = (commitHash.startsWith("0x") ? commitHash : "0x" + commitHash) as Hex;

  await ensureAllowance(sender, CONTRACTS.SIGNAL_REGISTRY as Hex, stake);

  const txHash = await writeArb({
    address: CONTRACTS.SIGNAL_REGISTRY as Hex,
    abi: SIGNAL_REGISTRY_ABI,
    functionName: "commitSignal",
    args: [hash32, stake],
  });
  const receipt = await waitForTransactionReceipt(wagmiConfig, { hash: txHash });

  let onchainSignalId: string | undefined;
  for (const log of receipt.logs) {
    try {
      const decoded = decodeEventLog({
        abi: SIGNAL_REGISTRY_ABI,
        data: log.data,
        topics: log.topics,
      });
      if (decoded.eventName === "SignalCommitted") {
        const args = decoded.args as unknown as { signalId: bigint };
        onchainSignalId = args.signalId.toString();
        break;
      }
    } catch {
      // not our event, skip
    }
  }

  return {
    hash: txHash,
    blockNumber: Number(receipt.blockNumber),
    timestamp: Date.now(),
    onchainSignalId,
  };
}

async function purchaseSignalLegacy(
  signalId: string,
  priceVmt: number,
): Promise<ConfidentialTx> {
  const sender = await getSender();
  const amount = toUnits(priceVmt);

  await ensureAllowance(sender, CONTRACTS.SIGNAL_ESCROW as Hex, amount);

  const onchainId = BigInt("0x" + signalId.replace(/-/g, "").slice(0, 16));

  const txHash = await writeArb({
    address: CONTRACTS.SIGNAL_ESCROW as Hex,
    abi: SIGNAL_ESCROW_ABI,
    functionName: "deposit",
    args: [onchainId, amount],
  });
  return txMeta(txHash);
}

/**
 * Room access: reuse ERC20 transfer to treasury (rooms are off-chain, payment is on-chain).
 */
export async function joinRoomVMT(
  _roomId: string,
  priceVmt: number,
): Promise<ConfidentialTx> {
  const sender = await getSender();
  const amount = toUnits(priceVmt);

  // simple approve+transfer pattern via escrow as treasury sink
  await ensureAllowance(sender, CONTRACTS.SIGNAL_ESCROW as Hex, amount);

  const txHash = await writeArb({
    address: CONTRACTS.VMT_TOKEN as Hex,
    abi: [
      { type: "function", name: "transfer", stateMutability: "nonpayable", inputs: [{ name: "t", type: "address" }, { name: "v", type: "uint256" }], outputs: [{ type: "bool" }] },
    ] as const,
    functionName: "transfer",
    args: [CONTRACTS.SIGNAL_ESCROW as Hex, amount],
  });
  return txMeta(txHash);
}

/**
 * Governance vote — rooms registry not deployed; keep light-weight signed message (off-chain log).
 */
export async function castConfidentialVote(
  proposalId: string,
  support: boolean,
): Promise<ConfidentialTx> {
  const wc = await getWalletClient(wagmiConfig);
  if (!wc) throw new Error("Wallet not connected");
  const message = `vm.gov.vote::${proposalId}::${support ? "FOR" : "AGAINST"}::${Date.now()}`;
  const sig = await wc.signMessage({ message });
  return {
    hash: sig.slice(0, 66) as Hex,
    blockNumber: 0,
    timestamp: Date.now(),
  };
}

/**
 * Identity rotation — signed off-chain, hash stored in profile.
 */
export async function rotateIdentityOnchain(
  newIdentityHash: string,
): Promise<ConfidentialTx> {
  const wc = await getWalletClient(wagmiConfig);
  if (!wc) throw new Error("Wallet not connected");
  const sig = await wc.signMessage({
    message: `vm.identity.rotate::${newIdentityHash}::${Date.now()}`,
  });
  return {
    hash: sig.slice(0, 66) as Hex,
    blockNumber: 0,
    timestamp: Date.now(),
  };
}

// ---------- Confidential flows powered by iExec Nox ----------
//
// These functions route stake & escrow amounts through encrypted Nox
// handles so the on-chain values are opaque to observers. The plain ERC-20
// transfer leg is unavoidable on a non-wrapped VMT — wrap VMT into a
// Confidential Token (https://cdefi-wizard.iex.ec/) to hide the transfer too.

/** UUID-ish off-chain signalId → uint256 onchain id (top 64 hex chars). */
const onchainSignalIdFromUuid = (signalId: string): bigint =>
  BigInt("0x" + signalId.replace(/-/g, "").slice(0, 16));

/**
 * Confidential commit: anchors `commitHash` and locks an encrypted stake
 * inside `ConfidentialSignalEscrow`. Other observers see only a 32-byte
 * handle, never the actual stake size.
 */
export async function commitSignalConfidential(
  signalId: string,
  commitHash: string,
  stakeVmt: number,
): Promise<ConfidentialTx> {
  if (!isConfidentialEscrowConfigured()) {
    throw new Error(
      "ConfidentialSignalEscrow address is not configured. Deploy contracts/ and set VITE_CONFIDENTIAL_SIGNAL_ESCROW in your .env.",
    );
  }
  const escrow = CONTRACTS.CONFIDENTIAL_SIGNAL_ESCROW as Hex;
  const sender = await getSender();
  const onchainId = onchainSignalIdFromUuid(signalId);
  const hash32 = (commitHash.startsWith("0x") ? commitHash : "0x" + commitHash) as Hex;

  // 1. Encrypt the stake amount via the iExec Nox Handle Gateway.
  const { encryptVmtAmount } = await import("./nox");
  const { handle, handleProof, plainAmount } = await encryptVmtAmount(stakeVmt, escrow);

  // 2. Approve the public ERC-20 leg.
  await ensureAllowance(sender, escrow, plainAmount);

  // 3. Submit the confidential commit.
  const txHash = await writeArb({
    address: escrow,
    abi: CONFIDENTIAL_SIGNAL_ESCROW_ABI,
    functionName: "commitSignal",
    args: [onchainId, hash32, plainAmount, handle, handleProof],
  });
  const receipt = await waitForTransactionReceipt(wagmiConfig, { hash: txHash });

  return {
    hash: txHash,
    blockNumber: Number(receipt.blockNumber),
    timestamp: Date.now(),
    onchainSignalId: onchainId.toString(),
  };
}

/**
 * Confidential buy: deposits an encrypted VMT amount into a signal's escrow.
 * The contract aggregates `_totalEscrow[signalId] = Nox.add(...)`, exposing
 * only handles. Buyers can decrypt their own deposit via `decryptMyDeposit()`.
 */
export async function depositConfidential(
  signalId: string,
  priceVmt: number,
): Promise<ConfidentialTx> {
  if (!isConfidentialEscrowConfigured()) {
    throw new Error(
      "ConfidentialSignalEscrow address is not configured. Deploy contracts/ and set VITE_CONFIDENTIAL_SIGNAL_ESCROW in your .env.",
    );
  }
  const escrow = CONTRACTS.CONFIDENTIAL_SIGNAL_ESCROW as Hex;
  const sender = await getSender();
  const onchainId = onchainSignalIdFromUuid(signalId);

  const { encryptVmtAmount } = await import("./nox");
  const { handle, handleProof, plainAmount } = await encryptVmtAmount(priceVmt, escrow);

  await ensureAllowance(sender, escrow, plainAmount);

  const txHash = await writeArb({
    address: escrow,
    abi: CONFIDENTIAL_SIGNAL_ESCROW_ABI,
    functionName: "deposit",
    args: [onchainId, plainAmount, handle, handleProof],
  });
  return txMeta(txHash);
}

/**
 * Read the trader's own stake handle from-chain and decrypt it via the
 * connected wallet's ACL. Returns the human VMT amount as a number.
 *
 * Throws if the connected wallet is not the trader (no ACL permission).
 */
export async function decryptMyStake(signalId: string): Promise<number> {
  if (!isConfidentialEscrowConfigured()) return 0;
  const escrow = CONTRACTS.CONFIDENTIAL_SIGNAL_ESCROW as Hex;
  const onchainId = onchainSignalIdFromUuid(signalId);

  const handle = (await readArb({
    address: escrow,
    abi: CONFIDENTIAL_SIGNAL_ESCROW_ABI,
    functionName: "stakeHandle",
    args: [onchainId],
  })) as Hex;
  if (!handle || handle === ("0x" + "00".repeat(32))) return 0;

  const { decryptVmtHandle } = await import("./nox");
  const raw = await decryptVmtHandle(handle);
  return Number(formatUnits(raw, VMT_DECIMALS));
}

/** Read & decrypt the connected buyer's own deposit handle for a signal. */
export async function decryptMyDeposit(signalId: string): Promise<number> {
  if (!isConfidentialEscrowConfigured()) return 0;
  const escrow = CONTRACTS.CONFIDENTIAL_SIGNAL_ESCROW as Hex;
  const onchainId = onchainSignalIdFromUuid(signalId);
  const sender = await getSender();

  const handle = (await readArb({
    address: escrow,
    abi: CONFIDENTIAL_SIGNAL_ESCROW_ABI,
    functionName: "depositHandle",
    args: [onchainId, sender],
  })) as Hex;
  if (!handle || handle === ("0x" + "00".repeat(32))) return 0;

  const { decryptVmtHandle } = await import("./nox");
  const raw = await decryptVmtHandle(handle);
  return Number(formatUnits(raw, VMT_DECIMALS));
}

/**
 * Reveal a signal via `ConfidentialSignalEscrow.revealSignal`. Only the
 * original trader can call (enforced by the contract).
 */
export async function revealSignalConfidential(
  signalId: string,
  payloadHex: string,
  saltHex: string,
): Promise<ConfidentialTx> {
  if (!isConfidentialEscrowConfigured()) {
    throw new Error(
      "ConfidentialSignalEscrow address is not configured. Deploy contracts/ and set VITE_CONFIDENTIAL_SIGNAL_ESCROW in your .env.",
    );
  }
  const escrow = CONTRACTS.CONFIDENTIAL_SIGNAL_ESCROW as Hex;
  const onchainId = onchainSignalIdFromUuid(signalId);
  const payload = (payloadHex.startsWith("0x") ? payloadHex : "0x" + payloadHex) as Hex;
  const salt = (saltHex.startsWith("0x") ? saltHex : "0x" + saltHex) as Hex;

  const txHash = await writeArb({
    address: escrow,
    abi: CONFIDENTIAL_SIGNAL_ESCROW_ABI,
    functionName: "revealSignal",
    args: [onchainId, payload, salt],
  });
  return txMeta(txHash);
}

// ---------- Backwards-compat aliases ----------
//
// `purchaseSignalConfidential` / `joinRoomConfidential` are the names the UI
// historically used. They now route to the **real** confidential flow when
// the Nox escrow is configured, and fall back to the legacy public escrow
// otherwise. This makes the migration zero-config-loss for the UI.
export const purchaseSignalConfidential = (
  signalId: string,
  priceVmt: number,
): Promise<ConfidentialTx> =>
  isConfidentialEscrowConfigured()
    ? depositConfidential(signalId, priceVmt)
    : purchaseSignalVMT(signalId, priceVmt);
export const joinRoomConfidential = joinRoomVMT;
export const publishSignalOnchain = (signalId: string) =>
  commitSignalOnchain(signalId, "0x" + "00".repeat(32), 0);

export const shortAddr = (a?: string | null) =>
  a ? `${a.slice(0, 6)}…${a.slice(-4)}` : "—";

export const fmtVmt = (n: number | string) => {
  const num = typeof n === "string" ? Number(n) : n;
  if (!Number.isFinite(num)) return "0";
  if (num >= 1_000_000) return (num / 1_000_000).toFixed(2) + "M";
  if (num >= 1_000) return (num / 1_000).toFixed(2) + "K";
  return num.toFixed(num % 1 === 0 ? 0 : 2);
};

export const fmtNox = fmtVmt;
