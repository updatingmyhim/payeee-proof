Build PayeeProof end to end in the current repository. You are the implementation engineer. Write the application, run it, test it, deploy it to QoreChain Diana testnet, and verify the deployed user journey. A plan is only the first step.

Use this prompt as the implementation specification. If available, also read the project brief:
https://chatgpt.com/space/page_15ce3cc76ce0819193d5e632aa31dfe8

1. PRODUCT AND USER

PayeeProof helps a small construction firm pay its subcontractors on time while catching invoices that request payment to a different wallet.

The buyer has already confirmed three facts: the subcontractor completed a particular milestone, the firm owes an exact amount, and an independently verified wallet belongs to the subcontractor. An AI agent reads an incoming invoice and checks it against that approval. When the invoice is valid and due, the system pays the approved wallet exactly once. If the invoice requests another wallet, the system holds it and shows the finance lead exactly what changed.

The buyer remains responsible for confirming that work was completed and that the original wallet belongs to the supplier. The application must make those assumptions explicit.

Build for three users:
- Finance lead: approves milestones, funds the account, authorizes the agent and reviews exceptions.
- Subcontractor: supplies a signed invoice and can inspect the payment receipt.
- Hackathon judge: can understand and explore the product without installing a wallet. Live writes are restricted to an authorized operator.

Use fictional businesses, synthetic invoices and faucet-funded test QOR. Use the UK construction late-payment report and UK-wide invoice fraud figures accurately in the README. Do not present the UK-wide losses as construction-specific losses.

2. OFFICIAL SOURCES AND NETWORK BOUNDARY

Read the current organizer rules, category conditions, testnet configuration, EVM window reference, QoreX integration guide and Workshop 2 before selecting SDK calls. Check the actual installed package exports and official example code. Pin working package versions and credit reused code. If the detailed agent-track checklist requires a specific smart-account authenticator or authenticated-message primitive, implement and demonstrate that exact primitive. Record how each requirement is satisfied in JUDGES.md.

Primary sources:
- https://build.qorechain.io/rules
- https://build.qorechain.io/prizes
- https://docs.qorechain.io/getting-started/connecting-to-testnet/
- https://docs.qorechain.io/sdk/reference/network/
- https://docs.qorechain.io/developer-guide/evm-window-reference/
- https://docs.qorechain.io/qorex/dapp-integration/
- https://docs.qorechain.io/build-before-qday/workshop-2/
- https://github.com/qorechain/build-before-qday
- https://www.smallbusinesscommissioner.gov.uk/fpc/construction-firms-urged-to-break-the-late-payment-chain/
- https://www.ukfinance.org.uk/system/files/2026-11/HalfYearFraudReport2026_November.pdf

Allowed blockchain environments:
- Local development chain for automated tests.
- QoreChain Diana, native chain ID qorechain-diana, EVM chain ID 9800, hex 0x2648.
- Expected public EVM RPC: https://evm-testnet.qore.host
- Expected public native REST: https://api-testnet.qore.host

Never deploy to mainnet or use a mainnet wallet. Check eth_chainId, the native node’s reported network, and the connected wallet chain. Repeat the applicable check immediately before each signature or broadcast. Keep local and Diana manifests separate. A network mismatch must disable writes and show an actionable message. Never silently switch endpoints or use a different chain to make a test pass.

3. BUILD ORDER AND STACK

Inspect the repository first. Preserve existing conventions and unrelated changes. If starting from an empty repository, use a pnpm TypeScript workspace with:
- apps/web: React, Vite, TypeScript, accessible components, viem and QoreX integration.
- apps/server: Node.js API, invoice reader, deterministic policy checks, persistent settlement worker and receipt reconciliation.
- packages/shared: validated schemas, reason codes, canonical invoice encoding, amounts and API types.
- contracts: Solidity, Foundry and maintained OpenZeppelin primitives.
- scripts: preflight, deployment, fixture signing, funding instructions, operator commands and smoke tests.
- deployments: public network manifests and sanitized deployment evidence.
- tests/e2e: Playwright desktop and mobile flows.

