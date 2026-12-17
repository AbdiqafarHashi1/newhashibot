import {useEffect,useState} from 'react';
import {Link,useLocation,useNavigate,useSearchParams} from 'react-router-dom';
import {supabase} from '../../lib/supabase';
import {useAuth} from '../../contexts/AuthContext';
import {businessMoney} from '../../lib/phase4Business';
import {authPath,purchaseDestination,purchaseIntentFromPath,purchaseSelectionLabel} from '../../lib/authJourney';
import {readPurchaseIntent,savePurchaseIntent,type PurchaseIntent} from '../../lib/purchaseIntent';
import {MpesaCheckout} from './MpesaCheckout';
import {WhopCheckout} from './WhopCheckout';
import {PayPalCheckout} from './PayPalCheckout';

type Price={id:string;provider:string;currency:string;amount_minor:number;fixed_period_days:number|null};
/** Automated providers remain behind their existing server verification and enable controls. */
export function ConfiguredCheckoutOptions({productCode='VIP_SIGNALS',executionAccountId}:{productCode?:'VIP_SIGNALS'|'FOUNDING_AUTO_EXECUTION';executionAccountId?:string}){
 const {user,profile,loading:authLoading,signOut}=useAuth(),location=useLocation(),navigate=useNavigate(),[params]=useSearchParams();
 const stored=readPurchaseIntent(),fromPath=purchaseIntentFromPath(location.pathname+location.search+location.hash);
 const selectedTerm:7|30=productCode==='VIP_SIGNALS'&&(params.get('term')==='7'||!params.has('term')&&stored?.product===productCode&&stored.termDays===7)?7:30;
 const intent:PurchaseIntent={product:productCode,executionAccountId,termDays:selectedTerm,...(fromPath?.product===productCode?{mode:fromPath.mode,provider:fromPath.provider}: {})};
 const returnTo=purchaseDestination(intent),enrolled=Boolean(user&&profile?.id===user.id),confirmed=Boolean(user?.email_confirmed_at);
 const selectTerm=(termDays:7|30)=>{savePurchaseIntent({...intent,termDays});const next=new URLSearchParams(params);next.set('product',productCode==='VIP_SIGNALS'?'vip':'execution');next.set('term',String(termDays));navigate({pathname:location.pathname,search:`?${next}`,hash:location.hash},{replace:true});};
 const [rows,setRows]=useState<Price[]|null>(null),[error,setError]=useState('');
 useEffect(()=>{
  const controller=new AbortController();
  setRows(null);setError('');
  void supabase.from('commerce_product_prices').select('id,provider,currency,amount_minor,fixed_period_days').eq('product_code',productCode).eq('active',true).eq('configured',true).order('version',{ascending:false}).limit(10).abortSignal(controller.signal).then(({data,error})=>{
   if(controller.signal.aborted)return;if(error||!Array.isArray(data))setError('Automated checkout availability could not be verified.');else setRows(data as Price[]);
  });return()=>controller.abort();
 },[productCode]);
 const card=selectedTerm===30?rows?.find(row=>row.provider==='WHOP'&&row.currency==='USD'):undefined;
 const mpesa=rows?.filter(row=>row.provider==='MPESA'&&row.currency==='KES'&&row.fixed_period_days===selectedTerm).slice(0,1)??[];
 const paypal=rows?.filter(row=>row.provider==='PAYPAL'&&row.currency==='USD'&&row.fixed_period_days===selectedTerm).slice(0,1)??[];
 const accountNeeded=productCode==='FOUNDING_AUTO_EXECUTION'&&!executionAccountId;
 return <section aria-label="Configured automated checkout" className="rounded-2xl border border-zinc-800 p-5 sm:p-7"><p className="mb-2 text-xs font-semibold uppercase tracking-wider text-blue-300">Plan → Email account → Payment &amp; access</p><h2 className="text-xl font-bold text-white">{productCode==='VIP_SIGNALS'?'VIP Signals':'Selected execution account'} · secure checkout</h2><p className="mt-2 text-sm leading-6 text-zinc-400">Choose your term, create your account or sign in, then review an available payment method. Access begins only after payment is verified.</p>
  {productCode==='VIP_SIGNALS'&&<fieldset className="mt-4"><legend className="text-sm font-medium text-zinc-300">Choose your VIP term</legend><div className="mt-2 flex gap-2">{([7,30] as const).map(term=><button key={term} type="button" aria-pressed={selectedTerm===term} onClick={()=>selectTerm(term)} className={`rounded-lg border px-4 py-2 text-sm ${selectedTerm===term?'border-blue-500 bg-blue-500/10 text-blue-200':'border-zinc-700 text-zinc-400'}`}>{term} days</button>)}</div></fieldset>}
  <p aria-label="Selected purchase" className="mt-4 text-sm font-medium text-zinc-200">{purchaseSelectionLabel(intent)}</p>
  {authLoading?<p role="status" className="mt-4 text-sm text-zinc-400">Checking your account…</p>:!user?<div className="mt-4 rounded-xl border border-blue-500/30 bg-blue-500/5 p-4"><p className="text-sm text-zinc-300">Create your HashiBot account before payment. Your selected plan and term will stay with you.</p><div className="mt-3 flex flex-wrap gap-3"><Link to={authPath('register',returnTo)} onClick={()=>savePurchaseIntent(intent)} className="rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white">Continue with email</Link><Link to={authPath('login',returnTo)} onClick={()=>savePurchaseIntent(intent)} className="rounded-lg border border-zinc-700 px-4 py-2.5 text-sm">Sign in</Link></div></div>:!enrolled?<div role="alert" className="mt-4 text-sm text-amber-200"><p>This login does not have a HashiBot account for the new launch.</p><button type="button" className="mt-3 text-blue-300 underline" onClick={()=>void signOut()}>Use another account</button></div>:!confirmed?<p role="status" className="mt-4 text-sm text-amber-200">Confirm your account email before starting a payment.</p>:accountNeeded?<p className="mt-4 text-sm text-amber-200">Your operator needs to assign an execution account before checkout. <Link to={returnTo} className="underline">Continue account setup</Link>.</p>:error?<p role="status" className="mt-4 text-sm text-amber-200">{error}</p>:rows===null?<p role="status" className="mt-4 text-sm text-zinc-400">Checking automated payment options…</p>:!card&&!mpesa.length&&!paypal.length?<p className="mt-4 text-sm text-zinc-400">Automated checkout is not currently available for this term. Your account stays free until a payment is verified.</p>:<div className="mt-5 grid gap-4 md:grid-cols-2">{paypal.map(row=><PayPalCheckout key={row.id} productCode={productCode} executionAccountId={executionAccountId} termDays={row.fixed_period_days as 7|30} amountMinor={Number(row.amount_minor)}/>)}{mpesa.map(row=><MpesaCheckout key={row.id} productCode={productCode} executionAccountId={executionAccountId} termDays={row.fixed_period_days as 7|30} amountMinor={Number(row.amount_minor)}/>)}{card&&<div><p className="mb-3 text-sm text-zinc-300">{businessMoney(card.amount_minor,card.currency)} · monthly subscription</p><WhopCheckout product={productCode==='VIP_SIGNALS'?'HASHIBOT_VIP_SIGNALS':'PERSONAL_AUTO'} executionAccountId={executionAccountId}/></div>}</div>}
 </section>;
}
