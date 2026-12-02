import React, {useEffect, useMemo, useRef, useState} from 'react'
import {createRoot} from 'react-dom/client'
import '@fontsource/instrument-serif/400.css'
import '@fontsource/instrument-serif/400-italic.css'
import '@fontsource/instrument-sans/400.css'
import '@fontsource/instrument-sans/500.css'
import '@fontsource/instrument-sans/600.css'
import '@fontsource/instrument-sans/700.css'
import '@fontsource/ibm-plex-mono/400.css'
import '@fontsource/ibm-plex-mono/500.css'
import '@fontsource/ibm-plex-mono/600.css'
import {Icon,Mark,type IconName} from './icon'
import type {Invoice,Policy,Status} from './types'
import {connectOwner} from '../wallet'
import {OwnerDesk} from './owner'
import './style.css'

type Panel = 'policy'|'proof'|'review'|'wallet'|'guide'|null
type DocTab = 'invoice'|'signed'|'reader'
type SortOrder = 'queue'|'newest'

interface CheckItem {
  id:string
  label:string
  ok:boolean
  detail:string
  tab:DocTab
  reasonCode?:string
}

const statusClass = (status:Status) => ({
  Settled:'green',
  Held:'amber',
  Failed:'red',
  Ready:'green',
  Scheduled:'blue',
  Submitted:'blue',
  'Waiting for operator':'amber'
})[status]

function money(value?:string|null){
  if(value==null)return 'Unavailable'
  if(!/^\d+$/.test(value))return 'Unavailable'
  const n=BigInt(value), divisor=10n**18n
  return (n/divisor).toString()+'.'+(n%divisor).toString().padStart(18,'0').replace(/0+$/,'').padEnd(2,'0')
}

function sumUniqueSettled(items:Invoice[]){
  const seen=new Set<string>()
  let total=0n
  for(const item of items){
    if(item.status!=='Settled'||!item.proof)continue
    const hash=item.proof.paymentHash.toLowerCase()
    if(seen.has(hash))continue
    seen.add(hash)
    if(/^\d+$/.test(item.proof.amount)) total+=BigInt(item.proof.amount)
  }
  return total.toString()
}

const short = (s:string) => s.length>22?s.slice(0,10)+'…'+s.slice(-8):s
const displayId = (i:Invoice) => i.raw.match(/^Invoice(?: number| ID)?\s*:\s*(.+)$/im)?.[1]??i.approval.milestone
const when = (n:number) => new Intl.DateTimeFormat('en-GB',{year:'numeric',month:'short',day:'2-digit',timeZone:'UTC'}).format(n*1000)
const human = (s:string) => s.replaceAll('_',' ').replace(/\b\w/g,(c,idx)=>idx===0?c.toUpperCase():c.toLowerCase())
const clockText = (ms:number) => new Intl.DateTimeFormat('en-US',{hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:true}).format(ms)

function buildChecks(item:Invoice):CheckItem[]{
  const mismatch=item.envelope.payoutWallet.toLowerCase()!==item.approval.payoutWallet.toLowerCase()
  const findReason=(pred:(r:string)=>boolean)=>item.reasons.find(pred)

  const sigBad=item.reasons.includes('SIGNATURE_INVALID')
  const digestBad=item.reasons.includes('TEXT_DIGEST_MISMATCH')
  const payeeReason=findReason(r=>r.includes('PAYEE'))
  const payeeOk=!mismatch&&!payeeReason
  const amountReason=findReason(r=>r.includes('TOTAL')||r.includes('AMOUNT'))
  const amountOk=item.envelope.amount===item.approval.amount&&!amountReason
  const evidenceReason=findReason(r=>r.includes('EVIDENCE')||r.includes('FORMAT')||r.includes('DIGEST'))
  const evidenceCount=Object.keys(item.extraction.fields).length
  const evidenceOk=evidenceCount===7&&!evidenceReason
  const bindingReason=findReason(r=>r==='REFERENCE_MISMATCH'||r==='BUYER_MISMATCH'||r==='MILESTONE_CANCELED')
  const scheduleReason=findReason(r=>r==='DUE_DATE_MISMATCH'||r==='INVOICE_EXPIRED')

  return [
    {
      id:'sig',
      label:'Supplier signature',
      ok:!sigBad,
      tab:'signed',
      reasonCode:sigBad?'SIGNATURE_INVALID':undefined,
      detail:!sigBad?'EIP-712 verified for '+short(item.approval.supplierSigner):'Signature failed recovery against approved signer'
    },
    {
      id:'digest',
      label:'Source byte digest',
      ok:!digestBad,
      tab:'signed',
      reasonCode:digestBad?'TEXT_DIGEST_MISMATCH':undefined,
      detail:!digestBad?'Keccak-256 matches exact UTF-8 invoice bytes':'Source text byte digest does not match signed envelope'
    },
    {
      id:'payee',
      label:'Requested wallet',
      ok:payeeOk,
      tab:'invoice',
      reasonCode:payeeOk?undefined:(payeeReason??'PAYEE_CHANGED'),
      detail:payeeOk?'Matches buyer-approved '+short(item.approval.payoutWallet):'Signed payee diverges from approved wallet'
    },
    {
      id:'amount',
      label:'Signed amount & QOR',
      ok:amountOk,
      tab:'invoice',
      reasonCode:amountOk?undefined:(amountReason??'AMOUNT_MISMATCH'),
      detail:amountOk?money(item.approval.amount)+' test QOR matches approval':'Requested amount differs from approved milestone'
    },
    {
      id:'evidence',
      label:'7-line quote evidence',
      ok:evidenceOk,
      tab:'reader',
      reasonCode:evidenceOk?undefined:(evidenceReason??'MISSING_EVIDENCE'),
      detail:evidenceOk?evidenceCount+'/7 verbatim lines verified ('+item.extraction.mode+')':'Extracted quotes incomplete or mismatched'
    },
    {
      id:'binding',
      label:'Milestone & buyer bind',
      ok:!bindingReason,
      tab:'signed',
      reasonCode:bindingReason,
      detail:!bindingReason?item.approval.milestone+' bound to buyer & contract':'Milestone, supplier or buyer reference mismatch'
    },
    {
      id:'schedule',
      label:'Due window & expiry',
      ok:!scheduleReason,
      tab:'invoice',
      reasonCode:scheduleReason,
      detail:!scheduleReason?(item.status==='Scheduled'?'Payable from '+when(item.approval.payableAt)+' UTC':'Due date & envelope expiry valid'):'Due window or envelope expiry check failed'
    }
  ]
}

