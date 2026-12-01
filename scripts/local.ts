// Generate a recorded local proof on a fresh, private Anvil instance. No external endpoints.
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, readFileSync, mkdtempSync, mkdirSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { createPublicClient, createWalletClient, keccak256, parseEther, parseEventLogs,
    hashTypedData, toBytes, verifyTypedData, type Address, type Hex, type Abi, type Account } from 'viem';
import { ipc } from 'viem/node';
import { foundry } from 'viem/chains';
import { idHash, textDigest, invoiceTypes, invoiceDomain, type Invoice } from '../packages/shared/envelope.ts';

function binary(name:string) {
    const path = join(homedir(),'.foundry','bin',name);
    return existsSync(path) ? path : name;
}
const directory = mkdtempSync(join(tmpdir(),'payeeproof-anvil-'));
const socket = join(directory,'anvil.ipc');
const child = spawn(binary('anvil'), ['--host','127.0.0.1','--port','0','--ipc',socket,'--chain-id','31337','--mnemonic-random','--silent'],{stdio:['ignore','ignore','inherit']});
let launchError:Error|undefined;
child.on('error',e=>{launchError=e});
const encode = (obj:unknown) => JSON.stringify(obj,(_,value)=>typeof value==='bigint'?value.toString():value,2)+'\n';
const jsonFile = (path:string, obj:unknown) => {
    writeFileSync(path+'.tmp',encode(obj)); renameSync(path+'.tmp',path);
};
try {
    execFileSync(binary('forge'),['build','--skip','test'],{stdio:'inherit'});
    const artifact = JSON.parse(readFileSync('contracts/out/MilestonePaymentAccount.sol/MilestonePaymentAccount.json','utf8')) as {abi:Abi;bytecode:{object:Hex}};
    for(let attempt=0;!existsSync(socket);attempt++) {
        if (launchError) throw launchError;
        if(attempt>100 || child.exitCode!==null) throw Error('Isolated local Anvil failed to start');
        await new Promise(r=>setTimeout(r,50));
    }
    const transport=ipc(socket,{retryCount:0,reconnect:false});
    const client=createPublicClient({chain:foundry,transport,pollingInterval:50});
    const wallet=createWalletClient({chain:foundry,transport});
    const [deployer,owner,agent,supplierSigner,payoutWallet,changedWallet]=await wallet.getAddresses();
    async function guard(){
        assert.equal(await client.getChainId(),31337);
        assert.equal(await wallet.getChainId(),31337);
    }
    await guard();
    const creation=await wallet.deployContract({account:deployer,abi:artifact.abi,bytecode:artifact.bytecode.object,args:[owner]});
    const wait=(hash:Hex)=>client.waitForTransactionReceipt({hash,timeout:15000});
    const created=await wait(creation);
    assert.equal(created.status,'success');
    const contract=created.contractAddress!;
    const binding={address:contract,abi:artifact.abi} as const;
    const code=await client.getCode({address:contract});
    assert(code && code!=='0x');
    assert.equal(String(await client.readContract({...binding,functionName:'owner'})).toLowerCase(),owner.toLowerCase());
    async function write(account:Address|Account, functionName:string,args:unknown[]=[],value=0n){
        const simulation=await client.simulateContract({...binding,account,functionName,args,value});
        await guard();
        const receipt=await wait(await wallet.writeContract(simulation.request));
        assert.equal(receipt.status,'success');
        return receipt;
    }
    const now=Number((await client.getBlock()).timestamp);
    const amount=parseEther('0.40'),budget=parseEther('1.00'),cap=parseEther('0.50');
    await write(owner,'deposit',[],budget);
    await write(owner,'grantAgent',[agent,cap,budget,BigInt(now+30*86400)]);
    const domain=invoiceDomain(foundry.id,contract);
    async function fixture(id:string,milestone:string,invoiceId:string,walletRequested:Address,payableAt:number) {
        await write(owner,'approveMilestone',[idHash(milestone),supplierSigner,payoutWallet,amount,BigInt(payableAt)]);
        const date=new Date(payableAt*1000).toISOString().slice(0,10);
        const raw=['Supplier: Northline Joinery','Invoice: '+invoiceId,'Milestone: '+milestone,'Payee: '+walletRequested,'Total: 0.40 QOR','Due: '+date,'Currency: QOR'].join('\n');
        const envelope:Invoice={buyer:owner,milestoneId:idHash(milestone),invoiceId:idHash(invoiceId),payoutWallet:walletRequested,amount,expiry:BigInt(now+30*86400),textDigest:textDigest(raw)};
        const typed={domain,types:invoiceTypes,primaryType:'Invoice',message:envelope} as const;
        await guard();
        const signature=await wallet.signTypedData({...typed,account:supplierSigner});
        assert(await verifyTypedData({...typed,address:supplierSigner,signature}));
        const onChain=await client.readContract({...binding,functionName:'invoiceDigest',args:[envelope]});
        assert.equal(hashTypedData(typed),onChain);
        return {id,raw,signature,envelope,approval:{milestone,supplier:'Northline Joinery',supplierSigner,payoutWallet,amount,payableAt}};
    }
    const clean=await fixture('clean','M07','INV-007',payoutWallet,now-60);
    const redirected=await fixture('changed','M08','INV-008',changedWallet,now-60);
    const future=await fixture('future','M09','INV-009',payoutWallet,now+7*86400);
    const settleArgs=(f:typeof clean)=>({...binding,account:agent,functionName:'settle',args:[f.envelope,f.signature]});
    const assertSimulation=async(f:typeof clean,reason:string)=>{
        await assert.rejects(client.simulateContract(settleArgs(f)),new RegExp(reason));
    };
    await assertSimulation(redirected,'InvoiceMismatch');
    await assertSimulation(future,'NotDue');
    const before=await client.getBalance({address:payoutWallet});
    const contractBefore=await client.getBalance({address:contract});
    const receipt=await write(agent,'settle',[clean.envelope,clean.signature]);
    const after=await client.getBalance({address:payoutWallet});
    const contractAfter=await client.getBalance({address:contract});
    assert.equal(after-before,amount);
    assert.equal(contractBefore-contractAfter,amount);
    const events=parseEventLogs({abi:artifact.abi,eventName:'MilestoneSettled',logs:receipt.logs.filter(log=>log.address.toLowerCase()===contract.toLowerCase())});
    assert.equal(events.length,1);
    const event=events[0].args as unknown as {milestoneId:Hex;invoiceId:Hex;payee:Address;agent:Address;amount:bigint;grantId:bigint;remainingBudget:bigint;invoiceDigest:Hex};
    assert.equal(event.milestoneId,clean.envelope.milestoneId);
    assert.equal(event.invoiceId,clean.envelope.invoiceId);
    assert.equal(event.invoiceDigest,hashTypedData({domain,types:invoiceTypes,primaryType:'Invoice',message:clean.envelope}));
    assert.equal(event.payee.toLowerCase(),payoutWallet.toLowerCase());
    assert.equal(event.agent.toLowerCase(),agent.toLowerCase());
    assert.equal(event.amount,amount); assert.equal(event.remainingBudget,budget-amount);
    const grant=await client.readContract({...binding,functionName:'grants',args:[agent]}) as readonly [bigint,bigint,bigint,bigint,boolean];
    assert.equal(grant[1],event.remainingBudget);assert.equal(grant[3],event.grantId);
    await assertSimulation(clean,'MilestoneUnavailable');
    const proof={paymentHash:receipt.transactionHash,block:receipt.blockNumber,payee:payoutWallet,amount,remainingBudget:event.remainingBudget,grantId:event.grantId,budgetBefore:budget,chainId:foundry.id,contract,blockHash:receipt.blockHash,supplierBalanceBefore:before,supplierBalanceAfter:after,invoiceDigest:event.invoiceDigest,transactionIndex:receipt.transactionIndex,status:receipt.status,logs:receipt.logs,contractBalanceBefore:contractBefore,contractBalanceAfter:contractAfter};
    mkdirSync('deployments',{recursive:true});
    jsonFile('deployments/local-fixtures.json',[{...clean,proof},redirected,{...clean,id:'duplicate',proof},future]);
    jsonFile('deployments/local.json',{mode:'Recorded local Anvil',recordedAt:new Date().toISOString(),chainId:foundry.id,contract,owner,agent,deployer,supplierSigner,payoutWallet,creation, deploymentBlock:created.blockNumber,abiHash:keccak256(toBytes(JSON.stringify(artifact.abi))),runtimeCodeHash:keccak256(code),cap,budget,remainingBudget:event.remainingBudget,simulation:{M08:'InvoiceMismatch',M09:'NotDue',M07AfterPayment:'MilestoneUnavailable'},proof});
    (await client.transport.getRpcClient()).close();
    console.log('Local payment and receipt verified. M08 changed wallet, M09 future date and duplicate M07 independently reverted in eth_call.');
} finally {
    child.kill();
    rmSync(directory,{recursive:true,force:true});
}
