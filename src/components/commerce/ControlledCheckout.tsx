import {useEffect,useState} from 'react';
import {Link,useSearchParams} from 'react-router-dom';
import {supabase} from '../../lib/supabase';
import {MpesaCheckout} from './MpesaCheckout';
import {PayPalCheckout} from './PayPalCheckout';

type Authorization={authorization_id:string;provider:'MPESA'|'PAYPAL';environment:'sandbox'|'production';product_code:'VIP_SIGNALS'|'FOUNDING_AUTO_EXECUTION';amount_minor:number;currency:string;term_days:7|30;expires_at:string;execution_account_id:string|null;idempotency_key:string;checkout_id?:string};

/** A link only selects a permission. The RPC verifies the signed-in customer. */
export function ControlledCheckout(){
 const [params]=useSearchParams(),id=params.get('verification');
 const [authorization,setAuthorization]=useState<Authorization|null>(null),[loading,setLoading]=useState(false),[error,setError]=useState('');
 useEffect(()=>{
  let active=true;setAuthorization(null);setError('');if(!id)return;
  setLoading(true);
  void Promise.resolve(supabase.rpc('my_commerce_verification_authorization',{p_id:id})).then(({data,error:failure})=>{
   if(!active)return;
   if(failure||!data){setError('This checkout test is unavailable. Sign in with the account selected by the administrator, or request a fresh authorization.');return;}
   setAuthorization(data as Authorization);
  }).catch(()=>{if(active)setError('The checkout authorization could not be confirmed. Please refresh.');}).finally(()=>{if(active)setLoading(false);});
  return()=>{active=false;};
 },[id]);
 if(!id)return null;
 const verification=authorization?{authorizationId:authorization.authorization_id,idempotencyKey:authorization.idempotency_key}:undefined;
 return <section className="space-y-4 rounded-xl border border-cyan-700 bg-zinc-950 p-5">
  <h2 className="text-lg font-semibold">Controlled checkout test</h2>
  <p className="text-sm text-zinc-400">This authorization covers one payment for the selected account. Public checkout remains paused.</p>
  {loading&&<p className="text-sm">Checking your authorization…</p>}
  {error&&<p role="alert" className="text-sm text-amber-200">{error}</p>}
  {authorization?.checkout_id?<Link className="inline-block rounded border border-cyan-600 px-4 py-2 text-cyan-200" to={`/payment/result?checkout=${encodeURIComponent(authorization.checkout_id)}`}>Check the existing payment</Link>:authorization&&<>
   <p className="text-sm text-amber-200">{authorization.environment==='production'?'Production: approving this checkout makes a real payment.':'Sandbox: this tests payment processing and does not grant paid access.'}</p>
   <p className="text-xs text-zinc-400">Authorization expires {new Date(authorization.expires_at).toLocaleString('en-KE',{timeZone:'Africa/Nairobi'})} EAT.</p>
   {authorization.provider==='MPESA'?<MpesaCheckout termDays={authorization.term_days} productCode={authorization.product_code} amountMinor={Number(authorization.amount_minor)} executionAccountId={authorization.execution_account_id??undefined} verification={verification}/>:<PayPalCheckout termDays={authorization.term_days} productCode={authorization.product_code} amountMinor={Number(authorization.amount_minor)} executionAccountId={authorization.execution_account_id??undefined} verification={verification}/>}
  </>}
 </section>;
}
