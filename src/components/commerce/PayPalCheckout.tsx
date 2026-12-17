import {useRef,useState} from 'react';
import {useNavigate,useSearchParams} from 'react-router-dom';
import {ShieldCheck} from 'lucide-react';
import {useAuth} from '../../contexts/AuthContext';
import {supabase} from '../../lib/supabase';
import {readAttribution} from '../../lib/commerce';
import {businessMoney} from '../../lib/phase4Business';
import {purchaseDestination,purchaseIntentFromPath} from '../../lib/authJourney';
import {authResumePath,canStartNewPurchase,getOrCreatePurchaseAttemptKey,purchaseAttemptScope,readPurchaseAttempt,recordPurchaseAttemptResult,savePurchaseIntent,startNewPurchase} from '../../lib/purchaseIntent';

export function PayPalCheckout({productCode='VIP_SIGNALS',termDays,amountMinor,executionAccountId,verification}:{productCode?:'VIP_SIGNALS'|'FOUNDING_AUTO_EXECUTION';termDays:7|30;amountMinor:number;executionAccountId?:string;verification?:{authorizationId:string;idempotencyKey:string}}){
 const {session}=useAuth(),navigate=useNavigate(),[params]=useSearchParams(),lock=useRef(false);
 const [busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const begin=async()=>{
  if(lock.current)return;const attribution=readAttribution(params);
  const intent={product:productCode,provider:'PAYPAL' as const,termDays,executionAccountId,mode:purchaseIntentFromPath(location.pathname+location.search)?.mode,attribution:{...attribution}};
  savePurchaseIntent(intent);
  if(!session){navigate(verification?authResumePath():authResumePath(purchaseDestination(intent)));return}
  if(productCode==='FOUNDING_AUTO_EXECUTION'&&!executionAccountId){setMessage('Connect and select your execution account first.');return}
  lock.current=true;setBusy(true);setMessage('Preparing your PayPal checkout…');
  const scope=purchaseAttemptScope(session.user.id,`paypal.${productCode}.${executionAccountId??'signals'}.${termDays}${verification?`.verify.${verification.authorizationId}`:''}`);
  let submitted=false;
  try{
   // A deliberate new purchase may replace only a canonically terminal attempt.
   if(!verification&&readPurchaseAttempt(scope)&&canStartNewPurchase(scope))startNewPurchase(scope);
   const idempotencyKey=getOrCreatePurchaseAttemptKey(scope,sessionStorage,verification?.idempotencyKey);submitted=true;
   const {data,error}=await supabase.functions.invoke('commerce-checkout',{body:{product_code:productCode,provider:'PAYPAL',currency:'USD',term_days:termDays,amount_minor:amountMinor,execution_account_id:executionAccountId,...(verification?{verification_authorization_id:verification.authorizationId}:{}),return_url:`${location.origin}/payment/result`,...attribution},headers:{'x-idempotency-key':idempotencyKey}});
   recordPurchaseAttemptResult(scope,error?'UNCERTAIN':data?.state==='COMPLETED'?'COMPLETED':data?.state==='PROVIDER_PENDING'?'PENDING':'READY',data?.checkout_id);
   if(error){setMessage('Checkout confirmation is pending. Check Billing before starting another payment.');return}
   if(data?.action_url&&data.state==='PROVIDER_PENDING'){
    const url=new URL(data.action_url);if(url.protocol!=='https:'||!['www.paypal.com','www.sandbox.paypal.com'].includes(url.hostname)||url.username||url.password)throw Error('UNSAFE_CHECKOUT_URL');
    location.assign(url.toString());return;
   }
   if(data?.checkout_id){navigate(`/payment/result?checkout=${encodeURIComponent(data.checkout_id)}`);return}
   setMessage('PayPal checkout is not available for this selection. No access has been activated.');
  }catch{if(submitted)recordPurchaseAttemptResult(scope,'UNCERTAIN');setMessage(submitted?'Confirmation was interrupted. Open Billing to recover this purchase before paying again.':'This browser could not save your checkout safely. No payment was requested. Enable site storage or use another browser.')}
  finally{lock.current=false;setBusy(false)}
 };
 return <div className="rounded-2xl border border-blue-500/30 bg-zinc-950 p-5"><ShieldCheck className="text-blue-400"/><h3 className="mt-2 font-bold text-white">{businessMoney(amountMinor,'USD')} · {termDays} days</h3><p className="mt-2 text-sm text-zinc-300">PayPal / card checkout</p><p className="mt-2 text-xs leading-5 text-zinc-400">One payment for the selected term. Renewal requires a new purchase. PayPal offers card or guest payment when available for your account and location.</p><button disabled={busy} onClick={()=>void begin()} className="mt-4 w-full rounded-xl bg-blue-600 px-4 py-3 text-sm font-bold text-white disabled:opacity-60">{busy?'Preparing…':'Continue to PayPal'}</button>{message&&<p role="status" className="mt-3 text-xs leading-5 text-amber-200">{message}</p>}</div>;
}
