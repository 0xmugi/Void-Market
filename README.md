# VOID MARKET

> **Anonymous traders. Verifiable performance. Encrypted alpha.**
> A confidential signal exchange built on **iExec Nox** + **Arbitrum Sepolia**, augmented with on-chain AI triage via **ChainGPT** and live position-verification through **Binance / Hyperliquid / GMX / Vertex / Synthetix** APIs.

[![Arbitrum Sepolia](https://img.shields.io/badge/network-Arbitrum%20Sepolia-28a0f0)](https://sepolia.arbiscan.io)
[![iExec Nox](https://img.shields.io/badge/built%20on-iExec%20Nox-yellow)](https://docs.iex.ec/nox-protocol/getting-started/welcome)
[![ChainGPT](https://img.shields.io/badge/AI-ChainGPT-9333ea)](https://docs.chaingpt.org/)
[![Docs](https://img.shields.io/badge/docs-/docs-22d3ee)](https://void-market.app/docs)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)

---

## What is VOID MARKET?

VOID MARKET is a **stake-backed signal marketplace** for anonymous on-chain traders. Every trade call is **commit-reveal anchored** on-chain at publish time, the trader locks a **confidential VMT stake** (encrypted via iExec Nox), buyers escrow VMT to unlock the encrypted payload, and outcomes are auto-resolved by an oracle. Win → 90% trader / 10% protocol. Loss → 80% buyer refund. Expired → 50/50.

The novel ingredient: **stake amounts and escrow balances are confidential**. They live as `euint256` handles via [iExec Nox](https://docs.iex.ec/nox-protocol/getting-started/welcome); other observers see *that* a stake exists but never its size — copy-traders cannot infer conviction or front-run buys.

A second novel ingredient: **trader reputation is recomputable from raw exchange history**. The `verify-binance` / `verify-hyperliquid` / `verify-gmx` / `verify-vertex` / `verify-synthetix` edge functions pull realised PnL events from each exchange's API and recompute winrate / avg-R / sharpe / drawdown / score server-side — no self-reported screenshots.

Built for the [iExec Vibe Coding Challenge](https://docs.iex.ec/nox-protocol/getting-started/welcome).

---

## What you can do right now

| Action | Where | Trust model |
|---|---|---|
| **Connect wallet** + auto-switch to Arbitrum Sepolia | top-right | wagmi v2 + EIP-3085 fallback |
| **Claim 1000 VMT / 24h** from the contract faucet | `/faucet` | on-chain replay-protected |
| **Verify Binance / Hyperliquid / GMX / Vertex / Synthetix** trade history | `/profile` | API key AES-256-GCM encrypted server-side; raw trades replayed for metrics |
| **Publish a stake-backed signal** with confidential stake (Nox euint256) + commit-reveal anchor | `/signals` → publish | keccak256(payload, salt) anchored; reveal opens after oracle settles |
| **Buy a signal**, deposit encrypted VMT, decrypt the AES-encrypted thesis | `/feed` or `/signals` | RLS gates payload to buyers only |
| **AI-triage a signal** (ChainGPT) with deterministic heuristic fallback | each card · "analyze" | preview-only — encrypted payload never leaves the buyer |
| **Reveal a resolved commit** to publicly verify the original trade thesis | author CTA after resolve | contract re-derives keccak hash, reverts on mismatch |
| **Decrypt your own confidential stake** via Nox ACL | author CTA on each card | ACL-gated — only the trader wallet can decrypt |
| **Live-verify the trader is holding the position they posted** | every signal card | trader_positions matched by pair + direction every 5s |
| **Read the full protocol docs** — formulas, addresses, endpoints, glossary | `/docs` | GitBook-style sidebar + scroll-spy |

---

## Why confidentiality matters here

DeFi signal markets today have three structural leaks:

1. **Stake size leaks conviction.** A 5,000 VMT stake vs. a 100 VMT stake gives away how strongly the trader believes in the call. Public stakes defeat the purpose of paid alpha.
2. **Buy size leaks demand.** A 50,000 VMT escrow deposit lands in the mempool, copy-traders pile in, and the trader's actual entry gets front-run.
3. **Position metadata leaks strategy.** Public commit hashes plus stake amounts let observers cluster a trader's strategy footprint over time.

VOID MARKET routes every economically-sensitive amount through `euint256` handles. The contract still enforces "buyer paid ≥ price" and "stake ≥ minStake" — but using `Nox.gte()` on encrypted handles, never plaintext.

---

## Why verifiable performance matters here

Every "100x my account in 30 days" Telegram channel can post a screenshot. None of them can prove it. We solve this with two independent score sources:

- **Platform score** — recomputed from closed signals on VOID MARKET. Formula in `src/lib/scoring.ts:38-87`:
  ```
  score = 0.30·avg_R + 0.25·sharpe + 0.20·winrate + 0.15·consistency − 0.10·max_drawdown
  ```
- **Exchange score** — recomputed by `recompute_exchange_metrics()` (Postgres) from raw `REALIZED_PNL` events fetched via the verify edge functions. 6-month backfill; 5-second incremental resync while a key is active.

A signal card always shows the score with a small `CEX` or `PLATFORM` source pill so buyers know which dataset the number came from. Selection logic is `displayProfileScore()` in `src/lib/scoring.ts`.

---

## Architecture

```
┌──────────────────────────────────────────────────────────────────────┐
│                        BROWSER (React 19 + Vite)                     │
│                                                                      │
│   src/lib/nox.ts ──── @iexec-nox/handle ──┐                          │
│           │                               │                          │
│           ▼                               ▼                          │
│   encryptInput(amount, "uint256", contract)  ──► Handle Gateway      │
│           │                                          (off-chain)     │
│           │  returns { handle, handleProof }                         │
│           ▼                                                          │
│   src/lib/web3.ts ──── wagmi v2 / viem 2 ──► Arbitrum Sepolia        │
│           │                                                          │
│   src/lib/signal-commit.ts ──── keccak256(payload, salt)             │
└───────────┼──────────────────────────────────────────────────────────┘
            │
            ▼
┌──────────────────────────────────────────────────────────────────────┐
│                  ARBITRUM SEPOLIA (chain id 421614)                  │
│                                                                      │
│   ┌───────────────────────┐    ┌──────────────────────────────────┐  │
│   │  VmtToken             │    │  ConfidentialSignalEscrow        │  │
│   │  ERC-20 + faucet      │◄───┤  commit-reveal · euint256 stake  │  │
│   │  0xBa3E…F19f          │    │  buyer deposits · oracle settle  │  │
│   └───────────────────────┘    │  Nox.add / Nox.sub / Nox.gte     │  │
│                                │  ACL: trader / buyer can decrypt │  │
│                                │  0x95E5…5397                     │  │
│                                └──────────────────────────────────┘  │
└────────────────────────────────────────────┬─────────────────────────┘
                                             │
┌────────────────────────────────────────────┴─────────────────────────┐
│                  SUPABASE (off-chain metadata + AI proxy)            │
│                                                                      │
│   • signals · profiles · rooms · proposals · trader_positions        │
│   • exchange_trades · trader_verifications (AES-256-GCM creds)       │
│                                                                      │
│   Edge Functions:                                                    │
│     - chaingpt-analyze        AI triage · always 200 (heuristic FB)  │
│     - verify-binance          Futures positions + REALIZED_PNL       │
│     - verify-hyperliquid      Hyperliquid trader stats               │
│     - verify-gmx              GMX subgraph reader                    │
│     - verify-vertex           Vertex history                         │
│     - verify-synthetix        Synthetix v2 perp stats                │
└──────────────────────────────────────────────────────────────────────┘
```

### Key components

| Layer | File | Responsibility |
|---|---|---|
| Confidential SDK | `src/lib/nox.ts` | `@iexec-nox/handle` client, `encryptStake()`, `decryptVmtHandle()` (with shape-coercion) |
| On-chain adapter | `src/lib/web3.ts` | wagmi v2 config, ERC-20, commit/reveal/deposit, **gas-buffer wrapper** to avoid Arb baseFee race |
| Commit hash | `src/lib/signal-commit.ts` | Contract-aligned `keccak256(abi.encodePacked(payload, salt))` with 32-byte salt |
| Solidity | `contracts/src/ConfidentialSignalEscrow.sol` | Single contract: commit-reveal + buyer escrow + Nox aggregates + oracle resolve |
| Faucet | `contracts/src/VmtToken.sol` | ERC-20 + permissionless `claimFaucet()` (1000 VMT / 24h) |
| AI proxy | `supabase/functions/chaingpt-analyze` | ChainGPT proxy with **heuristic fallback** (always 200) |
| AI UI | `src/components/AISignalAnalysis.tsx` | "Analyze with ChainGPT" button + fallback labelling |
| Scoring | `src/lib/scoring.ts` | Platform + exchange formulas, badges, `displayProfileScore()` selector |
| Risk engine | `src/lib/risk.ts` | R:R / stop-distance / target-distance validators |
| Live PnL widget | `src/components/LivePnlWidget.tsx` | Binance WS aggTrade stream + 5s API resync |
| Position match | `src/routes/signals.tsx::findMatchingPosition` | Live "trader is currently holding this" pill |
| Docs page | `src/routes/docs.tsx` | GitBook-style sidebar + scroll-spy |
| Proof | `src/lib/proof.ts` | AES-GCM payload encryption + per-buyer key derivation |

---

## Quick start

### Prerequisites

- **Node.js 20+** and **npm**
- A wallet with **Arbitrum Sepolia ETH** ([faucet pk910](https://sepolia-faucet.pk910.de/) or [QuickNode](https://faucet.quicknode.com/arbitrum/sepolia))
- *(Optional, real AI)* a **ChainGPT API key** ([dashboard](https://app.chaingpt.org/apidashboard)) — without one the edge function falls back to the deterministic heuristic
- *(Optional, exchange verification)* read-only API keys for Binance Futures / Hyperliquid / GMX / Vertex / Synthetix
- *(Optional, deploy)* a **Vercel** account

### 1 · Install

```bash
git clone <your-fork-url>
cd 1-anon-alpha-main
npm install
```

### 2 · Configure environment

Copy `.env.example` → `.env` and fill in:

```bash
# ──────── Supabase ────────
VITE_SUPABASE_URL=https://<project>.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=<anon-key>
VITE_SUPABASE_PROJECT_ID=<project-id>

# ──────── Contracts (Arb Sepolia) ────────
VITE_VMT_TOKEN=0xBa3EEb08b353e658669bd45D594866d6491f19ef
VITE_CONFIDENTIAL_SIGNAL_ESCROW=0x95E596849dbF2CE8a177e015B335cC02f9245397

# ──────── iExec Nox ────────
VITE_NOX_HANDLE_GATEWAY_URL=https://handle-gateway.arbitrum-sepolia.iex.ec
```

> **Server-side secrets** (set in Supabase, NOT in `.env`):
> ```bash
> supabase secrets set CHAINGPT_API_KEY=sk-...           # optional · enables real LLM
> supabase secrets set VOID_VERIFY_KEY=$(openssl rand -hex 32)  # required for exchange verification
> supabase functions deploy chaingpt-analyze verify-binance verify-hyperliquid verify-gmx verify-vertex verify-synthetix
> ```

### 3 · Apply migrations

```bash
npx supabase db push
```

### 4 · Run dev server

```bash
npm run dev              # Vite dev — opens http://localhost:5173
```

### 5 · *(Optional)* Deploy your own contracts

```bash
cd contracts
npm install
cp .env.example .env     # set ARBITRUM_SEPOLIA_RPC_URL + DEPLOYER_PRIVATE_KEY
npx hardhat compile
npx hardhat run scripts/deploy.ts --network arbitrumSepolia
```

Update `VITE_VMT_TOKEN` and `VITE_CONFIDENTIAL_SIGNAL_ESCROW` in `.env` with the new addresses.

---

## End-to-end flow

### 1 · Trader publishes (`/signals` → "publish signal")

```ts
// 1. Risk engine validates R:R, stop/target distances, expiry (validateSignal)
// 2. EIP-712 attestation binds wallet to entry/target/stop/timeframe
// 3. Build commit payload + 32-byte salt
const { commitPayload, salt, commitHash } = buildSignalCommit({
  signalId, pair, direction, entry, target, stop, confidence, timeframe,
});
// 4. Encrypt the stake amount via @iexec-nox/handle
const { handle, handleProof } = await encryptStakeVmt(stakeVmt, ESCROW);
// 5. Anchor on-chain (gas pre-buffered +30% to absorb Arb baseFee race)
await escrow.commitSignal(commitHash, handle, handleProof);
// 6. If on-chain step fails → automatic Supabase rollback so the row never lingers
//    "committed off-chain only". Author can also manually retry from the card.
```

### 2 · Buyer purchases

```ts
// 1. Encrypt deposit amount (same Nox primitive)
const { handle, handleProof } = await encryptStakeVmt(priceVmt, ESCROW);
// 2. Allowance bumped via VmtToken.approve()
// 3. escrow.depositConfidential(signalId, handle, handleProof)
//    Inside: balance[signalId] = Nox.add(balance[signalId], amount)
//    ACL: only (trader, buyer) can later decrypt
// 4. Buyer reads signals.full_content (RLS-gated), AES-GCM decrypts the thesis
```

### 3 · Oracle resolves

```ts
// tick-signals.ts polls Binance ticker (or Hyperliquid for non-Binance pairs).
// First-touch logic: TP first → win · SL first → loss · neither in timeframe → expired.
// Calls escrow.resolveSignal(signalId, outcome). Contract distributes the
// CONFIDENTIAL escrow with Nox.mul on permyriad weights — splits never visible
// in the clear, recipients decrypt their own share via ACL.
```

### 4 · Trader reveals (post-resolution)

```ts
// Author calls escrow.revealSignal(signalId, payload, salt). Contract verifies
// keccak256(abi.encodePacked(payload, salt)) == storedCommitHash, reverts on
// mismatch. After acceptance, payload + salt are emitted in the event so anyone
// can recompute the commit and verify the trade was bound pre-outcome.
```

### 5 · Live verification (continuous)

```ts
// signals.tsx batches every signal-author into ONE trader_positions query
// (refetch every 5s) and shows a per-card pill:
//   ✓ "live position MATCH"   — author currently holds this exact pair+direction
//   ⚠ "no matching position" — author has Binance verified but isn't holding it
//   – "exchange unverified"  — no CEX/DEX connected
```

---

## Project structure

```
1-anon-alpha-main/
├─ contracts/                            # Solidity + Hardhat
│   ├─ src/
│   │   ├─ VmtToken.sol                  # ERC-20 + permissionless faucet
│   │   └─ ConfidentialSignalEscrow.sol  # commit-reveal + Nox euint256
│   ├─ scripts/deploy.ts
│   └─ hardhat.config.ts
├─ src/
│   ├─ lib/
│   │   ├─ nox.ts                        # @iexec-nox/handle wrapper (defensive shape coercion)
│   │   ├─ web3.ts                       # wagmi + on-chain calls + gas buffer
│   │   ├─ signal-commit.ts              # contract-aligned keccak256 commit
│   │   ├─ scoring.ts                    # platform + exchange formulas + selector
│   │   ├─ risk.ts                       # R:R / stop / target validators
│   │   ├─ chaingpt.ts                   # client → edge fn proxy
│   │   ├─ proof.ts                      # AES-GCM payload encryption
│   │   └─ attestation.ts                # EIP-712 wallet attestation
│   ├─ components/
│   │   ├─ AISignalAnalysis.tsx          # ChainGPT button + fallback UI
│   │   ├─ LivePnlWidget.tsx             # Binance WS aggTrade · 5s resync
│   │   ├─ NoxShowcasePanel.tsx          # /profile Nox commit explorer
│   │   ├─ ConnectWallet.tsx
│   │   ├─ DemoMode.tsx
│   │   └─ ui/                           # shadcn/ui
│   ├─ routes/                           # TanStack file-based routes
│   │   ├─ index.tsx                     # landing
│   │   ├─ feed.tsx                      # live signal stream
│   │   ├─ signals.tsx                   # marketplace · publish · retry · reveal
│   │   ├─ rooms.tsx                     # private intel rooms
│   │   ├─ governance.tsx                # DAO proposals
│   │   ├─ leaderboard.tsx
│   │   ├─ profile.tsx                   # CEX verify · live PnL · dossier
│   │   ├─ faucet.tsx                    # 1000 VMT / 24h
│   │   └─ docs.tsx                      # GitBook-style protocol docs
│   └─ integrations/supabase/            # generated client + types
├─ supabase/
│   ├─ functions/
│   │   ├─ chaingpt-analyze/             # AI triage proxy (always 200)
│   │   ├─ verify-binance/               # Futures · positions + income
│   │   ├─ verify-hyperliquid/
│   │   ├─ verify-gmx/
│   │   ├─ verify-vertex/
│   │   └─ verify-synthetix/
│   └─ migrations/                       # 30+ migrations · score, commit-reveal, exchange metrics, …
├─ package.json
├─ vite.config.ts
└─ README.md                              # ← you are here
```

---

## Stack

- **Frontend**: React 19 · Vite 7 · TanStack Router/Start · TailwindCSS 4 · shadcn/ui · Framer Motion · Lucide
- **Web3**: wagmi v2 · viem 2 · WalletConnect · MetaMask / Rabby (auto-detected via EIP-6963)
- **Confidentiality**: `@iexec-nox/handle` (JS SDK) + `@iexec-nox/nox-protocol-contracts` (Solidity) on **Arbitrum Sepolia**
- **AI**: ChainGPT Web3 LLM via Supabase Edge Function (heuristic fallback)
- **Backend**: Supabase (Postgres + RLS + Edge Functions + Auth)
- **Exchange APIs**: Binance Futures (REST + WS) · Hyperliquid · GMX subgraph · Vertex gateway · Synthetix subgraph
- **Build**: Nitro (Vercel-targeted) · Deno-runtime edge functions

---

## Confidential Token integration (Vibe Coding Challenge requirement)

Per the iExec Vibe Coding Challenge rules, **Confidential Tokens have a clear utility in this app**:

| Use case | Mechanism |
|---|---|
| **Private payments** | Buyer's escrow deposit is `euint256` — copy-traders cannot infer demand by sniffing the mempool |
| **Hidden stake (conviction)** | Trader's stake is `euint256` — observers see *that* a stake exists, but never its size |
| **Hidden aggregates** | The running escrow total per signal is also `euint256` (computed via `Nox.add`) |
| **Access control** | Decryption ACL granted only to `(trader, buyer)` per signal, enabling selective audit if disputed |
| **In-app currency** | VMT is wrappable via the iExec Confidential Token wizard for any future flow needing end-to-end private balances |

Without confidential tokens the entire anti-front-running thesis collapses — they are **not bolted on**, they are load-bearing.

---

## ChainGPT integration

Each signal card exposes an "analyze with chaingpt" button. The browser sends the **public preview** + sanitised metadata (never the encrypted payload) to the `chaingpt-analyze` edge function which proxies the call with the API key kept server-side. The model returns:

- A risk-flag summary (overlevered? confluence-light? ToS-vague phrasing?)
- Comparable historical setups in BTC/ETH price action
- A confidence score (0-100) on whether the public thesis matches a serious trader

**Robustness**: when the API key is missing or upstream fails, the function returns **200** with a deterministic heuristic (R:R sanity, stop/target distance, preview length, flag scoring). The UI labels these as "heuristic fallback · 0 credits" so the trader knows to expect a real LLM only when the key is configured. The button never produces a non-2xx error toast.

---

## Exchange verification (real data, no screenshots)

| Source | Type | Edge function | Endpoints used |
|---|---|---|---|
| Binance Futures | CEX | `verify-binance` | `/fapi/v2/account` · `/fapi/v2/positionRisk` · `/fapi/v1/income?incomeType=REALIZED_PNL` |
| Hyperliquid | DEX (perp) | `verify-hyperliquid` | `https://api.hyperliquid.xyz/info` |
| GMX | DEX (perp) | `verify-gmx` | Satsuma subgraph (Arbitrum) |
| Vertex | DEX | `verify-vertex` | `gateway.prod.vertexprotocol.com` |
| Synthetix v2 | DEX (perp) | `verify-synthetix` | Optimism subgraph |

Auth: `X-MBX-APIKEY` + HMAC-SHA256 for Binance; signed header / address for DEX gateways. Credentials are AES-256-GCM encrypted with `VOID_VERIFY_KEY` and never stored in plaintext. Auto-resync runs every 5 seconds while a verification is active so the live position pill updates within seconds when the trader opens or closes on the actual exchange.

---

## Scripts

```bash
npm run dev              # local dev server (Vite + TanStack Start)
npm run build            # production build (Nitro emits .vercel/output/ on Vercel)
npm run build:dev        # build with dev-mode flags
npm run preview          # preview built assets locally
npm run lint             # ESLint
npm run format           # Prettier
npx tsc --noEmit         # type-check only
```

---

## Deploy to Vercel

The app is configured for **Vercel + Nitro** out of the box.

### Option A — Vercel Dashboard (easiest)

1. Push this repo to GitHub.
2. Go to https://vercel.com/new and import the repo.
3. Vercel auto-detects TanStack Start. Leave defaults.
4. Add environment variables in project settings:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_PUBLISHABLE_KEY`
   - `VITE_SUPABASE_PROJECT_ID`
   - `VITE_VMT_TOKEN`
   - `VITE_CONFIDENTIAL_SIGNAL_ESCROW`
5. Click **Deploy**. First build takes ~2-3 min.

### Option B — Vercel CLI

```bash
npm i -g vercel
vercel login
vercel             # preview deploy
vercel --prod      # production deploy
```

### Notes

- The **ChainGPT API key** is a Supabase secret, not a Vercel env var. Set with `supabase secrets set CHAINGPT_API_KEY=...`.
- The **VOID_VERIFY_KEY** (encrypts API credentials at rest) is also a Supabase secret. Generate with `openssl rand -hex 32`.
- Nitro automatically targets Vercel Functions when it detects `VERCEL=1`.

---

## Trust model summary

| Concern | Defence |
|---|---|
| Trader fakes track record | Exchange-verified metrics recomputed from raw `REALIZED_PNL` events. Source pill (`CEX` / `PLATFORM`) makes provenance explicit. |
| Trader paper-trades a signal | Live `trader_positions` match per signal — pill turns red if author isn't holding the matching position. |
| Trader changes call after the fact | `keccak256(payload, salt)` anchored at publish; reveal only opens after resolve. |
| Operator censors / rugs | Contract-only state machine; reveal payload self-verifies. Discord channel can disappear; Arbiscan can't. |
| Mempool watcher infers stake | Stake is `euint256`; only a 32-byte handle hits the chain. |
| Copy-trader front-runs deposit | Deposit amount is `euint256`; aggregate escrow is also encrypted. |
| LLM provider downtime | ChainGPT edge function falls back to a deterministic heuristic; never returns non-2xx. |
| Stale gas estimate on Arbitrum | `writeArb` pre-bumps `maxFeePerGas` by 30% over `estimateFeesPerGas` to absorb baseFee races. |
| Off-chain row outlives a failed on-chain commit | Publish flow rolls back signals/attestations/stake_events on chain failure; author also has manual retry/discard buttons. |

---

## Deliverables checklist (Vibe Coding Challenge)

- [x] Public GitHub repository, MIT-licensed
- [x] README with installation + usage + architecture (this file)
- [x] Functional front-end (this repo) with `/docs` route
- [x] Deployed on **Arbitrum Sepolia** (chain id 421614)
- [x] **Confidential Tokens** integrated via **iExec Nox** (`@iexec-nox/handle` + `Nox` library)
- [x] **ChainGPT** integration for AI-assisted signal analysis (with heuristic fallback)
- [x] End-to-end flow without mocked data — commit, escrow, resolve, decrypt, reveal all hit real testnet
- [x] [`feedback.md`](./feedback.md) with honest feedback about iExec dev tooling
- [ ] Demo video (≤ 4 min) — link will be added on submission

---

## Contributing

This was built solo for a hackathon — PRs welcome but expect a slow review queue. For bug reports, please file an issue with a repro link to your wallet's tx history on https://sepolia.arbiscan.io.

## License

MIT — see [LICENSE](./LICENSE).

## Credits

- **iExec** for [Nox](https://docs.iex.ec/nox-protocol/getting-started/welcome) and the [Confidential Token wizard](https://cdefi-wizard.iex.ec/)
- **ChainGPT** for [Web3 LLM API](https://docs.chaingpt.org/)
- **TUM Blockchain** for community support
- The **iExec Vibe Coding Challenge** for the bounty that made this possible

---

*Tag the team on submission: [@iEx_ec](https://twitter.com/iEx_ec) · [@Chain_GPT](https://twitter.com/Chain_GPT)*
