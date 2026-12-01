import React, {useEffect, useRef, useState} from 'react'
import {createRoot} from 'react-dom/client'
import '@fontsource/instrument-sans/400.css'
import '@fontsource/instrument-sans/500.css'
import '@fontsource/instrument-sans/600.css'
import '@fontsource/instrument-sans/700.css'
import '@fontsource/ibm-plex-mono/400.css'
import '@fontsource/ibm-plex-mono/500.css'
import {Icon,Mark,type IconName} from './icon'
import type {Invoice,Policy,Status} from './types'
import {connectOwner} from '../wallet'
import {OwnerDesk} from './owner'
import './style.css'

type Panel = 'policy'|'proof'|'review'|'wallet'|null
const statusClass=(status:Status)=>({Settled:'green',Held:'amber',Failed:'red',Ready:'green',Scheduled:'blue',Submitted:'blue','Waiting for operator':'amber'})[status]
function money(value?:string|null){
  if(value==null)return 'Unavailable'
  if(!/^\d+$/.test(value))return 'Unavailable'
  const n=BigInt(value), divisor=10n**18n
  return (n/divisor).toString()+'.'+(n%divisor).toString().padStart(18,'0').replace(/0+$/,'').padEnd(2,'0')
}
const short=(s:string)=>s.length>22?s.slice(0,10)+'…'+s.slice(-8):s
const displayId=(i:Invoice)=>i.raw.match(/^Invoice(?: number| ID)?\s*:\s*(.+)$/im)?.[1]??i.approval.milestone
const when=(n:number)=>new Intl.DateTimeFormat('en-GB',{year:'numeric',month:'short',day:'2-digit',timeZone:'UTC'}).format(n*1000)
const human=(s:string)=>s.replaceAll('_',' ').replace(/\b\w/g,(c,idx)=>idx===0?c.toUpperCase():c.toLowerCase())
function Badge({status}:{status:Status}){return <span className={'badge '+statusClass(status)}><b/>{status}</span>}
function SectionName({icon,children}:{icon:IconName;children:React.ReactNode}){return <h2 className="section-title"><Icon name={icon} size={18}/>{children}</h2>}
function Row({label,children}:{label:string;children:React.ReactNode}){return <div className="row"><dt>{label}</dt><dd>{children}</dd></div>}
function Value({value}:{value:string}){
  const [state,setState]=useState('')
  return <div className="value"><code>{value}</code><button className="copy" aria-label="Copy value" onClick={async()=>{try{await navigator.clipboard.writeText(value);setState('Copied')}catch{setState('Select the text to copy')}}}><Icon name="copy"/></button>{state&&<small role="status">{state}</small>}</div>
}
function AddressDiff({actual,other}:{actual:string;other:string}){return <code className="diff">{Array.from(actual,(c,i)=>c.toLowerCase()!==other[i]?.toLowerCase()?<mark key={i}>{c}</mark>:<React.Fragment key={i}>{c}</React.Fragment>)}</code>}
async function get<T,>(url:string,signal?:AbortSignal):Promise<T>{const r=await fetch(url,{signal,headers:{Accept:'application/json'}});if(!r.ok)throw Error('Unable to refresh');return r.json()}