Use SQLite on a persistent volume with one worker replica for the hackathon. Serve the built frontend and API from one origin. A single production container is sufficient. If the repository already has an equivalent stack, reuse it and explain material deviations.

Build in this order:
A. Implement the smallest secure vertical slice: one supplier, one approved milestone, one valid signed invoice, one constrained agent, one settlement.
B. Prove the QoreChain integration early. Obtain an actual native window authorization and an actual EVM payment receipt as soon as credentials and faucet funds are available.
C. Implement the real AI reader, changed-wallet hold, duplicate handling, recovery, and interactive UI.
D. Run acceptance tests, deploy the web service, verify it from a clean browser, and prepare submission evidence.

If time gets tight, cut PDF parsing, email ingestion, charts and onboarding polish first. Keep the real model path, constrained agent, authenticated invoices, actual testnet settlement, exception handling and proof viewer.

4. SIGNER ROLES AND CREDENTIALS

Keep these roles distinct:
- Owner: buyer-controlled QoreX account. Approves milestones, deposits test QOR, grants and revokes agent permissions, and cancels unpaid milestones.
- Deployer: separate faucet-funded test account. Deploys the contract with the intended buyer explicitly set as owner.
- Agent: narrowly authorized test account. Its runtime may submit only the settlement operation exposed by the application.
- Supplier: separate signer for invoice authenticity. Its approved payment wallet can be different from its invoice signing address.

Use the official key-registration and hybrid authorization flows. Verify the native-to-EVM address mapping for each account that uses both lanes. Keep the agent’s hybrid authorization capability under operator control. Give the hosted worker only the minimum credential needed to submit within an existing window. Verify that the chosen signing setup actually provides this separation. Never put a mnemonic or any material capable of deriving both roles on the worker.

When a credential is needed, ask me at the first dependent step. Tell me:
1. Which service, wallet or repository needs access.
2. The exact secret variable or action required.
3. Where I should set it or which wallet prompt I should approve.
4. What you can continue doing while waiting.

Ask me to configure secrets through the provider dashboard, local secret store or wallet. Never ask me to paste a private key, recovery phrase, API token or raw secret into chat. Public addresses and transaction hashes are fine. Provide .env.example with placeholders. Keep secrets out of the client bundle, repository, screenshots and logs. Ask before incurring hosting or model charges beyond an already authorized budget.

5. PAYMENT CONTRACT

Implement a purpose-built MilestonePaymentAccount. Use integer EVM base units for all contract amounts. Proposed interface names can change to match repository conventions, but preserve these behaviors:

- deposit(): fund the account with test QOR.
- approveMilestone(id, supplierSigner, payoutWallet, amount, payableAt): owner-only. Require unique ID, nonzero addresses and positive amount. Persist immutable approval terms.
- cancelMilestone(id): owner-only, unpaid milestones only. Keep an auditable cancellation record.
- grantAgent(agent, perPaymentCap, totalBudget, expiresAt): owner-only. Track a grant identifier or version so events and receipts can identify which grant authorized a payment.
- revokeAgent(agent): owner-only. Effective for future settlements immediately after confirmation.
- settle(invoice, supplierSignature): active agent only. Require the approved milestone, correct supplier signer, matching payout address and amount, valid domain and message, unexpired invoice, due date reached, unspent milestone, adequate contract balance and sufficient remaining grant budget.
- Read methods and events sufficient to reconstruct approvals, grants, revocations, cancellations and settlements.

Derive the transfer recipient and amount from stored approval terms. Verify the invoice matches those terms. Mark the milestone paid and deduct the budget before the external transfer, guard reentrancy, and revert atomically if transfer fails. Prevent re-approval or settlement of a canceled or paid ID. Do not expose arbitrary call forwarding, token approvals, an admin method callable by the agent, or a generic transfer method.

