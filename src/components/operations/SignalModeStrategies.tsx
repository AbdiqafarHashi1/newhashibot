import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { nativeSpec } from '../../../supabase/functions/_shared/vip-engine/native-catalog';
import { signalCatalog, type SignalControl } from '../../../supabase/functions/_shared/vip-engine/release-catalog';
import { getAiConsumerProfile,type AiConsumerCatalog } from '../../../supabase/functions/_shared/ai-consumer-profiles';
import {parseAiConsumerProfileEditState} from '../../../supabase/functions/_shared/ai-consumer-profile-editing';
import {telegramAdminAction} from '../../lib/telegramContentPolicy';
import { signalStrategyInMarket, type SignalMarketScope } from '../../hooks/useSignalModeReadiness';

type Row = SignalControl & { reviewed_symbols: string[]; updated_at: string };
type Performance = { strategy_id: string; confirmations:number; outcomes:number; scored:number; net_r:number|null;
  profit_factor:number|null; customer_confirmations:number; customer_outcomes:number; unresolved:number; customer_scored:number; customer_net_r:number|null; customer_pf:number|null; last_seen:string|null };

function Strategy({ row, stats, refresh,catalog }: {row:Row; stats?:Performance; refresh:()=>Promise<void>;catalog:AiConsumerCatalog|null}) {
  const [symbols,setSymbols]=useState(row.enabled_symbols), [shadow,setShadow]=useState(row.shadow_enabled);
  const [publish,setPublish]=useState(row.publication_enabled), [busy,setBusy]=useState(false), [error,setError]=useState('');
  const spec=signalCatalog[row.strategy_id];
  const native=nativeSpec(row.strategy_id);
  const profile=catalog?getAiConsumerProfile(row.strategy_id.startsWith('FX-')?'SIGNAL_FOREX':'SIGNAL_CRYPTO',catalog):null;
  const supportedTrack=spec&&profile?.allowedTracks.some(track=>track===spec.track);
  const [evidence,setEvidence]=useState(''),[reviewed,setReviewed]=useState(false);
  async function review(){setBusy(true);setError('');try{
    const r=await supabase.rpc('review_native_vip_strategy',{p_id:row.strategy_id,p_version:row.version,p_symbols:row.enabled_symbols,p_evidence:evidence,p_updated_at:row.updated_at});
    if(r.error)throw r.error;await refresh();
  }catch(e){setError(e instanceof Error?e.message:'Review failed. Refresh and try again.');}finally{setBusy(false);}}
  async function save() {
    setBusy(true); setError('');
    try {
      const r=await supabase.rpc('configure_vip_signal_strategy',{p_id:row.strategy_id,p_version:row.version,
        p_symbols:symbols,p_shadow:shadow,p_publish:publish,p_updated_at:row.updated_at});
      if(r.error) throw r.error;
      await refresh();
    } catch(e) {setError(e instanceof Error?e.message:'Save failed. Refresh to load the latest configuration.');}
    finally {setBusy(false);}
  }
  return <details className="rounded border border-zinc-800 p-3">
    <summary className="cursor-pointer">{spec?.label ?? row.strategy_id} · {row.release_status==='ELIGIBLE'?(row.publication_enabled?'Source scope approved · switch ON':'Source scope approved · switch OFF'):row.release_status==='REJECTED'?'Unavailable':'Source scope not approved'} · {spec?.track} · v{row.version}</summary>
    <p className="my-2 text-sm text-zinc-400">Source description: {spec?.frame} · {spec?.hold} · {row.strategy_id}</p>
    <p className={`my-2 text-sm ${supportedTrack?'text-zinc-400':'text-amber-200'}`}>{!profile?'Current shared profile is unavailable; new candidate suitability cannot be confirmed.':supportedTrack?'Track supported by '+profile.label+' at revision '+profile.revision+'. Each actual candidate must still supply a frozen holding bound within the profile limit and pass current GPT approval.':'New signals held: this track is outside '+profile.label+'. Existing references retain their original management.'} A source description or publication switch does not establish candidate suitability.</p>
    <fieldset disabled={busy || row.release_status==='REJECTED'} className="flex flex-wrap gap-3">
      <legend>Enabled instruments</legend>{row.reviewed_symbols.map(s=><label key={s}><input type="checkbox"
        checked={symbols.includes(s)} onChange={e=>setSymbols(e.target.checked?[...symbols,s]:symbols.filter(x=>x!==s))}/> {s}</label>)}
    </fieldset>
    <p className="my-2 text-sm">Approved source instrument scope · {row.publication_symbols.join(', ') || 'None'}</p>
    <div className="flex flex-wrap items-center gap-4"><label><input type="checkbox" disabled={busy || row.release_status==='REJECTED'}
      checked={shadow} onChange={e=>setShadow(e.target.checked)}/> Private forward testing</label>
      <label><input type="checkbox" disabled={busy || row.release_status!=='ELIGIBLE'}
        checked={publish} onChange={e=>setPublish(e.target.checked)}/> Allow compatible GPT-approved VIP candidates</label>
      <button disabled={busy || row.release_status==='REJECTED'} className="rounded bg-cyan-800 px-3 py-1 disabled:opacity-50" onClick={()=>void save()}>Save strategy</button></div>
    {native&&row.release_status==='PRIVATE'&&<div className="mt-3 space-y-2 rounded border border-zinc-700 p-3 text-sm"><p>Review the source rules and reference results for the saved enabled instruments. This records source-scope approval only; it does not enable publication or override the standard profile and current GPT approval checks.</p><textarea aria-label="Publication review evidence" className="w-full rounded bg-zinc-900 p-2" value={evidence} onChange={e=>setEvidence(e.target.value)} placeholder="Record verification evidence and limitations"/><label className="block"><input type="checkbox" checked={reviewed} onChange={e=>setReviewed(e.target.checked)}/> I reviewed the evidence and limitations for this version and saved symbol scope.</label><button disabled={busy||!reviewed||evidence.trim().length<20||!row.enabled_symbols.length} onClick={()=>void review()} className="rounded bg-cyan-800 px-3 py-1 disabled:opacity-50">Approve publication scope</button></div>}
    {stats&&<p className="mt-2 text-sm text-zinc-300">Last 30 days · Private confirmations {stats.confirmations}, closed {stats.outcomes}, unresolved {stats.unresolved},
      {' '}cost-scored {stats.scored}, net {stats.net_r==null?'—':Number(stats.net_r).toFixed(2)+'R'}, PF {stats.profit_factor==null?'—':Number(stats.profit_factor).toFixed(2)}.
      {' '}VIP deliveries · {stats.customer_confirmations} confirmations, {stats.customer_outcomes} results.
      {' '}Delivered references · {stats.customer_scored} cost-scored,
      {' '}net {stats.customer_net_r==null?'—':Number(stats.customer_net_r).toFixed(2)+'R'}, PF {stats.customer_pf==null?'—':Number(stats.customer_pf).toFixed(2)}.
      {stats.last_seen&&' Latest '+new Date(stats.last_seen).toISOString()}</p>}
    {error&&<p role="alert">{error}</p>}
  </details>;
}

