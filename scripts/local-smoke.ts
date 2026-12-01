// Verify the recorded signatures, decoded receipt and balance arithmetic without a wallet.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { parseEventLogs, parseAbi, hashTypedData, verifyTypedData } from 'viem';
import { idHash, invoiceDomain, invoiceTypes, textDigest } from '../packages/shared/envelope.ts';

const read = (file:string) => JSON.parse(readFileSync('deployments/'+file,'utf8'));
const manifest = read('local.json');
assert.equal(manifest.chainId,31337);
const [clean,held,duplicate,future] = read('local-fixtures.json');
const domain = invoiceDomain(manifest.chainId,manifest.contract);
for (const fixture of [clean,held,duplicate,future]) {
  const {raw,envelope,signature,approval} = fixture;
  assert.equal(envelope.textDigest,textDigest(raw));
  assert.equal(envelope.milestoneId,idHash(approval.milestone));
  assert.equal(envelope.buyer,manifest.owner);
  const typed={domain,types:invoiceTypes,primaryType:'Invoice',message:{...envelope,amount:BigInt(envelope.amount),expiry:BigInt(envelope.expiry)}} as const;
  assert(await verifyTypedData({...typed,address:approval.supplierSigner,signature}));
  assert(!(await verifyTypedData({...typed,message:{...typed.message,textDigest:textDigest(raw+'\n')},address:approval.supplierSigner,signature})));
  if(fixture.proof) assert.equal(hashTypedData(typed),fixture.proof.invoiceDigest);
}
assert.equal(held.approval.milestone,'M08');
assert.notEqual(held.approval.payoutWallet.toLowerCase(),held.envelope.payoutWallet.toLowerCase());
assert.equal(held.proof,undefined);
assert.deepEqual(duplicate.proof,clean.proof);
assert.deepEqual(clean.proof,manifest.proof);
const proof = manifest.proof;
assert.equal(proof.status,'success');
const abi = parseAbi(['event MilestoneSettled(bytes32 indexed milestoneId,bytes32 indexed invoiceId,address indexed agent,address payee,uint256 amount,uint64 grantId,uint256 remainingBudget,bytes32 invoiceDigest)']);
const logs=parseEventLogs({abi,logs:proof.logs});
assert.equal(logs.length,1);
const event=logs[0];
assert.equal(event.address.toLowerCase(),manifest.contract.toLowerCase());
assert.equal(event.transactionHash,proof.paymentHash);
assert.equal(event.blockHash,proof.blockHash);
assert.equal(String(event.blockNumber),proof.block);
assert.equal(event.args.invoiceDigest,proof.invoiceDigest);
assert.equal(event.args.payee.toLowerCase(),proof.payee.toLowerCase());
assert.equal(event.args.milestoneId,clean.envelope.milestoneId);
assert.equal(event.args.invoiceId,clean.envelope.invoiceId);
assert.equal(event.args.agent.toLowerCase(),manifest.agent.toLowerCase());
assert.equal(event.args.grantId.toString(),proof.grantId);
for(const delta of [BigInt(proof.supplierBalanceAfter)-BigInt(proof.supplierBalanceBefore), BigInt(proof.contractBalanceBefore)-BigInt(proof.contractBalanceAfter), BigInt(proof.budgetBefore)-BigInt(proof.remainingBudget),event.args.amount]) assert.equal(delta,BigInt(proof.amount));
assert.equal(event.args.remainingBudget.toString(),proof.remainingBudget);
console.log('Verified recorded local invoice signatures, source digests, decoded settlement, payee, balance deltas and duplicate receipt.');
