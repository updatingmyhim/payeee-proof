import { evmToQor, getNetwork } from '@qorechain/sdk'
import { createPublicClient, defineChain, getAddress, http, keccak256, parseAbi } from 'viem'

export const network = getNetwork('testnet')
export const rest = 'https://api-testnet.qore.host'
export const rpc = 'https://evm-testnet.qore.host'
if (network.chainId !== 'qorechain-diana' || network.evmChainId !== 9800 ||
    network.endpoints.rest !== rest || network.endpoints.evmRpc !== rpc) {
  throw Error('SDK network configuration differs from the Diana release configuration.')
}
export const chain = defineChain({ id: 9800, name: 'Diana', nativeCurrency: {name:'Test QOR', symbol:'QOR', decimals:18},
  rpcUrls:{default:{http:[rpc]}} })
export const client = createPublicClient({chain, transport:http(rpc,{timeout:8000,retryCount:0})})

export async function native(path) {
  const response = await fetch(rest + path, {signal:AbortSignal.timeout(8000), redirect:'error'})
  if (!response.ok) throw Error(`Diana REST ${path} returned HTTP ${response.status}.`)
  return response.json()
}
export async function readDiana() {
  const [id, info, block, latest] = await Promise.all([client.getChainId(),
    native('/cosmos/base/tendermint/v1beta1/node_info'),client.getBlock({blockTag:'latest'}),
    native('/cosmos/base/tendermint/v1beta1/blocks/latest')])
  if (id !== 9800 || info.default_node_info?.network !== 'qorechain-diana' || latest.block?.header?.chain_id !== 'qorechain-diana') {
    throw Error('Wrong network. Select Diana (9800) and check the official RPC and REST endpoints.')
  }
  const age = [Number(block.timestamp)*1000,Date.parse(latest.block.header.time)].map(t=>Date.now()-t)
  if (age.some(ms=>!Number.isFinite(ms)||ms>120000||ms< -30000)) throw Error('Stale RPC. Refresh Diana after the node catches up.')
  return {chainId:id,nativeChainId:info.default_node_info.network,height:block.number.toString(),nativeHeight:latest.block.header.height,
    blockTime:new Date(Number(block.timestamp)*1000).toISOString()}
}
export async function verifyDeployment(manifest) {
  if (manifest.chainId!==9800 || manifest.nativeChainId!=='qorechain-diana' || !manifest.address) throw Error('Diana deployment required.')
  await readDiana()
  const address=getAddress(manifest.address)
  const [code,owner] = await Promise.all([client.getCode({address}),client.readContract({address,
    abi:parseAbi(['function owner() view returns (address)']),functionName:'owner'})])
  if (!code || keccak256(code)!==manifest.runtimeCodeHash || getAddress(manifest.owner)!==getAddress(owner)) {
    throw Error('Contract bytecode or owner differs from the Diana manifest. Writes paused.')
  }
}
export async function windowState(evm) {
  return native('/qorechain/pqc/v1/evm_window/'+evmToQor(getAddress(evm)))
}
export function checkWindow(w, target, slots, blocks, height) {
  if (!w.found || !w.live || BigInt(w.expiry_height)<=BigInt(height)) throw Error('Window missing or expired. Open a fresh Diana authorization in the operator wallet.')
  if (Number(w.remaining_txs)<1 || BigInt(w.remaining_value)<=0n) throw Error('Window exhausted. Renew the operator authorization.')
  const targets=w.allowed_targets??[]
  if (w.native_only || Number(w.max_txs)!==slots || BigInt(w.expiry_height)-BigInt(w.opened_height)!==BigInt(blocks) ||
      (target ? targets.length!==1 || getAddress(targets[0])!==getAddress(target) : targets.length!==0) ||
      [w.validators,w.staking_validators,w.ibc_receivers].some(v=>v?.length)) {
    throw Error('Incorrect window scope. Open the exact target, duration and slot limit in the operator wallet.')
  }
  return {remainingSlots:Number(w.remaining_txs), expiresAt:String(w.expiry_height),allowedTarget:target,
    remainingUqor:String(w.remaining_value),height:String(height)}
}
export async function readWindow(agent,contract) {
  const net=await readDiana()
  return checkWindow(await windowState(agent),contract,3,120,net.nativeHeight)
}
