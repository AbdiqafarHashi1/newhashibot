import {useEffect, useRef, useState, type FormEvent} from 'react';
import {supabase} from '../../lib/supabase';
import {businessMoney} from '../../lib/phase4Business';
import {MANUAL_MPESA_PHONE, manualPaymentError, type ManualPaymentPrice} from '../../lib/manualMpesa';

type CustomerLookup = {state: 'MISSING' | 'UNCONFIRMED' | 'CONFIRMED'; customer_id?: string; email?: string; full_name?: string; accounts?: {id: string; label: string; provider: string}[]; prices?: ManualPaymentPrice[]};
const field = 'mt-1 block w-full min-w-0 rounded-lg border border-zinc-700 bg-zinc-950 p-2 text-sm';
const nowLocal = () => {const now = new Date(); return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0,16);};

export function AssistedPaymentIntake({customerId, onRecorded}: {customerId?: string; onRecorded: () => Promise<void>}) {
  const [email,setEmail] = useState(''), [name,setName] = useState(''), [lookup,setLookup] = useState<CustomerLookup|null>(null);
  const [priceId,setPriceId] = useState(''), [account,setAccount] = useState(''), [reference,setReference] = useState(''), [phone,setPhone] = useState(''), [paidAt,setPaidAt] = useState(nowLocal), [contact,setContact] = useState(''), [note,setNote] = useState('');
  const [busy,setBusy] = useState(false), [error,setError] = useState(''), [notice,setNotice] = useState('');
  const active = useRef(true), locked = useRef(false);
  useEffect(() => {active.current=true; return () => {active.current=false;};}, []);
  const price = lookup?.prices?.find(row=>row.id===priceId);
  async function findCustomer() {
    const {data,error} = await supabase.rpc('admin_manual_customer',{p_email:email.trim()});
    if(error || !data || !['MISSING','UNCONFIRMED','CONFIRMED'].includes(data.state)) throw error ?? Error('Lookup unavailable');
    if(customerId && data.customer_id !== customerId) throw Error('CUSTOMER_IDENTITY_CHANGED');
    if(active.current) {setLookup(data);setPriceId(data.prices?.find((p:ManualPaymentPrice)=>p.product_code==='VIP_SIGNALS'&&p.fixed_period_days===30)?.id??data.prices?.[0]?.id??'');setAccount('');if(!name&&data.full_name)setName(data.full_name);}
    return data as CustomerLookup;
  }
  async function run(action: () => Promise<void>) {
    if(locked.current)return;locked.current=true;setBusy(true);setError('');setNotice('');
    try {await action();} catch(cause) {if(active.current)setError(manualPaymentError(cause,'This action could not be confirmed. Refresh the customer and receipt status before retrying.'));}
    finally {locked.current=false;if(active.current)setBusy(false);}
  }
  async function invite() {
    const {data,error}=await supabase.functions.invoke('admin-customer-invite',{body:{email:email.trim(),full_name:name.trim()}});
    if(error||!data||!['INVITED','ALREADY_REGISTERED','AWAITING_CONFIRMATION','INVITATION_PENDING'].includes(data.state)) throw Error('Invitation could not be confirmed');
    if(!active.current)return;
    const messages:Record<string,string>={INVITED:'Invitation sent. The customer must open their email and choose their own password. No paid access was granted.',ALREADY_REGISTERED:'This customer already has an account. They can sign in or use password recovery.',AWAITING_CONFIRMATION:'An account already exists but its email is not confirmed. Ask the customer to open their signup/invitation email; this action does not resend or confirm it.',INVITATION_PENDING:'A recent invitation attempt is pending. Ask the customer to check their inbox before attempting another invitation.'};
    setNotice(messages[data.state]);await findCustomer();
  }
  async function record(event:FormEvent) {
    event.preventDefault();
    await run(async()=>{
      if(!lookup?.customer_id||!price)throw Error('CUSTOMER_ACCOUNT_NOT_FOUND');
      const {data,error}=await supabase.rpc('record_assisted_manual_payment',{
        p_email:email.trim(),p_customer_id:lookup.customer_id,p_price_id:price.id,p_receipt_reference:reference.trim().toUpperCase(),
        p_payer_name:name.trim(),p_payer_phone:phone,p_paid_at:new Date(paidAt).toISOString(),p_note:note.trim(),p_telegram_contact:contact.trim(),
        p_execution_account_id:price.product_code==='FOUNDING_AUTO_EXECUTION'?account:null,
      });
      if(error||!data?.public_reference||!['PENDING','APPROVED'].includes(data.state))throw error??Error('Receipt not confirmed');
      if(!active.current)return;
      setNotice(data.state==='APPROVED'?`${data.public_reference} was already approved. No duplicate payment was created.`:`${data.public_reference} saved as pending evidence. Review the recipient statement in the queue below before approving access.`);
      setReference('');await onRecorded();
    });
  }
  return <details className="rounded-xl border border-zinc-700 p-4">
    <summary className="cursor-pointer font-semibold">Record WhatsApp payment / invite customer</summary>
    <div className="mt-4 space-y-4">
      <p className="text-sm leading-6 text-zinc-400">Use the details received at {MANUAL_MPESA_PHONE}. Look up the customer's email, invite them if needed, then record the transaction as pending evidence. The customer sets their own password; paid access requires confirmed email and separate statement approval.</p>
      <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm">Customer signup email<input aria-label="Assisted customer email" type="email" maxLength={254} value={email} onChange={e=>{setEmail(e.target.value);setLookup(null);setError('');setNotice('');}} className={field}/></label>
        <label className="text-sm">Customer / sender name<input aria-label="Assisted customer name" minLength={2} maxLength={100} value={name} onChange={e=>setName(e.target.value)} className={field}/></label>
      </fieldset>
      <button type="button" disabled={busy||!email.trim()} onClick={()=>void run(async()=>{await findCustomer();})} className="rounded-lg border border-zinc-600 px-3 py-2 text-sm disabled:opacity-40">{busy?'Working…':'Look up customer'}</button>
      {lookup?.state==='MISSING'&&<div className="space-y-3 rounded-lg bg-zinc-950 p-3 text-sm"><p>No account matches this email. Send a secure invitation to let the customer confirm their email and create their own password.</p><button type="button" disabled={busy||name.trim().length<2||Boolean(customerId)} onClick={()=>void run(invite)} className="rounded-lg bg-blue-600 px-3 py-2 font-semibold disabled:opacity-40">Create / invite customer</button></div>}
      {lookup?.customer_id&&<form onSubmit={event=>void record(event)} className="space-y-4">
        <p role="status" className="rounded-lg border border-zinc-700 p-3 text-sm">{lookup.email} · {lookup.state==='CONFIRMED'?'Email confirmed':'Email confirmation pending — approval will stay blocked until confirmed'}. <span className="block break-all text-xs text-zinc-500">Customer {lookup.customer_id}</span></p>
        <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm">Selected plan<select aria-label="Assisted payment plan" required value={priceId} onChange={e=>{setPriceId(e.target.value);setAccount('');}} className={field}><option value="">Select an approved plan</option>{lookup.prices?.map(p=><option key={p.id} value={p.id}>{p.product_code==='VIP_SIGNALS'?'VIP Signals':'Execution'} · {businessMoney(p.amount_minor,'KES')} · {p.fixed_period_days} days</option>)}</select></label>
          {price?.product_code==='FOUNDING_AUTO_EXECUTION'&&<label className="text-sm">Customer's execution account<select aria-label="Assisted execution account" required value={account} onChange={e=>setAccount(e.target.value)} className={field}><option value="">Select the owned account</option>{lookup.accounts?.map(a=><option key={a.id} value={a.id}>{a.label} · {a.provider}</option>)}</select></label>}
          <label className="text-sm">M-Pesa confirmation code<input aria-label="Assisted receipt reference" required minLength={8} maxLength={20} pattern="[A-Za-z0-9]{8,20}" value={reference} onChange={e=>setReference(e.target.value.toUpperCase())} className={field}/></label>
          <label className="text-sm">Sender M-Pesa phone<input aria-label="Assisted payer phone" required value={phone} onChange={e=>setPhone(e.target.value)} className={field}/></label>
          <label className="text-sm">Claimed payment date and time<input required type="datetime-local" value={paidAt} onChange={e=>setPaidAt(e.target.value)} className={field}/><span className="text-xs text-zinc-500">Device local time.</span></label>
          <label className="text-sm">Telegram username or contact (support only)<input aria-label="Assisted Telegram contact" maxLength={160} value={contact} onChange={e=>setContact(e.target.value)} className={field}/></label>
          <label className="text-sm sm:col-span-2">WhatsApp intake note<textarea maxLength={500} rows={2} value={note} onChange={e=>setNote(e.target.value)} className={field}/></label>
        </fieldset>
        <p className="text-xs leading-5 text-zinc-400">A username, screenshot or WhatsApp message is not payment proof or Telegram identity proof. The customer must use their secure bot link to enter the correct VIP rooms. Recording this receipt does not start execution.</p>
        <button disabled={busy||!price||name.trim().length<2||price.product_code==='FOUNDING_AUTO_EXECUTION'&&!account} className="rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold disabled:opacity-40">Record pending payment</button>
      </form>}
      {notice&&<p role="status" className="text-sm text-blue-200">{notice}</p>}{error&&<p role="alert" className="text-sm text-amber-200">{error}</p>}
    </div>
  </details>;
}
