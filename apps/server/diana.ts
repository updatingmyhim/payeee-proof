import { readFileSync } from 'node:fs';
import {createPublicClient, http, defineChain, keccak256, encodeFunctionData, parseEventLogs, parseAbiItem, parseAbi, type Hex,type Address,TransactionReceiptNotFoundError} from 'viem';
import {privateKeyToAccount} from 'viem/accounts';
import type {Attempt,Proof} from './store.ts';
import type {Rail} from './worker.ts';
import {idHash} from '../../packages/shared/envelope.ts';
import {readWindow} from '../../scripts/diana-read.mjs';
const rpc='https://evm-testnet.qore.host';
const chain=defineChain({id:9800,name:'Diana',nativeCurrency:{name:'Test QOR',symbol:'QOR',decimals:18},rpcUrls:{default:{http:[rpc]}}});
const client=createPublicClient({chain,transport:http(rpc,{timeout:8000,retryCount:0}),cacheTime:0});
const abi=parseAbi([
 'function owner() view returns (address)',
 'function grants(address) view returns (uint256,uint256,uint64,uint64,bool)',
 'function milestones(bytes32) view returns (address,address,uint256,uint64,uint8)',
 'function settle((address buyer,bytes32 milestoneId,bytes32 invoiceId,address payoutWallet,uint256 amount,uint64 expiry,bytes32 textDigest) invoice, bytes supplierSignature)'
]);
const paid=parseAbiItem('event MilestoneSettled(bytes32 indexed milestoneId,bytes32 indexed invoiceId,address indexed agent,address payee,uint256 amount,uint64 grantId,uint256 remainingBudget,bytes32 invoiceDigest)');
export function manifest(){
  const m=JSON.parse(readFileSync('deployments/diana.json','utf8'));
  if(!m.address || m.chainId!==9800 || m.nativeChainId!=='qorechain-diana' || !m.runtimeCodeHash)throw Error('DEPLOYMENT_REQUIRED');
  return m as {address:Address;agent:Address;owner:Address;runtimeCodeHash:Hex;deploymentBlock:string;agentAuthorization?:{hash:string}};
}
const eq=(a:string,b:string)=>a.toLowerCase()===b.toLowerCase();
export async function identity(){
  const m=manifest();
  const [id,native,block,code,owner]=await Promise.all([client.getChainId(),fetch('https://api-testnet.qore.host/cosmos/base/tendermint/v1beta1/node_info',{signal:AbortSignal.timeout(8000)}).then(r=>r.json()),client.getBlock(),client.getCode({address:m.address}),client.readContract({address:m.address,abi,functionName:'owner'})]);
  if(id!==9800 || native.default_node_info?.network!=='qorechain-diana')throw Error('WRONG_NETWORK');
  if(Math.abs(Date.now()/1000-Number(block.timestamp))>120)throw Error('RPC_STALE');
  if(!code||keccak256(code)!==m.runtimeCodeHash||!eq(owner,m.owner))throw Error('DEPLOYMENT_MISMATCH');
  return {m,block};
}
export async function approval(milestone:string){
  const {m}=await identity();
  const [supplierSigner,payoutWallet,amount,payableAt,state]=await client.readContract({address:m.address,abi,functionName:'milestones',args:[idHash(milestone)]});
  if(!state) throw Error('MILESTONE_UNKNOWN');
  return {milestone,supplier:'Northline Joinery',supplierSigner,payoutWallet,amount:String(amount),payableAt:Number(payableAt),state};
}
export async function policy(){
  const {m,block}=await identity();
  const [,remaining]=await client.readContract({address:m.address,abi,functionName:'grants',args:[m.agent]});
  let window=null,windowError=null;
  try{window=await readWindow(m.agent,m.address);}catch(e){windowError=e instanceof Error?e.message:'WINDOW_UNAVAILABLE';}
  return {network:'diana',contract:m.address,agent:m.agent,remainingBudget:String(remaining),height:String(block.number),observedAt:new Date().toISOString(),stale:false,window,windowError,authorizationHash:m.agentAuthorization?.hash??null};
}
async function admission(){
  const {m}=await identity();
  let window;
  try{window=await readWindow(m.agent,m.address);}catch{throw Error('WINDOW_RENEWAL_REQUIRED');}
  return {m,window};
}
function assertAttempt(a:Attempt,m:ReturnType<typeof manifest>){
  if(!eq(a.contract,m.address) || a.network!=='diana' || a.extraction.mode!=='live' || a.reasons.length) throw Error('DEPLOYMENT_MISMATCH');
}
export const rail:Rail={
  async prepare(a){
    const {m,window}=await admission();
    assertAttempt(a,m);
    const key=process.env.DIANA_AGENT_KEY as Hex;
    if(!key) throw Error('AGENT_SIGNER_REQUIRED');
    const account=privateKeyToAccount(key);
    if(!eq(account.address,m.agent))throw Error('AGENT_SIGNER_MISMATCH');
    if(BigInt(a.envelope.expiry)<BigInt(Math.floor(Date.now()/1000)))throw Error('INVOICE_EXPIRED');
    const msg={...a.envelope,amount:BigInt(a.envelope.amount),expiry:BigInt(a.envelope.expiry)};
    const data=encodeFunctionData({abi,functionName:'settle',args:[msg,a.signature]});
    const [contractFunds,feeFunds,fees,grant,nonce]=await Promise.all([client.getBalance({address:m.address}),client.getBalance({address:m.agent}),client.estimateFeesPerGas(),client.readContract({address:m.address,abi,functionName:'grants',args:[m.agent]}),client.getTransactionCount({address:m.agent,blockTag:'pending'})]);
    if(contractFunds<msg.amount)throw Error('INSUFFICIENT_PAYMENT_FUNDS');
    if(!grant[4] || grant[2]<Date.now()/1000 || grant[0]<msg.amount || grant[1]<msg.amount)throw Error('GRANT_RENEWAL_REQUIRED');
    const gas=(await client.estimateGas({account:m.agent,to:m.address,data,value:0n}))*12n/10n;
    const cost=gas*fees.maxFeePerGas;
    if(feeFunds<cost)throw Error('INSUFFICIENT_FEE_BALANCE');
    if(BigInt(window.remainingUqor)*10n**12n<cost)throw Error('WINDOW_BUDGET_EXHAUSTED');
    await admission();
    const signed=await account.signTransaction({type:'eip1559',chainId:9800,to:m.address,data,nonce,gas,value:0n,maxFeePerGas:fees.maxFeePerGas,maxPriorityFeePerGas:fees.maxPriorityFeePerGas});
    return {signed,hash:keccak256(signed),nonce};
  },
  async broadcast(signed,a){
    const {m}=await admission();
    assertAttempt(a,m);
    await client.sendRawTransaction({serializedTransaction:signed});
  },
  async reconcile(hash,nonce,a){
    const {m}=await identity();
    assertAttempt(a,m);
    let receipt;
    try{receipt=await client.getTransactionReceipt({hash});}
    catch(err){
      if(!(err instanceof TransactionReceiptNotFoundError)) throw err;
      if(await client.getTransactionCount({address:m.agent})<=nonce)return null;
      const events=await client.getLogs({address:m.address,event:paid,args:{milestoneId:a.envelope.milestoneId},fromBlock:BigInt(m.deploymentBlock),toBlock:'latest'});
      if(!events.length)return 'unknown-nonce';
      receipt=await client.getTransactionReceipt({hash:events[0].transactionHash});
    }
    if(receipt.status==='reverted')return 'reverted';
    const hit=parseEventLogs({abi:[paid],logs:receipt.logs}).find(l=>eq(l.address,m.address) && l.args.milestoneId===a.envelope.milestoneId && eq(l.args.payee,a.approval.payoutWallet) && l.args.amount===BigInt(a.approval.amount));
    if(!hit)throw Error('RECEIPT_EVENT_MISMATCH');
    return {paymentHash:receipt.transactionHash,block:String(receipt.blockNumber),payee:hit.args.payee,amount:String(hit.args.amount),grantId:String(hit.args.grantId),remainingBudget:String(hit.args.remainingBudget)} satisfies Proof;
  }
};
