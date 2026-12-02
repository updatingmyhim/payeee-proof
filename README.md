# PayeeProof

[![Built on QoreChain](https://build.qorechain.io/badge/payeeproof.svg)](https://build.qorechain.io/p/payeeproof)

**An AI payment agent that pays subcontractors on time, and only the right ones.**

PayeeProof is a zero-trust accounts-payable desk for small construction builders. A finance lead approves a supplier, a payout wallet and a milestone **once, on chain**. An AI agent then reads each signed supplier invoice, checks it with seven deterministic checks, and releases the exact amount when it is due. If an invoice asks for a different payout wallet, PayeeProof **holds** it and highlights the changed characters. The smart contract enforces the same rule, so the agent can never redirect the money.

| | |
| - | - |
| **Live demo** (no wallet needed) | https://payeeproof.onrender.com |
| **Track** | QoreChain Build Before Q-Day · **Post-Quantum AI Agents** |
| **Network** | QoreChain Diana testnet · EVM chain `9800` · native chain `qorechain-diana` |
| **Demo video** | [`demo/PayeeProof-demo.mp4`](demo/PayeeProof-demo.mp4) (2:55) |
| **Licence** | MIT |

---

## 1. The problem

- On **25 November 2026** the UK Small Business Commissioner reported that **79% of UK subcontractors are always paid late**, citing Payapps research ([source](https://www.smallbusinesscommissioner.gov.uk/fpc/construction-firms-urged-to-break-the-late-payment-chain/)).
- **UK Finance** reported **£18.7 million** of UK-wide invoice and mandate scam losses in January–June 2026, including **£14.0 million** involving non-personal accounts ([source](https://www.ukfinance.org.uk/system/files/2026-11/HalfYearFraudReport2026_November.pdf)). These figures cover the UK as a whole; the construction use case is our design choice.

A small finance team has two bad options: pay slowly, which hurts subcontractors, or automate blindly, so that one edited email, one tampered invoice or one prompt-injected AI changes who gets paid. PayeeProof removes the second risk so the first one can be fixed.

---

## 2. How it works

```mermaid
sequenceDiagram
    autonumber
    actor Buyer as Finance lead (QoreX owner)
    actor Supplier as Supplier (Northline Joinery)
    participant Reader as AI reader (read-only)
    participant Gates as 7 deterministic checks
    participant Worker as Settlement worker
    participant Account as MilestonePaymentAccount (Diana EVM)

    Buyer->>Account: approveMilestone(id, supplierSigner, payoutWallet, amount, payableAt)
    Buyer->>Account: deposit() + grantAgent(agent, cap, budget, expiry)
    Supplier->>Reader: 7-line UTF-8 invoice + EIP-712 signature
    Reader->>Gates: extracted fields + verbatim line quotes
    Gates->>Gates: signature · digest · payee · amount · evidence · binding · due
    alt all 7 checks pass and invoice is due
        Gates->>Worker: Ready
        Worker->>Worker: persist signed tx + hash + nonce (SQLite WAL)
        Worker->>Account: settle(invoice, signature)
        Account->>Supplier: transfer m.amount to m.payoutWallet
        Account-->>Worker: MilestoneSettled event
    else any mismatch
        Gates-->>Buyer: Held + reason code + character diff
    end
```

The human decision happens **once**: the buyer verifies the work and the supplier over a known channel, then commits it on chain. Everything after that is automatic and bounded.

---

## 3. Architecture and trust boundaries

```mermaid
flowchart LR
    subgraph OFF["Operator workstation (offline)"]
        PQ["ML-DSA-87 + secp256k1<br/>hybrid key"]
    end

    subgraph HOST["Hosted runtime (one Node service)"]
        WEB["React + Vite<br/>/judge · /operator"]
        API["HTTP API"]
        RD["AI reader<br/>no keys · no DB writes · no tx tools"]
        GT["7 deterministic checks<br/>reader.ts"]
        WK["Single settlement worker<br/>classical testnet agent key"]
        DB[("SQLite WAL<br/>jobs · envelopes · receipts")]
    end

    subgraph CHAIN["QoreChain Diana"]
        WIN["MsgOpenEVMWindow<br/>1 target · 3 txs · 120 blocks"]
        ACC["MilestonePaymentAccount.sol<br/>cap · budget · single-pay"]
    end

    OWN["QoreX owner wallet"] -->|approve · deposit · grant| ACC
    PQ -->|hybrid-signed| WIN
    WIN -.->|scopes the agent| WK
    API --> RD --> GT --> WK
    GT --> DB
    WK --> DB
    WK -->|"settle()"| ACC
    WEB --> API
```

| Role | Key | Can do | Cannot do |
| - | - | - | - |
| **Deployer** | throwaway testnet key | create the contract inside a 1-transaction window | anything after deployment |
| **Buyer / owner** | QoreX wallet | `deposit`, `approveMilestone`, `grantAgent`, `cancelMilestone`, `revokeAgent` | — |
| **Supplier signer** | EIP-712 classical key | sign invoice envelopes | receive funds (the payout wallet is separate) |
| **Settlement agent** | narrow classical testnet key | call `settle()` only, inside its window, cap and budget | choose the payee or amount, call admin methods |
| **AI reader** | none | extract fields with verbatim quotes | sign, write to the database, send transactions |

The post-quantum key stays offline. The hosted service never holds it.

---

## 4. The seven deterministic checks

Every invoice runs through [`apps/server/reader.ts`](apps/server/reader.ts). The AI output is advisory: each extracted field must match the deterministic parser **exactly**, or the invoice is held.

| # | Check | Rule | Failure codes |
| - | - | - | - |
| 1 | Supplier signature | EIP-712 signature recovers `approval.supplierSigner` | `SIGNATURE_INVALID` |
| 2 | Source byte digest | Keccak-256 of the exact UTF-8 bytes = `envelope.textDigest` | `TEXT_DIGEST_MISMATCH` |
| 3 | Requested wallet | exactly one `0x` address; text = envelope = approved wallet | `PAYEE_CHANGED`, `TEXT_PAYEE_MISMATCH`, `AMBIGUOUS_PAYEE` |
| 4 | Signed amount and currency | `Total` in QOR (18 decimals) = envelope = approval | `AMOUNT_MISMATCH`, `TEXT_AMOUNT_MISMATCH`, `UNSUPPORTED_TOTAL_OR_CURRENCY` |
| 5 | Quoted evidence | 7 ordered lines, each quoted verbatim | `MISSING_EVIDENCE`, `EVIDENCE_MISMATCH`, `UNSUPPORTED_FORMAT`, `MODEL_EVIDENCE_UNAVAILABLE`, `MODEL_TIMEOUT` |
| 6 | Milestone and buyer binding | supplier, milestone, invoice ID and buyer match; milestone not cancelled | `REFERENCE_MISMATCH`, `BUYER_MISMATCH`, `MILESTONE_CANCELED` |
| 7 | Due window | `Due` = `payableAt` (UTC date); `now ≤ expiry`; scheduled if not yet due | `DUE_DATE_MISMATCH`, `INVOICE_EXPIRED` |

The accepted invoice format is exactly seven lines:

```text
Supplier: Northline Joinery
Invoice: INV-007
Milestone: M07
Payee: 0x3A27CF27A8f88e3F21168736c841769cD9BB8191
Total: 0.40 QOR
Due: 2026-12-01
Currency: QOR
```

---

## 5. The maths behind each decision

**Text binding.** The supplier signs a hash of the exact invoice bytes, so a one-byte edit (an extra space, CRLF instead of LF) breaks it:

$$
\text{textDigest} = \operatorname{keccak256}\big(\operatorname{utf8}(\text{invoice})\big)
$$

**Invoice signature (EIP-712).** The envelope binds buyer, milestone, invoice, payee, amount, expiry and text digest to one chain and one contract:

$$
d = \operatorname{keccak256}\big(\texttt{0x1901} \,\|\, \text{domainSeparator}(\text{"PayeeProof"}, 1, 9800, \text{account}) \,\|\, \text{hashStruct}(\text{Invoice})\big)
$$

$$
\text{accept} \iff \operatorname{ecrecover}(d, \sigma) = m.\text{supplierSigner}
$$

**Identifiers.** Milestone and invoice IDs are opaque on chain: $\text{id} = \operatorname{keccak256}(\text{"M07"})$.

**Spending rules enforced by the contract.** For each settlement of milestone $m$ under grant $g$:

$$
m.\text{amount} \le g.\text{perPaymentCap} \quad\wedge\quad m.\text{amount} \le g.\text{remainingBudget} \quad\wedge\quad t \ge m.\text{payableAt} \quad\wedge\quad t < g.\text{expiresAt}
$$

and the payee and amount come from storage, not from the agent:

$$
\text{recipient} = m.\text{payoutWallet}, \qquad \text{value} = m.\text{amount}
$$

**Invariant (fuzzed in Foundry).** Each milestone pays at most once, and total spend never exceeds the grant:

$$
\sum_{i \in \text{paid}} m_i.\text{amount} \;\le\; g.\text{totalBudget}, \qquad \lvert\{\text{settlements of } m\}\rvert \le 1
$$

With the demo grant (cap 0.50 QOR, budget 1.00 QOR) and 0.40 QOR milestones, at most two milestones can ever be paid: $\lfloor 1.00 / 0.40 \rfloor = 2$.

**Units.** EVM QOR uses 18 decimals and native QOR uses 6 (uqor):

$$
1\ \text{QOR} = 10^{18}\ \text{wei} = 10^{6}\ \text{uqor}, \qquad 1\ \text{uqor} = 10^{12}\ \text{wei}
$$

**Post-quantum window budget.** The native window caps the fees the agent may spend. Each transaction's maximum cost is rounded **up** to whole uqor, then multiplied by the number of allowed transactions ([`scripts/diana.mjs`](scripts/diana.mjs)):

$$
\text{gas} = \left\lceil 1.2 \times \text{estimateGas} \right\rceil, \qquad
\text{perTx} = \left\lceil \frac{\text{gas} \times \text{maxFeePerGas}}{10^{12}} \right\rceil\ \text{uqor}, \qquad
\text{maxValue} = \text{perTx} \times \text{slots}
$$

The settlement call sends zero value. The contract pays suppliers from its own balance, so the window limits fees while the contract budget limits payouts.

---

## 6. Settlement lifecycle

```mermaid
stateDiagram-v2
    [*] --> Received: signed invoice
    Received --> Held: any check fails
    Received --> Scheduled: 7/7 pass, not yet due
    Received --> Ready: 7/7 pass, due
    Scheduled --> Ready: payableAt reached
    Ready --> Submitted: tx signed, hash + nonce persisted, then broadcast
    Submitted --> Settled: receipt + MilestoneSettled event
    Submitted --> Submitted: worker restart → reconcile by hash
    Held --> [*]: owner cancels and approves a replacement
    Settled --> [*]
```

**No double payment.** Jobs are unique on `network / contract / milestoneId`. The worker saves the signed transaction, its hash and its nonce **before** broadcasting ([`apps/server/worker.ts`](apps/server/worker.ts)). After a restart it looks up the saved hash and the `MilestoneSettled` event before retrying, and the contract itself rejects a second `settle()` for a paid milestone (`MilestoneUnavailable`).

**Holds cannot be overridden.** For a changed wallet, the owner verifies the new address out of band, cancels the milestone and approves a replacement. Both records are kept.

---

## 7. QoreChain integration

PayeeProof uses `@qorechain/sdk@0.14.0` for native post-quantum authorization and viem for EVM calls.

| Network feature | Where | What it does |
| - | - | - |
| PQC key registration with proof of possession | `scripts/diana.mjs` · `diana:window register` | registers ML-DSA-87 keys for the deployer and agent |
| Hybrid ML-DSA-87 transactions | `scripts/diana.mjs` · `nativeTx(…,'hybrid')` | signs the window-opening message with both keys |
| EVM window (scoped) | `openEvmWindowMsg` | deployer: 1 tx, 30 blocks, contract creation only · agent: **1 target, 3 txs, 120 blocks** |
| On-chain spending rules | `contracts/src/MilestonePaymentAccount.sol` | per-payment cap, total budget, expiry, single-pay, storage-derived payee |
| Authenticated messaging | `packages/shared/envelope.ts` | EIP-712 supplier invoice envelope bound to the text digest |
| QoreX owner wallet | `apps/web/wallet.ts` | owner actions from the browser after chain and bytecode checks |

Before every write the scripts check the RPC chain ID (`9800`), the REST node's native ID (`qorechain-diana`), the deployed runtime bytecode hash and the owner.

### Diana testnet deployment

| Item | Value |
| - | - |
| Payment account | `0xe146ed362056bef444b04da0a6b47b3e21b0c8ab` |
| Deploy transaction (EVM) | [`0xec6658020088fc228525811de29b48ad90734ce1572f346437847cbb4de0e7b4`](https://explore.qore.network/tx/0xec6658020088fc228525811de29b48ad90734ce1572f346437847cbb4de0e7b4) · block `11157287` |
| Deployer ML-DSA-87 key registration | [`6AE4A95DF56A00F2944DDD1A2BDB3343CEFD9B3FFCF74AB4FF587FBD99FF9754`](https://explore.qore.network/tx/6AE4A95DF56A00F2944DDD1A2BDB3343CEFD9B3FFCF74AB4FF587FBD99FF9754) |
| Hybrid-signed creation window | [`56B21738AAAE840FB3A5F62D8B0CBEAAC92A3A8982F7D92AE141DE64F0AD237C`](https://explore.qore.network/tx/56B21738AAAE840FB3A5F62D8B0CBEAAC92A3A8982F7D92AE141DE64F0AD237C) · 1 tx · blocks `11157282 → 11157312` |
| Runtime code hash | `0xd9722d58f510c5290a21539d0db537ffec5c90ef34048f82d86d08a190c0d05d` |
| Agent scoped window and M07 settlement | pending owner setup (deposit, approve, grant) |

Full manifest: [`deployments/diana.json`](deployments/diana.json).

| Testnet address | Role |
| - | - |
| `qor1xzser3y0kfw5wh782mexu2yzmsqp3knff68jax` | Deployer (`0x30a191C48Fb25d475fc756f26E2882DC0018dA69`) |
| `qor1zd3xpeh74f6ytceamkjfa3ewsrzk7xkslc6kz7` | Settlement agent (`0x136260e6FeAA7445E33DdDa49EC72e80c56f1AD0`) |
| `qor1234wd6cehyx5k99ll478765j92vq225a7rm85v` | Buyer / owner, QoreX (`0x546Ae6eB19b90D4B14bfFd7C7F6a922a98052A9D`) |

### Recorded local proof (Anvil, chain 31337)

The public judge desk replays a recorded local run so it works without a wallet:

| Case | Result |
| - | - |
| **M07** clean invoice, 0.40 QOR | settled in tx `0x66954be0f7088a2886fba465ea709464985910ec8138e054bf1cf0a09813c2d1` (block 7); supplier balance `10000.00 → 10000.40`; agent budget `1.00 → 0.60` |
| **M08** payee changed | held: `PAYEE_CHANGED`; a direct `settle()` simulation reverts with `InvoiceMismatch` |
| **M09** due 08 Dec 2026 | scheduled: the contract would revert with `NotDue` |
| **M07** delivered twice | returns the original receipt; paid once |

---

## 8. Post-Quantum AI Agents: requirement mapping

| Track requirement | PayeeProof |
| - | - |
| Autonomous agent | the worker settles verified, due invoices with no per-invoice human step |
| Scoped EVM window | hybrid ML-DSA-87 `MsgOpenEVMWindow`: 1 allowed target, 3 transactions, 120 blocks |
| Transaction, value, duration and target limits | window slots and fee budget + contract cap, budget and grant expiry + single target |
| Smart-account spending rules | `MilestonePaymentAccount` enforces cap, cumulative budget, due time and single payment; payee and amount come from storage |
| Authenticated messaging | EIP-712 supplier envelope bound to chain 9800, the account and the exact text digest |

---

## 9. Tests

| Command | What it proves | Status |
| - | - | - |
| `npm run check` | strict TypeScript + production build | passing |
| `npm test` → `tests/reader.test.ts` | clean → Ready; changed payee → Held; future due → Scheduled; duplicate → Ready; 1-byte tamper → `TEXT_DIGEST_MISMATCH`; second `Payee:` line → Held; wrong signer → `SIGNATURE_INVALID`; invented AI quote → `MODEL_EVIDENCE_UNAVAILABLE` | passing (3/3) |
| `npm test` → `scripts/local-smoke.ts` | signatures, digests, decoded `MilestoneSettled` logs, exact payee and 0.40 QOR balance change | passing |
| `forge test` | 7 unit tests + `invariant_payOnceAndBoundedSpend` fuzz suite | requires Foundry |
| `npm run test:agent` | live model, 4 adversarial cases × 3 runs, zero false releases required | requires a model API key |
| `npm run diana:preflight` / `diana:smoke` | live chain identity, bytecode, window and receipt checks | requires operator keys |

---

## 10. Run it locally

Requires Node.js ≥ 22.5 (built-in `node:sqlite`).

```bash
npm ci
npm run check
npm test
npm start
```

Open http://127.0.0.1:4173/judge. The judge desk needs no wallet.

| Route | Purpose |
| - | - |
| `/judge` | read-only workbench: queue, 7 checks, highlighted evidence, "Why held?" diff, settlement proof |
| `/operator` | QoreX owner actions and bearer-authenticated invoice intake |
| `GET /health`, `GET /ready` | liveness; database + manifest + chain readiness |
| `GET /api/policy`, `/api/invoices`, `/api/invoices/:id`, `/api/proof/:id` | public reads |
| `POST /api/invoices`, `POST /api/jobs` | operator only (`PAYEE_NETWORK=diana`, same origin, bearer token ≥ 32 chars, 12 requests/min) |

Diana operator flow, with keys in `.env.operator` on the operator workstation only:

```bash
npm run diana:preflight
npm run diana:window register deployer && npm run diana:window open deployer
npm run diana:deploy
# owner: deposit, approveMilestone ×3, grantAgent in /operator with QoreX
npm run diana:window register agent && npm run diana:window open agent
npm run diana:smoke <settlement-hash>
```

---

## 11. Known limitations

1. The deterministic parser accepts only the strict 7-line, QOR-only invoice format. PDFs, multi-line descriptions and other currencies are out of scope.
2. Live intake maps milestones `M07`–`M09` to one supplier, Northline Joinery. A real deployment needs a supplier directory.
3. The public site runs the recorded local replay and rejects writes with `403 LOCAL_REPLAY_READ_ONLY`.
4. One worker with SQLite. Running several replicas would need a shared store and nonce coordination.
5. Real-world supplier identity and confirmation that work was done remain human responsibilities.

---

## 12. Repository structure

```text
apps/server/        HTTP API, AI reader + 7 checks, SQLite store, settlement worker, Diana rail
apps/web/           React + Vite judge desk and operator desk, QoreX wallet integration
contracts/src/      MilestonePaymentAccount.sol (Solidity 0.8.28, OpenZeppelin 5.2)
contracts/test/     Foundry unit and invariant tests
packages/shared/    EIP-712 Invoice types, domain and Keccak-256 helpers
scripts/            Anvil fixture generator, local smoke test, Diana operator CLI, model evaluation
deployments/        recorded local proof + Diana manifest
demo/               demo video, cover image and video source
```

---

## 13. Credits

- [`@qorechain/sdk`](https://docs.qorechain.io/) 0.14.0. The native hybrid flow follows the pattern in [qorechain/build-before-qday](https://github.com/qorechain/build-before-qday) Workshop 2; no upstream code was copied.
- [OpenZeppelin Contracts](https://github.com/OpenZeppelin/openzeppelin-contracts) 5.2.0 (`ECDSA`, `EIP712`, `ReentrancyGuard`), [viem](https://viem.sh), React, Vite.
- Demo voice: Kokoro-82M (Hugging Face).

Licensed under the [MIT License](LICENSE).
