import {useEffect,useState} from 'react';
import {Link} from 'react-router-dom';
import {useAuth} from '../../contexts/AuthContext';
import {supabase} from '../../lib/supabase';
import {businessMoney} from '../../lib/phase4Business';
import {adminRequestError} from '../../lib/adminRequestError';

type Price={id:string;product_code:string;currency:string;amount_minor:number;fixed_period_days:number};
type Grant={authorization_id:string;customer_email:string;expires_at:string;environment:string;amount_minor:number;currency:string};

export function ControlledCommerceVerification({provider,revision,verified,publicEnabled}:{provider:'MPESA'|'PAYPAL';revision:number|null;verified:boolean;publicEnabled:boolean}){
 const {session}=useAuth();
 const [email,setEmail]=useState(session?.user.email??''),[prices,setPrices]=useState<Price[]>([]),[priceId,setPriceId]=useState(''),[account,setAccount]=useState('');
 const [busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[grant,setGrant]=useState<Grant|null>(null);
 useEffect(()=>{
  let active=true;setPrices([]);setPriceId('');setGrant(null);setNotice('');
  void supabase.from('commerce_product_prices').select('id,product_code,currency,amount_minor,fixed_period_days').eq('provider',provider).eq('active',true).order('version',{ascending:false}).then(({data,error})=>{
   if(!active)return;if(error){setNotice('Current prices could not be loaded.');return;}
   const rows=(data??[]) as Price[];setPrices(rows);setPriceId(rows[0]?.id??'');
  });return()=>{active=false;};
 },[provider,revision]);
 const price=prices.find(p=>p.id===priceId),ready=verified&&!publicEnabled&&revision!==null;
 const authorize=async()=>{
  if(busy||!price||!ready)return;setBusy(true);setNotice('');setGrant(null);
  try{
   const {data,error}=await supabase.functions.invoke('commerce-configuration',{body:{action:'authorize_verification',provider,customer_email:email.trim(),price_id:price.id,revision,amount_minor:Number(price.amount_minor),currency:price.currency,term_days:price.fixed_period_days,execution_account_id:price.product_code==='FOUNDING_AUTO_EXECUTION'?account.trim():null}});
   if(error||data?.error)throw Error(await adminRequestError(data,error));setGrant(data as Grant);
  }catch(error){setNotice(error instanceof Error?error.message:'Authorization could not be confirmed.');}finally{setBusy(false);}
 };
 const revoke=async()=>{
  if(busy||!grant)return;setBusy(true);
  try{const {data,error}=await supabase.functions.invoke('commerce-configuration',{body:{action:'revoke_verification',provider,authorization_id:grant.authorization_id}});if(error||data?.error)throw Error(await adminRequestError(data,error));setGrant(null);setNotice('Unused checkout permission revoked. Submitted payments still need their normal status check.');}
  catch(error){setNotice(error instanceof Error?error.message:'Revocation could not be confirmed.');}finally{setBusy(false);}
 };
 return <div className="space-y-3 rounded-xl border border-cyan-900 p-4">
  <h3 className="font-semibold">Controlled checkout verification</h3>
  <p className="text-sm text-zinc-400">Authorize one confirmed HashiBot account to test one fixed-term purchase for 30 minutes. Public collection stays paused.</p>
  {!ready&&<p className="text-xs text-amber-200">Save and verify this provider, and keep public checkout disabled, before creating a test.</p>}
  <fieldset disabled={busy||!ready} className="grid gap-3 sm:grid-cols-2">
   <label className="text-sm">Test account email<input type="email" autoComplete="off" value={email} onChange={e=>setEmail(e.target.value)} className="mt-1 block w-full rounded bg-zinc-950 p-2"/></label>
   <label className="text-sm">Purchase<select value={priceId} onChange={e=>setPriceId(e.target.value)} className="mt-1 block w-full rounded bg-zinc-950 p-2">{prices.map(p=><option key={p.id} value={p.id}>{p.product_code==='VIP_SIGNALS'?'VIP Signals':'Execution account'} · {p.fixed_period_days} days · {businessMoney(Number(p.amount_minor),p.currency)}</option>)}</select></label>
   {price?.product_code==='FOUNDING_AUTO_EXECUTION'&&<label className="text-sm sm:col-span-2">Selected trading account ID<input value={account} onChange={e=>setAccount(e.target.value)} autoComplete="off" className="mt-1 block w-full rounded bg-zinc-950 p-2"/><span className="text-xs text-zinc-400">Use this test customer's connected account. Its demo verification is still required.</span></label>}
  </fieldset>
  <button disabled={busy||!ready||!price||!email.trim()||(price.product_code==='FOUNDING_AUTO_EXECUTION'&&!account.trim())} onClick={()=>void authorize()} className="rounded border border-cyan-700 px-4 py-2 text-sm disabled:opacity-40">{busy?'Working…':'Authorize one checkout'}</button>
  {grant&&<div className="space-y-2 text-sm">
   <p>{grant.customer_email} · {businessMoney(Number(grant.amount_minor),grant.currency)} · {grant.environment==='production'?'Real payment':'Sandbox payment'} · expires {new Date(grant.expires_at).toLocaleString('en-KE',{timeZone:'Africa/Nairobi'})} EAT.</p>
   <p className="text-xs text-zinc-400">Open the checkout while signed in as the selected account.</p>
   <Link className="mr-4 text-cyan-300 underline" to={`/app/billing?verification=${encodeURIComponent(grant.authorization_id)}`}>Open controlled checkout</Link>
   <button disabled={busy} onClick={()=>void revoke()} className="text-red-300 underline">Revoke permission</button>
  </div>}
  {notice&&<p role="status" className="text-sm text-amber-200">{notice}</p>}
 </div>;
}
