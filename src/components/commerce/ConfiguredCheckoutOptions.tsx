import {useEffect,useState} from 'react';
import {supabase} from '../../lib/supabase';
import {businessMoney} from '../../lib/phase4Business';
import {MpesaCheckout} from './MpesaCheckout';
import {WhopCheckout} from './WhopCheckout';

type Price={id:string;provider:string;currency:string;amount_minor:number;fixed_period_days:number|null};
/** Automated providers remain behind their existing server verification and enable controls. */
export function ConfiguredCheckoutOptions(){
 const [rows,setRows]=useState<Price[]|null>(null),[error,setError]=useState('');
 useEffect(()=>{
  const controller=new AbortController();
  void supabase.from('commerce_product_prices').select('id,provider,currency,amount_minor,fixed_period_days').eq('product_code','VIP_SIGNALS').eq('active',true).eq('configured',true).order('version',{ascending:false}).limit(10).abortSignal(controller.signal).then(({data,error})=>{
   if(controller.signal.aborted)return;if(error||!Array.isArray(data))setError('Automated checkout availability could not be verified.');else setRows(data as Price[]);
  });return()=>controller.abort();
 },[]);
 const card=rows?.find(row=>row.provider==='WHOP'&&row.currency==='USD');
 const mpesa=[7,30].map(term=>rows?.find(row=>row.provider==='MPESA'&&row.currency==='KES'&&row.fixed_period_days===term)).filter((row):row is Price=>Boolean(row));
 return <section aria-label="Configured automated checkout" className="rounded-2xl border border-zinc-800 p-5 sm:p-7"><h2 className="text-xl font-bold text-white">Card and automated M-Pesa</h2><p className="mt-2 text-sm leading-6 text-zinc-400">Whop and Daraja checkout appear when their price and provider configuration are enabled. Use the manual payment instructions above if they are available.</p>
  {error?<p role="status" className="mt-4 text-sm text-amber-200">{error}</p>:rows===null?<p role="status" className="mt-4 text-sm text-zinc-400">Checking automated payment options…</p>:!card&&!mpesa.length?<p className="mt-4 text-sm text-zinc-400">Automated checkout is not currently configured. Use the verified manual instructions above.</p>:<div className="mt-5 grid gap-4 md:grid-cols-2">{card&&<div><p className="mb-3 text-sm text-zinc-300">{businessMoney(card.amount_minor,card.currency)} · VIP monthly subscription</p><WhopCheckout product="HASHIBOT_VIP_SIGNALS"/></div>}{mpesa.map(row=><MpesaCheckout key={row.id} termDays={row.fixed_period_days as 7|30} amountMinor={Number(row.amount_minor)}/>)}</div>}
 </section>;
}
