import {useEffect,useState} from 'react';
import {supabase} from '../../lib/supabase';

const labels={CRYPTO:'Crypto',FOREX_GOLD:'Forex & Gold',ALL:'All Markets'};
type Scope=keyof typeof labels;
type State={
 scope:Scope;symbols:string[]|null;roster:{symbol:string;native:string;market:string;permission:string}[];
 used:number;confirmed:number;day:string;bonus:boolean;bonusReady:boolean;net:number|null;paused:boolean;
 considered:{symbol:string;decision:string;reasons:string[];observed_at:string}[];
};
const matches=(scope:Scope,market:string)=>scope==='ALL'||(scope==='CRYPTO'?'crypto':'forex')===market;

export function BybitWatchlist({accountId}:{accountId:string}){
 const [state,setState]=useState<State>(),[scope,setScope]=useState<Scope>('CRYPTO');
 const [symbols,setSymbols]=useState<string[]>([]),[message,setMessage]=useState('Checking account limits…');
 const [busy,setBusy]=useState(false);
 useEffect(()=>{
  let active=true,first=true;
  async function refresh(){
   const {data,error}=await supabase.rpc('my_bybit_watchlist',{p_account:accountId});
   if(!active)return;
   if(error||!Array.isArray(data?.roster)){setState(undefined);setMessage('Account limits unavailable. Refresh before changing this watchlist.');return;}
   setState(data);
   if(first){
    setScope(data.scope);setSymbols(data.symbols??data.roster.filter((r:{market:string})=>matches(data.scope,r.market)).map((r:{symbol:string})=>r.symbol));
    first=false;setMessage('');
   }
  }
  void refresh();const timer=setInterval(()=>{if(!document.hidden)void refresh();},30000);
  return ()=>{active=false;clearInterval(timer);};
 },[accountId]);
 async function save(){
  setBusy(true);
  try{
   const {data,error}=await supabase.rpc('my_bybit_watchlist',{p_account:accountId,p_scope:scope,p_symbols:symbols});
   if(error||data?.scope!==scope||JSON.stringify(data.symbols)!==JSON.stringify(symbols))throw Error();
   setState(data);setMessage('Saved. Review risk and connection health before starting the brain.');
  }catch{setMessage('Save unconfirmed. Pause new entries and refresh the account.');}finally{setBusy(false);}
 }
 return <section className="mt-5 space-y-3 rounded-xl border border-zinc-700 bg-zinc-950/60 p-4 text-sm" aria-label="Bybit Personal watchlist">
  <h3 className="font-semibold">Bybit Personal · one account risk budget</h3>
  {message&&<p role="status" className="text-amber-200">{message}</p>}
  {state&&<>
   <div className="grid gap-3 text-xs sm:grid-cols-3">
    <p>Entries and reservations<br/><strong className="text-lg">{Math.min(state.used,3)} / 3</strong> · {state.confirmed} confirmed</p>
    <p>Bonus entry<br/><strong>{!state.bonus?'Disabled':state.used>3?'1 / 1 reserved or used':state.bonusReady?'0 / 1 · requires exceptional setup':'0 / 1 · requirements unmet'}</strong></p>
    <p>Verified net today<br/><strong>{state.net==null?'Awaiting reconciliation':state.net.toFixed(2)+' USDT'}</strong></p>
   </div>
   <p className="text-xs leading-5 text-zinc-400">{state.day} · Nairobi time. Closing a trade frees position capacity after reconciliation. Daily entries reset at midnight. The account monitor continues while new entries are paused.</p>
   {!state.paused&&<p className="text-amber-200">Pause new entries to edit the watchlist.</p>}
   <fieldset disabled={!state.paused||busy} className="space-y-3">
    <legend className="font-semibold">Markets to consider</legend>
    <div className="flex flex-wrap gap-2">{(Object.keys(labels) as Scope[]).map(k=><button type="button" key={k} aria-pressed={scope===k}
      className={'rounded-lg border px-3 py-2 '+(scope===k?'border-teal-400 bg-teal-950 text-teal-100':'border-zinc-700')}
      onClick={()=>{setScope(k);setSymbols(symbols.filter(s=>state.roster.some(r=>r.symbol===s&&matches(k,r.market))));setMessage('Review and save your selection.');}}>{labels[k]}</button>)}</div>
    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{state.roster.filter(r=>matches(scope,r.market)).map(r=>
     <label key={r.symbol} className="rounded-lg bg-zinc-900 p-3"><input className="mr-2" type="checkbox" checked={symbols.includes(r.symbol)}
      onChange={e=>{setMessage('Unsaved changes');setSymbols(e.target.checked?[...symbols,r.symbol]:symbols.filter(s=>s!==r.symbol));}}/>{r.native}
      <span className="mt-1 block text-xs text-zinc-400">{r.permission}</span></label>)}</div>
    <button type="button" disabled={!symbols.length} onClick={()=>void save()} className="rounded-lg bg-teal-700 px-4 py-2 disabled:opacity-50">Save watchlist</button>
   </fieldset>
   <p className="text-xs text-zinc-400">Selection requests coverage only. Every entry requires permission for this account, available margin and risk checks.</p>
   <details><summary>Recent account decisions</summary>{!state.considered.length&&<p>No account decisions recorded.</p>}
    {state.considered.map((c,i)=><p key={i} className="mt-2 break-words text-xs">{c.symbol} · {c.decision} · {c.reasons.join(', ').replaceAll('_',' ')}</p>)}</details>
  </>}
 </section>;
}
