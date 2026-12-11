import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { nativeSpec } from '../../../supabase/functions/_shared/vip-engine/native-catalog';
import { signalCatalog, type SignalControl } from '../../../supabase/functions/_shared/vip-engine/release-catalog';

type Row = SignalControl & { reviewed_symbols: string[]; updated_at: string };
type Performance = { strategy_id: string; confirmations:number; outcomes:number; scored:number; net_r:number|null;
  profit_factor:number|null; customer_confirmations:number; customer_outcomes:number; unresolved:number; customer_scored:number; customer_net_r:number|null; customer_pf:number|null; last_seen:string|null };

function Strategy({ row, stats, refresh }: {row:Row; stats?:Performance; refresh:()=>Promise<void>}) {
  const [symbols,setSymbols]=useState(row.enabled_symbols), [shadow,setShadow]=useState(row.shadow_enabled);
  const [publish,setPublish]=useState(row.publication_enabled), [busy,setBusy]=useState(false), [error,setError]=useState('');
  const spec=signalCatalog[row.strategy_id];
  const native=nativeSpec(row.strategy_id);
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
    <summary className="cursor-pointer">{spec?.label ?? row.strategy_id} · {row.release_status==='ELIGIBLE'?(row.publication_enabled?'Approved · ON':'Approved · OFF'):row.release_status==='REJECTED'?'Unavailable':'Not published'} · {spec?.track} · v{row.version}</summary>
    <p className="my-2 text-sm text-zinc-400">{spec?.frame} · {spec?.hold} · {row.strategy_id}</p>
    <fieldset disabled={busy || row.release_status==='REJECTED'} className="flex flex-wrap gap-3">
      <legend>Enabled instruments</legend>{row.reviewed_symbols.map(s=><label key={s}><input type="checkbox"
        checked={symbols.includes(s)} onChange={e=>setSymbols(e.target.checked?[...symbols,s]:symbols.filter(x=>x!==s))}/> {s}</label>)}
    </fieldset>
    <p className="my-2 text-sm">Eligible for publication · {row.publication_symbols.join(', ') || 'None'}</p>
    <div className="flex flex-wrap items-center gap-4"><label><input type="checkbox" disabled={busy || row.release_status==='REJECTED'}
      checked={shadow} onChange={e=>setShadow(e.target.checked)}/> Private forward testing</label>
      <label><input type="checkbox" disabled={busy || row.release_status!=='ELIGIBLE'}
        checked={publish} onChange={e=>setPublish(e.target.checked)}/> Publish to VIP</label>
      <button disabled={busy || row.release_status==='REJECTED'} className="rounded bg-cyan-800 px-3 py-1 disabled:opacity-50" onClick={()=>void save()}>Save strategy</button></div>
    {native&&row.release_status==='PRIVATE'&&<div className="mt-3 space-y-2 rounded border border-zinc-700 p-3 text-sm"><p>Review the source rules and reference results for the saved enabled instruments before making this strategy available to customers. Reviewing does not turn publication on.</p><textarea aria-label="Publication review evidence" className="w-full rounded bg-zinc-900 p-2" value={evidence} onChange={e=>setEvidence(e.target.value)} placeholder="Record verification evidence and limitations"/><label className="block"><input type="checkbox" checked={reviewed} onChange={e=>setReviewed(e.target.checked)}/> I reviewed the evidence and limitations for this version and saved symbol scope.</label><button disabled={busy||!reviewed||evidence.trim().length<20||!row.enabled_symbols.length} onClick={()=>void review()} className="rounded bg-cyan-800 px-3 py-1 disabled:opacity-50">Approve publication scope</button></div>}
    {stats&&<p className="mt-2 text-sm text-zinc-300">Last 30 days · Private confirmations {stats.confirmations}, closed {stats.outcomes}, unresolved {stats.unresolved},
      {' '}cost-scored {stats.scored}, net {stats.net_r==null?'—':Number(stats.net_r).toFixed(2)+'R'}, PF {stats.profit_factor==null?'—':Number(stats.profit_factor).toFixed(2)}.
      {' '}VIP deliveries · {stats.customer_confirmations} confirmations, {stats.customer_outcomes} results.
      {' '}Delivered references · {stats.customer_scored} cost-scored,
      {' '}net {stats.customer_net_r==null?'—':Number(stats.customer_net_r).toFixed(2)+'R'}, PF {stats.customer_pf==null?'—':Number(stats.customer_pf).toFixed(2)}.
      {stats.last_seen&&' Latest '+new Date(stats.last_seen).toISOString()}</p>}
    {error&&<p role="alert">{error}</p>}
  </details>;
}

export function SignalModeStrategies() {
  const [rows,setRows]=useState<Row[]>(),[stats,setStats]=useState<Performance[]>([]),[error,setError]=useState('');
  async function load() {
    const [config,forward]=await Promise.all([supabase.from('vip_signal_strategy_controls').select('*').order('strategy_id'),
      supabase.rpc('vip_signal_forward_performance')]);
    if(config.error || forward.error) {setError('Signal Mode controls or monitoring could not be loaded.');return;}
    setRows(config.data??[]);setStats(forward.data??[]);setError('');
  }
  const refresh=()=>load().catch(()=>setError('Signal Mode controls are unavailable.'));
  useEffect(()=>{
    void refresh();
    const timer=window.setInterval(()=>{if(!document.hidden)void refresh();},60_000);
    return ()=>window.clearInterval(timer);
  },[]);
  return <section aria-label="Signal Mode strategies" className="space-y-3 rounded-xl border border-zinc-800 p-4">
    <div className="flex items-center justify-between"><h2 className="text-xl font-semibold">Signal Mode strategies</h2><button onClick={()=>void refresh()}>Refresh</button></div>
    <p className="text-sm text-zinc-400">Private results use chart reference prices and modeled costs. Perpetual reference results exclude funding. VIP delivery counts require Telegram receipts.</p>
    {error?<p role="alert">{error}</p>:!rows?<p>Loading strategies…</p>:rows.map(row=><Strategy key={row.strategy_id+row.updated_at}
      row={row} stats={stats.find(s=>s.strategy_id===row.strategy_id)} refresh={load}/>)}
  </section>;
}
