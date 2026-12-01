import { keccak256, stringToBytes, type Address, type Hex } from 'viem';

export const invoiceTypes = {
  Invoice: [
    {name:'buyer',type:'address'}, {name:'milestoneId',type:'bytes32'},
    {name:'invoiceId',type:'bytes32'}, {name:'payoutWallet',type:'address'},
    {name:'amount',type:'uint256'}, {name:'expiry',type:'uint64'},
    {name:'textDigest',type:'bytes32'}
  ]
} as const;
export type Invoice = { buyer:Address; milestoneId:Hex; invoiceId:Hex; payoutWallet:Address; amount:bigint; expiry:bigint; textDigest:Hex };
export const invoiceDomain = (chainId:number, verifyingContract:Address) => ({name:'PayeeProof', version:'1', chainId, verifyingContract}) as const;
export const idHash = (id:string) => keccak256(stringToBytes(id));
export const textDigest = (text:string) => keccak256(stringToBytes(text));
