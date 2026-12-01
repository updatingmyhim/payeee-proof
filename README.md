# PayeeProof

PayeeProof is a construction payment desk for a fictional small builder. A finance lead independently verifies completed work, the amount owed, the supplier signing identity and the supplier payout wallet before approving each milestone. A constrained agent reads a signed invoice, checks exact evidence and pays the approved wallet when due. The local judge demo needs no wallet.

The UK Small Business Commissioner reported on 25 November 2026 that 79% of UK subcontractors are always paid late, citing Payapps research. UK Finance reported £18.7 million of UK-wide invoice and mandate scam losses in January–June 2026, including £14.0 million involving non-personal accounts. The latter figures cover the UK as a whole. [Small Business Commissioner](https://www.smallbusinesscommissioner.gov.uk/fpc/construction-firms-urged-to-break-the-late-payment-chain/) · [UK Finance report](https://www.ukfinance.org.uk/system/files/2026-11/HalfYearFraudReport2026_November.pdf)

## Local demo

Use Node 26, npm and Foundry. Run `npm ci`, `forge test`, `npm test`, `npm run build`, then `npm start`. Open `http://127.0.0.1:4173/judge`. The checked-in local fixture records a real transaction mined by a private Anvil instance and labels it as a recorded local proof. Run `npm run local` to regenerate all fixtures from fresh synthetic keys, then use a fresh `DATABASE_PATH` to load that recording. `npm run local:smoke` validates signatures, the event and exact balance changes.

Invoice text is UTF-8. The demo parser accepts exactly seven ordered lines with labels Supplier, Invoice, Milestone, Payee, Total, Due and Currency. It permits one payout address and one total in QOR. The byte digest is Keccak-256 over the exact UTF-8 bytes. Whitespace and line ending edits change the digest. The supplier signs an EIP-712 Invoice envelope under PayeeProof version 1 with the active chain ID and contract address. The envelope binds buyer, hashed milestone and invoice IDs, payout wallet, base-unit amount, expiry and text digest. The supplier signing address can differ from its payout wallet.

## Runtime

The server serves React and same-origin JSON. GET /api/invoices, /api/invoices/:id, /api/milestones/:id, /api/proof/:id and /api/policy support the judge route. POST /api/invoices and /api/jobs require a random operator bearer token and the configured origin. Live intake invokes the configured structured-output model with read-only approval context. The reader gets no signer, database mutation or transaction tool. Exact source parsing, signature recovery and contract rules decide payment. SQLite stores attempts and a unique job per chain, contract and milestone. The single worker persists a signed nonce and payload before broadcast and checks receipts and events on restart. Run one worker replica on a persistent volume. Use HTTPS at the hosting edge.

The owner uses QoreX for deposits, milestone approval and agent grants. The deployer, owner, agent and supplier are separate testnet roles. The agent key can only call settlement under its contract grant and hybrid authorized Diana window. The operator retains PQ authorization capability separately from the hosted worker. See [JUDGES.md](JUDGES.md) for the evidence boundary.

## Commands

`npm run check`, `npm test`, `npm run test:e2e`, `npm run test:agent`, `npm run diana:preflight`, `npm run diana:deploy`, `npm run diana:window`, `npm run diana:smoke`. The Diana commands require role addresses, faucet funds, key registration and operator secrets configured in an ignored `.env.operator`. Model evaluation requires `OPENAI_API_KEY` and `OPENAI_MODEL` in ignored `.env.local` and invokes the real provider twelve times. Avoid putting any private keys or recovery codes into Git or chat.

The official QoreChain SDK is pinned at 0.14.0. Diana EVM chain ID is 9800 and native ID is qorechain-diana. The official [workshop example repository](https://github.com/qorechain/build-before-qday) informed the native hybrid flow. No upstream code was copied into this repository. Exact Diana compatibility and hosted deployment require funded role accounts and operator approval.