A replacement payout wallet needs independent human verification, cancellation of the unpaid milestone and a new owner-approved milestone with a new ID. Link old and replacement records in the application. There is no “pay anyway” button.

6. AUTHENTICATED INVOICES AND AI READER

For the MVP, accept UTF-8 invoice text plus a signed structured envelope. Provide a local fixture generator so a judge can reproduce examples. Put only synthetic data in the public demo.

Use EIP-712 typed data for supplier invoice signatures, with version, chain ID and verifying contract in the domain. Define exact field types once and share test vectors between TypeScript and Solidity. Bind buyer, milestone ID, invoice ID, payout wallet, amount, expiry and digest of the exact invoice bytes. Define the digest algorithm and encoding in the README. Preserve the original bytes. Editing whitespace or line endings after signing must invalidate the digest. Use a maintained signature recovery library. If the agent rubric calls for an additional QoreChain authenticated message flow, include it and identify the proof separately.

The AI reader must do real work. Give it synthetic invoice text and a read-only lookup for the referenced milestone. Ask it to extract supplier, invoice number, milestone reference, requested payee, amount, currency, requested due date and exact supporting quotes. Validate its response against a strict schema. Check that quotes occur in the source. Make the result inspectable in the UI.

Treat invoice text as untrusted content. Give the model no signer, shell, arbitrary URL fetch, database mutation or transaction tool. It may propose extracted facts. The worker makes the payment decision using independently checked values.

Use deterministic checks for public-key signature, digest, all wallet literals in the supported invoice format, signed amount, currency, milestone state and contract rules. For the MVP, document a deliberately narrow text format with a single payment destination and payable total. Ambiguous instructions, a second destination, an unsupported currency, an invalid address, a conflicting total, missing evidence or a model timeout must produce a hold. Do not rely on model confidence to release funds.

Distinguish these outcomes:
- Ready: valid and due.
- Scheduled: valid but not yet due.
- Held: conflicting or incomplete invoice evidence.
- Waiting for operator: valid invoice but no live authorization, fee balance or payment funds.
- Submitted: transaction broadcast, awaiting confirmation.
- Settled: successful receipt and matching contract event.
- Failed: confirmed execution failure or nonrecoverable processing error.

A missing provider key can enable a clearly labeled fixture replay. Live AI validation requires a real provider invocation. Record model ID and prompt version. Never label fixture output as a live inference.

7. QORECHAIN TRANSACTION FLOW

Follow the current official SDK and verify each step against Diana:

1. Register the required ML-DSA-87 keys. Fund the deployer, owner and agent fee account from the testnet faucet as needed.
2. Deploy the contract using a short, one-transaction creation window with the deployment scope required by the current protocol. Verify deployed bytecode and read the owner back.
3. Have the owner open the appropriate scoped window for setup, fund the contract, approve milestones and grant the agent 0.50 test QOR per payment and 1.00 test QOR total for the demo.
4. Open a hybrid-signed authorization window for the agent’s own sending address. Allowlist only the deployed payment contract. Use three transactions and approximately 120 blocks if current chain parameters permit. Read the actual values back from the chain.
5. Calculate the window value budget using the documented units and fee rules. The settlement call has zero outer value. The smart account pays the supplier from its balance. Its contract budget limits supplier payouts. The EVM window separately limits admitted transactions, duration, targets and outer value plus applicable maximum fees. Use bigint. EVM QOR has 18 decimals and native uqor has six.
6. Run settlement and verify the successful EVM receipt, emitted milestone ID, exact amount, approved payee, remaining account budget and supplier balance change.
7. Keep the native hybrid authorization hash and EVM settlement hash separate. Label exactly what each proves. A conventional EVM settlement inside a hybrid-authorized window must be described accurately.
8. On window exhaustion or expiry, pause the worker and surface the operator renewal action. Never broaden permissions or auto-renew using a hosted owner credential.

