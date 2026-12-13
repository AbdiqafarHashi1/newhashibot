import {useCallback, useEffect, useRef, useState} from 'react';
import {Link} from 'react-router-dom';
import {useAuth} from '../../contexts/AuthContext';
import {supabase} from '../../lib/supabase';
import {businessDate, businessMoney, customerWorkspaceUrl} from '../../lib/phase4Business';
import {manualPaymentColumns, manualPaymentError, manualPaymentLabel, type ManualPaymentRecord} from '../../lib/manualMpesa';
import {AssistedPaymentIntake} from './AssistedPaymentIntake';

const field='mt-1 block w-full min-w-0 rounded-lg border border-zinc-700 bg-zinc-950 p-2 text-sm';
const localDate=(value:string)=>{const date=new Date(value);return new Date(date.getTime()-date.getTimezoneOffset()*60_000).toISOString().slice(0,16);};

function ReviewForm({record,onReviewed}:{record:ManualPaymentRecord;onReviewed:(state:string)=>Promise<void>}){
  const [reference,setReference]=useState(''),[amount,setAmount]=useState(''),[paidAt,setPaidAt]=useState(()=>localDate(record.claimed_paid_at)),[note,setNote]=useState(''),[confirmed,setConfirmed]=useState(false);
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const locked=useRef(false),active=useRef(true);
  useEffect(()=>{active.current=true;return()=>{active.current=false;};},[]);
  const validNote=note.trim().length>=10&&note.trim().length<=500;
  const validAmount=Number.isSafeInteger(Number(amount)*100)&&Number(amount)*100===Number(record.amount_minor);
  async function review(decision:'APPROVE'|'REJECT'){
    if(locked.current)return;locked.current=true;setBusy(true);setError('');
    try{
      const {data,error}=await supabase.rpc('review_manual_mpesa_payment',{
        p_request_id:record.id,p_decision:decision,p_receipt_reference:decision==='APPROVE'?reference.trim().toUpperCase():null,
        p_amount_minor:decision==='APPROVE'?Math.round(Number(amount)*100):null,p_paid_at:decision==='APPROVE'?new Date(paidAt).toISOString():null,
        p_note:note.trim(),p_recipient_confirmed:decision==='APPROVE'&&confirmed,
      });
      if(error||data?.state!==(decision==='APPROVE'?'APPROVED':'REJECTED'))throw error??Error('Review result was not confirmed');
      await onReviewed(data.state);
    }catch(cause){if(active.current)setError(manualPaymentError(cause,'Review could not be confirmed. Refresh the saved receipt state before retrying.'));}
    finally{locked.current=false;if(active.current)setBusy(false);}
  }
  return <section aria-label="Verify selected manual payment" className="space-y-4 rounded-xl border border-blue-800/60 p-4">
    <h3 className="font-semibold">Verify {record.public_reference}</h3>
    <p className="text-sm leading-6 text-zinc-300">Match this transfer in the recipient's M-Pesa statement. The customer's receipt is a claim awaiting review. Approval records a real paid subscription; it is separate from a courtesy access grant.</p>
    <dl className="grid gap-3 text-xs sm:grid-cols-2">
      <div><dt className="text-zinc-500">Recipient</dt><dd className="mt-1 font-mono text-sm">{record.recipient_phone}</dd></div>
      <div><dt className="text-zinc-500">Expected amount / term</dt><dd className="mt-1">{businessMoney(record.amount_minor,record.currency)} · {record.term_days} days</dd></div>
      <div><dt className="text-zinc-500">Customer's receipt reference</dt><dd className="mt-1 font-mono">{record.receipt_reference}</dd></div>
      <div><dt className="text-zinc-500">Claimed sender</dt><dd className="mt-1 break-words">{record.payer_name} · {record.payer_phone}</dd></div>
      <div className="sm:col-span-2"><dt className="text-zinc-500">Claimed payment time</dt><dd className="mt-1">{businessDate(record.claimed_paid_at)} EAT</dd></div>
    </dl>
    {record.customer_note&&<p className="break-words rounded-lg bg-zinc-950 p-3 text-sm text-zinc-400">Customer note: {record.customer_note}</p>}
    {record.submission_channel==='OWNER_WHATSAPP'&&<p className="text-sm text-zinc-400">Entered by the owner from WhatsApp. Telegram contact: {record.telegram_contact||'not supplied'} (support information only; secure bot linking is still required).</p>}
    <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
      <label className="text-sm">Reference from recipient statement<input aria-label="Verified receipt reference" value={reference} onChange={event=>setReference(event.target.value.toUpperCase())} autoComplete="off" maxLength={20} className={field}/></label>
      <label className="text-sm">Amount received, KES<input aria-label="Verified amount received KES" type="number" min="1" step="1" value={amount} onChange={event=>setAmount(event.target.value)} className={field}/></label>
      <label className="text-sm">Receipt date and time<input aria-label="Verified receipt date" type="datetime-local" value={paidAt} onChange={event=>setPaidAt(event.target.value)} className={field}/><span className="text-xs text-zinc-500">Your device's local time zone.</span></label>
      <label className="text-sm sm:col-span-2">Review reason<textarea aria-label="Manual payment review reason" minLength={10} maxLength={500} rows={2} value={note} onChange={event=>setNote(event.target.value)} className={field}/></label>
      <label className="flex items-start gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={confirmed} onChange={event=>setConfirmed(event.target.checked)} className="mt-1"/><span>I matched the received funds, sender, reference and amount in the statement for {record.recipient_phone}.</span></label>
    </fieldset>
    <div className="flex flex-wrap gap-3"><button type="button" disabled={busy||!validNote||!confirmed||!validAmount||reference.trim().toUpperCase()!==record.receipt_reference||!Number.isFinite(Date.parse(paidAt))} onClick={()=>void review('APPROVE')} className="rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold disabled:opacity-40">{busy?'Saving review…':'Approve verified payment'}</button><button type="button" disabled={busy||!validNote} onClick={()=>void review('REJECT')} className="rounded-lg border border-amber-800 px-4 py-2.5 text-sm disabled:opacity-40">Decline receipt with reason</button></div>
    {error&&<p role="alert" className="text-sm text-amber-200">{error}</p>}
  </section>;
}

