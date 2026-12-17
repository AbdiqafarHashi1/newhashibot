import {useEffect, useRef, useState, type FormEvent} from 'react';
import {Link,useLocation,useSearchParams} from 'react-router-dom';
import {Check, Copy, Phone, RefreshCw} from 'lucide-react';
import {useAuth} from '../../contexts/AuthContext';
import {supabase} from '../../lib/supabase';
import {businessDate, businessMoney} from '../../lib/phase4Business';
import {authPath,purchaseDestination,purchaseIntentFromPath} from '../../lib/authJourney';
import {savePurchaseIntent} from '../../lib/purchaseIntent';
import {loadManualPaymentOptions, manualPaymentColumns, manualPaymentError, manualPaymentLabel, manualMpesaWhatsAppUrl, MANUAL_MPESA_PHONE, submitManualPayment,
  type ManualPaymentOptions, type ManualPaymentProduct, type ManualPaymentRecord} from '../../lib/manualMpesa';

const inputStyle = 'mt-1 block w-full min-w-0 rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2.5 text-sm text-white';
const dateTimeNow = () => {const now = new Date();return new Date(now.getTime() - now.getTimezoneOffset()*60_000).toISOString().slice(0,16);};

export function ManualPaymentHistory({refreshKey = 0, executionAccountId}: {refreshKey?: number; executionAccountId?: string}) {
  const {user} = useAuth();
  const scope = `${user?.id ?? ''}:${executionAccountId ?? ''}`;
  const [snapshot, setSnapshot] = useState<{scope: string; rows: ManualPaymentRecord[]} | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController(); setSnapshot(null); setError('');
    if (!user?.id) {setBusy(false); return () => controller.abort();}
    setBusy(true);
    let query = supabase.from('commerce_manual_payments').select(manualPaymentColumns).eq('customer_id',user.id).order('submitted_at',{ascending:false}).limit(20);
    if(executionAccountId) query = query.eq('execution_account_id',executionAccountId);
    void query.abortSignal(controller.signal).then(({data,error}) => {
      if(controller.signal.aborted) return;
      if(error || !Array.isArray(data)) setError('Your manual payment history could not be loaded. Refresh before submitting a receipt again.');
      else setSnapshot({scope,rows:data as ManualPaymentRecord[]});
      setBusy(false);
    });
    const onFocus = () => setRefresh(value => value+1);
    window.addEventListener('focus',onFocus);
    return () => {controller.abort();window.removeEventListener('focus',onFocus);};
  },[user?.id,executionAccountId,scope,refresh,refreshKey]);
  if(!user) return null;
  const rows = snapshot?.scope === scope ? snapshot.rows : null;
  return <section aria-label="Your manual payment receipts" className="mt-6 space-y-3 border-t border-zinc-800 pt-5">
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold text-white">Your receipt status</h3><button type="button" disabled={busy} onClick={()=>setRefresh(value=>value+1)} className="inline-flex items-center gap-2 rounded-lg border border-zinc-700 px-3 py-2 text-xs disabled:opacity-50"><RefreshCw size={13}/>Refresh receipts</button></div>
    {busy && <p role="status" className="text-sm text-zinc-400">Loading saved receipts…</p>}
    {error && <p role="alert" className="text-sm text-amber-200">{error}</p>}
    {rows?.length === 0 && <p className="text-sm text-zinc-400">No manual receipt submissions recorded for this account.</p>}
    {rows?.map(row=><article key={row.id} className="min-w-0 rounded-xl border border-zinc-800 p-3 text-sm">
      <div className="flex flex-wrap justify-between gap-2"><strong className="break-all">{row.public_reference}</strong><span className={row.status==='APPROVED'?'text-emerald-300':'text-amber-200'}>{manualPaymentLabel(row.status)}</span></div>
      <p className="mt-1 text-xs text-zinc-400">{row.product_code==='VIP_SIGNALS'?'VIP Signals':'Account execution'} · {businessMoney(row.amount_minor,row.currency)} · {row.term_days} days<br/>Receipt {row.receipt_reference} · Submitted {businessDate(row.submitted_at)} EAT</p>
      <p className="mt-2 text-xs text-zinc-300">{row.status==='PENDING'?'A submitted receipt does not activate access. Wait for the owner to match the transfer in the recipient statement.':row.status==='APPROVED'?'This payment was approved by an administrator. Your current subscription and expiry are shown in Billing.':'The transfer could not be approved. Check the review note before paying or submitting another receipt.'}</p>
      {row.review_note && <p className="mt-2 break-words text-xs text-zinc-400">Review: {row.review_note}</p>}
    </article>)}
    <Link className="inline-block text-sm text-blue-300" to="/app/billing">Open subscription &amp; billing →</Link>
  </section>;
}

