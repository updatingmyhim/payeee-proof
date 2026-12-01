import {DatabaseSync} from 'node:sqlite';
import {chmodSync,mkdirSync} from 'node:fs';
import {dirname} from 'node:path';
import {randomUUID} from 'node:crypto';
import type {Input,Approval,decide} from './reader.ts';
export type Proof={paymentHash:string;block:string;payee:string;amount:string;remainingBudget:string;grantId:string;authorizationHash?:string};
export type Attempt=Input & Awaited<ReturnType<typeof decide>> & {id:string;approval:Approval;network:'local'|'diana';contract:string;duplicate:boolean;proof?:Proof};
export class Store {
  db:DatabaseSync;
  constructor(path:string){
    if(path!==':memory:') mkdirSync(dirname(path),{recursive:true,mode:0o700});
    this.db=new DatabaseSync(path);
    if(path!==':memory:') chmodSync(path,0o600);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS attempts(id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY, scope TEXT UNIQUE NOT NULL, attempt TEXT NOT NULL REFERENCES attempts(id), status TEXT NOT NULL, reason TEXT, signed TEXT, hash TEXT, nonce INTEGER, proof TEXT);
      CREATE TABLE IF NOT EXISTS metadata(key TEXT PRIMARY KEY, value TEXT NOT NULL);`);
  }
  record(a:Attempt){this.db.prepare('INSERT INTO attempts VALUES (?,?)').run(a.id,JSON.stringify(a));}
  get(id:string):Attempt|undefined{const r=this.db.prepare('SELECT data FROM attempts WHERE id=?').get(id);return r?JSON.parse(String(r.data)):undefined;}
  scope(a:Attempt){return [a.network,a.contract.toLowerCase(),a.envelope.milestoneId].join('/');}
  enqueue(a:Attempt){
    if(a.network!=='diana'||a.extraction.mode!=='live'||!['Ready','Scheduled','Waiting for operator'].includes(a.status)||a.reasons.length)throw Error('INVOICE_INELIGIBLE');
    this.db.prepare('INSERT INTO jobs(id,scope,attempt,status) VALUES (?,?,?,?) ON CONFLICT(scope) DO NOTHING').run(randomUUID(),this.scope(a),a.id,'Queued');
    return this.db.prepare('SELECT id,status FROM jobs WHERE scope=?').get(this.scope(a));
  }
  view(a:Attempt):Attempt{
    if(a.reasons.length || a.network==='local')return a;
    const j=this.db.prepare('SELECT attempt,status,reason,proof FROM jobs WHERE scope=?').get(this.scope(a));
    if(!j)return a;
    return {...a,duplicate:j.attempt!==a.id,status:j.status==='Queued'?a.status:String(j.status),reasons:j.reason?[String(j.reason)]:[],...(j.proof?{proof:JSON.parse(String(j.proof))}:{})};
  }
  list():Attempt[]{return this.db.prepare('SELECT data FROM attempts ORDER BY rowid').all().map(r=>this.view(JSON.parse(String(r.data))));}
}