function Evidence({item}:{item:Invoice}){
  const quotes=Object.values(item.extraction.fields).map(f=>f.quote).filter(Boolean)
  const ranges=quotes.flatMap(q=>{const start=item.raw.indexOf(q);return start<0?[]:[[start,start+q.length]]}).sort((a,b)=>a[0]-b[0]||b[1]-a[1])
  const result:React.ReactNode[]=[]
  let pos=0
  for(const [a,b] of ranges){if(a<pos)continue;result.push(item.raw.slice(pos,a),<mark key={a} className={item.status==='Held'&&item.raw.slice(a,b).includes(item.envelope.payoutWallet)?'changed':''}>{item.raw.slice(a,b)}</mark>);pos=b}
  result.push(item.raw.slice(pos))
  return <pre className="original">{result}</pre>
}
function Document({item}:{item:Invoice}){
  const [tab,setTab]=useState<'invoice'|'signed'|'reader'>('invoice')
  return <section className="document-panel">
    <div className="panel-head"><SectionName icon="doc">Invoice detail</SectionName><span className="mono mini">{item.approval.milestone}</span></div>
    <div className="tabs" aria-label="Invoice sections">{(['invoice','signed','reader'] as const).map((v,i)=><button key={v} aria-pressed={tab===v} onClick={()=>setTab(v)}>{['Document','Signed terms','AI extraction'][i]}</button>)}</div>
    <div className="document-stage">{tab==='invoice'?<article className="paper">
      <div className="letterhead"><span className="supplier-mark" aria-hidden="true"><i/><i/><i/></span><span> {item.approval.supplier}</span></div>
      <div className="paper-heading"><div><p className="eyebrow">Subcontractor invoice</p><h3>{displayId(item)}</h3></div><span className="sheet-number">01 / 01</span></div>
      <div className="paper-rules"><span>Milestone</span><b>{item.approval.milestone}</b></div>
      <p className="eyebrow source-label">Original invoice text</p><Evidence item={item}/>
      <div className="paper-total"><span>Requested total</span><strong>{money(item.envelope.amount)} <small>test QOR</small></strong></div>
    </article>:tab==='signed'?<article className="paper extra"><h3>Signed terms</h3><dl>{Object.entries(item.envelope).map(([k,v])=><Row key={k} label={k}><code>{v}</code></Row>)}</dl><p className="eyebrow">Supplier signature</p><Value value={item.signature}/></article>:<article className="paper extra"><h3>AI extraction</h3><p>{item.extraction.mode} · {item.extraction.model} · {item.extraction.promptVersion}</p><dl>{Object.entries(item.extraction.fields).map(([k,v])=><Row label={k} key={k}><b>{v.value}</b><q>{v.quote}</q></Row>)}</dl></article>}</div>
    <div className="document-foot"><Icon name="scan"/>{tab==='invoice'?'Highlighted text appears in the reader’s evidence.':tab==='signed'?'EIP-712 supplier invoice envelope':'Quoted evidence is matched against the original text.'}</div>
  </section>
}
function Decision({item,open}:{item:Invoice;open:(panel:Panel)=>void}){
  const held=item.status==='Held', mismatch=item.envelope.payoutWallet.toLowerCase()!==item.approval.payoutWallet.toLowerCase()
  const explanations:Record<Status,string>={
    Held:mismatch?'The requested wallet differs from the buyer’s approved wallet.':item.reasons.map(human).join(' · '),
    Settled:item.duplicate?'This delivery refers to the original settlement.':'The payment receipt matches the approved payee and amount.',
    Scheduled:'Payment can proceed when the approved milestone becomes due.',
    Ready:'The invoice matches the approval and is due for payment.',
    Submitted:'Awaiting confirmation. The worker will reconcile the receipt.',
    Failed:item.reasons.map(human).join(' · '),'Waiting for operator':item.reasons.map(human).join(' · ')||'The operator must restore payment authorization.'
  }
  return <aside className="verification"><div className="panel-head"><SectionName icon="policy">Verification</SectionName></div>
    <div className={'decision '+statusClass(item.status)}><div className="decision-top"><Icon name={held?'alert':item.status==='Settled'?'filecheck':'clock'} size={22}/><span className="eyebrow">Payment decision</span></div><h3>{item.status==='Held'?'Payment held':item.status==='Settled'?'Payment settled':item.status}</h3><p>{explanations[item.status]}</p>{held?<button className="cta" onClick={()=>open('review')}>Why held?<Icon name="arrow"/></button>:item.proof?<button className="cta" onClick={()=>open('proof')}>View proof<Icon name="arrow"/></button>:null}</div>
    <div className="terms"><h3>Approved terms</h3><dl><Row label="Milestone"><code>{item.approval.milestone}</code></Row><Row label="Amount"><code>{money(item.approval.amount)} test QOR</code></Row><Row label="Payable from">{when(item.approval.payableAt)} UTC</Row><Row label="Payee wallet"><code title={item.approval.payoutWallet}>{short(item.approval.payoutWallet)}</code></Row></dl></div>
    <div className="terms checks"><h3>Agent checks</h3>{[
      ['Supplier signature',!item.reasons.includes('SIGNATURE_INVALID')],['Requested wallet',!mismatch&&!item.reasons.some(r=>r.includes('PAYEE'))],['Signed amount',item.envelope.amount===item.approval.amount&&!item.reasons.some(r=>r.includes('TOTAL')||r.includes('AMOUNT'))],['Invoice evidence',Object.keys(item.extraction.fields).length===7&&!item.reasons.some(r=>r.includes('EVIDENCE')||r.includes('FORMAT')||r.includes('DIGEST'))],
    ].map(([label,ok])=><div key={String(label)}><span className={ok?'ok':'bad'}><Icon name={ok?'check':'alert'} size={14}/></span>{label}<span className="check-result">{ok?'Match':'Review'}</span></div>)}</div>
  </aside>
}
function App(){
  const [items,setItems]=useState<Invoice[]>([]),[policy,setPolicy]=useState<Policy|null>(null),[stale,setStale]=useState(false)
  const [selected,select]=useState(''),[mobile,setMobile]=useState(false),[query,setQuery]=useState(''),[filter,setFilter]=useState('All statuses')
  const [panel,setPanel]=useState<Panel>(null),[wallet,setWallet]=useState(''),[connecting,setConnecting]=useState(false),[loaded,setLoaded]=useState(false)
  const [refresh,setRefresh]=useState(0),dialog=useRef<HTMLDialogElement>(null),back=useRef<HTMLButtonElement>(null)
  useEffect(()=>{const ctrl=new AbortController();let busy=false
    async function sync(){if(busy)return;busy=true;try{const [list,p]=await Promise.all([get<Invoice[]>('/api/invoices',ctrl.signal),get<Policy>('/api/policy',ctrl.signal)]);if(!ctrl.signal.aborted){setItems(list);setPolicy(p);setStale(Boolean(p.stale));setLoaded(true)}}catch{if(!ctrl.signal.aborted)setStale(true)}finally{busy=false}}
    void sync();const timer=setInterval(sync,12000);return()=>{ctrl.abort();clearInterval(timer)}
  },[refresh])
  useEffect(()=>{const d=dialog.current;if(panel&&!d?.open)d?.showModal();else if(!panel&&d?.open)d.close()},[panel])
  const item=items.find(x=>x.id===selected)??items[0]
  const matches=items.filter(x=>(filter==='All statuses'||filter===x.status)&&[x.approval.supplier,x.approval.milestone,displayId(x),x.status].join(' ').toLowerCase().includes(query.toLowerCase()))
  async function connect(){setConnecting(true);try{
    const account=await connectOwner()
    setWallet('Connected on Diana · '+account.address)
  }catch(error){setWallet(error instanceof Error?error.message:'Wallet unavailable. Reconnect QoreX.')}finally{setConnecting(false)}}
  return <><header className="top"><a className="brand" href="/judge"><Mark/>PayeeProof</a><span className="top-divider"/><nav aria-label="Workspace"><button aria-current="page" onClick={()=>{setPanel(null);setMobile(false)}}><Icon name="desk"/>Invoice desk</button><button onClick={()=>setPanel('policy')}><Icon name="policy"/>Agent policy</button></nav><button className="wallet" onClick={()=>setPanel('wallet')}><Icon name="wallet"/>Wallet</button></header>
    <main className={mobile?'detail-open':''}><div className="intro"><div><p className="eyebrow"><i className="orange-rule"/>Finance workspace</p><h1>Invoice desk</h1><p>Review signed invoices against buyer-approved milestones.</p></div><button className="session" onClick={()=>setPanel('policy')}><span className="activity"/> {policy?.network==='diana'?'Diana testnet':'Local replay'} <span className="session-sep">/</span> Read-only<Icon name="down" size={14}/></button></div>
    {location.pathname==='/operator'&&<OwnerDesk/>}
    {stale&&<div className="notice" role="status">Connection stale{policy?.height?' · Last known block '+policy.height:''}. <button onClick={()=>setRefresh(v=>v+1)}>Retry connection</button></div>}
    <button className="back" ref={back} onClick={()=>{setMobile(false);requestAnimationFrame(()=>document.getElementById('item-'+item?.id)?.focus())}}><Icon name="back"/>Invoice queue</button>
    <div className="desk"><section className="queue"><div className="panel-head"><SectionName icon="layers">Invoice queue</SectionName><span className="count">{items.length}</span></div>
      <div className="tools"><label className="search"><Icon name="search"/><input type="search" value={query} placeholder="Search invoices" aria-label="Search invoices" onChange={e=>setQuery(e.target.value)}/></label><select aria-label="Filter by status" value={filter} onChange={e=>setFilter(e.target.value)}>{['All statuses',...new Set(items.map(i=>i.status))].map(s=><option key={s}>{s}</option>)}</select></div>
      <div className="items">{matches.map(i=><button key={i.id} id={'item-'+i.id} className={'invoice-item '+(item?.id===i.id?'active':'')} aria-pressed={item?.id===i.id} onClick={()=>{select(i.id);setMobile(true);requestAnimationFrame(()=>{if(matchMedia('(max-width: 760px)').matches)back.current?.focus()})}}><span className="item-meta"><code>{i.approval.milestone}</code><Badge status={i.status}/></span><strong>{i.approval.supplier}</strong><span className="item-id">{displayId(i)}{i.duplicate?' · Duplicate delivery':''}</span><span className="item-bottom"><code>{money(i.envelope.amount)} <small>test QOR</small></code><Icon name="arrow"/></span></button>)}</div>
      {!matches.length&&<p className="empty">{loaded?'No matching invoices.':stale?'Invoice service unavailable.':'Loading invoices…'}</p>}</section>
      {item&&<><Document key={item.id} item={item}/><Decision item={item} open={setPanel}/></>}
    </div><footer><span><Mark/>PayeeProof</span><span>Buyer verifies completed work and supplier identity before approval.</span></footer></main>
    <dialog ref={dialog} onCancel={()=>setPanel(null)} onClose={()=>setPanel(null)} onClick={e=>{if(e.target===e.currentTarget)setPanel(null)}}><div className="modal"><button className="dismiss" aria-label="Close dialog" onClick={()=>setPanel(null)}><Icon name="close"/></button>
    {panel==='review'&&item&&<><p className="eyebrow">Exception review · {item.approval.milestone}</p><h2>Why held?</h2><p>{item.envelope.payoutWallet.toLowerCase()!==item.approval.payoutWallet.toLowerCase()?'The signed invoice requests a different payout wallet.':'The invoice did not pass the payment checks.'}</p><p className="fieldlabel">Requested wallet</p><AddressDiff actual={item.envelope.payoutWallet} other={item.approval.payoutWallet}/><p className="fieldlabel">Buyer-approved wallet</p><AddressDiff actual={item.approval.payoutWallet} other={item.envelope.payoutWallet}/><p className="fieldlabel">Source evidence</p><blockquote>{item.raw.split(/\r?\n/).filter(line=>line.toLowerCase().includes(item.envelope.payoutWallet.toLowerCase())).join('\n')||'No matching wallet line.'}</blockquote><ul>{item.reasons.map(r=><li key={r}>{human(r)}</li>)}</ul><p>Independently verify a replacement wallet before canceling this milestone and approving a new one.</p></>}
    {panel==='proof'&&item?.proof&&<><p className="eyebrow">{item.network==='local'?'Local chain receipt':'Diana payment receipt'}</p><h2>Settlement proof</h2><p>Confirmed transfer for {item.approval.milestone}{item.duplicate?' · Original delivery receipt':''}.</p><dl><Row label="Payment hash"><Value value={item.proof.paymentHash}/></Row><Row label="Block"><code>{item.proof.block}</code></Row><Row label="Payee"><Value value={item.proof.payee}/></Row><Row label="Amount">{money(item.proof.amount)} test QOR</Row><Row label="Grant"><code>{item.proof.grantId}</code></Row><Row label="Remaining budget">{money(item.proof.remainingBudget)} test QOR</Row><Row label="Native authorization">{item.proof.authorizationHash?<Value value={item.proof.authorizationHash}/>:item.network==='local'?'Local chain has no native window':'No verified hash recorded'}</Row></dl></>}
    {panel==='policy'&&<><p className="eyebrow">Spending controls</p><h2>Agent policy</h2><p>{policy?.network==='diana'?'Diana testnet':'Local replay'} · Buyer-authorized payment account</p><dl><Row label="Contract">{policy?.contract?<Value value={policy.contract}/>:'Unavailable'}</Row><Row label="Settlement agent">{policy?.agent?<Value value={policy.agent}/>:'Unavailable'}</Row><Row label="Remaining contract budget">{policy?.remainingBudget!=null?money(policy.remainingBudget)+' test QOR':'Unavailable'}</Row>{policy?.height&&<Row label="Last observed height">{policy.height}</Row>}</dl><h3>Hybrid authorization window</h3>{policy?.window?<dl><Row label="Allowed target">{policy.window.allowedTarget}</Row><Row label="Remaining slots">{policy.window.remainingSlots}</Row><Row label="Expiry block">{policy.window.expiresAt}</Row><Row label="Authorization hash">{policy.authorizationHash&&<Value value={policy.authorizationHash}/>}</Row></dl>:<p>{policy?.network==='local'?'This local chain has no Diana authorization window.':'Awaiting verified Diana window data. The operator must open a scoped window before settlement.'}</p>}</>}
    {panel==='wallet'&&<><p className="eyebrow">Operator wallet</p><h2>Connect QoreX</h2><p>Use the buyer’s Diana testnet wallet. Invoice review is available without connecting.</p>{wallet&&<p role="status" className="notice">{wallet}</p>}<button className="cta dark" disabled={connecting} onClick={connect}>{connecting?'Connecting…':'Connect wallet'}<Icon name="wallet"/></button></>}
    </div></dialog></>
}
createRoot(document.getElementById('root')!).render(<App/>)