function HalftoneWave({seed}:{seed:number}){
  const cols=44, rows=9
  const dots:React.ReactNode[]=[]
  for(let x=0;x<cols;x++){
    const wave=Math.abs(Math.sin(x*0.32+seed*0.4)*0.65+Math.cos(x*0.18-seed*0.2)*0.35)
    const span=Math.max(1,Math.round(wave*4.4))
    const mid=Math.floor(rows/2)
    for(let y=0;y<rows;y++){
      const dist=Math.abs(y-mid)
      const inWave=dist<=span
      const r=inWave?Math.max(1.2,4.4-dist*0.72):1.15
      const opacity=inWave?Math.max(0.24,0.82-dist*0.14):0.14
      dots.push(
        <circle
          key={x+'-'+y}
          cx={x*20+10}
          cy={y*16+8}
          r={r}
          fill="#dce6ff"
          opacity={opacity}
        />
      )
    }
  }
  return (
    <svg
      className="halftone-wave"
      viewBox={`0 0 ${cols*20} ${rows*16}`}
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
    >
      {dots}
    </svg>
  )
}

function Badge({status}:{status:Status}){
  return <span className={'badge '+statusClass(status)}><b/>{status}</span>
}

function SectionName({icon,children}:{icon:IconName;children:React.ReactNode}){
  return <h2 className="section-title"><Icon name={icon} size={16}/>{children}</h2>
}

function Row({label,children}:{label:string;children:React.ReactNode}){
  return <div className="row"><dt>{label}</dt><dd>{children}</dd></div>
}

function Value({value,onCopied}:{value:string;onCopied?:(label:string)=>void}){
  const [state,setState]=useState('')
  return (
    <div className="value">
      <code>{value}</code>
      <button
        className="copy"
        type="button"
        aria-label="Copy value"
        onClick={async()=>{
          try{
            await navigator.clipboard.writeText(value)
            setState('Copied')
            onCopied?.('Copied '+short(value))
            setTimeout(()=>setState(''),2200)
          }catch{
            setState('Select text to copy')
          }
        }}
      >
        <Icon name="copy" size={13}/>
      </button>
      {state&&<small role="status">{state}</small>}
    </div>
  )
}

function AddressDiff({actual,other}:{actual:string;other:string}){
  return (
    <code className="diff">
      {Array.from(actual,(c,i)=>
        c.toLowerCase()!==other[i]?.toLowerCase()
          ?<mark key={i}>{c}</mark>
          :<React.Fragment key={i}>{c}</React.Fragment>
      )}
    </code>
  )
}

async function get<T,>(url:string,signal?:AbortSignal):Promise<T>{
  const r=await fetch(url,{signal,headers:{Accept:'application/json'}})
  if(!r.ok)throw Error('Unable to refresh')
  return r.json()
}

function Evidence({item,focusedField}:{item:Invoice;focusedField:string|null}){
  const entries=Object.entries(item.extraction.fields)
  const ranges=entries.flatMap(([key,f])=>{
    if(!f.quote)return []
    const start=item.raw.indexOf(f.quote)
    return start<0?[]:[[start,start+f.quote.length,key] as const]
  }).sort((a,b)=>a[0]-b[0]||b[1]-a[1])

  const result:React.ReactNode[]=[]
  let pos=0
  for(const [a,b,key] of ranges){
    if(a<pos)continue
    const slice=item.raw.slice(a,b)
    const isChanged=item.status==='Held'&&slice.includes(item.envelope.payoutWallet)
    const isFocused=focusedField===key
    result.push(
      item.raw.slice(pos,a),
      <mark key={a} className={[isChanged?'changed':'',isFocused?'focused':''].filter(Boolean).join(' ')}>
        {slice}
      </mark>
    )
    pos=b
  }
  result.push(item.raw.slice(pos))
  return <pre className="original">{result}</pre>
}

