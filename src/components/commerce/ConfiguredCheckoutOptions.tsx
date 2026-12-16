import {useEffect,useState} from 'react';
import {supabase} from '../../lib/supabase';
import {businessMoney} from '../../lib/phase4Business';
import {MpesaCheckout} from './MpesaCheckout';
import {WhopCheckout} from './WhopCheckout';
import {PayPalCheckout} from './PayPalCheckout';

type Price={id:string;provider:string;currency:string;amount_minor:number;fixed_period_days:number|null};
/** Automated providers remain behind their existing server verification and enable controls. */
export function ConfiguredCheckoutOptions({productCode='VIP_SIGNALS',executionAccountId}:{productCode?:'VIP_SIGNALS'|'FOUNDING_AUTO_EXECUTION';executionAccountId?:string}){
 const [rows,setRows]=useState<Price[]|null>(null),[error,setError]=useState('');
 useEffect(()=>{
  const controller=new AbortController();
  setRows(null);setError('');
  void supabase.from('commerce_product_prices').select('id,provider,currency,amount_minor,fixed_period_days').eq('product_code',productCode).eq('active',true).eq('configured',true).order('version',{ascending:false}).limit(10).abortSignal(controller.signal).then(({data,error})=>{
   if(controller.signal.aborted)return;if(error||!Array.isArray(data))setError('Automated checkout availability could not be verified.');else setRows(data as Price[]);
  });return()=>controller.abort();
 },[productCode]);
 const card=rows?.find(row=>row.provider==='WHOP'&&row.currency==='USD');
 const mpesa=[7,30].map(term=>rows?.find(row=>row.provider==='MPESA'&&row.currency==='KES'&&row.fixed_period_days===term)).filter((row):row is Price=>Boolean(row));
 const paypal=[7,30].map(term=>rows?.find(row=>row.provider==='PAYPAL'&&row.currency==='USD'&&row.fixed_period_days===term)).filter((row):row is Price=>Boolean(row));
 const accountNeeded=productCode==='FOUNDING_AUTO_EXECUTION'&&!executionAccountId;
 return <section aria-label="Configured automated checkout" className="rounded-2xl border border-zinc-800 p-5 sm:p-7"><h2 className="text-xl font-bold text-white">{productCode==='VIP_SIGNALS'?'VIP Signals':'Selected execution account'} · secure checkout</h2><p className="mt-2 text-sm leading-6 text-zinc-400">Choose an available payment method. A confirmed payment activates your purchased access and guides you through onboarding. Card availability is decided by the payment provider.</p>
  {accountNeeded?<p className="mt-4 text-sm text-amber-200">Connect and select your execution account to purchase access for that account.</p>:error?<p role="status" className="mt-4 text-sm text-amber-200">{error}</p>:rows===null?<p role="status" className="mt-4 text-sm text-zinc-400">Checking automated payment options…</p>:!card&&!mpesa.length&&!paypal.length?<p className="mt-4 text-sm text-zinc-400">Automated checkout is not currently available. Check the manual payment instructions below.</p>:<div className="mt-5 grid gap-4 md:grid-cols-2">{paypal.map(row=><PayPalCheckout key={row.id} productCode={productCode} executionAccountId={executionAccountId} termDays={row.fixed_period_days as 7|30} amountMinor={Number(row.amount_minor)}/>)}{mpesa.map(row=><MpesaCheckout key={row.id} productCode={productCode} executionAccountId={executionAccountId} termDays={row.fixed_period_days as 7|30} amountMinor={Number(row.amount_minor)}/>)}{card&&<div><p className="mb-3 text-sm text-zinc-300">{businessMoney(card.amount_minor,card.currency)} · monthly subscription</p><WhopCheckout product={productCode==='VIP_SIGNALS'?'HASHIBOT_VIP_SIGNALS':'PERSONAL_AUTO'} executionAccountId={executionAccountId}/></div>}</div>}
 </section>;
}
