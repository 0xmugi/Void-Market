/**
 * iExec Nox handle client wrapper.
 *
 * Provides a singleton viem-backed Nox client + thin helpers to encrypt
 * confidential inputs (stake amounts, deposit amounts) before they hit the
 * on-chain confidential escrow contract.
 *
 * Usage:
 *   const { handle, handleProof } = await encryptStake(amountVmt, ESCROW_ADDR)
 *   ...pass them as externalEuint256 + bytes proof to the Solidity contract.
 *
 * Why a wrapper:
 *  - We only ever need encryptInput + decrypt for this app, so we expose a
 *    minimal surface that already pre-formats VMT amounts in 18-decimal units.
 *  - The handle client init is async; we cache it per (walletClient, chainId)
 *    so repeated calls in the same session don't re-handshake the gateway.
 */

import { parseUnits, type Hex, type WalletClient } from "viem";
import { getWalletClient } from "@wagmi/core";
import { wagmiConfig, VMT_DECIMALS } from "./web3";

// ---------------------------------------------------------------------------
//  Lazy import of the Nox SDK so that environments without Nox installed (e.g.
//  the Cloudflare worker preview) can still build without throwing.
// ---------------------------------------------------------------------------

// Mirrors the public surface we use from @iexec-nox/handle's HandleClient.
// The SDK's `decrypt()` actually returns `{ value, solidityType }`; we
// normalise that shape inside the public helpers below.
type HandleClient = {
  encryptInput: (
    value: bigint,
    solidityType: string,
    applicationContract: Hex,
  ) => Promise<{ handle: Hex; handleProof: Hex }>;
  decrypt: (handle: Hex) => Promise<{ value: unknown; solidityType: unknown } | bigint>;
  publicDecrypt?: (handle: Hex) => Promise<{ value: unknown; solidityType: unknown } | bigint>;
};

let _client: HandleClient | null = null;
let _signerAddress: Hex | null = null;

async function getHandleClient(): Promise<HandleClient> {
  const wc = (await getWalletClient(wagmiConfig)) as WalletClient | null;
  if (!wc) throw new Error("Wallet not connected");

  const account = wc.account?.address as Hex | undefined;
  if (!account) throw new Error("Wallet has no account");

  // Re-initialise if the connected address changed.
  if (_client && _signerAddress?.toLowerCase() === account.toLowerCase()) {
    return _client;
  }

  // Dynamic import keeps the (somewhat heavy) Nox SDK out of the initial bundle
  // and lets the build succeed even if the package isn't installed yet.
  const mod = (await import("@iexec-nox/handle").catch((err) => {
    console.warn("[nox] @iexec-nox/handle not installed yet:", err);
    throw new Error(
      "iExec Nox SDK is not installed. Run `npm install` at the project root to fetch @iexec-nox/handle.",
    );
  })) as typeof import("@iexec-nox/handle");

  _client = (await mod.createViemHandleClient(wc as never)) as HandleClient;
  _signerAddress = account;
  return _client;
}

// ---------------------------------------------------------------------------
//  Public helpers
// ---------------------------------------------------------------------------

export type EncryptedAmount = {
  /** 32-byte handle pointing to the encrypted VMT amount, opaque on-chain. */
  handle: Hex;
  /** EIP-712 proof from the iExec Handle Gateway. */
  handleProof: Hex;
  /** Plain amount (in VMT base units) — needed for the public ERC-20 leg. */
  plainAmount: bigint;
};

/**
 * Encrypt a VMT amount (passed as a human number) for use as
 * `externalEuint256 + bytes proof` arguments in `commitSignal()` /
 * `deposit()` on `ConfidentialSignalEscrow`.
 *
 * @param amountVmt          Human VMT amount (e.g. 100, 250.5)
 * @param applicationContract Address of the contract that will use the handle
 */
export async function encryptVmtAmount(
  amountVmt: number,
  applicationContract: Hex,
): Promise<EncryptedAmount> {
  const plain = parseUnits(amountVmt.toString(), VMT_DECIMALS);
  const client = await getHandleClient();
  const { handle, handleProof } = await client.encryptInput(
    plain,
    "uint256",
    applicationContract,
  );
  return { handle, handleProof, plainAmount: plain };
}

/**
 * Decrypt a handle that the connected wallet has ACL access to (e.g. the
 * trader's own stake handle, or the buyer's own deposit handle).
 *
 * Returns the plaintext amount in VMT base units (bigint).
 * Caller can format with viem's `formatUnits(value, VMT_DECIMALS)`.
 *
 * @iexec-nox/handle's `decrypt()` resolves to `{ value, solidityType }` for
 * structured types, or directly to a `bigint` in some SDK builds. We
 * defensively normalise both shapes here so callers always get a bigint.
 */
export async function decryptVmtHandle(handle: Hex): Promise<bigint> {
  const client = await getHandleClient();
  const result = await client.decrypt(handle);
  if (typeof result === "bigint") return result;
  const v = (result as { value?: unknown }).value;
  if (typeof v === "bigint") return v;
  if (typeof v === "string" || typeof v === "number") return BigInt(v);
  throw new Error("Nox decrypt: unsupported value shape returned by SDK");
}

/**
 * Returns true if the Nox SDK is installed and a wallet is connected.
 * Used by the UI to gate "Decrypt my stake" buttons.
 */
export async function isNoxReady(): Promise<boolean> {
  try {
    await getHandleClient();
    return true;
  } catch {
    return false;
  }
}

/**
 * Reset the cached client. Call on wallet disconnect or chain switch.
 */
export function resetNoxClient(): void {
  _client = null;
  _signerAddress = null;
}
