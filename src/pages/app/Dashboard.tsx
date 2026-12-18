import {BybitWatchlist} from '../../components/operations/BybitWatchlist';
import {useEffect,useId,useState} from 'react';
import {Link} from 'react-router-dom';
import {AppLayout} from '../../components/layout/AppLayout';
import {AccountSnapshot} from '../../components/operations/AccountSnapshot';
import {usePreviewViewer} from '../../contexts/OwnerPreviewContext';
import {usePortalAccess} from '../../lib/portalAccess';
import {supabase} from '../../lib/supabase';
import type {Signal} from '../../lib/types';
import {TelegramAccessCard} from './TelegramSetup';
import {ForexChannelActivity} from '../../components/signals/ForexChannelActivity';
import {CryptoVipChannel} from '../../components/signals/CryptoVipChannel';

const card='rounded-2xl border border-zinc-800 bg-zinc-900/70 p-5';
const primary='inline-flex rounded-xl bg-blue-500 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-400';
const states={waiting:'Conditional',active:'Entry condition met',tp1_hit:'TP1 reached',tp2_hit:'TP2 reached',sl_hit:'Stop reached',expired:'Expired',cancelled:'Cancelled'};
type FeedSignal=Pick<Signal,'id'|'symbol'|'market_type'|'direction'|'status'|'timeframe'|'created_at'>;
type Account={id:string;display_label:string;provider:string;environment:string;account_mode:string;runtime_control:string;policy_overrides?:{approved_prop_rules?:Record<string,unknown>}};

