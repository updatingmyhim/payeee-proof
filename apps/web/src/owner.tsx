import React,{useState,type FormEvent} from 'react'
import {getAddress, isAddress, isHex, keccak256, parseEther, toBytes} from 'viem'
import diana from '../../../deployments/diana.json'
import {connectOwner,ownerAction,type OwnerAction} from '../wallet'
import {Icon} from './icon'

const labels={
  id:'Milestone reference',
  supplierSigner:'Supplier signing address',
  payoutWallet:'Independently verified payout address',
  amount:'Amount (test QOR)',
  payableAt:'Payable from (UTC)',
  agent:'Agent address',
  cap:'Per-payment cap (test QOR)',
  budget:'Total budget (test QOR)',
  expiresAt:'Expires at (UTC)'
}

const fields={
  deposit:['amount'],
  approve:['id','supplierSigner','payoutWallet','amount','payableAt'],
  grant:['agent','cap','budget','expiresAt'],
  cancel:['id'],
  revoke:['agent']
} as const

export function OwnerDesk({onSubmitted}:{onSubmitted?:()=>void}={}){
  const [kind,setKind]=useState<keyof typeof fields>('deposit')
  const [message,setMessage]=useState('')
  const [busy,setBusy]=useState(false)
  const [intake,setIntake]=useState('')
  const [token,setToken]=useState('')
  const [intakeMsg,setIntakeMsg]=useState('')
  const [submitting,setSubmitting]=useState(false)

  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault()
    const form=new FormData(e.currentTarget),value=(k:string)=>String(form.get(k)??'').trim()
    const amount=(k:string)=>{
      const v=value(k)
      if(!/^(?:0|[1-9]\d*)(?:\.\d{1,18})?$/.test(v)||parseEther(v)<=0n)throw Error('Enter a positive amount with up to 18 decimals.')
      return parseEther(v)
    }
    const id=()=>keccak256(toBytes(value('id')))
    const time=(k:string)=>BigInt(Math.floor(Date.parse(value(k)+'Z')/1000))
    setBusy(true)
    try{
      const {address,owner,runtimeCodeHash}=diana as {address:string|null;owner:string|null;runtimeCodeHash:string|null}
      if(!address||!owner||!runtimeCodeHash||!isAddress(address)||!isAddress(owner)||!isHex(runtimeCodeHash))
        throw Error('Deploy and verify the Diana payment account before owner setup.')
      await connectOwner()
      let action:OwnerAction
      switch(kind){
        case 'deposit':action={kind,amount:amount('amount')};break
        case 'cancel':action={kind,id:id()};break
        case 'revoke':action={kind,agent:getAddress(value('agent'))};break
        case 'approve':action={kind,id:id(),payoutWallet:getAddress(value('payoutWallet')),supplierSigner:getAddress(value('supplierSigner')),amount:amount('amount'),payableAt:time('payableAt')};break
        case 'grant':action={kind,agent:getAddress(value('agent')),cap:amount('cap'),budget:amount('budget'),expiresAt:time('expiresAt')};break
      }
      const hash=await ownerAction({address,owner,runtimeCodeHash},action)
      setMessage('Submitted to Diana. Await confirmation for '+hash)
      onSubmitted?.()
    }catch(err){
      setMessage(err instanceof Error?err.message:'Owner action unavailable.')
    }finally{
      setBusy(false)
    }
  }

  async function submitInvoice(e:FormEvent){
    e.preventDefault()
    setSubmitting(true)
    try{
      const body=JSON.stringify(JSON.parse(intake))
      const r=await fetch('/api/invoices',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body})
      const data=await r.json()
      if(!r.ok)throw Error(data.error??'Intake unavailable')
      setIntakeMsg('Received invoice · '+data.status+' · '+data.id)
      setIntake('')
      onSubmitted?.()
    }catch(err){
      setIntakeMsg(err instanceof Error?err.message:'Invalid invoice submission')
    }finally{
      setSubmitting(false)
    }
  }

  return (
    <details className="owner" open>
      <summary>
        <span><Icon name="terminal" size={16}/> Operator controls</span>
        <span className="mono mini">Diana owner setup &amp; live invoice intake</span>
      </summary>
      <div className="owner-grid">
        <section className="owner-card">
          <h2>Owner setup</h2>
          <form onSubmit={submit}>
            <label>
              Action
              <select value={kind} onChange={e=>{setKind(e.target.value as keyof typeof fields);setMessage('')}}>
                {Object.keys(fields).map(k=><option value={k} key={k}>{k}</option>)}
              </select>
            </label>
            {fields[kind].map(k=>(
              <label key={k}>
                {labels[k]}
                <input required name={k} type={k==='expiresAt'||k==='payableAt'?'datetime-local':'text'} autoComplete="off"/>
              </label>
            ))}
            {kind==='approve'&&(
              <label className="owner-check">
                <input type="checkbox" required/>
                <span>I verified completed work, signer and payout wallet independently.</span>
              </label>
            )}
            <button className="cta dark" disabled={busy}>{busy?'Waiting for wallet…':'Review in QoreX'}</button>
          </form>
          {message&&<p role="status" className="owner-status">{message}</p>}
        </section>

        <section className="owner-card">
          <h2>Signed invoice intake</h2>
          <form onSubmit={submitInvoice}>
            <label>
              Operator token
              <input type="password" required autoComplete="off" value={token} onChange={e=>setToken(e.target.value)}/>
            </label>
            <label>
              Signed invoice JSON
              <textarea required rows={5} value={intake} onChange={e=>setIntake(e.target.value)}/>
            </label>
            <button disabled={submitting} className="cta dark">{submitting?'Verifying…':'Verify and schedule invoice'}</button>
          </form>
          {intakeMsg&&<p role="status" className="owner-status">{intakeMsg}</p>}
        </section>
      </div>
    </details>
  )
}
