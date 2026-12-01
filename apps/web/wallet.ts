import { bytesToHex, createPublicClient, encodeFunctionData, getAddress, http, keccak256, parseAbi, toHex, type Address, type Hex } from 'viem'

type Provider = { request(request: {method:string; params?:unknown[]}):Promise<unknown> }
type Native = {
  enable(chain:string):Promise<void>
  getKey(chain:string):Promise<{bech32Address:string; address:Uint8Array; algo:string}>
}
type Wallet = {evm?:Provider; native:Native}
const nativeId='qorechain-diana'
const evmId='0x2648'
const rest='https://api-testnet.qore.host'
const client=createPublicClient({transport:http('https://evm-testnet.qore.host',{timeout:7000,retryCount:0})})
const abi=parseAbi([
  'function owner() view returns(address)', 'function deposit() payable',
  'function grantAgent(address,uint256,uint256,uint64)','function revokeAgent(address)',
  'function approveMilestone(bytes32,address,address,uint256,uint64)','function cancelMilestone(bytes32)'
])

export type OwnerAction =
 | {kind:'deposit';amount:bigint}
 | {kind:'approve';id:Hex;supplierSigner:Address;payoutWallet:Address;amount:bigint;payableAt:bigint}
 | {kind:'grant';agent:Address;cap:bigint;budget:bigint;expiresAt:bigint}
 | {kind:'revoke';agent:Address}
 | {kind:'cancel';id:Hex}
export type DianaContract={address:Address;owner:Address;runtimeCodeHash:Hex}

function wallet() {
  const injected=(window as Window & {qorex?:Wallet}).qorex
  let evm=injected?.evm
  const announce=(event:Event)=>{
    const detail=(event as CustomEvent<{info:{rdns:string};provider:Provider}>).detail
    if(detail?.info?.rdns==='network.qore.qorex') evm=detail.provider
  }
  window.addEventListener('eip6963:announceProvider',announce)
  try { window.dispatchEvent(new Event('eip6963:requestProvider')) }
  finally { window.removeEventListener('eip6963:announceProvider',announce) }
  if(!evm || !injected?.native) throw Error('Open this desk in QoreX or install its browser extension.')
  return {evm,native:injected.native}
}
async function guard(evm:Provider) {
  if(await evm.request({method:'eth_chainId'})!==evmId) throw Error('Wrong network. Select Diana testnet in QoreX, then reconnect.')
}
export async function readDiana() {
  const response=await fetch(rest+'/cosmos/base/tendermint/v1beta1/node_info',{signal:AbortSignal.timeout(7000)})
  if(!response.ok) throw Error('Diana REST unavailable. Retry the network check.')
  const [info,id,block]=await Promise.all([response.json(),client.getChainId(),client.getBlock({blockTag:'latest'})])
  if(info.default_node_info?.network!==nativeId || id!==9800) throw Error('Wrong RPC network. Diana testnet endpoints are required.')
  const age=Date.now()-Number(block.timestamp)*1000
  if(age>120000||age< -30000) throw Error('Stale RPC. Wait for a current Diana block and refresh.')
  return {height:block.number.toString()}
}
function walletError(e:unknown):never {
  if((e as {code?:number})?.code===4001) throw Error('Wallet request rejected. Reconnect when you are ready.')
  throw e
}
async function identity(w:ReturnType<typeof wallet>, request:boolean) {
  await guard(w.evm)
  if(request) await w.native.enable(nativeId)
  const accounts=await w.evm.request({method:request?'eth_requestAccounts':'eth_accounts'}) as Address[]
  if(!accounts[0]) throw Error('Wallet disconnected. Reconnect QoreX.')
  const key=await w.native.getKey(nativeId)
  const address=getAddress(accounts[0])
  if(key.algo!=='ethsecp256k1'||getAddress(bytesToHex(new Uint8Array(key.address)))!==address) throw Error('Choose matching coin-60 native and EVM accounts in QoreX.')
  return {address,nativeAddress:key.bech32Address}
}
export async function connectOwner() {
  try {return await identity(wallet(),true)} catch(error){return walletError(error)}
}
function encode(action:OwnerAction) {
  switch(action.kind){
    case 'deposit':return encodeFunctionData({abi,functionName:'deposit'})
    case 'approve':return encodeFunctionData({abi,functionName:'approveMilestone',args:[action.id,action.supplierSigner,action.payoutWallet,action.amount,action.payableAt]})
    case 'grant':return encodeFunctionData({abi,functionName:'grantAgent',args:[action.agent,action.cap,action.budget,action.expiresAt]})
    case 'cancel':return encodeFunctionData({abi,functionName:'cancelMilestone',args:[action.id]})
    case 'revoke':return encodeFunctionData({abi,functionName:'revokeAgent',args:[action.agent]})
  }
}
export async function ownerAction(contract:DianaContract, action:OwnerAction):Promise<Hex> {
  const w=wallet()
  try {
    const {address}=await identity(w,false)
    const [code,owner]=await Promise.all([client.getCode({address:contract.address}),client.readContract({address:contract.address,abi,functionName:'owner'})])
    if(!code||keccak256(code)!==contract.runtimeCodeHash||getAddress(owner)!==address||getAddress(contract.owner)!==address)
      throw Error('Owner or deployment mismatch. Check the Diana manifest and selected account.')
    const data=encode(action)
    const value=action.kind==='deposit'?action.amount:0n
    await client.call({account:address,to:contract.address,data,value})
    await readDiana()
    const current=await identity(w,false)
    if(current.address!==address) throw Error('Owner account changed. Reconnect QoreX.')
    return await w.evm.request({method:'eth_sendTransaction',params:[{from:address,to:contract.address,data,value:toHex(value),chainId:evmId}]}) as Hex
  } catch(error){return walletError(error)}
}
