import {useEffect,useState} from 'react';
import {supabase} from '../../lib/supabase';
import {adminRequestError} from '../../lib/adminRequestError';
import {businessMoney} from '../../lib/phase4Business';

type Price={product_code:string;fixed_period_days:number;amount_minor:number;configured:boolean};
export function PayPalPriceSettings({onSaved}:{onSaved:()=>Promise<void>}){
 const [product,setProduct]=useState('VIP_SIGNALS'),[days,setDays]=useState(30),[amount,setAmount]=useState(''),[prices,setPrices]=useState<Price[]>([]),[busy,setBusy]=useState(false),[notice,setNotice]=useState('');
 const load=async()=>{const {data,error}=await supabase.from('commerce_product_prices').select('product_code,fixed_period_days,amount_minor,configured').eq('provider','PAYPAL').eq('currency','USD').eq('active',true).order('version',{ascending:false});if(error)throw Error('PayPal prices could not be loaded.');setPrices(data??[])};
 useEffect(()=>{void load().catch(e=>setNotice(e.message))},[]);
 const save=async()=>{
  if(busy)return;if(!/^\d{1,10}(?:\.\d{1,2})?$/.test(amount)||Number(amount)<=0){setNotice('Enter a positive USD price with at most two decimal places.');return}
  const [whole,fraction='']=amount.split('.'),minor=Number(whole)*100+Number(fraction.padEnd(2,'0'));setBusy(true);setNotice('');
  try{const {data,error}=await supabase.functions.invoke('commerce-configuration',{body:{provider:'PAYPAL',action:'set_paypal_price',product_code:product,term_days:days,amount_minor:minor}});if(error||data?.error)throw Error(await adminRequestError(data,error));await load();await onSaved();setAmount('');setNotice('Price saved. PayPal checkout is disabled until the current settings and prices are verified again.')}
  catch(e){setNotice(e instanceof Error?e.message:'Price was not saved.')}
  finally{setBusy(false)}
 };
 return <div className="space-y-3 rounded-xl border border-zinc-700 p-4"><h3 className="font-semibold">PayPal one-off prices</h3><p className="text-xs text-zinc-400">USD pricing covers VIP for 7 or 30 days, and one execution account for 30 days. Each renewal is a new purchase. Existing paid checkouts keep their original price and term.</p>{prices.length>0&&<ul className="space-y-1 text-xs text-zinc-300">{prices.map(p=><li key={`${p.product_code}.${p.fixed_period_days}`}>{p.product_code==='VIP_SIGNALS'?'VIP Signals':'Execution account'} · {p.fixed_period_days} days · {businessMoney(Number(p.amount_minor),'USD')} · {p.configured?'available':'disabled'}</li>)}</ul>}<fieldset disabled={busy} className="grid gap-3 sm:grid-cols-3"><label className="text-sm">Access<select className="mt-1 w-full rounded bg-zinc-950 p-2" value={product} onChange={e=>{setProduct(e.target.value);if(e.target.value==='FOUNDING_AUTO_EXECUTION')setDays(30)}}><option value="VIP_SIGNALS">VIP Signals</option><option value="FOUNDING_AUTO_EXECUTION">Execution account</option></select></label><label className="text-sm">Term<select className="mt-1 w-full rounded bg-zinc-950 p-2" value={days} onChange={e=>setDays(Number(e.target.value))}>{product==='VIP_SIGNALS'&&<option value={7}>7 days</option>}<option value={30}>30 days</option></select></label><label className="text-sm">Price in USD<input inputMode="decimal" className="mt-1 w-full rounded bg-zinc-950 p-2" value={amount} placeholder="e.g. 29.00" onChange={e=>setAmount(e.target.value)}/></label></fieldset><button disabled={busy} className="rounded border border-zinc-600 px-4 py-2 text-sm" onClick={()=>void save()}>Save approved price</button>{notice&&<p role="status" className="text-sm text-amber-200">{notice}</p>}</div>;
}
