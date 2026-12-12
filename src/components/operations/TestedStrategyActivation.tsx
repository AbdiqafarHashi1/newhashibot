import {EXECUTION_CANONICAL_REVIEWS} from '../../../supabase/functions/_shared/execution-canonical-reviews';
import {useState} from 'react';import {supabase,isSupabaseClientEnabled} from '../../lib/supabase';
import {useAuth} from '../../contexts/AuthContext';import {adminRequestError} from '../../lib/adminRequestError';import {LAUNCH_CANONICAL_REVIEWS} from '../../../supabase/functions/_shared/launch-canonical-reviews';
const names:Record<string,string>={'gold.rsi-trailing-15-48-1.5-5-h96':'Gold RSI trailing · 15m · one ATR after 2R','gold.frontier-compression-15-24-1.5-5-h96':'Gold compression · 15m · 5R · up to 24h','crypto.native-failed-breakout-15-48-3-1.5-ltcusdt-h24-v0.006':'LTC range reversal · 15m','forex.native-rsi2-15-48-2-5-gbpusd-h24-v0.0008':'GBPUSD RSI pullback · 15m','crypto.native-vwap-reclaim-5-24-2-1.5-dogeusdt-h12-v0.006':'DOGE VWAP reclaim · 5m','crypto.launch-rsi2-48-3-3-h72':'Crypto RSI pullback · 4h','crypto.launch-trend-pullback-48-2-3-h72':'Crypto pullback · 4h · shorter hold','forex.native-squeeze-15-48-2-3-usdjpy-h12':'USDJPY compression breakout · 15m','forex.native-sweep-retest-60-16-2-5-usdjpy-h72':'USDJPY liquidity sweep · 1h','gold.native-band-reentry-15-48-3-5':'Gold range re-entry · 15m','forex.native-band-reentry-60-12-2-5':'USDJPY range re-entry · 1h','crypto.launch-trend-pullback-48-1.5-5':'Crypto trend pullback · 4h','gold.native-momentum-15-48-2-5':'Gold momentum · 15m','gold.native-momentum-60-24-2-5':'Gold momentum · 1h'};
export function TestedStrategyActivation() {
  const {session,isAdmin}=useAuth();
  const [selected,setSelected]=useState<string[]>(LAUNCH_CANONICAL_REVIEWS.map(review=>review.strategyId));
  const [pending,setPending]=useState<'reviewed'|'lineup'|null>(null);
  const [notice,setNotice]=useState('');
  const [confirmGlobalScope,setConfirmGlobalScope]=useState(false);
  const connected=Boolean(session&&isAdmin&&isSupabaseClientEnabled);
  async function enable() {
    if(!connected||pending||!selected.length)return;
    setPending('reviewed');setNotice('');
    try {
      const {data,error}=await supabase.functions.invoke('phase-h-authority',{body:{action:'install_tested_demo_strategies',strategies:selected}});
      if(error||data?.state!=='INSTALLED')throw new Error(await adminRequestError(data,error));
      setNotice('Selected shared strategy sources and demo release records were installed. Review channel readiness and each account’s selection before starting execution.');
    } catch(error) {setNotice(error instanceof Error?error.message:'Strategies were not enabled.');}
    finally {setPending(null);}
  }
  async function activateLineup() {
    if(!connected||pending||!confirmGlobalScope)return;
    setPending('lineup');setNotice('');
    try {
      const {data,error}=await supabase.functions.invoke('phase-h-authority',{body:{action:'activate_growth_product_engines'}});
      if(error||data?.state!=='INSTALLED')throw new Error(await adminRequestError(data,error));
      setNotice('The shared product source lineup was installed. Account execution has not been started. Refresh readiness and review affected account selections.');
      setConfirmGlobalScope(false);
    } catch(error) {setNotice(error instanceof Error?error.message:'Shared product source activation was not confirmed.');}
    finally {setPending(null);}
  }
  return <section aria-label="Shared strategy activation" className="rounded-2xl border border-cyan-800 bg-cyan-950/20 p-5">
    <h2 className="text-xl font-bold">Enable tested strategies</h2>
    <p className="mt-2 text-sm leading-6 text-zinc-300">These shared source controls affect signal generation and strategy availability across accounts. Account selections, risk and start/pause controls are managed in Prop & Execution Fleet.</p>
    <div className="mt-4 space-y-3 rounded-xl border border-amber-800/70 p-4">
      <h3 className="font-semibold">Product strategy lineup · global sources</h3>
      <p className="text-sm leading-6 text-zinc-300">Applies the server’s saved product lineup to shared scanner configurations and demo release records. It disables shared sources outside that lineup and refreshes product provisioning references. All accounts using those sources may be affected. Each account keeps its own strategy selection, risk settings and start/pause control.</p>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={confirmGlobalScope} disabled={Boolean(pending)||!connected} onChange={event=>setConfirmGlobalScope(event.target.checked)}/><span>I understand this changes shared sources across all accounts and signal products.</span></label>
      <button type="button" disabled={Boolean(pending)||!connected||!confirmGlobalScope} onClick={()=>void activateLineup()} className="rounded-lg border border-amber-700 px-4 py-2 text-sm font-semibold disabled:opacity-40">{pending==='lineup'?'Applying shared lineup…':'Activate product strategy lineup · global'}</button>
    </div>
    {!connected&&<p className="mt-3 text-sm text-amber-200">An authenticated administrator session and connected backend are required to change shared sources.</p>}
    <h3 className="mt-6 font-semibold">Install selected historical review configurations</h3>
    <p className="mt-2 text-sm leading-6 text-zinc-300">The displayed reviews record positive historical account results in separate periods. Install selected configurations into the shared scanner and demo release inventory. Gold RSI trailing and Gold compression remain optional and start unchecked. Historical results describe the displayed tests; current account permissions determine execution availability.</p>
    <fieldset disabled={Boolean(pending)||!connected} className="mt-4 grid gap-3 sm:grid-cols-3">{EXECUTION_CANONICAL_REVIEWS.map(review=><label key={review.strategyId} className="flex items-start gap-2 text-sm"><input type="checkbox" checked={selected.includes(review.strategyId)} onChange={event=>setSelected(event.target.checked?[...selected,review.strategyId]:selected.filter(id=>id!==review.strategyId))}/><span>{names[review.strategyId]??review.strategyId}<span className="mt-1 block text-xs text-zinc-400">{review.periods.reduce((sum,period)=>sum+period.metrics.closedTrades,0)} closed trades across {review.periods.length} periods</span></span></label>)}</fieldset>
    <details className="mt-5 rounded-xl border border-cyan-900 p-3"><summary className="cursor-pointer text-sm font-semibold">Inspect tested periods and account results</summary>
      <p className="mt-3 text-xs leading-5 text-zinc-400">Each row is a separate historical account replay after modeled costs. Returns belong to the shown period; they are not monthly returns or a combined portfolio result. Dates show the start and exclusive end.</p>
      <div className="mt-3 overflow-x-auto"><table className="w-full text-left text-xs"><caption className="sr-only">Tested strategy account periods</caption><thead><tr className="border-b border-zinc-700"><th className="p-2">Strategy</th><th className="p-2">Period</th><th className="p-2 text-right">Closed trades</th><th className="p-2 text-right">Net return</th><th className="p-2 text-right">Profit factor</th></tr></thead><tbody>{EXECUTION_CANONICAL_REVIEWS.flatMap(review=>review.periods.map(period=><tr key={review.strategyId+period.start} className="border-b border-zinc-800"><th scope="row" className="p-2 font-normal">{names[review.strategyId]??review.strategyId}</th><td className="whitespace-nowrap p-2">{period.start.slice(0,10)} → {period.end.slice(0,10)}</td><td className="p-2 text-right">{period.metrics.closedTrades}</td><td className="p-2 text-right">{period.metrics.netReturnPct.toFixed(2)}%</td><td className="p-2 text-right">{period.metrics.profitFactor?.toFixed(2)??'—'}</td></tr>))}</tbody></table></div>
    </details>
    <button type="button" disabled={Boolean(pending)||!connected||!selected.length} onClick={()=>void enable()} className="mt-5 rounded-lg bg-cyan-700 px-4 py-2 text-sm font-semibold disabled:opacity-40">{pending==='reviewed'?'Enabling…':'Enable selected strategies'}</button>
    {notice&&<p role="status" className="mt-3 text-sm leading-6 text-cyan-200">{notice}</p>}
  </section>;
}
