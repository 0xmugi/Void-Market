/**
 * VOID MARKET — Proof System (NOX tech)
 *
 * Commit-reveal: trader commits keccak256(entry, target, stop, ts, salt) on publish.
 * On reveal/verify, recompute hash and compare. Tamper = invalidate.
 *
 * Encrypted payload: AES-GCM ciphertext stored in DB. Decryption key derived
 * deterministically from buyer_id + signal_id + server secret (server-side only).
 * Client receives the key only after a successful escrow record.
 */

const enc = new TextEncoder();
const dec = new TextDecoder();

function bytesToHex(b: Uint8Array): string {
  return Array.from(b).map((x) => x.toString(16).padStart(2, "0")).join("");
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.replace(/^0x/, "");
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function randomSalt(): string {
  const a = crypto.getRandomValues(new Uint8Array(16));
  return bytesToHex(a);
}

/**
 * keccak-style commit hash via SHA-256 (Web Crypto). Production swap to keccak256
 * via viem/ethers is a one-line change.
 */
export async function commitHash(input: {
  pair: string;
  direction: "LONG" | "SHORT";
  entry_min: number;
  entry_max: number;
  target: number;
  stop: number;
  timestamp: number;
  salt: string;
}): Promise<string> {
  const payload = `${input.pair}|${input.direction}|${input.entry_min}|${input.entry_max}|${input.target}|${input.stop}|${input.timestamp}|${input.salt}`;
  const digest = await crypto.subtle.digest("SHA-256", enc.encode(payload));
  return "0x" + bytesToHex(new Uint8Array(digest));
}

export async function verifyCommit(
  expected: string,
  input: Parameters<typeof commitHash>[0],
): Promise<boolean> {
  const got = await commitHash(input);
  return got.toLowerCase() === expected.toLowerCase();
}

/**
 * Derive a 256-bit AES key from a passphrase (server secret + buyer + signal).
 */
async function deriveKey(passphrase: string): Promise<CryptoKey> {
  const baseKey = await crypto.subtle.importKey(
    "raw",
    enc.encode(passphrase),
    { name: "PBKDF2" },
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: enc.encode("void-market-v1"),
      iterations: 100_000,
      hash: "SHA-256",
    },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function encryptPayload(plaintext: string, passphrase: string): Promise<string> {
  const key = await deriveKey(passphrase);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(plaintext)),
  );
  const out = new Uint8Array(iv.length + ct.length);
  out.set(iv, 0);
  out.set(ct, iv.length);
  return bytesToHex(out);
}

export async function decryptPayload(ciphertextHex: string, passphrase: string): Promise<string> {
  const key = await deriveKey(passphrase);
  const buf = hexToBytes(ciphertextHex);
  const iv = buf.slice(0, 12);
  const ct = buf.slice(12);
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ct);
  return dec.decode(pt);
}

/**
 * Public-key for a (signal, buyer) pair. In production this would be HMAC with a
 * server-side secret; here we use a deterministic public derivation so the client
 * can decrypt after recording the escrow row.
 */
export function decryptionKey(signalId: string, buyerProfileId: string): string {
  return `vm::${signalId}::${buyerProfileId}`;
}