export function ManualPaymentReview({customerId}:{customerId?:string}){
  const {user,isAdmin}=useAuth();
  const [filter,setFilter]=useState<'PENDING'|'APPROVED'|'REJECTED'|'ALL'>('PENDING'),[page,setPage]=useState(0),[selectedId,setSelectedId]=useState('');
  const scope=`${user?.id??''}:${customerId??''}:${filter}:${page}`;
  const currentScope=useRef(scope);currentScope.current=scope;
  const [snapshot,setSnapshot]=useState<{scope:string;rows:ManualPaymentRecord[];more:boolean}|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const [settings,setSettings]=useState<{enabled:boolean;recipient_phone:string}|null>(null),[settingsError,setSettingsError]=useState(''),[changing,setChanging]=useState(false);
  const request=useRef<AbortController|null>(null);
  const rows=snapshot?.scope===scope?snapshot.rows:[];
  const selected=rows.find(row=>row.id===selectedId&&row.status==='PENDING');
  const load=useCallback(async()=>{
    if(currentScope.current!==scope)return false;
    request.current?.abort();const controller=new AbortController();request.current=controller;
    setSnapshot(null);setError('');setBusy(true);
    try{
      if(!user||!isAdmin)throw Error('ADMIN_REQUIRED');
      let query=supabase.from('commerce_manual_payments').select(manualPaymentColumns).order('submitted_at',{ascending:filter==='PENDING'}).range(page*25,page*25+25);
      if(customerId)query=query.eq('customer_id',customerId);
      if(filter!=='ALL')query=query.eq('status',filter);
      const {data,error}=await query.abortSignal(controller.signal);
      if(controller.signal.aborted||currentScope.current!==scope)return false;
      if(error||!Array.isArray(data))throw error??Error('Missing receipt records');
      setSnapshot({scope,rows:data.slice(0,25) as ManualPaymentRecord[],more:data.length>25});return true;
    }catch(cause){if(!controller.signal.aborted&&currentScope.current===scope)setError(manualPaymentError(cause,'Manual receipts could not be loaded. Refresh before reviewing a payment.'));return false;}
    finally{if(!controller.signal.aborted&&currentScope.current===scope)setBusy(false);}
  },[scope,user,isAdmin,customerId,filter,page]);
  const loadSettings=useCallback(async()=>{
    const {data,error}=await supabase.from('commerce_manual_payment_settings').select('enabled,recipient_phone').eq('id',true).single();
    if(error||!data){setSettings(null);setSettingsError('Manual collection settings could not be verified.');return false;}
    setSettings(data);setSettingsError('');return true;
  },[]);
  useEffect(()=>{setSelectedId('');setNotice('');if(user&&isAdmin){void load();void loadSettings();}return()=>request.current?.abort();},[load,loadSettings,user,isAdmin]);
  async function reviewed(state:string){
    if(currentScope.current!==scope)return;
    setSelectedId('');
    const loaded=await load();
    if(currentScope.current!==scope)return;
    setNotice(loaded?state==='APPROVED'?'Verified payment recorded. Canonical subscription and access were updated; delivery follows the customer’s Telegram link.':'Receipt declined and review reason saved. No paid access was granted.':'The review was recorded, but refreshed receipt history is unavailable. Refresh before another review.');
  }
  async function toggleCollection(){
    if(!settings||changing)return;setChanging(true);setSettingsError('');
    try{const {data,error}=await supabase.rpc('set_manual_mpesa_enabled',{p_enabled:!settings.enabled});if(error||typeof data?.enabled!=='boolean')throw error??Error('Settings not confirmed');await loadSettings();}
    catch(cause){setSettingsError(manualPaymentError(cause,'Collection setting was not confirmed. Refresh the page before changing it again.'));}
    finally{setChanging(false);}
  }
  return <section aria-label="Manual payment verification" className="space-y-4 rounded-2xl border border-blue-900/60 bg-zinc-900/30 p-4 sm:p-5">
    <div className="flex flex-wrap justify-between gap-3"><div><h2 className="text-lg font-bold">Manual M-Pesa verification</h2><p className="mt-1 max-w-3xl text-sm text-zinc-400">Check recipient statements, then approve or decline submitted receipts. Approved payments use the same subscription and entitlement records as checkout payments.</p></div><button disabled={busy||!user||!isAdmin} onClick={()=>void load()} className="self-start rounded-lg border border-zinc-700 px-3 py-2 text-sm disabled:opacity-40">Refresh manual receipts</button></div>
    {!user||!isAdmin?<p className="text-sm text-amber-200">Sign in with an administrator account to view and verify payments. Opening the workspace does not grant payment authority.</p>:<>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-800 p-3 text-sm"><p>{settings?`${settings.recipient_phone} · ${settings.enabled?'Manual collection enabled':'Manual collection paused'}`:'Manual collection state unavailable'}<span className="mt-1 block text-xs text-zinc-500">This control applies to all customers. Pending receipts can still be reviewed while collection is paused.</span></p><button disabled={!settings||changing} onClick={()=>void toggleCollection()} className="rounded-lg border border-zinc-700 px-3 py-2 disabled:opacity-40">{changing?'Updating…':settings?.enabled?'Pause manual collection':'Enable manual collection'}</button></div>
      {settingsError&&<p role="alert" className="text-sm text-amber-200">{settingsError}</p>}
      <AssistedPaymentIntake key={`${user.id}:${customerId??''}`} customerId={customerId} onRecorded={async()=>{setFilter('PENDING');setPage(0);if(filter==='PENDING'&&page===0)await load();}}/>
      <label className="block text-sm">Review status<select aria-label="Manual receipt review status" value={filter} onChange={event=>{setFilter(event.target.value as typeof filter);setPage(0);}} className="ml-3 rounded-lg border border-zinc-700 bg-zinc-950 p-2">{['PENDING','APPROVED','REJECTED','ALL'].map(value=><option key={value}>{value}</option>)}</select></label>
      {busy&&<p role="status" className="text-sm text-zinc-400">Loading manual receipts…</p>}{error&&<p role="alert" className="text-sm text-amber-200">{error}</p>}{notice&&<p role="status" className="text-sm text-blue-200">{notice}</p>}
      <div className="grid gap-3 md:grid-cols-2">{rows.map(row=><article key={row.id} className={`min-w-0 rounded-xl border p-3 ${selectedId===row.id?'border-blue-500':'border-zinc-800'}`}><div className="flex flex-wrap justify-between gap-2"><h3 className="break-all text-sm font-semibold">{row.public_reference}</h3><span className="text-xs text-zinc-400">{manualPaymentLabel(row.status)}</span></div><p className="mt-2 text-xs text-zinc-400">{row.product_code.replaceAll('_',' ')} · {businessMoney(row.amount_minor,row.currency)} · {row.term_days} days<br/>Submitted {businessDate(row.submitted_at)} EAT</p><p className="mt-2 break-all text-xs text-zinc-500">Customer {row.customer_id}{row.execution_account_id&&` · Account ${row.execution_account_id}`}</p><div className="mt-3 flex flex-wrap gap-4 text-sm text-blue-300">{row.status==='PENDING'&&<button onClick={()=>setSelectedId(row.id)}>Review receipt</button>}<Link to={customerWorkspaceUrl('/admin/customers',row.customer_id)}>Customer access</Link></div>{row.review_note&&<p className="mt-2 break-words text-xs text-zinc-400">Review: {row.review_note}</p>}</article>)}</div>
      {!busy&&!error&&snapshot?.scope===scope&&!rows.length&&<p className="text-sm text-zinc-400">No receipts in this review scope.</p>}
      <nav aria-label="Manual receipt pages" className="flex items-center gap-4 text-sm"><button disabled={busy||page===0} onClick={()=>setPage(value=>value-1)} className="disabled:opacity-40">Previous</button><span>Page {page+1}</span><button disabled={busy||snapshot?.scope!==scope||!snapshot.more} onClick={()=>setPage(value=>value+1)} className="disabled:opacity-40">Next</button></nav>
      {selected&&!busy&&!error&&<ReviewForm key={selected.id} record={selected} onReviewed={reviewed}/>}
    </>}
  </section>;
}
