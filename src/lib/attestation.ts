/**
 * VOID MARKET — EIP-712 Signal Attestation
 *
 * Before a signal is committed on-chain, the publisher signs an EIP-712 typed-data
 * message that pins the exact trade parameters (pair, direction, entry, target, stop)
 * to their wallet. The signature + message are persisted to `signal_attestations`
 * and linked to the signal as `attestation_id`.
 *
 * This proves "the wallet that controls X.eth actually intended to publish *this*
 * trade *now*", and lets future verifiers (CEX/Hyperliquid sync) cross-check
 * the attested position against real on-chain or exchange state.
 */
import { getWalletClient } from "@wagmi/core";
import {
  hashTypedData,
  type Hex,
  type TypedDataDomain,
} from "viem";
import { wagmiConfig, REQUIRED_CHAIN_ID } from "./web3";

export const ATTESTATION_VERIFYING_CONTRACT =
  "0x299Ce6c7D4810075B0759fF0EF34E812D4768db0" as const; // SignalRegistry

export const ATTESTATION_DOMAIN: TypedDataDomain = {
  name: "VoidMarket",
  version: "1",
  chainId: REQUIRED_CHAIN_ID,
  verifyingContract: ATTESTATION_VERIFYING_CONTRACT,
};

export const ATTESTATION_TYPES = {
  SignalCommit: [
    { name: "pair", type: "string" },
    { name: "direction", type: "string" },
    { name: "entryMin", type: "string" },
    { name: "entryMax", type: "string" },
    { name: "target", type: "string" },
    { name: "stop", type: "string" },
    { name: "nonce", type: "string" },
    { name: "deadline", type: "uint256" },
  ],
} as const;

export interface SignalCommitMessage {
  pair: string;
  direction: "LONG" | "SHORT";
  entryMin: string;
  entryMax: string;
  target: string;
  stop: string;
  nonce: string;
  deadline: bigint;
}

export interface AttestationResult {
  signature: Hex;
  signer: Hex;
  typedDataHash: Hex;
  domain: TypedDataDomain;
  message: SignalCommitMessage;
  nonce: string;
  deadline: number; // unix seconds
}

export function makeNonce(): string {
  // 16 bytes hex — sufficient uniqueness, enforced unique per (trader_id, nonce)
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function buildCommitMessage(p: {
  pair: string;
  direction: "LONG" | "SHORT";
  entry_min: number;
  entry_max: number;
  target: number;
  stop: number;
  ttlSeconds?: number;
}): SignalCommitMessage {
  const ttl = p.ttlSeconds ?? 300; // signature valid 5 min
  return {
    pair: p.pair.toUpperCase(),
    direction: p.direction,
    entryMin: String(p.entry_min),
    entryMax: String(p.entry_max),
    target: String(p.target),
    stop: String(p.stop),
    nonce: makeNonce(),
    deadline: BigInt(Math.floor(Date.now() / 1000) + ttl),
  };
}

/**
 * Prompt the connected wallet to sign an EIP-712 SignalCommit message.
 * Returns signature + recovered signer + typed-data hash for storage.
 */
export async function signSignalCommit(
  message: SignalCommitMessage,
): Promise<AttestationResult> {
  const wc = await getWalletClient(wagmiConfig as any);
  if (!wc) throw new Error("Wallet not connected");

  const signature = await wc.signTypedData({
    domain: ATTESTATION_DOMAIN,
    types: ATTESTATION_TYPES,
    primaryType: "SignalCommit",
    message,
  });

  const typedDataHash = hashTypedData({
    domain: ATTESTATION_DOMAIN,
    types: ATTESTATION_TYPES,
    primaryType: "SignalCommit",
    message,
  });

  return {
    signature,
    signer: wc.account.address,
    typedDataHash,
    domain: ATTESTATION_DOMAIN,
    message,
    nonce: message.nonce,
    deadline: Number(message.deadline),
  };
}

/**
 * Serialize for jsonb storage (bigint → string).
 */
export function serializeMessage(m: SignalCommitMessage): Record<string, string> {
  return {
    pair: m.pair,
    direction: m.direction,
    entryMin: m.entryMin,
    entryMax: m.entryMax,
    target: m.target,
    stop: m.stop,
    nonce: m.nonce,
    deadline: m.deadline.toString(),
  };
}

export function serializeDomain(
  d: TypedDataDomain,
): { name?: string; version?: string; chainId?: number; verifyingContract?: string } {
  return {
    name: d.name,
    version: d.version,
    chainId: typeof d.chainId === "bigint" ? Number(d.chainId) : d.chainId,
    verifyingContract: d.verifyingContract as string | undefined,
  };
}
