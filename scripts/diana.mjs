/** Operator workstation only. Derived from the Diana Workshop 2 registration and signing pattern, see JUDGES.md. */
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { StargateClient } from '@cosmjs/stargate'
import { EthNativeSigner, buildRegisterPqcKeyMsg, evmToQor, fetchPqcStatus, isRegisteredPqcKey, isValidRecoveryCode, openEvmWindowMsg, signProofOfPossession, unifiedAccountFromSeed } from '@qorechain/sdk'
import { createWalletClient, encodeDeployData, encodeFunctionData, getAddress, http, keccak256, parseEther, parseEventLogs, stringToBytes, zeroAddress } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { chain, checkWindow, client, native, network, readDiana, rest, rpc, verifyDeployment, windowState } from './diana-read.mjs'
import { invoiceTypes, invoiceDomain, idHash, textDigest } from '../packages/shared/envelope.ts'

const file='deployments/diana.json'
const json=path=>JSON.parse(readFileSync(path,'utf8'))
const manifest=json(file)
const save=(path,data,mode=0o644)=>{
  writeFileSync(path+'.tmp',JSON.stringify(data,(_,v)=>typeof v==='bigint'?v.toString():v,2)+'\n',{mode})
  renameSync(path+'.tmp',path)
}
const artifact=()=>json('contracts/out/MilestonePaymentAccount.sol/MilestonePaymentAccount.json')
function required(name) {
  const v=process.env[name]?.trim()
  if(!v) throw Error(`Configure ${name} in the operator workstation secret store.`)
  return v
}
function accountFor(role) {
  if(!['agent','deployer','supplier'].includes(role)) throw Error('Expected role agent, deployer, or supplier.')
  const key=required('DIANA_'+role.toUpperCase()+'_KEY')
  const acc=privateKeyToAccount(key)
  const expected=role==='agent'?manifest.agent||required('DIANA_AGENT_ADDRESS'):role==='supplier'?manifest.supplierSigner||required('DIANA_SUPPLIER_SIGNER'):manifest.deployer
  if(expected && getAddress(expected)!==acc.address) throw Error(`The configured ${role} key does not match its public address.`)
  return {key,acc}
}
const now=()=>new Date().toISOString()
const txLink=hash=>'https://explore.qore.network/tx/'+hash
function windowBudget(gas,fee,slots) {
  // Round up EACH transaction to uqor then total the charges. 20% gas headroom is applied before this.
  return (gas*fee+999999999999n)/1000000000000n*BigInt(slots)
}
async function fieldsFor(role,acc) {
  if(role==='deployer'){
    const a=artifact(),owner=getAddress(required('DIANA_OWNER_ADDRESS'))
    return {data:encodeDeployData({abi:a.abi,bytecode:a.bytecode.object,args:[owner]})}
  }
  await verifyDeployment(manifest)
  const input=json(required('DIANA_INVOICE_FILE'))
  return {to:manifest.address,data:encodeFunctionData({abi:artifact().abi,functionName:'settle',args:[input.envelope,input.signature]})}
}
async function fees(tx,acc) {
  const gas=(await client.estimateGas({...tx,account:acc.address})*120n+99n)/100n
  const {maxFeePerGas,maxPriorityFeePerGas}=await client.estimateFeesPerGas()
  assert(maxFeePerGas>0n,'No EIP-1559 fee estimate available.')
  return {gas,maxFeePerGas,maxPriorityFeePerGas}
}
async function nativeTx(acc,msg,mode){
  const transport=await StargateClient.connect(network.endpoints.rpc)
  try{
    assert.equal(await transport.getChainId(),network.chainId,'Incorrect native broadcast network')
    const response=await native('/cosmos/auth/v1beta1/accounts/'+acc.cosmos)
    const base=response.account?.base_account??response.account
    const signer=new EthNativeSigner(acc,{rest,signMode:mode})
    const version=await signer.resolveSignBytesVersion(network.chainId,true)
    await readDiana()
    const signed=signer.sign({chainId:network.chainId,accountNumber:BigInt(base.account_number),sequence:BigInt(base.sequence),
      signBytesVersion:version,fee:{amount:[{denom:'uqor',amount:'100000'}],gas:'800000'},messages:[msg]})
    await readDiana()
    assert.equal(await transport.getChainId(),network.chainId)
    const tx=await transport.broadcastTx(signed.txRawBytes)
    assert.equal(tx.code,0,'Diana refused the native transaction.')
    return tx.transactionHash
  }finally{transport.disconnect()}
}
async function verifyOpening(hash,roleAddress,target) {
  if(!/^[0-9a-f]{64}$/i.test(hash)) throw Error('Invalid native authorization hash.')
  const {tx,tx_response:receipt}=await native('/cosmos/tx/v1beta1/txs/'+hash.toUpperCase())
  const messages=tx.body.messages
  const sender=evmToQor(roleAddress)
  const message=messages[0]
  const slots=target?3:1, blocks=target?120:30
  assert(messages.length===1 && message['@type']==='/qorechain.pqc.v1.MsgOpenEVMWindow' && message.sender===sender)
  const targetList=message.allowed_targets??[]
  assert(target?targetList.length===1 && getAddress(targetList[0])===getAddress(target):!targetList.length)
  assert.equal(!!message.native_only,false)
  assert.equal(Number(message.blocks),blocks)
  assert.equal(Number(message.max_txs),slots)
  assert(![message.validators,message.staking_validators,message.ibc_receivers].some(v=>v?.length))
  assert.equal(Number(receipt.code),0)
  const verified=receipt.events.some(e=>{
    const attrs=Object.fromEntries(e.attributes.map(a=>[a.key,a.value]))
    return e.type==='pqc_hybrid_verify'&&attrs.status==='verified'&&attrs.address===sender
  })
  assert(verified && receipt.events.some(e=>e.type==='pqc_evm_window_opened'),'Native hybrid/window event missing.')
  return {hash,signer:sender,openedHeight:receipt.height,expiresAt:(BigInt(receipt.height)+BigInt(blocks)).toString(),
    allowedTarget:target,maxTxs:slots,maxValueUqor:message.max_value,utc:receipt.timestamp,url:txLink(hash)}
}
async function operatorWindow(action,role){
  if(!['agent','deployer'].includes(role)) throw Error('Usage: diana:window register|open|status agent|deployer')
  const {acc,key}=accountFor(role)
  const sender=evmToQor(acc.address)
  const pqc=await fetchPqcStatus({rest,address:sender})
  if(action==='status') return {address:acc.address,nativeAddress:sender,registered:pqc.registered,window:await windowState(acc.address)}
  const recoveryCode=required('DIANA_'+role.toUpperCase()+'_PQC_CODE')
  assert(isValidRecoveryCode(recoveryCode),'Invalid QRC1 recovery code.')
  const unified=unifiedAccountFromSeed(Buffer.from(key.slice(2),'hex'),{recoveryCode})
  assert.equal(getAddress(unified.evm),acc.address)
  assert.equal(unified.cosmos,sender)
  if(pqc.registered) assert.equal(isRegisteredPqcKey(pqc,unified.pqc.publicKey),true,'The registered PQC key differs from the operator key.')
  if(action==='register'){
    if(pqc.registered) return {registered:true,sender}
    await readDiana()
    const proofOfPossession=signProofOfPossession({chainId:network.chainId,account:sender,keypair:unified.pqc})
    const msg=buildRegisterPqcKeyMsg(sender,{pqcKeypair:unified.pqc,proofOfPossession})
    const hash=await nativeTx(unified,msg,'classical')
    assert.equal(isRegisteredPqcKey(await fetchPqcStatus({rest,address:sender}),unified.pqc.publicKey),true)
    return {registered:true,sender,hash}
  }
  if(action!=='open') throw Error('Expected register, open or status.')
  assert(pqc.registered,'Register the PQC key before opening a window.')
  const fields=await fieldsFor(role,acc), target=fields.to??null
  const costs=await fees(fields,acc)
  const slots=target?3:1,blocks=target?120:30
  const maxValue=windowBudget(costs.gas,costs.maxFeePerGas,slots)
  const msg=openEvmWindowMsg({sender,blocks:BigInt(blocks),maxTxs:BigInt(slots),maxValue,nativeOnly:false,allowedTargets:target?[target]:[]})
  const hash=await nativeTx(unified,msg,'hybrid')
  const proof=await verifyOpening(hash,acc.address,target)
  const w=await windowState(acc.address)
  checkWindow(w,target,slots,blocks,(await readDiana()).nativeHeight)
  assert.equal(BigInt(w.max_value),maxValue)
  assert.equal(String(w.opened_height),String(proof.openedHeight))
  if(target){manifest.agentAuthorization=proof;save(file,manifest)}
  return proof
}
async function deploy(){
  const {acc}=accountFor('deployer')
  const roles={owner:getAddress(required('DIANA_OWNER_ADDRESS')),agent:getAddress(required('DIANA_AGENT_ADDRESS')),
    supplierSigner:getAddress(required('DIANA_SUPPLIER_SIGNER')),payoutWallet:getAddress(required('DIANA_PAYOUT_ADDRESS')),deployer:acc.address}
  assert(!Object.values(roles).includes(zeroAddress))
  assert.equal(new Set([roles.owner,roles.agent,roles.supplierSigner,roles.deployer]).size,4,'Four distinct signer roles required.')
  if(manifest.address){
    await verifyDeployment(manifest)
    for(const [role,address] of Object.entries(roles)) assert.equal(getAddress(manifest[role]),address)
    return {reused:manifest.address}
  }
  const a=artifact()
  const tx=await fieldsFor('deployer',acc)
  const abiHash=keccak256(stringToBytes(JSON.stringify(a.abi)))
  const commitSha=required('PAYEEPROOF_COMMIT')
  assert(/^[a-f0-9]{40,64}$/.test(commitSha),'Set PAYEEPROOF_COMMIT to the release commit SHA.')
  // Keep a recoverable, permission-restricted creation payload. Retrying waits for the same hash.
  const journal='data/diana-creation.json'
  mkdirSync('data',{recursive:true,mode:0o700})
  let pending
  if(existsSync(journal)){
    pending=json(journal)
    assert.equal(pending.sender,acc.address)
    assert.equal(pending.dataHash,keccak256(tx.data))
  }else{
    const f=await fees(tx,acc)
    const net=await readDiana()
    const w=checkWindow(await windowState(acc.address),null,1,30,net.nativeHeight)
    assert(BigInt(w.remainingUqor)>=windowBudget(f.gas,f.maxFeePerGas,1),'Insufficient deployment window value.')
    const wallet=createWalletClient({chain,account:acc,transport:http(rpc)})
    const request=await wallet.prepareTransactionRequest({...tx,...f,type:'eip1559'})
    await readDiana()
    const raw=await wallet.signTransaction(request)
    pending={raw,hash:keccak256(raw),dataHash:keccak256(tx.data),sender:acc.address}
    save(journal,pending,0o600)
  }
  const seen=await client.getTransaction({hash:pending.hash}).catch(e=>{if(e.name==='TransactionNotFoundError')return null;throw e})
  if(!seen){
    const net=await readDiana()
    checkWindow(await windowState(acc.address),null,1,30,net.nativeHeight)
    await readDiana()
    assert.equal(await client.sendRawTransaction({serializedTransaction:pending.raw}),pending.hash)
  }
  const receipt=await client.waitForTransactionReceipt({hash:pending.hash,timeout:120000})
  assert(receipt.status==='success' && receipt.contractAddress && !receipt.to)
  const address=receipt.contractAddress
  const code=await client.getCode({address})
  assert(code && code!=='0x')
  const runtimeCodeHash=keccak256(code)
  const candidate={...manifest,...roles,address,abiHash,runtimeCodeHash,status:'deployed',deploymentBlock:receipt.blockNumber.toString(),deployTxHash:receipt.transactionHash,commitSha,verifiedAt:now()}
  await verifyDeployment(candidate)
  save(file,candidate)
  return {address,hash:receipt.transactionHash,owner:roles.owner}
}
async function signedFixtures(){
  await verifyDeployment(manifest)
  const {acc}=accountFor('supplier')
  const a=artifact()
  mkdirSync('data',{recursive:true,mode:0o700})
  const outputs=[]
  for (const milestone of ['M07','M08','M09']){
    const id=idHash(milestone)
    const [signer,payee,amount,due,state]=await client.readContract({address:manifest.address,abi:a.abi,functionName:'milestones',args:[id]})
    assert.equal(getAddress(signer),acc.address)
    assert.equal(Number(state),1,'Approve all three milestones in the owner wallet first.')
    assert.equal(amount,parseEther('0.40'))
    const requested=milestone==='M08'?getAddress(required('DIANA_CHANGED_ADDRESS')):getAddress(payee)
    if(milestone==='M08') assert.notEqual(requested,getAddress(payee))
    const invoice='INV-0'+milestone.slice(1)
    const raw=['Supplier: Northline Joinery','Invoice: '+invoice,'Milestone: '+milestone,'Payee: '+requested,'Total: 0.40 QOR','Due: '+new Date(Number(due)*1000).toISOString().slice(0,10),'Currency: QOR'].join('\n')
    const envelope={buyer:manifest.owner,milestoneId:id,invoiceId:idHash(invoice),payoutWallet:requested,amount,expiry:BigInt(Math.floor(Date.now()/1000)+30*86400),textDigest:textDigest(raw)}
    await readDiana()
    const signature=await acc.signTypedData({domain:invoiceDomain(9800,manifest.address),types:invoiceTypes,primaryType:'Invoice',message:envelope})
    const path='data/diana-'+milestone+'.json'
    save(path,{raw,envelope,signature},0o600)
    outputs.push(path)
  }
  return outputs
}
async function smoke(hash){
  await verifyDeployment(manifest)
  if(!hash) throw Error('Supply the EVM hash from the settlement worker: pnpm diana:smoke 0x… . This check never broadcasts.')
  assert(/^0x[\da-f]{64}$/i.test(hash))
  const nativeProof=await verifyOpening(requiredAuth(),manifest.agent,manifest.address)
  const receipt=await client.getTransactionReceipt({hash}), tx=await client.getTransaction({hash})
  assert.equal(receipt.status,'success')
  assert.equal(getAddress(tx.to),getAddress(manifest.address))
  assert.equal(getAddress(tx.from),getAddress(manifest.agent))
  assert.equal(tx.value,0n)
  assert(receipt.blockNumber>=BigInt(nativeProof.openedHeight) && receipt.blockNumber<=BigInt(nativeProof.expiresAt))
  const a=artifact(), address=getAddress(manifest.address)
  assert.equal(keccak256(stringToBytes(JSON.stringify(a.abi))),manifest.abiHash)
  const events=parseEventLogs({abi:a.abi,logs:receipt.logs.filter(log=>getAddress(log.address)===address),eventName:'MilestoneSettled'})
  assert.equal(events.length,1)
  const {milestoneId,agent,payee,amount,grantId,remainingBudget,invoiceDigest,invoiceId}=events[0].args
  assert.equal(milestoneId,idHash('M07'));assert.equal(invoiceId,idHash('INV-007'))
  assert.equal(getAddress(agent),getAddress(manifest.agent));assert.equal(getAddress(payee),getAddress(manifest.payoutWallet));assert.equal(amount,parseEther('0.4'))
  const blockNumber=receipt.blockNumber
  const balances=await Promise.all([blockNumber-1n,blockNumber].flatMap(b=>[payee,address].map(address=>client.getBalance({address,blockNumber:b}))))
  assert.equal(balances[2]-balances[0],amount);assert.equal(balances[1]-balances[3],amount)
  const [terms,before,after]=await Promise.all([client.readContract({address,abi:a.abi,functionName:'milestones',args:[milestoneId],blockNumber}),...[blockNumber-1n,blockNumber].map(blockNumber=>client.readContract({address,abi:a.abi,functionName:'grants',args:[agent],blockNumber}))])
  assert.equal(Number(terms[4]),2);assert.equal(terms[2],amount);assert.equal(getAddress(terms[1]),getAddress(payee))
  assert.equal(after[1],remainingBudget);assert.equal(after[3],grantId);assert.equal(before[1]-after[1],amount)
  const utc=new Date(Number((await client.getBlock({blockNumber})).timestamp)*1000).toISOString()
  manifest.settlement={hash,block:blockNumber.toString(),payee,amount:amount.toString(),agent,milestoneId,invoiceId,invoiceDigest,grantId:String(grantId),
    remainingBudget:String(remainingBudget),previousBudget:String(before[1]),supplierBalanceIncrease:String(amount),nativeAuthorizationHash:nativeProof.hash,utc,url:txLink(hash)}
  save(file,manifest)
  return manifest.settlement
}
function requiredAuth(){if(!manifest.agentAuthorization?.hash) throw Error('Open and record the agent hybrid window first.');return manifest.agentAuthorization.hash}
async function main(){
  const [command,action,role]=process.argv.slice(2)
  const net=await readDiana()
  switch(command){
    case 'preflight': if(manifest.address)await verifyDeployment(manifest); return {...net,deployment:manifest.status,checkedAt:now()}
    case 'deploy': return deploy()
    case 'window': return operatorWindow(action,role)
    case 'fixtures': return signedFixtures()
    case 'smoke': return smoke(action||manifest.settlement?.hash)
    default:throw Error('Expected preflight, deploy, window, fixtures or smoke.')
  }
}
try{console.log(JSON.stringify(await main(),(_,v)=>typeof v==='bigint'?String(v):v,2))}
catch(err){
  // Some upstream error payloads include transaction bytes. Keep logs limited to the first line.
  console.error('Diana:',String(err.shortMessage||err.message||err).split('\n')[0].replace(/(?:0x)?[a-f0-9]{64,}/gi,'[redacted]'))
  process.exitCode=1
}