function VipFeed(){
 const channelId=useId();
 const [market,setMarket]=useState<'forex'|'crypto'>('forex');
 const [feed,setFeed]=useState<{market:string;signals:FeedSignal[];error:boolean}|null>(null);
 useEffect(()=>{
  let active=true;
  let request=0;
  const load=async()=>{
   const current=++request;
   const r=await supabase.from('signals').select('id,symbol,market_type,direction,status,timeframe,created_at')
    .in('market_type',market==='forex'?['forex','gold']:['crypto']).in('status',Object.keys(states))
    .order('created_at',{ascending:false}).limit(8);
   if(active&&current===request)setFeed({market,signals:r.error?[]:r.data??[],error:Boolean(r.error)});
  };
  void load();
  const channel=supabase.channel('portal-vip-'+channelId)
   .on('postgres_changes',{event:'*',schema:'public',table:'signals'},()=>void load()).subscribe();
  const poll=window.setInterval(()=>{if(!document.hidden)void load();},30_000);
  return()=>{active=false;clearInterval(poll);void supabase.removeChannel(channel);};
 },[channelId,market]);
 const current=feed?.market===market?feed:null;
 return <section className={card}>
  <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-bold">VIP signals & updates</h2><Link to="/app/signals" className="text-sm text-blue-300">Open signal desk</Link></div>
  <div className="mt-4 flex gap-2" aria-label="Markets">
   {([['forex','Forex & Gold'],['crypto','Crypto']] as const).map(([key,label])=><button key={key} onClick={()=>setMarket(key)} aria-pressed={market===key} className={`rounded-lg px-3 py-2 text-sm ${market===key?'bg-blue-500/15 text-blue-300':'border border-zinc-700 text-zinc-300'}`}>{label}</button>)}
  </div>
  {market==='crypto'&&<CryptoVipChannel/>}
  <div className="mt-4 divide-y divide-zinc-800">
   {!current?<p className="py-3 text-sm text-zinc-400">Loading signals…</p>:current.error?<p role="alert" className="py-3 text-sm text-amber-200">The signal feed is temporarily unavailable.</p>:current.signals.length?current.signals.map(signal=><Link className="flex items-center justify-between gap-3 py-3 hover:text-blue-300" key={signal.id} to={'/app/signals/'+signal.id}>
    <span><strong>{signal.symbol}</strong><span className="ml-2 text-xs text-zinc-400">{signal.direction.toUpperCase()} · {signal.timeframe}</span></span>
    <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${signal.status==='waiting'?'bg-amber-500/10 text-amber-200':signal.status==='active'?'bg-blue-500/10 text-blue-200':'bg-emerald-500/10 text-emerald-200'}`}>{states[signal.status as keyof typeof states]}</span>
   </Link>):<p className="py-3 text-sm text-zinc-400">No recent published trade plans.</p>}
  </div>
  <p className="mt-4 text-xs leading-5 text-zinc-400">Milestones describe observed market prices. Your entry, spread, position size and execution results may differ. Read the full plan before trading.</p>
  {market==='forex'&&<ForexChannelActivity/>}
 </section>;
}

function BotWorkspace({owner,canStart}:{owner:string;canStart:boolean}){
 const [accounts,setAccounts]=useState<Account[]|null>(null);
 const [accountId,setAccountId]=useState('');
 const [error,setError]=useState(false);
 useEffect(()=>{
  let active=true;
  const load=async()=>{
   const r=await supabase.from('execution_accounts_safe').select('id,display_label,provider,environment,account_mode,runtime_control,policy_overrides').eq('customer_id',owner).order('id');
   if(active){setError(Boolean(r.error));setAccounts(r.error?null:r.data??[]);}
  };
  void load();
  const timer=window.setInterval(()=>{if(!document.hidden)void load();},15_000);
  return()=>{active=false;clearInterval(timer);};
 },[owner]);
 const account=accounts?.find(row=>row.id===accountId)??accounts?.[0];
 return <section aria-label="Bot execution" className={card}>
  <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-lg font-bold">Bot execution</h2><p className="mt-1 text-sm text-zinc-400">Account status and provider telemetry.</p></div><Link className={primary} to={canStart?"/app/execution-onboarding":"/pricing"}>{canStart?"Connect a bot":"Review execution access"}</Link></div>
  {!canStart&&<p className="mt-3 text-sm text-amber-200">Execution access is inactive. You can inspect existing accounts and request a pause or stop after positions close. Renew access before starting new entries.</p>}
  {error&&<p role="alert" className="mt-3 text-sm text-amber-200">Trading accounts could not be refreshed.</p>}
  {!accounts&&!error&&<p className="mt-3 text-sm text-zinc-400">Loading trading accounts…</p>}
  {accounts?.length===0&&<p className="mt-4 text-sm text-zinc-400">Connect a provider to see balances, positions and stage progress here.</p>}
  {!!accounts?.length&&<label className="mt-5 block text-sm">Trading account<select className="ml-2 rounded-lg border border-zinc-700 bg-zinc-950 p-2" value={account?.id} onChange={event=>setAccountId(event.target.value)}>
   {accounts.map(row=><option key={row.id} value={row.id}>{row.display_label||row.provider} · {row.environment.toUpperCase()}</option>)}
  </select></label>}
  {account&&<AccountSnapshot key={account.id} accountId={account.id} compactAccount={account} allowStart={canStart}/>}
  {account?.provider?.toLowerCase()==="bybit"&&account.account_mode==="PERSONAL"&&<BybitWatchlist key={account.id} accountId={account.id}/>}
 </section>;
}

export default function Dashboard(){
 const {subject,displayProfile}=usePreviewViewer();
 const access=usePortalAccess(subject?.id);
 const [tab,setTab]=useState<'signals'|'execution'>('signals');
 const days=access.vipExpiry?Math.max(0,Math.ceil((Date.parse(access.vipExpiry)-Date.now())/86400000)):null;
 const both=access.signals&&(access.execution||access.executionHistory);
 const showSignals=access.signals&&(!both||tab==='signals');
 const showExecution=(access.execution||access.executionHistory)&&(!both||tab==='execution');
 return <AppLayout><div className="mx-auto max-w-6xl space-y-6 pb-12">
  <header>
   <p className="text-sm font-medium text-blue-300">My workspace</p>
   <h1 className="mt-1 text-3xl font-bold sm:text-4xl">{displayProfile?.full_name? `Welcome, ${displayProfile.full_name.split(/\s+/)[0]}` : 'Trading dashboard'}</h1>
  </header>
  {!access.loading&&<section aria-label="Your plan" className={card}><div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-wider text-zinc-400">Your plan</p><h2 className="mt-1 text-xl font-bold">{access.error?'Access check unavailable':access.signals&&access.execution?'VIP Signals + Execution':access.signals?'VIP Signals':access.execution?'Bot Execution':'Free Signals'}</h2><p className="mt-2 text-sm text-zinc-400">{access.signals?'Crypto and Forex & Gold signals, website updates and Telegram VIP access.':access.execution?'Manage the trading accounts linked to your execution access.':'Free market previews and education. No payment is required for the free channel.'}</p>{access.executionExpiry&&<p className="mt-2 text-xs text-zinc-400">Execution access expires {new Date(access.executionExpiry).toLocaleDateString('en-KE',{timeZone:'Africa/Nairobi',dateStyle:'long'})}</p>}</div><Link to="/app/billing" className="rounded-lg border border-zinc-700 px-4 py-2 text-sm">Plan & billing</Link></div></section>}
  {!access.loading&&access.subscription&&!access.signals&&<p className="rounded-xl border border-amber-800/50 bg-amber-950/20 p-4 text-sm text-amber-200">VIP status: {access.subscription.access_status}. {access.subscription.expires_at&&<>Access period ends {new Date(access.subscription.expires_at).toLocaleDateString('en-KE',{timeZone:'Africa/Nairobi',dateStyle:'long'})}. </>}<Link className="underline" to="/pricing#manual-mpesa">Review or renew VIP access</Link></p>}
  {both&&<div aria-label="Dashboard workspace" className="flex gap-2">{([['signals','VIP Signals'],['execution','Bot Execution']] as const).map(([key,label])=><button key={key} onClick={()=>setTab(key)} aria-pressed={tab===key} className={`rounded-xl px-4 py-2 text-sm font-semibold ${tab===key?'bg-blue-500 text-white':'border border-zinc-800 text-zinc-300'}`}>{label}</button>)}</div>}
  {access.loading&&<p role="status" className="text-sm text-zinc-400">Checking access…</p>}
  {access.error&&<p role="alert" className="text-sm text-amber-200">Some account access details could not be loaded.</p>}
  {showSignals&&<>
   <section className="flex flex-wrap items-center justify-between gap-5 rounded-2xl border border-blue-800/60 bg-gradient-to-br from-blue-950 to-zinc-900 p-6 sm:p-8">
    <div><p className="text-sm font-semibold text-blue-300">VIP access</p>
     <h2 className="mt-2 text-3xl font-bold">{days===null||!Number.isFinite(days)?'Access active':days===1?'1 day left':`${days} days left`}</h2>
     {access.vipExpiry&&<p className="mt-2 text-sm text-zinc-300">Access expires {new Date(access.vipExpiry).toLocaleDateString('en-KE',{timeZone:'Africa/Nairobi',dateStyle:'long'})}</p>}
    </div><Link className={primary} to="/pricing#manual-mpesa">Renew your access</Link>
   </section>

   <div className="grid items-start gap-5 xl:grid-cols-[1.25fr_1fr]"><VipFeed key={subject?.id}/><section aria-label="Telegram VIP sync"><h2 className="mb-3 text-lg font-bold">Telegram VIP sync</h2><TelegramAccessCard compact/></section></div>
  </>}
  {!access.loading&&!access.error&&!access.signals&&subject?.id&&<><ForexChannelActivity free crypto/><ForexChannelActivity free/></>}
  {showExecution&&subject?.id&&<BotWorkspace key={subject.id} owner={subject.id} canStart={access.execution}/>}
  {!access.loading&&!access.error&&!access.signals&&!access.execution&&!access.executionHistory&&<section className={card}>
   <h2 className="text-xl font-bold">Choose your workspace</h2><p className="mt-2 text-sm text-zinc-400">Explore VIP signals or set up execution access.</p>
   <div className="mt-4 flex gap-3"><Link className={primary} to="/vip#vip-purchase">Explore VIP</Link><Link className="rounded-xl border border-zinc-700 px-4 py-2.5 text-sm font-semibold" to="/app/onboarding">Continue onboarding</Link></div>
  </section>}
 </div></AppLayout>;
}
