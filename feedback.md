# Feedback on iExec Dev Tools

> Honest, builder-perspective feedback collected while building **VOID MARKET** during the iExec Vibe Coding Challenge (April 2026). Filed as a deliverable per the [evaluation criteria](https://docs.iex.ec/nox-protocol/getting-started/welcome).
>
> Format: each tool gets ⭐ rating (1-5), what worked, what hurt, and concrete suggestions.

---

## TL;DR

| Tool | Rating | One-line verdict |
|---|---|---|
| **Nox JS SDK (`@iexec-nox/handle`)** | ⭐⭐⭐⭐ | Cleanest "encrypt this number" API I've used; viem support is first-class |
| **Nox Solidity Library** | ⭐⭐⭐⭐ | `euint256` + `Nox.add/sub/gte` makes the migration from plaintext almost mechanical |
| **Confidential Token Wizard** (`cdefi-wizard.iex.ec`) | ⭐⭐⭐⭐⭐ | Saved hours; wraps any ERC-20 to ERC-7984 in 4 clicks |
| **Confidential Token Demo / Faucet** (`cdefi.iex.ec`) | ⭐⭐⭐⭐ | Great onboarding surface, faucet was reliable |
| **Hello World guide** | ⭐⭐⭐⭐ | Piggy-bank example was crystal clear |
| **Docs IA (information architecture)** | ⭐⭐⭐ | Some 404s on subpages I expected to exist (see below) |
| **Discord support** | not yet rated | Joined but didn't need to escalate |

---

## What worked extremely well

### 1. The Nox mental model translates 1:1 from "normal" Solidity

Reading the Hello World guide, the only real changes vs. a plain ERC-20-style contract are:

```solidity
// before
uint256 private balance;
balance += amount;
require(amount <= balance);

// after
euint256 public balance;
balance = Nox.add(balance, amount);
balance = Nox.sub(balance, amount);   // wraps; use safeSub for prod
Nox.allowThis(balance); Nox.allow(balance, owner);
```

That's it. Three syntactic substitutions plus two ACL calls per state-mutating function. **No new wallet, no new chain, no new RPC, no new tooling pipeline.** That's a serious DX win compared to other privacy stacks (Aleo / Aztec / FHE chains) where you adopt a whole new compiler.

### 2. The viem path in `@iexec-nox/handle` is excellent

Our app already runs wagmi + viem, so:

```ts
import { createViemHandleClient } from "@iexec-nox/handle";

const handleClient = await createViemHandleClient(walletClient);
const { handle, handleProof } = await handleClient.encryptInput(
  parseUnits("100", 18),
  "uint256",
  ESCROW_CONTRACT,
);
```

…drops in next to existing `writeContract` calls. EIP-712 signing is automatic, the gateway URL is auto-discovered, and TypeScript inference on `Handle<T>` is correct out of the box. No boilerplate around session management, no manual nonce tracking. This is what a 2026-grade SDK should feel like.

### 3. ACL design is the right primitive

Most privacy systems either give you "everyone can see" or "only the owner can see". Nox's `allow(handle, address)` + `allowThis(handle)` lets us model **selective disclosure** — exactly what a regulated RWA or audit-friendly vault needs. We use this for the signal escrow: the trader can decrypt their own stake, the buyer can decrypt their own deposit, but neither can see the other's amounts. Auditors could be added later without a re-deploy.

### 4. The Confidential Token Wizard is genuinely magical

Wrapping our existing VMT (deployed before we discovered Nox) into a Confidential variant via `cdefi-wizard.iex.ec` took **under 2 minutes**. No private key inputs, no scary RPC config, just paste the underlying ERC-20 and click Wrap. This is the single highest-leverage tool for getting the "any DeFi project" crowd onboarded.

### 5. Faucet flow at `cdefi.iex.ec` is reliable

Got test VMT immediately, no rate-limit drama. The transaction landed on Arbiscan within ~10 seconds.

---

## Pain points (constructive)

### 1. The docs URL `…/guides/build-confidential-token` returns **404**

I tried to read the `Build Confidential Token` page directly from the docs sidebar (it's listed under Guides) and got a Not Found. I worked around it by inferring the API from the Hello World example, but a builder coming in cold will hit a wall here. Probably just a routing miss in the doc deploy.

**Suggested fix:** add a redirect or fix the slug.

### 2. The `@iexec-nox` npm org page is rate-limited / Forbidden

When researching what packages were available beyond `@iexec-nox/handle`, hitting `https://www.npmjs.com/org/iexec-nox` returned 403. Took me a while to find `@iexec-nox/nox-protocol-contracts` referenced in the Solidity import path. A short index page in the docs listing **all published packages** with one-line descriptions would help.

**Suggested fix:** a "Packages" page in the docs root, e.g.:

| Package | Purpose |
|---|---|
| `@iexec-nox/handle` | JS SDK for encrypt/decrypt |
| `@iexec-nox/nox-protocol-contracts` | Solidity library (`Nox.sol`, `euint*` types) |
| … | … |

### 3. No mention of decimals/scaling guidance for token amounts

When encrypting an amount that originated from `parseUnits("100", 18)`, I had to guess whether the gateway prefers BigInt vs hex vs string. Turned out BigInt works and is documented in the `encryptInput` reference, but a top-level *"Working with token decimals"* section under JS SDK would prevent guesswork. Especially because confidential ERC-20 implementations sometimes use 6 or 8 decimals and the type still has to be `uint256`.

### 4. Workshops collide with major US/EU timezones

All four workshops were 17:00 GMT+2. For builders in APAC (UTC+7-9, including me) that's late-night/early-morning. A second slot or a posted YouTube replay within 24h would 2x the live engagement. The recordings *did* go up but with a gap of a few days for some.

### 5. No example repo for "ERC-20 → Confidential Token wrapper" end-to-end

The wizard is great, but a public sample repo showing the full pipeline:
1. Deploy plain ERC-20
2. Wrap to confidential variant via `Nox.sol`
3. Wire up frontend with `@iexec-nox/handle`
4. Hardhat deploy script for Arbitrum Sepolia

…would have saved me ~3 hours of stitching. Right now this is split across the Hello World, the Wizard, and the JS SDK pages with no single thread.

**Suggested fix:** a `iexec-nox/example-confidential-erc20` GitHub template repo that runs end-to-end with `bun create iexec-nox-app`.

### 6. `Nox.add` wrapping behavior is a footgun

The Hello World docs do mention `Nox.safeAdd / Nox.safeSub` exist, but in passing. For a finance protocol where the entire point is *not losing money*, the default code in tutorials should use the safe variants. It's too easy to copy-paste the `Nox.add` example into production and ship a wrap-around bug that nobody can see (it's encrypted!).

**Suggested fix:** invert the default — show `safeAdd` in tutorials, mention `add` only as an "if you really need raw" footnote.

### 7. Bundler hiccups in Vite

`@iexec-nox/handle` worked out-of-the-box in Node, but in Vite I had to add it to `optimizeDeps.include` to avoid an HMR-triggered re-import bug. Not a blocker, but a `Using with Vite` callout would help.

### 8. No clear error taxonomy on the Handle Gateway

When I sent an invalid `applicationContract` address (typo: 39 chars instead of 40), the SDK threw a generic `Error: gateway request failed`. A typed error class (`InvalidContractError`, `ACLDeniedError`, etc.) would dramatically speed up debugging.

---

## Things I didn't get to try (but plan to)

- **`publicDecrypt`** — useful for a leaderboard where aggregate VMT-staked-per-trader is public but per-signal stake is private
- **Smart Account / ERC-4337 path** — for gasless onboarding
- **Solidity `Nox.select()`** — to do confidential branching without leaking which branch ran
- **`@chaingpt/smartcontract-auditor` SDK** — to auto-audit our `ConfidentialSignalEscrow.sol` before mainnet deploy

---

## Comparison to the rest of the privacy stack (subjective)

I have prior experience with Aztec Noir and Aleo Leo. My ranking from a "ship a real DeFi app this weekend" perspective:

| Stack | DX | Solidity reuse | EVM compat | Wallet UX | Tooling maturity |
|---|---|---|---|---|---|
| **iExec Nox** | 🟢 best | 🟢 100% | 🟢 native | 🟢 no new wallet | 🟡 docs gaps |
| Aztec Noir | 🟡 medium | 🔴 zero | 🟡 sidechain | 🔴 new wallet | 🟢 mature |
| Aleo Leo | 🔴 hard | 🔴 zero | 🔴 separate L1 | 🔴 new wallet | 🟡 evolving |
| FHEVM (Zama) | 🟡 medium | 🟢 high | 🟢 native | 🟢 no new wallet | 🟡 evolving |

**Nox wins on the dimensions that matter for hackathon-speed shipping.** The DX gaps are docs/discoverability issues, not architectural ones, and they will close fast.

---

## Net recommendation

**Would I build my next privacy DeFi project on Nox? Yes — without hesitation.**

The TEE + handle abstraction lets me write a confidential lending market or a private vault in a single weekend with the existing Solidity skill set. That's an enormous unlock for the long tail of EVM developers who are currently locked out of privacy-preserving DeFi because every other stack demands a full retraining.

If iExec ships:
- The example repo I mentioned above
- A "Packages" index page
- Default-safe arithmetic in tutorials

…then Nox will set the bar for confidential EVM development.

---

*Filed by the VOID MARKET team. Follow our build log at [@iEx_ec](https://twitter.com/iEx_ec) tagged submission.*
