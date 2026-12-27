import {useEffect,useState} from 'react';
import {supabase} from '../../lib/supabase';
import {forwardProp,type ForwardRow} from './forwardProp';
type Route={venue:string;symbol:string;active:boolean;market:boolean;recent:boolean;expiry:string|null};
type Pricing={symbol:string;total:number;quoted:number;priced:number;approved:number};
type Result={variant:string;expectancy:number;venue:string;market:string;track:string;method:string|null;currency:string;closed:number;wins:number;losses:number;net:number};
type Snapshot={today:{crypto:number;forex:number};pricing:Pricing[];results:Result[];observed:string;started:string;programUntil:string|null;routes:Route[];stuck:Record<string,number>;events:ForwardRow[]};
const usd=(x:number)=>x.toLocaleString('en-US',{style:'currency',currency:'USD'});
const stamp=(s:string|null)=>s?new Date(s).toLocaleString('en-GB',{timeZone:'Africa/Nairobi'})+' EAT':'Unavailable';
function route(r:Route,at:string){
 if(!r.active)return 'Paused';
 if(r.venue==='bybit'){
  if(!r.expiry)return 'Missing confirmation';
  if(r.expiry!=='infinity'&&!(Date.parse(r.expiry)>Date.parse(at)))return 'Expired '+stamp(r.expiry);
  if(!r.market)return 'Check market selection';
 }
 if(!r.recent)return 'Needs current venue rules';
 return 'Recent contract data · order checks pending';
}
export function SignalOperations(){
 const [snapshot,set]=useState<Snapshot|null>(null),[busy,working]=useState(false),[error,failed]=useState(false);
 useEffect(()=>{
  let active=true;
  async function read(){
   if(!active)return;
   try{
    const r=await supabase.rpc('admin_signal_operations');
    if(!active)return;
    if(r.error||!r.data?.today||!Array.isArray(r.data?.pricing)||!Array.isArray(r.data?.results)||!Array.isArray(r.data?.events)||!Array.isArray(r.data?.routes))throw Error();
    set(r.data);failed(false);
   }catch{if(active){set(null);failed(true)}}
   finally{if(active)working(false)}
  }
  working(true);void read();
  const interval=setInterval(()=>{if(!document.hidden)void read()},60000);
  return ()=>{active=false;clearInterval(interval)};
 },[]);
 if(!snapshot)return <p aria-live="polite" aria-atomic="true" className="text-sm text-amber-300">{error?'Admin feed unavailable. No results inferred.':busy?'Checking the signal feed…':'Waiting for admin feed'}</p>;
 let stats:ReturnType<typeof forwardProp>|null=null;
 try{stats=forwardProp(snapshot.events,snapshot.started,snapshot.observed)}catch{ /* show evidence gap, never substitute a win */ }
 return <section aria-label="Signal operations" className="space-y-3 rounded-xl border border-zinc-700 bg-zinc-950 p-4">
  <header className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold text-zinc-100">Signal operations</h3>
  <span className="text-xs text-zinc-400">Updated {stamp(snapshot.observed)}</span></header>
  <p className="text-sm text-amber-200">Program approval ends {stamp(snapshot.programUntil)}. Model allowance and market rights are separate.</p>
  <p className="text-xs text-zinc-300">VIP has no daily quota. Free samples every fifth eligible standard plan across days. Recurring promotions are off. A news digest needs a recent entry in that room.</p>
  <div className="grid grid-cols-2 gap-2 text-xs text-zinc-300">
   {(['crypto','forex'] as const).map(m=><div className="rounded bg-zinc-900 p-2" key={m}>
    <strong className="text-white">{m==='crypto'?'Crypto VIP':'Forex and Gold VIP'} · {snapshot.today[m]} delivered</strong>
    <p>New entries today in Nairobi · active-day goal {m==='crypto'?'4–10':'3–8'} · uncapped</p>
   </div>)}
  </div>
  {Object.keys(snapshot.stuck).length>0&&<p aria-live="polite" aria-atomic="true" className="rounded bg-amber-950 p-3 text-sm text-amber-200">Failed jobs still reserving symbols · {Object.entries(snapshot.stuck).map(([key,n])=>key.toUpperCase()+' '+n).join(' · ')}. Check the native order and position records before release.</p>}
  <details><summary className="cursor-pointer text-teal-300">Owner demo checks · {snapshot.routes.length} FX and gold routes</summary>
  <p className="my-2 text-xs text-zinc-400">These checks show what can block a copy. Only exchange receipts prove a fill and protection.</p>
  {!snapshot.routes.length&&<p>No linked owner routes returned.</p>}
  <ul className="grid gap-1 md:grid-cols-2">{snapshot.routes.map(r=><li key={r.venue+r.symbol} className="rounded bg-zinc-900 p-2 text-xs">
   <span className="font-medium uppercase text-zinc-100">{r.venue} · {r.symbol}</span><br/>{route(r,snapshot.observed)}</li>)}</ul></details>
  <details><summary className="cursor-pointer text-teal-300">Forex and gold pricing · past 72 hours</summary>
  <p className="my-2 text-xs text-zinc-400">Since installation. Cost and price checks come before final entry checks. Review approval alone does not confirm publication.</p>
  {!snapshot.pricing.length&&<p className="text-sm">No new candidate records.</p>}
  {snapshot.pricing.map(p=><div className="rounded bg-zinc-900 p-2 text-xs" key={p.symbol}>
    <strong>{p.symbol}</strong> · {p.total} candidates · {p.quoted} quoted · {p.priced} passed pricing · {p.approved} also passed review
  </div>)}</details>
  <details><summary className="cursor-pointer text-teal-300">Owner demo results by strategy · past 72 hours</summary>
  <p className="my-2 text-xs text-zinc-400">Confirmed provider closes for new published plans since installation. Both venues can copy one signal. Unfilled and open positions are excluded.</p>
  {!snapshot.results.length&&<p className="text-sm">No new confirmed closes.</p>}
  <ul className="space-y-1">{snapshot.results.map(p=><li className="rounded bg-zinc-900 p-2 text-xs"
    key={[p.venue,p.market,p.track,p.method,p.variant,p.currency].join('/')}>
    <strong className="uppercase">{p.venue} · {p.market} · {p.track}</strong> · {p.method?.replaceAll('_',' ')}{p.variant!=='BASE'&&' · '+p.variant.replaceAll('_',' ')}<br/>
    {p.closed} closed · {p.wins} wins · {p.losses} losses · {p.closed-p.wins-p.losses} flat · Net <strong className={p.net<0?'text-rose-300':'text-zinc-100'}>{p.net} {p.currency}</strong>
    <p>{(p.wins*100/p.closed).toFixed(1)}% won · Mean net {p.expectancy} {p.currency} per close</p>
  </li>)}</ul></details>
  <h4 className="font-medium text-zinc-100">Two-step simulation · FX and gold</h4>
  <p className="text-xs text-zinc-400">Private estimate from delivered entries since {stamp(snapshot.started)}. No exchange orders or customer access.</p>
  {!stats?<p role="alert">Evidence incomplete. Estimate withheld.</p>:<>
  <div className="text-sm text-teal-300">Phase {stats.phase} · {stats.status}{stats.open?' · '+stats.open:''}</div>
  <dl className="grid grid-cols-2 gap-2 md:grid-cols-3">
   {Object.entries({'Balance estimate':usd(stats.balance),'Phase target':usd(stats.target),'Entry days':stats.days+' / 5',
    'Daily equity floor':usd(stats.dailyFloor),'Total equity floor':usd(stats.totalFloor),'Closed · wins':stats.closed+' · '+stats.wins,
    'Worst daily closed loss':usd(stats.worst),'Quick Strike estimate':stats.quick.toFixed(1)+'%','Phase 1 finish':stats.phase1?usd(stats.phase1):'Pending'}).map(([k,v])=>
    <div key={k} className="rounded-lg bg-zinc-900 p-3"><dt className="text-xs text-zinc-400">{k}</dt><dd className="text-sm font-medium text-white">{v}</dd></div>)}
  </dl></>}
  <p className="text-xs leading-5 text-zinc-400">$25,000 per phase · targets 8% then 5% · daily loss 5% · total loss 10%. Intraday and swing only, one idea at once. Model risk 0.25%, 16 basis points reserved for costs. Two losses pause the server day. Reference prices and an Athens reset clock approximate trading. Floating drawdown, actual spreads, swaps, trade duration and broker fills need independent verification. No official pass can be inferred.</p>
 </section>;
}