function Document({
  item,
  tab,
  onTabChange,
  onCopied
}:{
  item:Invoice
  tab:DocTab
  onTabChange:(t:DocTab)=>void
  onCopied:(msg:string)=>void
}){
  const [focusedField,setFocusedField]=useState<string|null>(null)

  return (
    <section className="document-panel">
      <div className="panel-head">
        <SectionName icon="doc">Invoice detail</SectionName>
        <div className="panel-head-meta">
          <span className="mono mini">{item.approval.milestone}</span>
          {item.duplicate&&<span className="mini-pill">Duplicate delivery</span>}
        </div>
      </div>

      <div className="tabs" aria-label="Invoice sections">
        {(['invoice','signed','reader'] as const).map((v,i)=>(
          <button
            key={v}
            type="button"
            aria-pressed={tab===v}
            onClick={()=>onTabChange(v)}
          >
            {['Document','Signed terms','AI extraction'][i]}
          </button>
        ))}
      </div>

      <div className="document-stage">
        {tab==='invoice'&&(
          <article className="paper tab-fade" key={item.id+'-invoice'}>
            <div className="letterhead">
              <span className="supplier-mark" aria-hidden="true"><i/><i/><i/></span>
              <div>
                <span>{item.approval.supplier}</span>
                <small className="letterhead-sub">Verified supplier record · {item.network==='diana'?'Diana EVM':'Local replay'}</small>
              </div>
            </div>
            <div className="paper-heading">
              <div>
                <p className="eyebrow">Subcontractor invoice</p>
                <h3>{displayId(item)}</h3>
              </div>
              <span className="sheet-number">01 / 01</span>
            </div>
            <div className="paper-rules">
              <span>Milestone reference</span>
              <b>{item.approval.milestone}</b>
            </div>
            <p className="eyebrow source-label">Original invoice text (UTF-8 exact)</p>
            <Evidence item={item} focusedField={focusedField}/>
            <div className="paper-total">
              <span>Requested total</span>
              <strong>{money(item.envelope.amount)} <small>test QOR</small></strong>
            </div>
          </article>
        )}

        {tab==='signed'&&(
          <article className="paper extra tab-fade" key={item.id+'-signed'}>
            <div className="paper-heading compact">
              <div>
                <p className="eyebrow">EIP-712 Invoice envelope</p>
                <h3>Signed terms</h3>
              </div>
              <span className="sheet-number">{item.approval.milestone}</span>
            </div>
            <dl>
              {Object.entries(item.envelope).map(([k,v])=>(
                <Row key={k} label={k}><Value value={String(v)} onCopied={onCopied}/></Row>
              ))}
            </dl>
            <p className="eyebrow source-label">Supplier signature</p>
            <Value value={item.signature} onCopied={onCopied}/>
          </article>
        )}

        {tab==='reader'&&(
          <article className="paper extra tab-fade" key={item.id+'-reader'}>
            <div className="paper-heading compact">
              <div>
                <p className="eyebrow">Structured quote extraction</p>
                <h3>AI extraction</h3>
              </div>
              <span className="sheet-number">{Object.keys(item.extraction.fields).length} / 7 fields</span>
            </div>
            <p className="reader-meta mono">
              {item.extraction.mode} · {item.extraction.model} · {item.extraction.promptVersion}
            </p>
            <dl>
              {Object.entries(item.extraction.fields).map(([k,v])=>(
                <div
                  className="row interactive-field"
                  key={k}
                  onMouseEnter={()=>setFocusedField(k)}
                  onMouseLeave={()=>setFocusedField(null)}
                  onClick={()=>{setFocusedField(k);onTabChange('invoice')}}
                  title="Click to inspect highlighted quote in Document view"
                >
                  <dt>{k}</dt>
                  <dd>
                    <b>{v.value}</b>
                    <q>{v.quote}</q>
                  </dd>
                </div>
              ))}
            </dl>
          </article>
        )}
      </div>

      <div className="document-foot">
        <Icon name="scan" size={15}/>
        <span>
          {tab==='invoice'
            ?'Highlighted text appears in the reader’s evidence.'
            :tab==='signed'
              ?'EIP-712 supplier invoice envelope bound to chain & contract.'
              :'Click any extracted field to jump to its verbatim line in Document.'}
        </span>
      </div>
    </section>
  )
}

function Decision({
  item,
  open,
  onFocusTab
}:{
  item:Invoice
  open:(panel:Panel)=>void
  onFocusTab:(tab:DocTab)=>void
}){
  const held=item.status==='Held'
  const mismatch=item.envelope.payoutWallet.toLowerCase()!==item.approval.payoutWallet.toLowerCase()
  const checks=useMemo(()=>buildChecks(item),[item])
  const passed=checks.filter(c=>c.ok).length

  const explanations:Record<Status,string>={
    Held:mismatch?'The requested wallet differs from the buyer’s approved wallet.':item.reasons.map(human).join(' · '),
    Settled:item.duplicate?'This delivery refers to the original settlement.':'The payment receipt matches the approved payee and amount.',
    Scheduled:'Payment can proceed when the approved milestone becomes due.',
    Ready:'The invoice matches the approval and is due for payment.',
    Submitted:'Awaiting confirmation. The worker will reconcile the receipt.',
    Failed:item.reasons.map(human).join(' · '),
    'Waiting for operator':item.reasons.map(human).join(' · ')||'The operator must restore payment authorization.'
  }

  return (
    <aside className="verification">
      <div className="panel-head">
        <SectionName icon="policy">Verification</SectionName>
        <span className="mono mini">{passed}/{checks.length} checks</span>
      </div>

      <div className={'decision '+statusClass(item.status)}>
        <div className="decision-top">
          <Icon name={held?'alert':item.status==='Settled'?'filecheck':'clock'} size={19}/>
          <span className="eyebrow">Payment decision</span>
          <span className="decision-score mono">{passed}/{checks.length}</span>
        </div>
        <h3>{item.status==='Held'?'Payment held':item.status==='Settled'?'Payment settled':item.status}</h3>
        <p>{explanations[item.status]}</p>
        {held?(
          <button className="cta" type="button" onClick={()=>open('review')}>
            Why held? <Icon name="arrow" size={14}/>
          </button>
        ):item.proof?(
          <button className="cta" type="button" onClick={()=>open('proof')}>
            View proof <Icon name="arrow" size={14}/>
          </button>
        ):null}
      </div>

      <div className="terms">
        <h3>Approved terms</h3>
        <dl>
          <Row label="Milestone"><code>{item.approval.milestone}</code></Row>
          <Row label="Amount"><code>{money(item.approval.amount)} test QOR</code></Row>
          <Row label="Payable from">{when(item.approval.payableAt)} UTC</Row>
          <Row label="Payee wallet"><code title={item.approval.payoutWallet}>{short(item.approval.payoutWallet)}</code></Row>
        </dl>
      </div>

      <div className="terms checks">
        <div className="checks-head">
          <h3>Verification checks</h3>
          <span className="mono mini">{Math.round((passed/checks.length)*100)}%</span>
        </div>
        <div className="checks-bar" aria-hidden="true">
          <span style={{width:(passed/checks.length)*100+'%'}} className={passed===checks.length?'bar-ok':'bar-warn'}/>
        </div>
        {checks.map(c=>(
          <button
            key={c.id}
            type="button"
            className="check-btn"
            title={c.detail}
            onClick={()=>onFocusTab(c.tab)}
          >
            <span className={c.ok?'ok':'bad'}>
              <Icon name={c.ok?'check':'alert'} size={12}/>
            </span>
            <span className="check-copy">
              <strong>{c.label}</strong>
              <small>{c.detail}</small>
            </span>
            <span className="check-result">{c.ok?'Match':'Review'}</span>
          </button>
        ))}

        {item.reasons.length>0&&(
          <div className="reason-chips" aria-label="Blocked reason codes">
            {item.reasons.map(r=><code key={r} className="reason-chip">{r}</code>)}
          </div>
        )}
      </div>
    </aside>
  )
}

