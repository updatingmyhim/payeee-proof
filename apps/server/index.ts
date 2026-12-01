import {createServer,type IncomingMessage,type ServerResponse} from 'node:http';
import {randomUUID,timingSafeEqual,createHash} from 'node:crypto';
import {readFileSync,existsSync,statSync} from 'node:fs';
import {resolve,extname,sep} from 'node:path';
import {intake,decide} from './reader.ts';
import {Store,type Attempt} from './store.ts';
import {Worker} from './worker.ts';
import * as diana from './diana.ts';
import {z} from 'zod';

process.umask(0o077);
const network=process.env.PAYEE_NETWORK??'local';
if(!['local','diana'].includes(network)) throw Error('PAYEE_NETWORK must be local or diana');
const read=(p:string)=>JSON.parse(readFileSync(p,'utf8'));
const store=new Store(process.env.DATABASE_PATH??'data/'+network+'.sqlite');
const networkMeta=store.db.prepare("SELECT value FROM metadata WHERE key='network'").get();
if(networkMeta && networkMeta.value!==network)throw Error('Database belongs to another network');
store.db.prepare("INSERT OR IGNORE INTO metadata VALUES ('network',?)").run(network);
const worker=new Worker(store,diana.rail);
const port=Number(process.env.PORT??4173);
const origin=process.env.APP_ORIGIN??'http://127.0.0.1:'+port;
let localPolicy:Record<string,unknown>={};
if(network==='local'){
  const m=read('deployments/local.json');
  const fixtures=read('deployments/local-fixtures.json');
  if(m.chainId!==31337)throw Error('Expected local chain');
  // Import a single immutable local recording. Match the DB to that exact run.
  const recording=createHash('sha256').update(JSON.stringify(fixtures)).digest('hex');
  const prior=store.db.prepare("SELECT value FROM metadata WHERE key='recording'").get();
  if(prior && prior.value!==recording)throw Error('Use a fresh DATABASE_PATH for a new local recording');
  if(!prior){
    const records:Attempt[]=[];
    for(const f of fixtures){
      const input=intake.parse({raw:f.raw,signature:f.signature,envelope:f.envelope});
      const checked=await decide(input,f.approval,m,'fixture replay',undefined,Math.min(Math.floor(Date.now()/1000),Number(input.envelope.expiry)-1,Number(fixtures[0].approval.payableAt)+60));
      if(f.proof && checked.reasons.length)throw Error('Recorded proof conflicts with invoice: '+checked.reasons.join(','));
      records.push({...f,...checked,id:f.id,network:'local',contract:m.contract,duplicate:!!f.proof && records.some(r=>r.proof?.paymentHash===f.proof.paymentHash),status:f.proof?'Settled':checked.status});
    }
    store.db.exec('BEGIN IMMEDIATE');
    try{records.forEach(a=>store.record(a));store.db.prepare("INSERT INTO metadata VALUES ('recording',?)").run(recording);store.db.exec('COMMIT');}catch(e){store.db.exec('ROLLBACK');throw e;}
  }
  const payment=store.list().find(a=>a.proof)?.proof;
  localPolicy={network,contract:m.contract,agent:m.agent,remainingBudget:payment?.remainingBudget??null,height:payment?.block??null,window:null,authorizationHash:null};
}
const times:number[]=[];
function authorize(req:IncomingMessage){
  if(req.headers.origin!==origin)throw Error('ORIGIN_DENIED');
  const token=process.env.OPERATOR_TOKEN;
  const hash=(s:string)=>createHash('sha256').update(s).digest();
  if(!token || token.length<32 || !timingSafeEqual(hash(req.headers.authorization??''),hash('Bearer '+token)))throw Error('UNAUTHORIZED');
  if(network!=='diana')throw Error('LOCAL_REPLAY_READ_ONLY');
  while(times.length && times[0]<Date.now()-60000)times.shift();
  if(times.length>=12)throw Error('RATE_LIMIT');
  times.push(Date.now());
}
async function body(req:IncomingMessage){
  if(req.headers['content-type']?.split(';')[0]!=='application/json')throw Error('JSON_REQUIRED');
  const chunks:Buffer[]=[];let size=0;
  for await(const chunk of req){size+=chunk.length;if(size>32768)throw Error('BODY_TOO_LARGE');chunks.push(chunk);}
  try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));}catch{throw Error('INVALID_JSON');}
}
const www=resolve('dist/web');
let lastPolicy:any;
async function currentPolicy(){
  if(network==='local')return localPolicy;
  try{lastPolicy=await diana.policy();return lastPolicy;}
  catch{return {...(lastPolicy??{network,remainingBudget:null,authorizationHash:null}),window:null,stale:true};}
}
function json(res:ServerResponse,status:number,data:unknown){
  res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data));
}
const server=createServer(async(req,res)=>{
  res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('Content-Security-Policy',"default-src 'self'; connect-src 'self' https://evm-testnet.qore.host https://api-testnet.qore.host; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'");
  const path=new URL(req.url??'/',origin).pathname;
  try{
    if(req.method==='GET'){
      if(path==='/health')return json(res,200,{ok:true});
      if(path==='/ready'){
        store.db.prepare('SELECT 1').get();
        if(network==='diana')await diana.identity();
        return json(res,200,{ok:true,network});
      }
      if(path==='/api/policy')return json(res,200,await currentPolicy());
      if(path==='/api/invoices')return json(res,200,store.list());
      const match=path.match(/^\/api\/(invoices|proof|milestones)\/([\w-]+)$/);
      if(match){
        const a=match[1]==='milestones'?store.list().find(a=>a.approval.milestone===match[2]):store.get(match[2]);
        if(!a)return json(res,404,{error:'NOT_FOUND'});
        const view=store.view(a);
        return json(res,200,match[1]==='proof'?{network,status:view.status,proof:view.proof??null}:match[1]==='milestones'?a.approval:view);
      }
      const file=resolve(www,'.'+(['/', '/judge','/operator'].includes(path)?'/index.html':path));
      if(!file.startsWith(www+sep)||!existsSync(file)||!statSync(file).isFile())return json(res,404,{error:'NOT_FOUND'});
      res.writeHead(200,{'Content-Type':({'.js':'text/javascript','.css':'text/css','.html':'text/html','.woff2':'font/woff2','.svg':'image/svg+xml','.png':'image/png'} as Record<string,string>)[extname(file)]??'application/octet-stream'});res.end(readFileSync(file));return;
    }
    if(req.method==='POST' && ['/api/invoices','/api/jobs'].includes(path)){
      authorize(req);
      const data=await body(req);
      if(path==='/api/jobs'){
        const {id}=z.object({id:z.string().uuid()}).strict().parse(data);
        const a=store.get(id);if(!a)return json(res,404,{error:'NOT_FOUND'});
        return json(res,202,store.enqueue(a));
      }
      const input=intake.parse(data);
      // Resolve buyer-approved terms using the signed commitment, even for malformed text.
      const milestone=['M07','M08','M09'].find(ref=>idHash(ref)===input.envelope.milestoneId);
      if(!milestone)throw Error('MILESTONE_UNKNOWN');
      const approval=await diana.approval(milestone),m=diana.manifest();
      const decision=await decide(input,approval,{chainId:9800,owner:m.owner,contract:m.address},'live');
      const a:Attempt={...input,...decision,approval,id:randomUUID(),network:'diana',contract:m.address,duplicate:false};
      store.db.exec('BEGIN IMMEDIATE');
      try{store.record(a);if(!a.reasons.length)store.enqueue(a);store.db.exec('COMMIT');}catch(e){store.db.exec('ROLLBACK');throw e;}
      return json(res,201,store.view(a));
    }
    json(res,404,{error:'NOT_FOUND'});
  }catch(err){
    const message=err instanceof Error?err.message:'';
    const error=/^[A-Z_]{2,70}$/.test(message)?message:err instanceof z.ZodError?'INVALID_INPUT':'SERVICE_UNAVAILABLE';
    const status=path==='/ready'?503:({UNAUTHORIZED:401,ORIGIN_DENIED:403,LOCAL_REPLAY_READ_ONLY:403,RATE_LIMIT:429,BODY_TOO_LARGE:413,SERVICE_UNAVAILABLE:503} as Record<string,number>)[error]??400;
    json(res,status,{error});
  }
});
import {idHash} from '../../packages/shared/envelope.ts';
const timer=network==='diana'?setInterval(()=>worker.tick().catch(()=>console.error('Worker database error')),4000):null;
server.listen(port,process.env.HOST??'127.0.0.1',()=>console.log('PayeeProof '+network+' at '+origin+'/judge'));
process.on('SIGTERM',()=>{if(timer)clearInterval(timer);server.close(()=>process.exit(0));});
