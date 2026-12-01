import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {decide,intake} from '../apps/server/reader.ts';
const [clean,changed,duplicate,future]=JSON.parse(readFileSync('deployments/local-fixtures.json','utf8'));
const m=JSON.parse(readFileSync('deployments/local.json','utf8'));
const domain={chainId:31337,contract:m.contract,owner:m.owner};
const check=async(f:any)=>decide(intake.parse({raw:f.raw,signature:f.signature,envelope:f.envelope}),f.approval,domain,'fixture replay',undefined,Number(clean.approval.payableAt)+60);
test('signed clean, held redirect, due schedule, duplicate signature',async()=>{
 assert.equal((await check(clean)).status,'Ready');
 assert((await check(changed)).reasons.includes('PAYEE_CHANGED'));
 assert.equal((await check(future)).status,'Scheduled');
 assert.equal((await check(duplicate)).status,'Ready');
});
test('one-byte tampering, ambiguous address and invalid signature hold',async()=>{
 assert((await check({...clean,raw:clean.raw+' '})).reasons.includes('TEXT_DIGEST_MISMATCH'));
 assert.equal((await check({...clean,raw:clean.raw+'\nPayee: '+changed.envelope.payoutWallet})).status,'Held');
 assert((await check({...clean,signature:changed.signature})).reasons.includes('SIGNATURE_INVALID'));
});
test('model output cannot override exact source',async()=>{
 const input=intake.parse({raw:clean.raw,signature:clean.signature,envelope:clean.envelope});
 const out=await decide(input,clean.approval,domain,'live',async()=>({supplier:{value:'Northline Joinery',quote:'invented'}} as any),Number(clean.approval.payableAt)+60);
 assert.equal(out.status,'Held');
 assert(out.reasons.includes('MODEL_EVIDENCE_UNAVAILABLE'));
});