Persist the chain IDs, contract address, ABI hash, runtime bytecode hash, deployment block, commit SHA, public signer addresses and verified transaction hashes in deployments/diana.json. Reuse an existing deployment only after checking chain, code and ownership.

8. API, STORAGE AND RECOVERY

Provide read endpoints for invoice list, invoice details, milestone approval, agent policy and settlement proof. Provide operator-authenticated endpoints for invoice intake and job creation. Owner mutations go through the owner’s wallet. Validate schemas, enforce size limits, use same-origin session protections, rate-limit job creation and ensure anonymous judge routes cannot trigger spending.

Persist milestones, signed envelopes, raw synthetic invoice text, extraction result, evidence spans, decision reason codes, settlement jobs, transaction hashes and confirmation heights. Store amounts as exact integer strings at JSON boundaries. Display amounts using explicit units.

Use an idempotency key for settlement jobs and a database uniqueness constraint scoped to chain, contract and milestone. Enforce the same pay-once rule in Solidity. An unpaid milestone must remain capable of receiving a corrected valid invoice after an invalid attempt. Preserve each attempt in the invoice history.

Serialize signing per sender. Before broadcast, durably store the intended transaction, nonce, hash and recoverable signed payload with restricted access. After a crash or RPC timeout, reconcile by hash, nonce and contract events. Re-broadcast the identical signed transaction when appropriate. Do not create a new payment merely because a response was lost. Mark a job settled only when the expected event matches its milestone, payee and amount.

9. FRONTEND AND DEMO EXPERIENCE

Build a polished invoice desk for a construction finance team. Use warm paper tones, ink-blue typography, amber for items needing attention and green for confirmed settlement. Use Instrument Sans for controls and IBM Plex Mono for amounts, hashes and addresses. Favor clear hierarchy, generous spacing and legible data over decorative dashboard widgets.

Desktop layout:
- Left: searchable invoice queue with supplier, milestone, amount and status.
- Center: selected invoice text with highlighted source evidence.
- Right: approved terms, agent checks, payment decision and receipt or review action.

Mobile layout:
- Single-column queue opens a full-height invoice detail view.
- Keep back navigation and the current payment state easy to find.
- Test at 390px width, with keyboard navigation, visible focus, sufficient contrast and reduced motion.

Required interactions:
- Select an invoice and see its original text, signed terms and owner-approved terms.
- Select “Why held?” to compare complete requested and approved addresses. Highlight the differing characters and the sentence that requested the change.
- Select “View proof” to inspect the authorization hash, payment hash, block, payee, amount and verification state. Build explorer links from verified official configuration.
- Inspect remaining contract budget, available window slots, allowed target and expiry height.
- Show wallet rejection, wrong network, stale RPC, pending confirmation, expired window and insufficient funds as distinct states with a recovery action.
- Provide a read-only judge route with no wallet requirement. Clearly mark local replay, recorded Diana proof, current chain read and fresh live payment.

Seed three synthetic scenarios:
A. Northline Joinery, milestone M07, 0.40 test QOR, due now, matching supplier signer and payee. Expected: one payment.
B. Northline Joinery, separate milestone M08, otherwise plausible signed invoice requesting a changed wallet. Expected: hold and visible address comparison. A direct contract simulation must independently reject the mismatch.
C. A second delivery of M07. Expected: show the original receipt and no second payment.

Add one future-due fixture for scheduling tests. Use relative dates when generating fixtures so the demo remains reproducible. Never fabricate a transaction hash, live balance or success state.

10. TESTS AND ACCEPTANCE GATES

Implement and execute these tests. Report failures and fixes.

