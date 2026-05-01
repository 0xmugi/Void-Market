/**
 * VOID MARKET — on-chain commit-reveal helpers.
 *
 * The off-chain commit hash MUST match what `ConfidentialSignalEscrow.sol`
 * computes during `revealSignal()`:
 *
 *   keccak256(abi.encodePacked(payload, salt))   // salt is bytes32
 *
 * The original implementation in `lib/proof.ts` used SHA-256 over a
 * pipe-delimited string + a 16-byte salt — which can never satisfy the
 * Solidity verification, breaking the reveal flow entirely. This module
 * is the canonical, contract-aligned commit-reveal layer.
 *
 * Wire shape:
 *  - `payload`  = ABI-encoded(pair, direction, entryMin, entryMax, target,
 *                 stop, timestamp). Deterministic, replayable from saved
 *                 signal fields if needed.
 *  - `salt`     = 32 random bytes, kept secret until reveal (stored alongside
 *                 the signal in our DB and only read by the author client).
 *  - `commitHash` = keccak256(concat([payload, salt]))
 *
 * At reveal time the trader sends `payload` + `salt` to `revealSignal()`,
 * and the contract recomputes the hash and compares against `commitHash`.
 */

import {
  keccak256,
  concat,
  encodeAbiParameters,
  parseAbiParameters,
  parseUnits,
  type Hex,
} from "viem";

/**
 * Number of decimals used to scale price levels into bigints for ABI
 * encoding. 8 mirrors most price-oracle conventions (Chainlink etc.) and
 * is plenty of precision for any tradable pair.
 */
const PRICE_DECIMALS = 8;

/** ABI signature for the trade payload. Exposed for indexers / verifiers. */
export const SIGNAL_PAYLOAD_ABI =
  "string pair, string direction, uint256 entryMin, uint256 entryMax, uint256 target, uint256 stop, uint64 timestamp";

export type SignalCommitParams = {
  /** Trading pair, e.g. "ETH" or "BTC/USDT" — stored verbatim. */
  pair: string;
  /** "LONG" or "SHORT". */
  direction: "LONG" | "SHORT";
  /** Entry range minimum, in quote currency (e.g. USD). */
  entryMin: number;
  /** Entry range maximum. Use entryMin if no range was given. */
  entryMax: number;
  /** Take-profit price. */
  target: number;
  /** Stop-loss price. */
  stop: number;
  /** Unix seconds at the moment of commit. */
  timestampSec: number;
};

/**
 * Generate a fresh 32-byte cryptographic salt formatted as 0x-prefixed
 * hex (66 characters total). Suitable for `bytes32 salt` arguments.
 */
export function randomSaltBytes32(): Hex {
  const buf = crypto.getRandomValues(new Uint8Array(32));
  let hex = "0x";
  for (const b of buf) hex += b.toString(16).padStart(2, "0");
  return hex as Hex;
}

/**
 * Deterministically encode the trade params into the bytes that the commit
 * hash binds. Reuse this exact function at reveal time to reproduce the
 * payload byte-for-byte from the saved signal row.
 */
export function encodeSignalPayload(p: SignalCommitParams): Hex {
  return encodeAbiParameters(parseAbiParameters(SIGNAL_PAYLOAD_ABI), [
    p.pair,
    p.direction,
    parseUnits(p.entryMin.toString(), PRICE_DECIMALS),
    parseUnits(p.entryMax.toString(), PRICE_DECIMALS),
    parseUnits(p.target.toString(), PRICE_DECIMALS),
    parseUnits(p.stop.toString(), PRICE_DECIMALS),
    BigInt(Math.floor(p.timestampSec)),
  ]);
}

/**
 * `keccak256(abi.encodePacked(payload, salt))` — matches the Solidity
 * verification in `ConfidentialSignalEscrow.revealSignal` exactly. Note
 * that `abi.encodePacked(bytes, bytes32)` is just `payload || salt` since
 * dynamic `bytes` are inlined and `bytes32` is a fixed-size right-padded
 * 32-byte chunk.
 */
export function commitHashFromPayload(payload: Hex, salt: Hex): Hex {
  return keccak256(concat([payload, salt]));
}

/**
 * One-shot helper: generate salt, build payload, compute commit hash. Use
 * this from the publish flow. Returns everything the caller needs to
 * persist alongside the signal so reveal can be replayed later.
 */
export function buildSignalCommit(p: SignalCommitParams): {
  payload: Hex;
  salt: Hex;
  commitHash: Hex;
  timestampSec: number;
} {
  const salt = randomSaltBytes32();
  const payload = encodeSignalPayload(p);
  const commitHash = commitHashFromPayload(payload, salt);
  return { payload, salt, commitHash, timestampSec: p.timestampSec };
}
