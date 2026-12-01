import type {Hex} from 'viem';
import type {Store,Attempt,Proof} from './store.ts';
export interface Rail {
  prepare(a:Attempt):Promise<{signed:Hex;hash:Hex;nonce:number}>;
  broadcast(signed:Hex,a:Attempt):Promise<void>;
  reconcile(hash:Hex,nonce:number,a:Attempt):Promise<Proof|'reverted'|'unknown-nonce'|null>;
}
export class Worker {
  running=false;
  constructor(readonly store:Store,readonly rail:Rail){}
  async tick(){
    if(this.running)return;
    this.running=true;
    try{
      const db=this.store.db;
      // A signed nonce always takes precedence over new work for this single sender.
      const jobs=db.prepare("SELECT * FROM jobs WHERE status NOT IN ('Settled','Failed') ORDER BY signed IS NULL,rowid").all();
      for(const j of jobs){
        const a=this.store.get(String(j.attempt))!;
        if(!j.signed && a.approval.payableAt>Date.now()/1000)continue;
        const id=String(j.id);
        let broadcastPending=Boolean(j.signed);
        try{
          let signed=j.signed as Hex|null,hash=j.hash as Hex,nonce=Number(j.nonce);
          if(!signed){
            const p=await this.rail.prepare(a);
            db.prepare("UPDATE jobs SET signed=?,hash=?,nonce=?,status='Submitted',reason=NULL WHERE id=?").run(p.signed,p.hash,p.nonce,id);
            ({signed,hash,nonce}=p);
            broadcastPending=true;
          }
          const result=await this.rail.reconcile(hash,nonce,a);
          if(result==='reverted'){
            db.prepare("UPDATE jobs SET status='Failed',reason='EXECUTION_REVERTED' WHERE id=?").run(id);
          }else if(result==='unknown-nonce'){
            db.prepare("UPDATE jobs SET status='Waiting for operator',reason='NONCE_REQUIRES_RECONCILIATION' WHERE id=?").run(id);
            return;
          }else if(result){
            db.prepare("UPDATE jobs SET status='Settled',reason=NULL,proof=? WHERE id=?").run(JSON.stringify(result),id);
          }else{
            await this.rail.broadcast(signed,a);
            db.prepare("UPDATE jobs SET status='Submitted',reason=NULL WHERE id=?").run(id);
          }
          return;
        }catch(err){
          const msg=err instanceof Error?err.message:'';
          const reason=/^[A-Z_]{3,70}$/.test(msg)?msg:'RPC_UNAVAILABLE';
          const expired=!broadcastPending && reason==='INVOICE_EXPIRED';
          db.prepare('UPDATE jobs SET status=?,reason=? WHERE id=?').run(expired?'Failed':broadcastPending && reason==='RPC_UNAVAILABLE'?'Submitted':'Waiting for operator',reason,id);
          if(broadcastPending)return;
        }
      }
    }finally{this.running=false;}
  }
}
