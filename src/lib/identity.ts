/**
 * VOID MARKET — Anonymous Identity
 *
 * identity_hash = SHA-256(wallet || salt). Rotating salt rotates the public
 * identity (handle prefix), but reputation stays linked to the internal
 * profiles.id row. Wallet is never exposed, only the hash.
 */
const enc = new TextEncoder();

function bytesToHex(b: Uint8Array): string {
  return Array.from(b).map((x) => x.toString(16).padStart(2, "0")).join("");
}

export async function deriveIdentity(wallet: string, salt: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    enc.encode(`${wallet.toLowerCase()}|${salt}`),
  );
  return "0x" + bytesToHex(new Uint8Array(digest));
}

export function newSalt(): string {
  const a = crypto.getRandomValues(new Uint8Array(12));
  return bytesToHex(a);
}

export function handleFromIdentity(identityHash: string): string {
  const clean = identityHash.replace(/^0x/, "");
  return "anon_" + clean.slice(0, 8);
}
