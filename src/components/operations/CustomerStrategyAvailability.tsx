import {useEffect,useState} from 'react';
import {supabase} from '../../lib/supabase';
type Availability={selected:string[];runtimeControl:string;executionEnabled:boolean;available:{strategyId:string;availability:string;performance:string}[]};
/** Account-scoped operational availability stays separate from observed returns. */
export function CustomerStrategyAvailability({accountId}:{accountId:string}){
 const [data,setData]=useState<Availability|null>(null),[error,setError]=useState('');
 useEffect(()=>{let active=true;setData(null);setError('');void supabase.functions.invoke('phase-h-authority',{body:{action:'account_strategy_availability',execution_account_id:accountId}}).then(({data:r,error:e})=>{if(!active)return;if(e||r?.state!=='LOADED')setError('Current strategy availability could not be loaded.');else setData(r.data as Availability)}).catch(()=>{if(active)setError('Current strategy availability could not be loaded.')});return()=>{active=false}},[accountId]);
 if(error)return <p className="mt-3 text-sm text-amber-200" role="status">{error}</p>;
 if(!data)return <p className="mt-3 text-sm text-zinc-400">Checking strategy availability…</p>;
 const selected=data.available.filter(r=>data.selected.includes(r.strategyId));
 return <section className="mt-4 rounded-lg border border-zinc-800 p-3 text-sm"><h3 className="font-semibold">Scanner strategy availability</h3><p className="mt-1">{data.available.length} owner-approved configurations support this mode and environment; {selected.length} selected.</p><p className="mt-1 text-zinc-400">Performance evidence: external testing reported by the owner. Independent qualification is separate from this approval; your recorded results appear in the account report.</p><p className="mt-1">New entries: {data.executionEnabled&&['START','RESUME'].includes(data.runtimeControl)?'enabled by account control':'paused'} · {data.runtimeControl}</p>{selected.length>0&&<ul className="mt-2 space-y-1 text-xs text-zinc-400">{selected.map(r=><li key={r.strategyId}>{r.strategyId.replace(/^(crypto|forex|gold)\./,'').replaceAll('-',' ')}</li>)}</ul>}</section>;
}