function ScoreRing({passed,total}:{passed:number;total:number}){
  const r=19, c=2*Math.PI*r
  const pct=total?passed/total:0
  return (
    <svg className="score-ring" width="48" height="48" viewBox="0 0 48 48" aria-hidden="true">
      <circle cx="24" cy="24" r={r} className="ring-track"/>
      <circle
        cx="24"
        cy="24"
        r={r}
        className="ring-fill"
        strokeDasharray={c}
        strokeDashoffset={c*(1-pct)}
      />
      <text x="24" y="27" textAnchor="middle" className="ring-text">{passed}/{total}</text>
    </svg>
  )
}

function App(){
  const [items,setItems]=useState<Invoice[]>([])
  const [policy,setPolicy]=useState<Policy|null>(null)
  const [stale,setStale]=useState(false)
  const [selected,select]=useState('')
  const [mobile,setMobile]=useState(false)
  const [query,setQuery]=useState('')
  const [filter,setFilter]=useState('All statuses')
  const [sortOrder,setSortOrder]=useState<SortOrder>('queue')
  const [docTab,setDocTab]=useState<DocTab>('invoice')
  const [panel,setPanel]=useState<Panel>(null)
  const [wallet,setWallet]=useState('')
  const [connecting,setConnecting]=useState(false)
  const [loaded,setLoaded]=useState(false)
  const [syncing,setSyncing]=useState(false)
  const [lastSyncAt,setLastSyncAt]=useState<number|null>(null)
  const [nowTick,setNowTick]=useState(()=>Date.now())
  const [refresh,setRefresh]=useState(0)
  const [toast,setToast]=useState('')

  const dialog=useRef<HTMLDialogElement>(null)
  const back=useRef<HTMLButtonElement>(null)
  const deskRef=useRef<HTMLDivElement>(null)
  const searchRef=useRef<HTMLInputElement>(null)
  const toastTimer=useRef<number|undefined>(undefined)

  const notify=(msg:string)=>{
    setToast(msg)
    if(toastTimer.current)window.clearTimeout(toastTimer.current)
    toastTimer.current=window.setTimeout(()=>setToast(''),2600)
  }

  useEffect(()=>{
    const id=window.setInterval(()=>setNowTick(Date.now()),1000)
    return ()=>window.clearInterval(id)
  },[])

  useEffect(()=>{
    const ctrl=new AbortController()
    let busy=false
    async function sync(){
      if(busy)return
      busy=true
      setSyncing(true)
      try{
        const [list,p]=await Promise.all([
          get<Invoice[]>('/api/invoices',ctrl.signal),
          get<Policy>('/api/policy',ctrl.signal)
        ])
        if(!ctrl.signal.aborted){
          setItems(list)
          setPolicy(p)
          setStale(Boolean(p.stale))
          setLoaded(true)
          setLastSyncAt(Date.now())
        }
      }catch{
        if(!ctrl.signal.aborted)setStale(true)
      }finally{
        busy=false
        if(!ctrl.signal.aborted)setSyncing(false)
      }
    }
    void sync()
    const timer=setInterval(sync,12000)
    return ()=>{ctrl.abort();clearInterval(timer)}
  },[refresh])

  useEffect(()=>{
    const d=dialog.current
    if(panel&&!d?.open)d?.showModal()
    else if(!panel&&d?.open)d.close()
  },[panel])

  const newestItem=items.length?items[items.length-1]:undefined
  const newestChecks=useMemo(()=>newestItem?buildChecks(newestItem):[],[newestItem])
  const newestPassed=newestChecks.filter(c=>c.ok).length

  const settledCount=useMemo(()=>items.filter(i=>i.status==='Settled').length,[items])
  const heldCount=useMemo(()=>items.filter(i=>i.status==='Held').length,[items])
  const uniqueSettledQor=useMemo(()=>sumUniqueSettled(items),[items])
  const settledWithProof=useMemo(()=>items.find(i=>i.status==='Settled'&&i.proof),[items])
  const heldInvoice=useMemo(()=>items.find(i=>i.status==='Held'),[items])

  const orderedItems=useMemo(
    ()=>sortOrder==='newest'?[...items].reverse():items,
    [items,sortOrder]
  )

  const matches=useMemo(
    ()=>orderedItems.filter(x=>
      (filter==='All statuses'||filter===x.status)&&
      [x.approval.supplier,x.approval.milestone,displayId(x),x.status,x.reasons.join(' ')].join(' ').toLowerCase().includes(query.toLowerCase())
    ),
    [orderedItems,filter,query]
  )

  const item=matches.find(x=>x.id===selected)??matches[0]
  const statuses=useMemo(()=>['All statuses',...new Set(items.map(i=>i.status))],[items])

  const jumpToInvoice=(target?:Invoice)=>{
    if(!target)return
    setFilter('All statuses')
    setQuery('')
    select(target.id)
    setMobile(true)
    setPanel(null)
    requestAnimationFrame(()=>{
      deskRef.current?.scrollIntoView({behavior:'smooth',block:'start'})
    })
  }

  useEffect(()=>{
    function onKey(e:KeyboardEvent){
      const tag=(e.target as HTMLElement|null)?.tagName
      if(tag==='INPUT'||tag==='TEXTAREA'||tag==='SELECT'||panel)return
      if(e.key==='/'){
        e.preventDefault()
        searchRef.current?.focus()
      }else if(e.key==='?'){
        e.preventDefault()
        setPanel('guide')
      }else if(e.key.toLowerCase()==='r'&&!e.metaKey&&!e.ctrlKey){
        e.preventDefault()
        setRefresh(v=>v+1)
        notify('Refreshing verifications…')
      }else if(e.key==='1'){
        setDocTab('invoice')
      }else if(e.key==='2'){
        setDocTab('signed')
      }else if(e.key==='3'){
        setDocTab('reader')
      }else if((e.key==='ArrowDown'||e.key==='ArrowUp')&&matches.length>1){
        e.preventDefault()
        const idx=matches.findIndex(x=>x.id===item?.id)
        const nextIdx=e.key==='ArrowDown'
          ?(idx+1)%matches.length
          :(idx-1+matches.length)%matches.length
        select(matches[nextIdx].id)
      }
    }
    window.addEventListener('keydown',onKey)
    return ()=>window.removeEventListener('keydown',onKey)
  },[matches,item,panel])

  async function connect(){
    setConnecting(true)
    try{
      const account=await connectOwner()
      setWallet('Connected on Diana · '+account.address)
      notify('QoreX wallet connected')
    }catch(error){
      setWallet(error instanceof Error?error.message:'Wallet unavailable. Reconnect QoreX.')
    }finally{
      setConnecting(false)
    }
  }

  const stackItems=[
    'EIP-712 TypedData',
    'Keccak-256 Digest',
    '7-Line Verbatim Reader',
    'Payee Diff Guard',
    'MilestonePaymentAccount.sol',
    'SQLite WAL Store',
    'QoreChain SDK 0.14',
    policy?.network==='diana'?'Diana EVM 9800':'Local Anvil 31337',
    policy?.height?'Block #'+policy.height:'Live Sync'
  ]

  const isOperator=location.pathname==='/operator'
  const syncLabel=stale?'reconnecting…':syncing?'syncing…':loaded?'live':'loading…'

  return (
    <div className="shell">
      <button
        type="button"
        className="top-banner"
        onClick={()=>setPanel('policy')}
      >
        <span>
          PayeeProof · running on {policy?.network==='diana'?'Diana EVM (9800)':'Local Anvil (31337)'}
          {policy?.height?` · block #${policy.height}`:''} ›
        </span>
      </button>

      <div className="frame-top">
        <header className="top">
          <div className="top-left">
            <a className="brand" href="/judge"><Mark/><span>PayeeProof</span></a>
            <button
              type="button"
              className="mode-pill"
              onClick={()=>setPanel('policy')}
              title="Inspect live network & agent spending policy"
            >
              <span className={'dot '+(stale?'warn':syncing?'pulse':'ok')}/>
              <span>{policy?.network==='diana'?'Diana testnet · live':'Local replay · read-only'}</span>
            </button>
          </div>

          <nav className="top-nav" aria-label="Workspace">
            <button
              type="button"
              aria-current={!panel&&!isOperator?'page':undefined}
              onClick={()=>{
                setPanel(null)
                setMobile(false)
                deskRef.current?.scrollIntoView({behavior:'smooth',block:'start'})
              }}
            >
              Invoice desk
            </button>
            <button
              type="button"
              onClick={()=>jumpToInvoice(newestItem)}
              disabled={!newestItem}
            >
              Newest check
            </button>
            <button
              type="button"
              aria-current={panel==='policy'?'page':undefined}
              onClick={()=>setPanel('policy')}
            >
              Agent policy
            </button>
            <a
              className="nav-link"
              href={isOperator?'/judge':'/operator'}
              aria-current={isOperator?'page':undefined}
            >
              {isOperator?'Judge view':'Operator'}
            </a>
            <button
              type="button"
              aria-current={panel==='wallet'?'page':undefined}
              onClick={()=>setPanel('wallet')}
            >
              Wallet
            </button>
          </nav>

          <button
            type="button"
            className="telemetry"
            onClick={()=>{setRefresh(v=>v+1);notify('Synced latest verifications')}}
            title="Click to force a live sync now"
          >
            <span className={'telemetry-dot '+(stale?'bad':syncing?'busy':'live')}/>
            <span className="telemetry-state">{syncLabel}</span>
            <span className="telemetry-sep">·</span>
            <span>{policy?.network??'local'}</span>
            {policy?.height&&<>
              <span className="telemetry-sep">·</span>
              <span>blk #{policy.height}</span>
            </>}
            <span className="telemetry-sep">·</span>
            <span className="telemetry-clock">{clockText(nowTick)}</span>
            <Icon name="refresh" size={12} className={syncing?'spin':''}/>
          </button>
        </header>
      </div>

      <section className="hero-editorial">
        <div className="hero-editorial-inner">
          <p className="hero-kicker mono">
            PAYEEPROOF · {policy?.network==='diana'?'DIANA TESTNET':'LOCAL REPLAY'}
            {lastSyncAt?' · VERIFIED '+clockText(lastSyncAt):''}
          </p>
          <h1>
            Every invoice,<br/>
            <em>verified</em> before release.
          </h1>
          <p className="hero-editorial-sub">
            {loaded
              ?(newestItem
                  ?`A deterministic payment agent that checks EIP-712 signatures, UTF-8 byte digests, and approved payees. Tracking ${items.length} invoice verification${items.length===1?'':'s'} — newest check is ${newestItem.approval.milestone} (${newestItem.status}).`
                  :'Connected to verification store; awaiting signed invoice submissions.')
              :'Connecting to verification store and loading approved policy bounds…'}
          </p>

          <div className="hero-actions">
            <button
              type="button"
              className="btn-gold"
              onClick={()=>{
                deskRef.current?.scrollIntoView({behavior:'smooth',block:'start'})
              }}
            >
              Open the invoice desk
            </button>
            <button
              type="button"
              className="btn-outline"
              onClick={()=>jumpToInvoice(newestItem)}
              disabled={!newestItem}
            >
              ▶ Inspect newest {newestItem?`(${newestItem.approval.milestone})`:''}
            </button>
            <button
              type="button"
              className="btn-text"
              onClick={()=>setPanel('policy')}
            >
              Agent policy
            </button>
          </div>
        </div>
      </section>

      <div className="ribbon" aria-label="Verified architecture and active chain">
        <span className="ribbon-label">Built on</span>
        <div className="ribbon-viewport">
          <div className="ribbon-track">
            {[...stackItems,...stackItems].map((label,idx)=>(
              <span key={idx} className="ribbon-item">{label}</span>
            ))}
          </div>
        </div>
      </div>

      <section className="hero-telemetry">
        <HalftoneWave seed={items.length+(policy?.height?Number(policy.height)||1:1)}/>
        <div className="hero-telemetry-inner">
          <div className="hero-metrics">
            <div className="metric">
              <strong>{loaded?settledCount:'—'}</strong>
              <span>invoices settled</span>
            </div>
            <div className="metric">
              <strong>{loaded?heldCount:'—'}</strong>
              <span>payouts held</span>
            </div>
            <div className="metric">
              <strong>{loaded&&policy?.remainingBudget!=null?money(policy.remainingBudget)+' QOR':'—'}</strong>
              <span>remaining agent budget</span>
            </div>
          </div>

          <div className="hero-cards">
            <div className="glass-card glass-grant">
              <span className="glass-eyebrow">Agent grant &amp; ledger</span>
              <strong className="glass-big">
                {policy?.height?'#'+policy.height:(policy?.network==='diana'?'Live':'—')}
              </strong>
              <p className="glass-caption">
                {policy?.contract
                  ?`${short(policy.contract)} · ${money(uniqueSettledQor)} QOR released`
                  :'Awaiting contract policy state'}
              </p>
              <div className="glass-actions">
                <button type="button" className="glass-link" onClick={()=>setPanel('policy')}>
                  Inspect policy <Icon name="arrow" size={13}/>
                </button>
              </div>
            </div>

            <div className="glass-card glass-spotlight">
              <div className="spotlight-main">
                <div className="spotlight-copy">
                  <span className="glass-eyebrow">
                    Newest verification {newestItem?`· ${newestItem.approval.milestone}`:''}
                  </span>
                  <div className="spotlight-title">
                    <strong>
                      {newestItem
                        ?`${displayId(newestItem)} — ${newestItem.approval.supplier}`
                        :'Waiting for verification stream'}
                    </strong>
                    {newestItem&&<Badge status={newestItem.status}/>}
                  </div>
                  <p className="glass-caption">
                    {newestItem
                      ?(newestItem.reasons.length
                          ?`Blocked on ${newestItem.reasons.map(human).join(', ')}`
                          :newestItem.status==='Scheduled'
                            ?`All ${newestPassed} checks verified · Payable from ${when(newestItem.approval.payableAt)} UTC`
                            :`All ${newestPassed} checks verified · ${money(newestItem.envelope.amount)} test QOR`)
                      :'Syncing live verification stream…'}
                  </p>
                </div>

                {newestItem&&(
                  <div className="spotlight-score" title={`${newestPassed} of ${newestChecks.length} checks passed`}>
                    <ScoreRing passed={newestPassed} total={newestChecks.length}/>
                    <span className="mono">checks</span>
                  </div>
                )}
              </div>

              <div className="spotlight-foot">
                <div className="quick-jumps">
                  {newestItem&&(
                    <button type="button" className="chip-btn" onClick={()=>jumpToInvoice(newestItem)}>
                      Inspect newest ({newestItem.approval.milestone})
                    </button>
                  )}
                  {settledWithProof&&(
                    <button type="button" className="chip-btn" onClick={()=>jumpToInvoice(settledWithProof)}>
                      Latest settled ({settledWithProof.approval.milestone})
                    </button>
                  )}
                  {heldInvoice&&(
                    <button type="button" className="chip-btn warn" onClick={()=>jumpToInvoice(heldInvoice)}>
                      Held exception ({heldInvoice.approval.milestone})
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <main className={mobile?'detail-open':''}>
        {isOperator&&<OwnerDesk onSubmitted={()=>setRefresh(v=>v+1)}/>}

        {stale&&(
          <div className="notice" role="status">
            <span>Connection stale{policy?.height?' · Last known block '+policy.height:''}.</span>
            <button type="button" onClick={()=>setRefresh(v=>v+1)}>Retry connection</button>
          </div>
        )}

        <button
          className="back"
          type="button"
          ref={back}
          onClick={()=>{
            setMobile(false)
            requestAnimationFrame(()=>document.getElementById('item-'+item?.id)?.focus())
          }}
        >
          <Icon name="back" size={16}/>Invoice queue
        </button>

        <div className="desk" id="desk" ref={deskRef}>
          <section className="queue">
            <div className="panel-head">
              <SectionName icon="layers">Invoice queue</SectionName>
              <div className="queue-controls">
                <button
                  type="button"
                  className={'sort-btn '+(sortOrder==='newest'?'active':'')}
                  onClick={()=>setSortOrder(s=>s==='queue'?'newest':'queue')}
                  title="Toggle queue order or newest verification first"
                >
                  <Icon name="sort" size={13}/>
                  <span>{sortOrder==='newest'?'Newest':'Order'}</span>
                </button>
                <span className="count" title="Visible / total verifications">
                  {matches.length===items.length?items.length:`${matches.length}/${items.length}`}
                </span>
              </div>
            </div>

            <div className="tools">
              <label className="search">
                <Icon name="search" size={14}/>
                <input
                  ref={searchRef}
                  type="search"
                  value={query}
                  placeholder="Search invoices (/)"
                  aria-label="Search invoices"
                  onChange={e=>setQuery(e.target.value)}
                />
                {query&&(
                  <button
                    type="button"
                    className="clear-search"
                    aria-label="Clear search"
                    onClick={()=>setQuery('')}
                  >
                    <Icon name="close" size={12}/>
                  </button>
                )}
              </label>
              <select aria-label="Filter by status" value={filter} onChange={e=>setFilter(e.target.value)}>
                {statuses.map(s=><option key={s}>{s}</option>)}
              </select>
            </div>

            {statuses.length>2&&(
              <div className="filter-pills" role="group" aria-label="Quick status filters">
                {statuses.map(s=>(
                  <button
                    key={s}
                    type="button"
                    className={'filter-pill '+(filter===s?'active':'')}
                    onClick={()=>setFilter(s)}
                  >
                    {s==='All statuses'?'All':s}
                  </button>
                ))}
              </div>
            )}

            <div className="items">
              {matches.map(i=>{
                const c=buildChecks(i)
                const okCount=c.filter(x=>x.ok).length
                const isNewest=newestItem?.id===i.id
                return (
                  <button
                    key={i.id}
                    type="button"
                    id={'item-'+i.id}
                    className={'invoice-item '+(item?.id===i.id?'active':'')}
                    aria-pressed={item?.id===i.id}
                    onClick={()=>{
                      select(i.id)
                      setMobile(true)
                      requestAnimationFrame(()=>{
                        if(matchMedia('(max-width: 760px)').matches)back.current?.focus()
                      })
                    }}
                  >
                    <span className="item-meta">
                      <span className="item-tags">
                        <code>{i.approval.milestone}</code>
                        {isNewest&&<span className="newest-tag mono">Newest</span>}
                      </span>
                      <Badge status={i.status}/>
                    </span>
                    <strong>{i.approval.supplier}</strong>
                    <span className="item-id">{displayId(i)}{i.duplicate?' · Duplicate delivery':''}</span>
                    <span className="item-bottom">
                      <code>{money(i.envelope.amount)} <small>test QOR</small></code>
                      <span className="item-score mono">{okCount}/{c.length}</span>
                      <Icon name="arrow" size={14}/>
                    </span>
                  </button>
                )
              })}
            </div>

            {!matches.length&&(
              <p className="empty">
                {loaded?'No matching invoices.':stale?'Invoice service unavailable.':'Loading invoices…'}
              </p>
            )}
          </section>

          {item?(
            <>
              <Document
                key={item.id}
                item={item}
                tab={docTab}
                onTabChange={setDocTab}
                onCopied={notify}
              />
              <Decision
                item={item}
                open={setPanel}
                onFocusTab={t=>setDocTab(t)}
              />
            </>
          ):(
            <section className="document-panel empty-stage">
              <div className="empty-card">
                <Icon name="doc" size={26}/>
                <h3>{loaded?'No invoice matches the current filter':'Syncing verification queue…'}</h3>
                {loaded&&filter!=='All statuses'&&(
                  <button type="button" className="cta dark" onClick={()=>{setFilter('All statuses');setQuery('')}}>
                    Reset filters
                  </button>
                )}
              </div>
            </section>
          )}
        </div>

        <footer>
          <span><Mark/>PayeeProof</span>
          <span>Buyer verifies completed work and supplier identity before approval · Press <kbd>?</kbd> for verification guide.</span>
        </footer>
      </main>

      <button
        type="button"
        className="help-fab"
        aria-label="Open verification guide and keyboard shortcuts"
        title="Verification guide (?)"
        onClick={()=>setPanel('guide')}
      >
        ?
      </button>

      {toast&&<div className="toast" role="status" aria-live="polite">{toast}</div>}

      <dialog
        ref={dialog}
        onCancel={()=>setPanel(null)}
        onClose={()=>setPanel(null)}
        onClick={e=>{if(e.target===e.currentTarget)setPanel(null)}}
      >
        <div className="modal">
          <button className="dismiss" type="button" aria-label="Close dialog" onClick={()=>setPanel(null)}>
            <Icon name="close" size={15}/>
          </button>

          {panel==='review'&&item&&(
            <>
              <p className="eyebrow">Exception review · {item.approval.milestone}</p>
              <h2>Why held?</h2>
              <p>
                {item.envelope.payoutWallet.toLowerCase()!==item.approval.payoutWallet.toLowerCase()
                  ?'The signed invoice requests a different payout wallet.'
                  :'The invoice did not pass the payment checks.'}
              </p>
              <p className="fieldlabel">Requested wallet</p>
              <AddressDiff actual={item.envelope.payoutWallet} other={item.approval.payoutWallet}/>
              <p className="fieldlabel">Buyer-approved wallet</p>
              <AddressDiff actual={item.approval.payoutWallet} other={item.envelope.payoutWallet}/>
              <p className="fieldlabel">Source evidence</p>
              <blockquote>
                {item.raw.split(/\r?\n/).filter(line=>line.toLowerCase().includes(item.envelope.payoutWallet.toLowerCase())).join('\n')||'No matching wallet line.'}
              </blockquote>
              <ul>{item.reasons.map(r=><li key={r}>{human(r)}</li>)}</ul>
              <p>Independently verify a replacement wallet before canceling this milestone and approving a new one.</p>
            </>
          )}

          {panel==='proof'&&item?.proof&&(
            <>
              <p className="eyebrow">{item.network==='local'?'Local chain receipt':'Diana payment receipt'}</p>
              <h2>Settlement proof</h2>
              <p>Confirmed transfer for {item.approval.milestone}{item.duplicate?' · Original delivery receipt':''}.</p>
              <dl>
                <Row label="Payment hash"><Value value={item.proof.paymentHash} onCopied={notify}/></Row>
                <Row label="Block"><code>{item.proof.block}</code></Row>
                {item.proof.blockHash&&<Row label="Block hash"><Value value={item.proof.blockHash} onCopied={notify}/></Row>}
                <Row label="Payee"><Value value={item.proof.payee} onCopied={notify}/></Row>
                <Row label="Amount">{money(item.proof.amount)} test QOR</Row>
                <Row label="Grant"><code>{item.proof.grantId}</code></Row>
                <Row label="Remaining budget">{money(item.proof.remainingBudget)} test QOR</Row>
                {item.proof.invoiceDigest&&<Row label="Invoice digest"><Value value={item.proof.invoiceDigest} onCopied={notify}/></Row>}
                <Row label="Native authorization">
                  {item.proof.authorizationHash
                    ?<Value value={item.proof.authorizationHash} onCopied={notify}/>
                    :item.network==='local'?'Local chain has no native window':'No verified hash recorded'}
                </Row>
              </dl>

              {(item.proof.contractBalanceBefore!=null||item.proof.supplierBalanceBefore!=null)&&(
                <>
                  <h3>Verified balance deltas</h3>
                  <dl>
                    {item.proof.budgetBefore!=null&&(
                      <Row label="Grant budget">
                        <code>{money(item.proof.budgetBefore)} → {money(item.proof.remainingBudget)} QOR</code>
                      </Row>
                    )}
                    {item.proof.contractBalanceBefore!=null&&item.proof.contractBalanceAfter!=null&&(
                      <Row label="Contract balance">
                        <code>{money(item.proof.contractBalanceBefore)} → {money(item.proof.contractBalanceAfter)} QOR</code>
                      </Row>
                    )}
                    {item.proof.supplierBalanceBefore!=null&&item.proof.supplierBalanceAfter!=null&&(
                      <Row label="Supplier balance">
                        <code>{money(item.proof.supplierBalanceBefore)} → {money(item.proof.supplierBalanceAfter)} QOR</code>
                      </Row>
                    )}
                  </dl>
                </>
              )}
            </>
          )}

          {panel==='policy'&&(
            <>
              <p className="eyebrow">Spending controls</p>
              <h2>Agent policy</h2>
              <p>{policy?.network==='diana'?'Diana testnet':'Local replay'} · Buyer-authorized payment account</p>
              <dl>
                <Row label="Contract">{policy?.contract?<Value value={policy.contract} onCopied={notify}/>:'Unavailable'}</Row>
                <Row label="Settlement agent">{policy?.agent?<Value value={policy.agent} onCopied={notify}/>:'Unavailable'}</Row>
                <Row label="Remaining contract budget">
                  {policy?.remainingBudget!=null?money(policy.remainingBudget)+' test QOR':'Unavailable'}
                </Row>
                {policy?.height&&<Row label="Last observed height"><code>{policy.height}</code></Row>}
                {policy?.observedAt&&<Row label="Observed at"><code>{policy.observedAt}</code></Row>}
              </dl>
              <h3>Hybrid authorization window</h3>
              {policy?.window?(
                <dl>
                  <Row label="Allowed target">{policy.window.allowedTarget}</Row>
                  <Row label="Remaining slots">{policy.window.remainingSlots}</Row>
                  <Row label="Expiry block">{policy.window.expiresAt}</Row>
                  <Row label="Authorization hash">
                    {policy.authorizationHash&&<Value value={policy.authorizationHash} onCopied={notify}/>}
                  </Row>
                </dl>
              ):(
                <p>
                  {policy?.network==='local'
                    ?'This local chain has no Diana authorization window.'
                    :policy?.windowError
                      ?`Window unavailable (${human(policy.windowError)}). The operator must open a scoped window before settlement.`
                      :'Awaiting verified Diana window data. The operator must open a scoped window before settlement.'}
                </p>
              )}
            </>
          )}

          {panel==='wallet'&&(
            <>
              <p className="eyebrow">Operator wallet</p>
              <h2>Connect QoreX</h2>
              <p>Use the buyer’s Diana testnet wallet. Invoice review is available without connecting.</p>
              {wallet&&<p role="status" className="notice">{wallet}</p>}
              <button className="cta dark" type="button" disabled={connecting} onClick={connect}>
                {connecting?'Connecting…':'Connect wallet'}<Icon name="wallet" size={16}/>
              </button>
            </>
          )}

          {panel==='guide'&&(
            <>
              <p className="eyebrow">PayeeProof boundary</p>
              <h2>Verification guide</h2>
              <p>
                Every invoice is checked deterministically against exact UTF-8 bytes, EIP-712 supplier signatures, and buyer-approved milestone terms before settlement can proceed.
              </p>
              <h3>7 live verification gates</h3>
              <ul>
                <li><strong>Supplier signature:</strong> EIP-712 recovery matches approved signer.</li>
                <li><strong>Source byte digest:</strong> Keccak-256 matches exact UTF-8 invoice bytes.</li>
                <li><strong>Requested wallet:</strong> Single payee line matches buyer-approved payout address.</li>
                <li><strong>Signed amount &amp; QOR:</strong> Base-unit total matches milestone approval.</li>
                <li><strong>7-line quote evidence:</strong> All 7 labelled fields verified verbatim.</li>
                <li><strong>Milestone &amp; buyer bind:</strong> Contract owner &amp; hashed IDs match.</li>
                <li><strong>Due window &amp; expiry:</strong> Milestone payable timestamp &amp; signature expiry valid.</li>
              </ul>
              <h3>Keyboard shortcuts</h3>
              <dl>
                <Row label="Focus search"><kbd>/</kbd></Row>
                <Row label="Next / previous invoice"><kbd>↑</kbd> <kbd>↓</kbd></Row>
                <Row label="Switch detail tab"><kbd>1</kbd> <kbd>2</kbd> <kbd>3</kbd></Row>
                <Row label="Force live sync"><kbd>R</kbd></Row>
                <Row label="Close modal"><kbd>Esc</kbd></Row>
              </dl>
            </>
          )}
        </div>
      </dialog>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<App/>)