export function ManualMpesaCheckout({productCode='VIP_SIGNALS',executionAccountId}: {productCode?: ManualPaymentProduct; executionAccountId?: string}) {
  const {session,user,profile} = useAuth();
  const location=useLocation(),[params]=useSearchParams();
  const requestedTerm=productCode==='VIP_SIGNALS'&&params.get('term')==='7'?7:30;
  const scope = `${user?.id ?? ''}:${productCode}:${executionAccountId ?? ''}`;
  const currentScope = useRef(scope); currentScope.current = scope;
  const [observation,setOptions] = useState<{scope:string;data:ManualPaymentOptions}|null>(null);
  const options = observation?.scope===scope ? observation.data : null;
  const [priceId,setPriceId] = useState(''),[loading,setLoading] = useState(true),[loadError,setLoadError] = useState(''),[refresh,setRefresh] = useState(0);
  const [reference,setReference] = useState(''),[name,setName] = useState(''),[phone,setPhone] = useState(''),[paidAt,setPaidAt] = useState(dateTimeNow),[note,setNote] = useState('');
  const [signupEmail,setSignupEmail] = useState(''),[telegramContact,setTelegramContact] = useState(''),[savedReference,setSavedReference] = useState('');
  const [busy,setBusy] = useState(false),[message,setMessage] = useState(''),[error,setError] = useState(''),[copied,setCopied] = useState(false),[historyRefresh,setHistoryRefresh] = useState(0);
  const inFlight = useRef(false);
  useEffect(()=>{setReference('');setName(profile?.full_name??'');setPhone('');setPaidAt(dateTimeNow());setNote('');setMessage('');setError('');setBusy(false);setSignupEmail(user?.email??'');setTelegramContact('');setSavedReference('');inFlight.current=false;},[scope,profile?.full_name,user?.email]);
  useEffect(()=>{
    const controller=new AbortController();setOptions(null);setLoading(true);setLoadError('');
    if(productCode==='FOUNDING_AUTO_EXECUTION'&&!executionAccountId){setLoadError('Connect and select your trading account before checking its payment options.');setLoading(false);return()=>controller.abort();}
    void loadManualPaymentOptions(executionAccountId,controller.signal).then(data=>{
      if(controller.signal.aborted)return;setOptions({scope,data});
      const prices=data.prices.filter(price=>price.product_code===productCode);
      setPriceId(prices.find(price=>price.fixed_period_days===requestedTerm)?.id??prices[0]?.id??'');
    }).catch(cause=>{if(!controller.signal.aborted)setLoadError(manualPaymentError(cause));}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    return()=>controller.abort();
  },[scope,productCode,executionAccountId,refresh,requestedTerm]);
  const prices=options?.prices.filter(price=>price.product_code===productCode)??[];
  const price=prices.find(row=>row.id===priceId);
  async function submit(event:FormEvent){
    event.preventDefault();if(inFlight.current)return;setError('');setMessage('');
    if(!session?.user.id){setError('Sign in before submitting a payment receipt.');return;}
    if(!price||!options?.enabled){setError('Refresh the current payment instructions before continuing.');return;}
    const stamp=Date.parse(paidAt);if(!Number.isFinite(stamp)){setError('Enter the payment date and time from your receipt.');return;}
    const selectedScope=scope;inFlight.current=true;setBusy(true);
    try{
      const result=await submitManualPayment({priceId:price.id,reference,payerName:name,payerPhone:phone,paidAt:new Date(stamp).toISOString(),note,executionAccountId});
      if(currentScope.current!==selectedScope)return;
      setMessage(`${result.public_reference} · ${result.state==='APPROVED'?'This receipt was already approved. Check Billing for current access.':'Receipt saved. Awaiting owner verification; no access has been granted from this submission.'}`);
      setSavedReference(result.public_reference);setNote('');setHistoryRefresh(value=>value+1);
    }catch(cause){if(currentScope.current===selectedScope)setError(manualPaymentError(cause,'Your receipt could not be confirmed. Refresh your receipt history before submitting it again.'));}
    finally{if(currentScope.current===selectedScope){inFlight.current=false;setBusy(false);}}
  }
  async function copyNumber(){try{await navigator.clipboard.writeText(options!.recipient_phone);setCopied(true);}catch{setCopied(false);setMessage(`M-Pesa recipient: ${options!.recipient_phone}. Copy this number from the instructions.`);}}
  const intent={product:productCode,executionAccountId,provider:'MPESA' as const,termDays:price?.fixed_period_days===7?7 as const:30 as const,mode:purchaseIntentFromPath(location.pathname+location.search)?.mode};
  const authReturn=authPath('login',purchaseDestination(intent).replace('#checkout','#manual-mpesa'));
  return <section aria-label="Manual M-Pesa payment" className="rounded-2xl border border-blue-500/30 bg-zinc-900/40 p-5 sm:p-7">
    <div className="flex items-center gap-3"><Phone className="text-blue-400" size={22}/><div><h2 className="text-xl font-bold text-white">Pay by M-Pesa · owner verification</h2><p className="mt-1 text-sm text-zinc-400">A real transfer is checked by the owner before paid access is issued.</p></div></div>
    {loading && <p role="status" className="mt-4 text-sm text-zinc-400">Checking current recipient and prices…</p>}
    {loadError && <div className="mt-4 rounded-xl border border-amber-800/50 p-4"><p role="alert" className="text-sm text-amber-200">{loadError}</p><button type="button" onClick={()=>setRefresh(value=>value+1)} className="mt-3 text-sm text-blue-300">Retry payment options</button></div>}
    {options&&!options.enabled&&<p role="status" className="mt-4 text-sm text-amber-200">Manual collection is paused. Existing receipts remain available below. Do not send another transfer.</p>}
    {options?.enabled&&!prices.length&&<p className="mt-4 text-sm text-zinc-400">No approved KES price is available for this product and account. Do not send money for an unlisted price.</p>}
    {options?.enabled&&price&&<>
      <div className="mt-5 grid gap-4 sm:grid-cols-2"><div className="rounded-xl border border-zinc-700 bg-zinc-950 p-4"><p className="text-xs text-zinc-400">M-Pesa · Send Money recipient</p><div className="mt-2 flex flex-wrap items-center gap-3"><strong className="font-mono text-2xl text-white">{options.recipient_phone}</strong><button type="button" onClick={()=>void copyNumber()} className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 px-2.5 py-2 text-xs">{copied?<Check size={14}/>:<Copy size={14}/>} {copied?'Copied':'Copy number'}</button></div><p className="mt-2 text-xs leading-5 text-zinc-400">Confirm the recipient in the M-Pesa prompt before sending. Enter your PIN only on your phone.</p></div>
      <label className="rounded-xl border border-zinc-700 bg-zinc-950 p-4 text-sm text-zinc-300">Choose your term<select aria-label="Manual payment term" disabled={busy} value={priceId} onChange={event=>setPriceId(event.target.value)} className={inputStyle}>{prices.map(row=><option key={row.id} value={row.id}>{businessMoney(row.amount_minor,'KES')} · {row.fixed_period_days} days</option>)}</select><span className="mt-2 block text-xs text-zinc-400">{productCode==='VIP_SIGNALS'?'One VIP subscription covers both Crypto and Forex & Gold channels.':'Payment covers this connected execution account only and does not start trading.'} Time starts after approval and preserves an existing verified term.</span></label></div>
      {!session?<div className="mt-5 rounded-xl border border-zinc-700 p-4"><p className="text-sm text-zinc-300">You can pay the listed amount and send the details on WhatsApp for assisted signup, or create your account and submit the receipt here. Paid access begins after your email is confirmed and the owner verifies the transfer.</p><Link to={authReturn} onClick={()=>savePurchaseIntent(intent)} className="mt-3 inline-flex rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white">Sign in or create an account</Link><Link to="/free" className="ml-4 inline-block py-2 text-sm text-zinc-300">Continue with Free</Link></div>:
      <form onSubmit={event=>void submit(event)} className="mt-5 space-y-4">
        <p className="text-sm leading-6 text-zinc-300">Send <strong>{businessMoney(price.amount_minor,'KES')}</strong> for <strong>{price.fixed_period_days} days</strong>, then enter the transaction details below. A receipt submission stays pending until the owner confirms the amount, reference, sender and recipient statement.</p>
        <fieldset disabled={busy} className="grid gap-4 sm:grid-cols-2"><label className="text-sm">M-Pesa transaction reference<input aria-label="M-Pesa transaction reference" required minLength={8} maxLength={20} pattern="[A-Za-z0-9]{8,20}" autoComplete="off" value={reference} onChange={event=>setReference(event.target.value.toUpperCase())} placeholder="e.g. UK12345678" className={inputStyle}/></label>
        <label className="text-sm">Sender name on receipt<input required minLength={2} maxLength={100} autoComplete="name" value={name} onChange={event=>setName(event.target.value)} className={inputStyle}/></label>
        <label className="text-sm">Sender M-Pesa number<input required inputMode="tel" autoComplete="tel" value={phone} onChange={event=>setPhone(event.target.value)} placeholder="07XX XXX XXX" className={inputStyle}/></label>
        <label className="text-sm">Payment date and time<input required type="datetime-local" value={paidAt} onChange={event=>setPaidAt(event.target.value)} className={inputStyle}/><span className="text-xs text-zinc-500">Use the receipt time in your device's local time zone.</span></label>
        <label className="text-sm sm:col-span-2">Note for the owner (optional)<textarea maxLength={500} rows={2} value={note} onChange={event=>setNote(event.target.value)} className={inputStyle}/></label></fieldset>
        <button disabled={busy} className="rounded-xl bg-blue-600 px-5 py-3 text-sm font-bold text-white disabled:opacity-50">{busy?'Saving receipt…':'Submit receipt for verification'}</button>
      </form>}
    </>}
    <section aria-label="WhatsApp payment assistance" className="mt-5 space-y-4 rounded-xl border border-emerald-800/60 p-4">
      <div><h3 className="font-semibold text-white">Send payment details on WhatsApp</h3><p className="mt-1 text-sm leading-6 text-zinc-400">After paying, send your confirmation code, selected plan, signup email (or your name if you need signup help), and Telegram username or contact to <strong className="font-mono text-zinc-200">WhatsApp {MANUAL_MPESA_PHONE}</strong>. The owner verifies the received funds and helps you onboard.</p></div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm">WhatsApp confirmation code<input maxLength={20} autoComplete="off" value={reference} onChange={event=>{setReference(event.target.value.toUpperCase());setSavedReference('');}} placeholder="M-Pesa transaction code" className={inputStyle}/></label>
        <label className="text-sm">Signup email for assistance<input type="email" maxLength={254} autoComplete="email" value={signupEmail} onChange={event=>setSignupEmail(event.target.value)} className={inputStyle}/></label>
        <label className="text-sm">Name for signup assistance<input maxLength={100} autoComplete="name" value={name} onChange={event=>setName(event.target.value)} className={inputStyle}/></label>
        <label className="text-sm">Telegram username or contact<input maxLength={160} value={telegramContact} onChange={event=>setTelegramContact(event.target.value)} placeholder="@yourusername or contact" className={inputStyle}/></label>
      </div>
      <p className="text-sm text-zinc-300">Selected plan: {productCode==='VIP_SIGNALS'?'VIP Signals':'Execution'}{price?` · ${businessMoney(price.amount_minor,'KES')} · ${price.fixed_period_days} days`:' · ask the owner for current availability and price'}</p>
      <a href={manualMpesaWhatsAppUrl({plan:`${productCode==='VIP_SIGNALS'?'VIP Signals':'Execution'}${price?` · ${businessMoney(price.amount_minor,'KES')} · ${price.fixed_period_days} days`:''}`,reference,signupEmail,name,telegramContact,publicReference:savedReference})} target="_blank" rel="noopener noreferrer" className="inline-flex rounded-xl bg-emerald-700 px-4 py-3 text-sm font-semibold text-white">Open WhatsApp payment assistance</a>
      <p className="text-xs leading-5 text-zinc-400">Review the message in WhatsApp before sending. Opening it grants no access. Your Telegram contact helps support find you; you will still link your own Telegram account securely through the bot. Never send your password, M-Pesa PIN, login code or invitation link.</p>
    </section>
    {error&&<p role="alert" className="mt-4 text-sm text-amber-200">{error}</p>}{message&&<p role="status" className="mt-4 break-words text-sm text-blue-200">{message}</p>}
    <ManualPaymentHistory refreshKey={historyRefresh} executionAccountId={executionAccountId}/>
  </section>;
}
