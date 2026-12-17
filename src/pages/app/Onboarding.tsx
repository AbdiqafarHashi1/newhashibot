import {useCallback,useEffect,useRef,useState} from 'react';
import {Link} from 'react-router-dom';
import {AppLayout} from '../../components/layout/AppLayout';
import {usePreviewViewer} from '../../contexts/OwnerPreviewContext';
import {supabase} from '../../lib/supabase';
import {readPurchaseIntent} from '../../lib/purchaseIntent';
import {purchaseDestination} from '../../lib/authJourney';
export default function Onboarding(){
 const {subject}=usePreviewViewer(),id=subject?.id;const generation=useRef(0);
 const selection=readPurchaseIntent();
 const [ready,setReady]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[free,setFree]=useState(false),[vip,setVip]=useState(false),[until,setUntil]=useState<string|null>(null),[linked,setLinked]=useState(false),[members,setMembers]=useState<string[]>([]);
 const load=useCallback(async()=>{const run=++generation.current;if(!id)return;setBusy(true);setError('');setReady(false);try{
  const [e,v,l,m]=await Promise.all([supabase.from('phase_h_entitlements').select('state,valid_from,valid_until,revoked_at').eq('customer_id',id).eq('product_code','FREE_SIGNALS'),supabase.rpc('my_vip_commerce_status'),supabase.from('telegram_links').select('telegram_user_id').eq('user_id',id).order('updated_at',{ascending:false}).limit(1).maybeSingle(),supabase.from('telegram_memberships').select('audience,state').eq('customer_id',id)]);
  if(run!==generation.current)return;
  if(e.error||v.error||l.error||m.error)throw Error('Your setup status could not be loaded. Please refresh in a moment.');
  const now=Date.now();setFree((e.data??[]).some(x=>x.state==='ACTIVE'&&!x.revoked_at&&Date.parse(x.valid_from)<=now&&(!x.valid_until||Date.parse(x.valid_until)>now)));setVip(v.data?.state==='ACTIVE');setUntil(v.data?.expires_at??null);setLinked(Boolean(l.data?.telegram_user_id));setMembers((m.data??[]).filter(x=>x.state==='ACTIVE').map(x=>x.audience));setReady(true);
 }catch(e){if(run!==generation.current)return;setError(e instanceof Error?e.message:'Setup status unavailable.')}finally{if(run===generation.current)setBusy(false)}},[id]);
 const invalidate=useCallback(()=>{generation.current++},[]);
 useEffect(()=>{void load();return invalidate},[load,invalidate]);
 async function enroll(){setBusy(true);setError('');try{const r=await supabase.functions.invoke('free-enrollment',{headers:{'idempotency-key':crypto.randomUUID()}});if(r.error||r.data?.state!=='ACTIVE')throw Error('Free enrollment could not be confirmed. Please try again.');await load()}catch(e){setError(e instanceof Error?e.message:'Free enrollment unavailable.')}finally{setBusy(false)}}
 const audiences=vip?['VIP_CRYPTO','VIP_FOREX_GOLD']:free?['FREE']:[],complete=ready&&linked&&audiences.length>0&&audiences.every(a=>members.includes(a));
 return <AppLayout><main className="mx-auto max-w-3xl space-y-5 pb-12"><header><p className="text-xs uppercase tracking-widest text-cyan-400">Your HashiBot membership</p><h1 className="mt-2 text-3xl font-bold">Finish your setup</h1><p className="mt-3 text-zinc-400">Choose access, connect Telegram, then join your channels. Free and VIP signals do not need an exchange account or MT5 terminal.</p></header>{error&&<p role="alert" className="text-amber-200">{error}</p>}
 <section className="rounded-xl border border-zinc-800 p-5"><h2 className="font-semibold">1. Your access</h2><p className="my-3 text-sm text-zinc-400">{!ready?'Checking your membership…':vip?`VIP access is active${until?` until ${new Date(until).toLocaleDateString('en-KE')}`:''}.`:free?'Free access is active. You can upgrade whenever you want.':'Start with Free or choose VIP for the full eligible setup stream.'}</p><div className="flex flex-wrap gap-3">{ready&&!free&&!vip&&<button disabled={busy} onClick={()=>void enroll()} className="rounded bg-emerald-500 px-4 py-2 font-semibold text-zinc-950">Activate Free access</button>}{!vip&&<Link className="rounded border border-cyan-700 px-4 py-2 text-cyan-300" to={purchaseDestination(selection?.product==='VIP_SIGNALS'?selection:{product:'VIP_SIGNALS',termDays:30})}>{selection?.product==='VIP_SIGNALS'?'Review selected VIP plan':'Explore VIP plans'}</Link>}<Link className="rounded border border-zinc-700 px-4 py-2" to="/app/billing">Billing &amp; access details</Link></div></section>
 <section className="rounded-xl border border-zinc-800 p-5"><h2 className="font-semibold">2. Connect your Telegram</h2><p className="my-3 text-sm text-zinc-400">{ready&&linked?'Your Telegram identity is linked.':'Open the HashiBot bot from your Telegram access page and press Start to link your account.'}</p><Link className="inline-block rounded bg-cyan-500 px-4 py-2 font-semibold text-zinc-950" to="/app/telegram">Open Telegram access</Link></section>
 <section className="rounded-xl border border-zinc-800 p-5"><h2 className="font-semibold">3. Join your channels</h2><p className="mt-3 text-sm text-zinc-400">{complete?'Your included channels are active. You are ready to follow the analysis and setup updates.':'The bot sends your personal channel invitations. Open each invitation and request to join; refresh after Telegram confirms your membership.'}</p>{ready&&audiences.map(a=><p key={a} className="mt-2 text-sm">{a.replaceAll('_',' ')} · {members.includes(a)?'Joined':'Awaiting membership'}</p>)}</section>
 <button disabled={busy} onClick={()=>void load()} className="rounded border border-zinc-700 px-4 py-2">{busy?'Checking…':'Refresh setup status'}</button>
 </main></AppLayout>;
}
