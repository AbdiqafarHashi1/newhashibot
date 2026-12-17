import { FormEvent, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Phone, ShieldCheck } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { readAttribution } from '../../lib/commerce';
import { authResumePath, canStartNewPurchase, getOrCreatePurchaseAttemptKey, purchaseAttemptScope, readPurchaseAttempt, recordPurchaseAttemptResult, savePurchaseIntent, startNewPurchase } from '../../lib/purchaseIntent';
import { supabase } from '../../lib/supabase';
import { purchaseDestination, purchaseIntentFromPath } from '../../lib/authJourney';

export function MpesaCheckout({termDays,productCode='VIP_SIGNALS',executionAccountId,amountMinor,verification}:{termDays:7|30;productCode?:'VIP_SIGNALS'|'FOUNDING_AUTO_EXECUTION';executionAccountId?:string;amountMinor?:number;verification?:{authorizationId:string;idempotencyKey:string}}) {
  const { session } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [phone, setPhone] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const amount=amountMinor!==undefined?(amountMinor/100).toLocaleString('en-KE'):termDays===7?'1,200':'3,500';

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (submitting.current) return;
    const attribution = readAttribution(params);
    const intent={ product:productCode,provider:'MPESA' as const,executionAccountId,termDays,mode:purchaseIntentFromPath(location.pathname+location.search)?.mode,attribution:{...attribution} };
    savePurchaseIntent(intent);
    if (!session) { navigate(verification?authResumePath():authResumePath(purchaseDestination(intent))); return; }
    if(productCode==='FOUNDING_AUTO_EXECUTION'&&!executionAccountId){setMessage('Select your trading account first.');return;}
    submitting.current = true; setBusy(true); setMessage('Starting a secure M-Pesa request…');
    const attemptScope = purchaseAttemptScope(session.user.id, `mpesa.${productCode}.${executionAccountId??'signals'}.${termDays}.${phone.replace(/\D/g, '')}${verification?`.verify.${verification.authorizationId}`:''}`);
    let data: {state?:string;checkout_id?:string;masked_phone?:string;action_url?:string}|null=null, error: unknown;
    let submitted = false;
    try {
      if (!verification && readPurchaseAttempt(attemptScope) && canStartNewPurchase(attemptScope)) startNewPurchase(attemptScope);
      const idempotencyKey = getOrCreatePurchaseAttemptKey(attemptScope, sessionStorage, verification?.idempotencyKey);
      submitted = true;
      ({ data, error } = await supabase.functions.invoke('commerce-checkout', {
        body: { product_code:productCode,execution_account_id:executionAccountId,...(amountMinor===undefined?{}:{amount_minor:amountMinor}),...(verification?{verification_authorization_id:verification.authorizationId}:{}),provider:'MPESA', currency: 'KES', term_days: termDays, phone, return_url: `${location.origin}/payment/result`, ...attribution },
        headers: { 'x-idempotency-key': idempotencyKey },
      }));
      recordPurchaseAttemptResult(attemptScope, error ? 'UNCERTAIN' : data?.state === 'COMPLETED' ? 'COMPLETED' : data?.state === 'ACTION_REQUIRED' || data?.state === 'PROVIDER_PENDING' ? 'PENDING' : data?.state === 'FAILED' ? 'FAILED' : 'READY', data?.checkout_id);
    } catch { if(submitted)recordPurchaseAttemptResult(attemptScope,'UNCERTAIN'); setMessage(submitted?'Confirmation was interrupted. Check Billing before trying another payment.':'This browser could not save your checkout safely. No payment was requested. Enable site storage or use another browser.'); return; } finally { submitting.current = false; setBusy(false); }
    if (error || data?.state === 'CHECKOUT_NOT_CONFIGURED') { setMessage('Automated M-Pesa checkout could not be confirmed. Check Billing before using manual verification or starting another payment.'); return; }
    if (data?.checkout_id && (data.state === 'PROVIDER_PENDING' || data.state === 'ACTION_REQUIRED')) {
      setMessage(data.masked_phone ? `Prompt sent to ${data.masked_phone}. Enter your M-Pesa PIN only on your phone. We are awaiting confirmation.` : 'This purchase attempt is already in progress. We are awaiting provider confirmation.');
      navigate(`/payment/result?checkout=${encodeURIComponent(data.checkout_id)}`);
      return;
    }
    if (data?.checkout_id) { navigate(`/payment/result?checkout=${encodeURIComponent(data.checkout_id)}`); return; }
    setMessage('We could not start the payment. No access has been granted.');
  }

  return <form onSubmit={submit} className="rounded-2xl border border-emerald-500/30 bg-zinc-950 p-5">
    <Phone className="text-emerald-400"/><h3 className="mt-2 font-bold text-white">{amount} KES · {termDays} days</h3>
    <p className="mt-2 text-xs leading-5 text-zinc-400">Enter the Safaricom number that should receive the STK prompt. Your PIN is entered only in the M-Pesa prompt on your phone—never on HashiBot.</p>
    <label className="mt-4 block text-xs font-bold text-zinc-300">M-Pesa phone number<input required inputMode="tel" autoComplete="tel" value={phone} onChange={e=>setPhone(e.target.value)} placeholder="07XX XXX XXX" className="mt-1 w-full rounded-xl border border-zinc-700 bg-zinc-900 px-4 py-3 text-white"/></label>
    <button disabled={busy} className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-3 text-sm font-bold text-white disabled:opacity-60"><ShieldCheck size={16}/>{busy ? 'Starting…' : `Pay ${amount} KES`}</button>
    {message && <p role="status" className="mt-3 text-xs leading-5 text-amber-200">{message}</p>}
  </form>;
}
