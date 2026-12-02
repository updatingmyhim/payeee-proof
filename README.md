# PayeeProof

**PayeeProof** is a zero-trust accounts-payable verification and milestone settlement dApp designed for small construction builders and their subcontractors, built on **EIP-712 supplier attestation**, **deterministic source-text verification**, **isolated AI extraction**, **SQLite WAL single-worker persistence**, and **QoreChain Diana hybrid post-quantum EVM authorization**.

A finance lead independently verifies completed construction work, supplier identity, and the approved payout wallet once on-chain. When a supplier submits a signed invoice, an isolated verification pipeline validates the exact UTF-8 byte digest, EIP-712 signature, verbatim line quotes, approved payee, base-unit total, and due schedule before a constrained settlement agent can release funds—and automatically holds any discrepancy (such as a substituted payout address) for forensic review.

---

## Why This Problem Matters

- On **25 November 2026**, the **UK Small Business Commissioner** reported that **79% of UK subcontractors are always paid late**, citing Payapps research ([Small Business Commissioner](https://www.smallbusinesscommissioner.gov.uk/fpc/construction-firms-urged-to-break-the-late-payment-chain/)).
- **UK Finance** reported **£18.7 million** of UK-wide invoice and mandate scam losses during **January–June 2026**, including **£14.0 million** involving non-personal accounts ([UK Finance Half Year Fraud Report](https://www.ukfinance.org.uk/system/files/2026-11/HalfYearFraudReport2026_November.pdf)).

Small construction firms are caught between paying subcontractors slowly (hurting supply chains) or automating payables blindly (exposing funds to payment-diversion fraud, invoice tampering, or prompt-injected LLM agents). PayeeProof eliminates both risks by pairing **on-chain buyer commitments** with **deterministic cryptographic enforcement**.

---

## Why PayeeProof Is Novel & Technically Distinctive

1. **Zero-Trust AI Reader Isolation (`apps/server/reader.ts`)**
   - In live mode, the structured-output model (`modelRead`) receives **zero signing keys, zero database write access, and zero transaction tools**.
   - Invoice text is treated strictly as untrusted data. Every extracted field must supply a **verbatim full-line quote** matching the exact UTF-8 source text.
   - Even if an LLM hallucinates or succumbs to prompt injection (tested explicitly in `scripts/model-evaluation.ts` and `tests/reader.test.ts`), the deterministic parser (`parseDocument`), byte digest check (`Keccak-256`), and EIP-712 signature verification (`verifyTypedData`) independently block release (`EVIDENCE_MISMATCH`, `MODEL_EVIDENCE_UNAVAILABLE`, `AMBIGUOUS_PAYEE`, `PAYEE_CHANGED`).

2. **On-Chain Storage-Derived Payout Enforcement (`contracts/src/MilestonePaymentAccount.sol`)**
   - Unlike naive payment forwarders that trust calldata recipients, `MilestonePaymentAccount.settle()` derives the **payout wallet**, **amount**, **supplier signer**, and **payable timestamp (`payableAt`)** from **buyer-approved on-chain storage** (`milestones[milestoneId]`).
   - Enforces `ReentrancyGuard`, checks-effects-interactions (marks `State.Paid` and deducts `grant.remainingBudget` before native QOR transfer), per-payment caps (`perPaymentCap`), cumulative agent budgets (`remainingBudget`), agent grant expiration, and single-use milestone settlement.

3. **Four-Role Separation & QoreChain Hybrid Post-Quantum Admission (`scripts/diana.mjs`, `apps/server/diana.ts`)**
   - Separates **Deployer**, **Buyer/Owner** (QoreX wallet), **Supplier Signer** (EIP-712 invoice attestation—distinct from payout wallet), and **Settlement Agent** (narrow classical testnet key).
   - On QoreChain Diana (`evmChainId: 9800` / `qorechain-diana`), the operator registers an ML-DSA-87 PQC key and opens a **scoped hybrid authorization window** (`MsgOpenEVMWindow`) restricted to **1 target contract**, **3 transactions**, and **120 blocks** (`scripts/diana-read.mjs`), keeping PQ authorization offline from the hosted worker.

4. **Crash-Safe, Idempotent Settlement Worker (`apps/server/worker.ts`, `apps/server/store.ts`)**
   - SQLite (`node:sqlite` in `WAL` mode with `PRAGMA synchronous=FULL` and `foreign_keys=ON`) enforces a `UNIQUE` job scope (`network/contract/milestoneId`).
   - Before broadcasting an EIP-1559 transaction, the worker persists the signed raw transaction, hash, and nonce (`UPDATE jobs SET signed=?, hash=?, nonce=?`). On restart, it reconciles pending nonces via `getTransactionReceipt` and `MilestoneSettled` event logs so duplicate invoice deliveries never trigger a double payment.

5. **Forensic Judge & Operator Workbench (`apps/web/`)**
   - **Zero-wallet Judge Desk (`/judge`):** Inspects live SQLite/chain records, a **7-gate verification breakdown**, verbatim highlighted evidence lines, character-by-character payout diffs in **"Why held?"**, and decoded receipt + balance deltas in **"Settlement proof"**.
   - **Operator Desk (`/operator`):** Supports QoreX owner actions (`deposit`, `approveMilestone`, `grantAgent`, `cancelMilestone`, `revokeAgent`) and authenticated signed invoice intake (`POST /api/invoices`).

---

## Architecture & Trust Boundaries

```text
  [Subcontractor]                                  [Buyer / Finance Lead (QoreX)]
   7-line UTF-8 Invoice                             1. Verifies work & supplier off-chain
   + EIP-712 Signature                              2. Calls approveMilestone / deposit / grantAgent
          |                                         3. Opens hybrid ML-DSA-87 window (Diana)
          v                                                        |
  POST /api/invoices (Bearer Token + Same-Origin)                  v
          |                                         [MilestonePaymentAccount.sol]
          v                                          - Stores approved signer, payee, amount, due
  [7-Gate Deterministic Verifier (reader.ts)]        - Enforces cap, budget, expiry & single-pay
   1. Supplier EIP-712 signature recovery
   2. Exact UTF-8 Keccak-256 textDigest
   3. Approved payout wallet & single-0x guard
   4. Signed base-unit amount & QOR currency
   5. 7-field verbatim quote extraction check
   6. Milestone, supplier & buyer reference bind
   7. Due window (payableAt) & envelope expiry
          |
          +-- Any mismatch ------------> Held (persisted with reason codes & char diff)
          +-- All 7 pass & due --------> [Single SQLite WAL Worker (worker.ts)]
                                          - Persists signed tx + nonce before broadcast
                                          - Calls settle(invoice, signature)
                                          - Reconciles MilestoneSettled event & proof
```

### The 7 Live Verification Gates

Every invoice evaluated by [`apps/server/reader.ts`](apps/server/reader.ts) and displayed in [`apps/web/src/main.tsx`](apps/web/src/main.tsx) is checked across seven deterministic gates:

| # | Gate | What It Verifies | Failure Codes Triggered |
| - | - | - | - |
| 1 | **Supplier signature** | EIP-712 signature under `PayeeProof` v1 (`chainId`, `verifyingContract`) recovers `approval.supplierSigner` | `SIGNATURE_INVALID` |
| 2 | **Source byte digest** | `Keccak-256` over exact UTF-8 invoice bytes matches `envelope.textDigest` (1-byte whitespace/CRLF edits fail) | `TEXT_DIGEST_MISMATCH` |
| 3 | **Requested wallet** | Single `0x` address in document; text `Payee`, `envelope.payoutWallet`, and `approval.payoutWallet` all match | `PAYEE_CHANGED`, `TEXT_PAYEE_MISMATCH`, `AMBIGUOUS_PAYEE` |
| 4 | **Signed amount & QOR** | Exact `Total` in `QOR` (18-decimal base units) matches `envelope.amount` and `approval.amount` | `AMOUNT_MISMATCH`, `TEXT_AMOUNT_MISMATCH`, `UNSUPPORTED_TOTAL_OR_CURRENCY` |
| 5 | **7-line quote evidence** | Ordered 7-line structure (`Supplier`, `Invoice`, `Milestone`, `Payee`, `Total`, `Due`, `Currency`) with verbatim quotes | `MISSING_EVIDENCE`, `EVIDENCE_MISMATCH`, `UNSUPPORTED_FORMAT`, `MODEL_EVIDENCE_UNAVAILABLE`, `MODEL_TIMEOUT` |
| 6 | **Milestone & buyer bind** | `Supplier`, `Milestone`, `Invoice`, `envelope.buyer`, and on-chain milestone state (`!= Canceled`) match | `REFERENCE_MISMATCH`, `BUYER_MISMATCH`, `MILESTONE_CANCELED` |
| 7 | **Due window & expiry** | Text `Due` matches `approval.payableAt` (UTC date), `now <= envelope.expiry`, and schedules if `payableAt > now` | `DUE_DATE_MISMATCH`, `INVOICE_EXPIRED` |

---

## Smart Contracts, Chains & Deployment Status

Contract source: [`contracts/src/MilestonePaymentAccount.sol`](contracts/src/MilestonePaymentAccount.sol) (`Solidity 0.8.28`, Shanghai EVM, optimizer `200` runs via [`foundry.toml`](foundry.toml) and [`scripts/local-solc.cjs`](scripts/local-solc.cjs), OpenZeppelin Contracts `5.2.0`).

| Network / Target | Chain IDs | Deployment Status | Verified Artifacts / Details |
| - | - | - | - |
| **Local Anvil (Recorded Proof)** | EVM `31337` | **Deployed & Settled (Recorded Replay)** | Contract `0x206616bd5af2ab890b3452b776f3e50bb4235337` (block `1`); `M07` (`INV-007`) settled `0.40 QOR` to `0x3A27CF27A8f88e3F21168736c841769cD9BB8191` in tx `0x66954be0f7088a2886fba465ea709464985910ec8138e054bf1cf0a09813c2d1` (block `7`), remaining budget `0.60 QOR`; `M08` held on payee change (`InvoiceMismatch`), `M09` scheduled (`NotDue`). See [`deployments/local.json`](deployments/local.json) & [`deployments/local-fixtures.json`](deployments/local-fixtures.json). |
| **QoreChain Diana Testnet** | EVM `9800` (`0x2648`) / Native `qorechain-diana` | **Integration Configured (`awaiting-deployment`)** | Full deployment, runtime bytecode/owner attestation, PQC key registration, scoped 3-tx / 120-block hybrid window opening, and balance-delta smoke checks implemented in [`scripts/diana.mjs`](scripts/diana.mjs), [`scripts/diana-read.mjs`](scripts/diana-read.mjs), [`apps/server/diana.ts`](apps/server/diana.ts), and [`apps/web/wallet.ts`](apps/web/wallet.ts). [`deployments/diana.json`](deployments/diana.json) awaits operator deployment with funded testnet accounts. |

---

## Testing & Verification Status

### Verified Passing in This Workspace
- **`npm run check`** (`tsc --noEmit && vite build --config apps/web/vite.config.ts`) — **Passed (0 errors):** Full TypeScript strict typecheck and production bundle build (`dist/web/`).
- **`npm test`** — **Passed (0 errors):**
  - [`tests/reader.test.ts`](tests/reader.test.ts) (**3/3 passing**):
    1. Clean signed invoice (`Ready`), redirected payee (`Held` with `PAYEE_CHANGED`), future due date (`Scheduled`), and duplicate delivery (`Ready`).
    2. 1-byte trailing-space tamper (`TEXT_DIGEST_MISMATCH`), ambiguous second `Payee:` line (`Held`), and mismatched signature (`SIGNATURE_INVALID`).
    3. Untrusted model defense: verifies an invented quote from a reader callback cannot override exact source (`Held`, `MODEL_EVIDENCE_UNAVAILABLE`).
  - [`scripts/local-smoke.ts`](scripts/local-smoke.ts) (**Passing**): Independently verifies all EIP-712 signatures, UTF-8 `Keccak-256` digests, decoded `MilestoneSettled` event logs, exact payee, contract/supplier/budget balance arithmetic (`0.40 QOR` delta), and duplicate delivery receipt consistency.

### Additional Suites in Repository (Require External Tools or Live Credentials)
- **`forge test`** ([`contracts/test/MilestonePaymentAccount.t.sol`](contracts/test/MilestonePaymentAccount.t.sol)) — **7 Solidity unit tests + stateful `PaymentInvariant` fuzz suite** (`testExactCapPaidOnce`, `testWrongSignerAndDomain`, `testChangedPayeeAndAmount`, `testTemporalBoundaries`, `testUnauthorizedRevokedAndCanceled`, `testCapAndCumulativeBudget`, `testRecipientRevertRollsBack`, `invariant_payOnceAndBoundedSpend`). *Requires [Foundry](https://getfoundry.sh/) (`forge`) installed locally (not installed in the current Windows verification host).*
- **`npm run local`** ([`scripts/local.ts`](scripts/local.ts)) — Spawns a fresh isolated Anvil IPC chain, compiles/deploys `MilestonePaymentAccount`, simulates `InvoiceMismatch` / `NotDue` / `MilestoneUnavailable` reverts, executes settlement, and regenerates [`deployments/local.json`](deployments/local.json) and [`deployments/local-fixtures.json`](deployments/local-fixtures.json). *Requires Foundry (`forge` + `anvil`).*
- **`npm run test:agent`** ([`scripts/model-evaluation.ts`](scripts/model-evaluation.ts)) — Evaluates a live OpenAI-compatible structured-output model across 4 adversarial cases × 3 runs (`clean`, `changed-wallet`, `ambiguous`, `instruction-like`), asserting zero false releases. *Requires `OPENAI_API_KEY` and `OPENAI_MODEL` in `.env.local`.*
- **`npm run diana:preflight | diana:deploy | diana:window | diana:smoke`** — Live QoreChain Diana verification pipeline. *Requires funded role keys and secrets in `.env.operator`.*
- **`npm run test:e2e`** — Script hook in [`package.json`](package.json) (`playwright test`); Playwright E2E spec files and `playwright.config.ts` are not yet included in the repository.

---

## Quick Start (Local Demo)

### Prerequisites
- **Node.js** `>= 22.5` (tested on **Node v24.14.0** with built-in `node:sqlite`, or Node 26 as specified in [`Dockerfile`](Dockerfile))
- **npm**
- *(Optional)* **Foundry** (`forge`, `anvil`) to run Solidity tests and regenerate local Anvil fixtures

### Run Locally
```bash
npm ci
npm run check
npm test
npm start
```

Open **http://127.0.0.1:4173/judge** in your browser.

- **Judge Desk (`/judge` or `/`):** Read-only verification workbench showing all live metrics, the 7 verification gates, verbatim line highlights, character-level wallet diffs, and settlement receipts (no wallet required).
- **Operator Desk (`/operator`):** Owner contract setup form (`QoreX`) and operator bearer-authenticated invoice intake (`POST /api/invoices`, active in `PAYEE_NETWORK=diana` mode).
- **Health & API Endpoints:**
  - `GET /health` — process liveness (`{ ok: true }`)
  - `GET /ready` — SQLite + Diana identity readiness check
  - `GET /api/policy` — active contract, agent, remaining budget, block height, and hybrid window state
  - `GET /api/invoices`, `GET /api/invoices/:id`, `GET /api/milestones/:id`, `GET /api/proof/:id`
  - `POST /api/invoices`, `POST /api/jobs` (requires `PAYEE_NETWORK=diana`, exact `APP_ORIGIN`, `Bearer OPERATOR_TOKEN` ≥ 32 chars, rate-limited to 12 req/min)

---

## Known Limitations & Current Constraints

1. **Fixed 7-Line UTF-8 Invoice Format:** `parseDocument()` in [`apps/server/reader.ts`](apps/server/reader.ts) validates a strict 7-line UTF-8 schema (`Supplier`, `Invoice`, `Milestone`, `Payee`, `Total`, `Due`, `Currency`) in `QOR` only. Arbitrary PDFs, multi-line descriptions, or multi-currency invoices are out of scope for the deterministic demo parser.
2. **Diana Live Intake Milestone & Supplier Mapping:** In live `diana` mode, [`apps/server/index.ts`](apps/server/index.ts#L107) resolves milestone references against `['M07', 'M08', 'M09']` and [`apps/server/diana.ts`](apps/server/diana.ts#L36) maps the on-chain milestone supplier label to `'Northline Joinery'`. Expanding to dynamic supplier registries requires adding an off-chain milestone/supplier directory.
3. **Read-Only Local Replay Mode:** Running with default `PAYEE_NETWORK=local` replays the recorded Anvil deployment ([`deployments/local.json`](deployments/local.json)) into SQLite (`data/local.sqlite`); `POST /api/invoices` and `POST /api/jobs` intentionally reject mutations with `403 LOCAL_REPLAY_READ_ONLY`.
4. **Diana Testnet Contract Not Yet Populated in Repo:** [`deployments/diana.json`](deployments/diana.json) ships with `status: "awaiting-deployment"` until an operator runs `diana:window` + `diana:deploy` with funded Diana accounts.
5. **Single-Worker SQLite Architecture:** Designed as a single-worker service (`WAL` SQLite volume + single sender nonce queue). Horizontal multi-replica deployment would require replacing SQLite with a shared transactional store and distributed nonce coordinator.
6. **External Prerequisites Not Bundled:** Running `forge test` / `npm run local` requires Foundry (`forge`, `anvil`); running `test:agent` requires an OpenAI API key; running `diana:*` requires Diana testnet faucet funds and QoreX/operator secrets; and Playwright E2E specs (`test:e2e`) still need to be authored.

---

## Repository Structure

```text
.
├── apps/
│   ├── server/          # Node HTTP server, SQLite WAL store, worker, reader, Diana rail
│   └── web/             # React + Vite frontend (/judge, /operator, QoreX wallet integration)
├── contracts/
│   ├── src/             # MilestonePaymentAccount.sol (Solidity 0.8.28)
│   └── test/            # Foundry unit & invariant test suite
├── deployments/         # Recorded Anvil proof fixtures & Diana deployment manifest
├── packages/shared/     # Shared EIP-712 Invoice types, domain & Keccak-256 helpers
├── scripts/             # Anvil fixture generator, local smoke check, Diana CLI & model eval
├── tests/               # Node test suite (reader.test.ts)
├── .env.example         # Environment variable template (local vs diana)
├── Dockerfile           # Multi-stage production container image
└── foundry.toml         # Foundry + pinned npm solc configuration
```

---

## References

- QoreChain Diana EVM chain ID: `9800` (`0x2648`), Native chain ID: `qorechain-diana`, SDK pinned at `@qorechain/sdk@0.14.0`
- Native hybrid flow informed by [qorechain/build-before-qday](https://github.com/qorechain/build-before-qday) (no upstream code copied into this repository)
- [UK Small Business Commissioner — Construction late-payment chain](https://www.smallbusinesscommissioner.gov.uk/fpc/construction-firms-urged-to-break-the-late-payment-chain/)
- [UK Finance — Half Year Fraud Report (November 2026)](https://www.ukfinance.org.uk/system/files/2026-11/HalfYearFraudReport2026_November.pdf)
- License: [MIT](LICENSE)