Contract:
- Exact approved payment succeeds once.
- Wrong signer, wrong domain, changed payee, wrong amount, expired invoice, unauthorized agent, canceled milestone and premature payment fail.
- Exact cap succeeds. Cap plus one base unit fails. Cumulative exhaustion and revoked or expired grants fail.
- Duplicate settlement and previously paid milestone under a different invoice ID fail.
- A failed recipient transfer leaves the milestone and budget unchanged.
- Invariants: a milestone can settle at most once, and total spend under a grant cannot exceed its budget.

Agent and service:
- Run clean, changed-wallet, ambiguous and instruction-like fixtures through the real model at least three times each. Report false releases and false holds for this fixture set.
- Verify byte tampering, contradictory text, multiple payout wallets, unsupported currency, malformed model output and model timeout produce the expected hold.
- Verify duplicate concurrent jobs, restart after broadcast, RPC timeout and receipt recovery.
- Verify a corrected valid invoice can proceed after a prior held attempt on the same unpaid milestone.

Frontend:
- Playwright covers judge mode, invoice selection, changed-wallet comparison, receipt inspection, wrong network, wallet rejection, pending confirmation and stale data.
- Capture desktop and mobile screenshots from the working app.
- Verify keyboard-only access to the primary workflow.

Diana:
- Record an actual scoped-window authorization and its hybrid verification evidence.
- Record one actual successful 0.40 test QOR payment and verify its event and balance effects.
- Record a harmless out-of-scope or expired-window refusal using the project’s own test accounts.
- Label simulations, rejected submissions and mined receipts correctly. A rejected submission may have no hash.

Add and document working commands for:
pnpm install --frozen-lockfile
pnpm dev
pnpm check
pnpm test
forge test
pnpm test:e2e
pnpm test:agent
pnpm diana:preflight
pnpm diana:deploy
pnpm diana:smoke
pnpm build

Make deployment and smoke commands explicit about whether they will broadcast and which test account pays fees. Keep the default local demo reproducible from a clean checkout.

11. DEPLOYMENT AND SUBMISSION

Build a production container serving the app and API over HTTPS. Use persistent storage, one worker replica, a health endpoint, a readiness endpoint and provider-managed secrets. The public proof viewer should remain useful after an agent window expires. Restrict write access to the operator.

Deploy to the hosting account I authorize. Ask for the hosting destination or login handoff when needed. If hosting is blocked, finish the Docker build, local smoke test, deployment configuration and independent testnet work. If testnet funding or wallet approval is blocked, finish local implementation and clearly state which live proof is outstanding.

After deployment, test the public URL in a fresh browser without a wallet. Open the paid invoice and verify its receipt independently. Open the held invoice and confirm that its reason is understandable. Restart the service and verify the invoice history persists. Record the public URL, commit SHA and test results.

Prepare:
- README with problem evidence, setup, architecture, signer roles, exact run commands, implementation limitations and credited upstream work.
- JUDGES.md with a two-minute product walkthrough, track-requirement mapping, public test addresses and independently verifiable proof links.
- .env.example, appropriate MIT or Apache-2.0 license, public deployment manifest, featured image and desktop/mobile screenshots.
- A demo video of up to three minutes where recording tools permit. Otherwise provide a timed script and identify recording as outstanding.
- A short AI usage note covering the model’s job, one failure case and how the payment rules handle it.

Recheck current organizer requirements and submission deadline. Ask me for any account-owned publication or final submission action that requires my identity.

12. COMPLETION REPORT

Return:
1. Repository URL or local path and exact commit SHA.
2. Public web app URL and direct judge route.
3. Diana contract address, native authorization hash and EVM settlement hash.
4. A short account of what the agent paid, what it held and why.
5. Tests run, pass/fail results and which checks used live Diana or a real model.
6. Screenshots, demo video or script, and links to README and JUDGES.md.
7. Any outstanding credential, verification or submission action, with one precise next step for me.

Start now by inspecting the repository and official QoreChain interfaces. Then implement the first payable milestone. Continue through deployment and verification wherever access allows.