export function SignalModeStrategies({ market = 'ALL' }: { market?: SignalMarketScope }) {
  const [rows,setRows]=useState<Row[]>(),[stats,setStats]=useState<Performance[]>([]),[error,setError]=useState('');
  const [loading, setLoading] = useState(true),[catalog,setCatalog]=useState<AiConsumerCatalog|null>(null);
  const generation = useRef(0);
  const invalidate = useCallback(() => { generation.current++; }, []);
  const load = useCallback(async () => {
    const request = ++generation.current;
    setLoading(true);
    try {
      const [config,forward,profiles]=await Promise.all([supabase.from('vip_signal_strategy_controls').select('*').order('strategy_id'),
        supabase.rpc('vip_signal_forward_performance'),
        telegramAdminAction('AI_CONSUMER_PROFILE_EDIT_STATE').then(parseAiConsumerProfileEditState).catch(()=>null)]);
      if (request !== generation.current) return;
      if(config.error || forward.error) {setError('Signal Mode controls or monitoring could not be loaded. Check backend deployment and administrator access, then retry.');return;}
      setCatalog(profiles?{revision:profiles.revision,profiles:profiles.catalog}:null);setRows(config.data??[]);setStats(forward.data??[]);setError('');
    } catch {
      if (request === generation.current) setError('Signal Mode controls are unavailable. Retry after checking the connection.');
    } finally { if (request === generation.current) setLoading(false); }
  }, []);
  useEffect(()=>{ void load(); return invalidate; },[load, invalidate]);
  const visible = rows?.filter(row => signalStrategyInMarket(row.strategy_id, market));
  return <section aria-label="Signal Mode strategies" className="space-y-3 rounded-xl border border-zinc-800 p-4">
    <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-xl font-semibold">{market === 'VIP_CRYPTO' ? 'Crypto VIP strategies' : market === 'VIP_FOREX_GOLD' ? 'Forex & Gold VIP strategies' : 'Signal Mode strategies'}</h2><button disabled={loading} className="min-h-10 rounded-lg border border-zinc-700 px-3 py-2 text-sm disabled:opacity-40" onClick={()=>void load()}>{loading ? 'Loading…' : 'Refresh strategies'}</button></div>
    <p className="text-sm text-zinc-400">Private results use chart reference prices and modeled costs. Perpetual reference results exclude funding. VIP delivery counts require Telegram receipts.</p>
    <p className="text-sm text-zinc-400">New Signal Mode candidates use the shared Scalp or Intraday profile. Swing, unbounded and overlong holding contracts are held. The engine checks each plan’s actual deadline without changing its native exits; existing published references continue under their stored contract.</p>
    {error?<p role="alert" className="text-sm text-amber-200">{error}</p>:!visible?<p>Loading strategies…</p>:!visible.length?<p className="text-sm text-zinc-400">No saved strategy controls were returned for this market. Check the deployed release and approved scope.</p>:visible.map(row=><Strategy key={row.strategy_id+row.updated_at}
      row={row} stats={stats.find(s=>s.strategy_id===row.strategy_id)} refresh={load} catalog={catalog}/>)}
  </section>;
}
