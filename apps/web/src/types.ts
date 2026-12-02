export type Status = 'Ready'|'Scheduled'|'Held'|'Waiting for operator'|'Submitted'|'Settled'|'Failed'

export interface Proof {
  paymentHash:string
  block:string
  payee:string
  amount:string
  remainingBudget:string
  grantId:string
  authorizationHash?:string
  budgetBefore?:string
  chainId?:number
  contract?:string
  blockHash?:string
  supplierBalanceBefore?:string
  supplierBalanceAfter?:string
  contractBalanceBefore?:string
  contractBalanceAfter?:string
  invoiceDigest?:string
  transactionIndex?:number
  status?:string
}

export interface Invoice {
  id:string
  status:Status
  raw:string
  signature:string
  envelope:{buyer:string;milestoneId:string;invoiceId:string;payoutWallet:string;amount:string;expiry:string;textDigest:string}
  approval:{milestone:string;supplier:string;supplierSigner:string;payoutWallet:string;amount:string;payableAt:number;state?:number}
  proof?:Proof
  reasons:string[]
  extraction:{mode:string;model:string;promptVersion:string;fields:Record<string,{value:string;quote:string}>}
  duplicate:boolean
  network:'local'|'diana'
  contract?:string
}

export interface Policy {
  network:'local'|'diana'
  contract:string|null
  agent:string|null
  remainingBudget:string|null
  window:null|{remainingSlots:string|number;expiresAt:string|number;allowedTarget:string}
  authorizationHash:string|null
  height?:string
  observedAt?:string
  windowError?:string|null
  stale?:boolean
}
