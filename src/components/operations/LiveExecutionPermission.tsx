import {livePermissionRiskCeiling,PROFILE_AWARE_LIVE_CONSENT} from '../../../supabase/functions/_shared/live-permission-policy';
import {useCallback,useEffect,useRef,useState} from 'react';
import {usePreviewViewer} from '../../contexts/OwnerPreviewContext';
import {supabase} from '../../lib/supabase';
import {phaseHApi} from '../../lib/phaseHApi';

type Demo={id:string;display_label:string;phase_h_certification_status:string};
type Permission={expires_at:string;revoked_at:string|null;maximum_equity:number;maximum_risk_pct:number;demo_account_id:string;certification_run_id:string};
type Roundtrip={id:string;strategy_id:string;strategy_version:string;status:string;protection_state:string;completed_at:string|null;reason_code:string|null};
type OwnerTrial={strategy_lineup?:string[];live_consent?:{expires_at:string;maximum_equity:number;maximum_risk_pct:number;demo_account_id:string}};
const currentProof=(run:Roundtrip)=>run.status==='PASSED'&&run.protection_state==='VERIFIED'&&run.completed_at!==null&&Date.parse(run.completed_at)<=Date.now()&&Date.parse(run.completed_at)>Date.now()-30*86400000;
const explanation:Record<string,string>={
 CURRENT_DEMO_ROUND_TRIP_REQUIRED:'Complete a demo trade with verified protection, closure and provider reporting using these same risk settings first.',
 MATCHING_OWN_DEMO_ACCOUNT_REQUIRED:'Select your own demo account with the same provider and account purpose.',
 REDUCE_LIVE_ACCOUNT_RISK_FIRST:'Save this account’s risk preference at or below the selected live risk cap first.',
 VERIFIED_ACCOUNT_PAYMENT_REQUIRED:'Activate this account’s execution subscription first.',
 CURRENT_LIVE_CAPITAL_LIMIT_REQUIRED:'Your observed account equity exceeds the live capital ceiling, or its observation is stale.',
 EXPLICIT_LIVE_CONSENT_REQUIRED:'Enter the confirmation exactly as shown.',
 PROTECTED_DEMO_ROUND_TRIP_PER_STRATEGY_REQUIRED:'Complete a protected, fully settled demo trade for every selected strategy first.',
 MATCHING_DEMO_LINEUP_REQUIRED:'Use a demo account with the same selected strategies and matching risk settings.',
};

export function LiveExecutionPermission({accountId,provider,mode,ownerTrial,onChanged}:{accountId:string;provider:string;mode:string;ownerTrial?:OwnerTrial;onChanged:()=>Promise<void>}){
 const {subject:user}=usePreviewViewer(),userId=user?.id;
 const generation=useRef(0),lock=useRef(false);
 const [demos,setDemos]=useState<Demo[]>([]),[selected,setSelected]=useState(''),[permission,setPermission]=useState<Permission|null>(null);
 const [maximum,setMaximum]=useState(''),[risk,setRisk]=useState(.25),[confirmation,setConfirmation]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const [roundtrips,setRoundtrips]=useState<Roundtrip[]>([]),[selectedRun,setSelectedRun]=useState('');
 const [evidenceState,setEvidenceState]=useState<'idle'|'loading'|'loaded'|'error'>('idle'),[evidenceRevision,setEvidenceRevision]=useState(0);
 const contextKey=accountId+':'+(userId??''),currentContext=useRef(contextKey);currentContext.current=contextKey;
 const ownerConsent=ownerTrial?.live_consent,ownerRoute=Boolean(ownerTrial);
 const ownerDemo=ownerConsent?.demo_account_id,ownerExpires=ownerConsent?.expires_at,ownerMaximum=ownerConsent?.maximum_equity,ownerRisk=ownerConsent?.maximum_risk_pct;
 const permissionRunId=permission?.certification_run_id;
 const invalidate=useCallback(()=>{generation.current++},[]);
 const refresh=useCallback(async()=>{
  const run=++generation.current;if(!userId)return;
  const [accounts,grant]=await Promise.allSettled([
   supabase.from('execution_accounts_safe').select('id,display_label,phase_h_certification_status').eq('customer_id',userId).eq('provider',provider).eq('account_mode',mode).neq('environment','live'),
   ownerRoute?Promise.resolve({data:null,error:null}):supabase.from('account_live_permissions').select('expires_at,revoked_at,maximum_equity,maximum_risk_pct,demo_account_id,certification_run_id').eq('customer_id',userId).eq('execution_account_id',accountId).maybeSingle(),
  ]);
  if(run!==generation.current)return;
  if(accounts.status==='fulfilled'&&!accounts.value.error){
   const rows=(accounts.value.data??[]) as Demo[];setDemos(rows);
   setSelected(old=>rows.some(d=>d.id===old)?old:rows.find(d=>d.phase_h_certification_status==='PASSED')?.id??rows[0]?.id??'');
  }else{setDemos([]);setSelected('');setMessage('Demo evidence could not be loaded. Refresh this account before authorizing live entries.')}
  if(grant.status==='fulfilled'&&!grant.value.error){
   const p=ownerRoute?(ownerDemo&&ownerExpires&&ownerMaximum!==undefined&&ownerRisk!==undefined?{demo_account_id:ownerDemo,expires_at:ownerExpires,maximum_equity:ownerMaximum,maximum_risk_pct:ownerRisk,revoked_at:null,certification_run_id:''}:null):grant.value.data as Permission|null;
   setPermission(p);
   if(p){setSelected(p.demo_account_id);setMaximum(String(p.maximum_equity));setRisk(Number(p.maximum_risk_pct))}
  }else{setPermission(null);setMessage('Live permission status is unavailable. A missing status does not grant execution.')}
 },[accountId,provider,mode,userId,ownerRoute,ownerDemo,ownerExpires,ownerMaximum,ownerRisk]);
 useEffect(()=>{
  setPermission(null);setDemos([]);setSelected('');setRoundtrips([]);setSelectedRun('');setMessage('');setMaximum('');setRisk(.25);setConfirmation('');void refresh();
  return invalidate;
 },[refresh,invalidate]);
 useEffect(()=>{
  let active=true;setRoundtrips([]);setSelectedRun('');
  if(!userId||!selected||ownerRoute){setEvidenceState('idle');return}
  setEvidenceState('loading');
  void supabase.from('customer_system_certification_runs').select('id,strategy_id,strategy_version,status,protection_state,completed_at,reason_code').eq('customer_id',userId).eq('execution_account_id',selected).order('started_at',{ascending:false}).limit(40).then(result=>{
   if(!active)return;
   if(result.error){setEvidenceState('error');return}
   const records=(result.data??[]) as Roundtrip[];setRoundtrips(records);setEvidenceState('loaded');
   if(permissionRunId&&records.some(record=>record.id===permissionRunId&&currentProof(record)))setSelectedRun(permissionRunId);
  },()=>{if(active)setEvidenceState('error')});
  return()=>{active=false}
 },[accountId,userId,selected,evidenceRevision,permissionRunId,ownerRoute]);
 async function act(revoke=false){
  if(lock.current)return;const actionContext=contextKey;lock.current=true;setBusy(true);setMessage('');
  try{
   const r=revoke?await phaseHApi.revokeLive(accountId):await phaseHApi.authorizeLive(accountId,selected,Number(maximum),risk,confirmation,ownerRoute?undefined:selectedRun||undefined);
   if(currentContext.current!==actionContext)return;
   if(!['AUTHORIZED','REVOKED'].includes(r.state))throw Error(r.reason??'REQUEST_NOT_CONFIRMED');
   setConfirmation('');await refresh();await onChanged();if(currentContext.current!==actionContext)return;
   setMessage(revoke?'New live entries are off. Existing position monitoring continues.':'Live permission recorded. Review the account report, then use Start live execution when ready.');
  }catch(e){
   if(currentContext.current!==actionContext)return;
   const code=e instanceof Error?e.message:'REQUEST_NOT_CONFIRMED';setMessage(explanation[code]??code.replace(/_/g,' ').toLowerCase());
  }finally{lock.current=false;setBusy(false)}
 }
 const riskCeiling=ownerRoute ? .25 : livePermissionRiskCeiling(mode,PROFILE_AWARE_LIVE_CONSENT);
 const current=permission&&!permission.revoked_at&&Date.parse(permission.expires_at)>Date.now();
 const proofAvailable=evidenceState==='loaded'&&roundtrips.some(record=>currentProof(record)&&(!selectedRun||record.id===selectedRun));
 function bridgeSetting(){
  const blob=new Blob(['# Explicit local consent for this terminal. Keep the existing account/bridge configuration.\nMT5_ALLOW_LIVE_EXECUTION=true\n'],{type:'text/plain'}),url=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=url;a.download='hashibridge-live-setting.env';a.click();URL.revokeObjectURL(url);
 }
 return <section className="mt-4 space-y-3 rounded border border-amber-800 p-4">
  <h4 className="font-semibold text-amber-200">Authorize live entries</h4>
  <p className="text-xs text-zinc-400">Live accounts use real money. A verified demo round trip, current strategy approval, your account risk policy and active execution access remain required. Permission does not start trading.</p>
  {current&&<p className="text-xs text-emerald-300">Authorized until {new Date(permission.expires_at).toLocaleString('en-KE',{timeZone:'Africa/Nairobi'})} EAT · equity ceiling {permission.maximum_equity} in this account’s currency · risk cap {permission.maximum_risk_pct}%.</p>}
  <label className="block text-xs">Verified demo account
   <select aria-label="Matching demo account" disabled={busy} value={selected} onChange={e=>setSelected(e.target.value)} className="mt-1 w-full rounded bg-zinc-900 p-2">
    <option value="">Select your demo account</option>{demos.map(d=><option key={d.id} value={d.id}>{d.display_label}{ownerRoute?'':` · ${d.phase_h_certification_status==='PASSED'?'verified round trip':'test evidence pending'}`}</option>)}
   </select>
  </label>
  {ownerRoute?<p className="text-xs text-zinc-400">Protected, fully settled demo trades for each selected strategy are checked when you authorize this account. The same strategy selection and risk settings must be present on your demo account. A losing trade can verify execution correctly.</p>:<>
   <label className="block text-xs">Demo round-trip evidence
    <select aria-label="Demo certification evidence" disabled={busy||evidenceState==='loading'} value={selectedRun} onChange={e=>setSelectedRun(e.target.value)} className="mt-1 w-full rounded bg-zinc-900 p-2">
     <option value="">Newest compatible verified proof</option>{roundtrips.map(r=><option key={r.id} value={r.id} disabled={!currentProof(r)}>{r.strategy_id} · {r.strategy_version} · {r.status}{r.completed_at?` · ${new Date(r.completed_at).toLocaleDateString('en-KE',{timeZone:'Africa/Nairobi'})}`:''}</option>)}
    </select>
   </label>
   <button disabled={busy||!selected||evidenceState==='loading'} onClick={()=>setEvidenceRevision(v=>v+1)} className="text-xs text-cyan-300 underline disabled:opacity-40">Refresh demo evidence</button>
   {evidenceState==='loading'&&<p role="status" className="text-xs text-zinc-400">Loading this account’s demo evidence…</p>}
   {evidenceState==='error'&&<p role="alert" className="text-xs text-amber-200">Demo evidence could not be loaded. Refresh the evidence before authorizing live entries.</p>}
   <p className="text-xs text-zinc-400">Use the same policy and native engine settings on demo and live. Gold Turbo records a round trip after it observes native protection and fully closed broker deals. Each selected Cell47 engine needs its own verified round trip on this demo account; engines without one remain blocked. A losing trade can verify execution correctly.</p>
   {selected&&evidenceState==='loaded'&&roundtrips.length===0&&<p className="text-xs text-amber-200">No round-trip record is available for this demo account yet. Keep its approved demo engine running until a protected trade closes and account synchronization completes.</p>}
   {selected&&evidenceState==='loaded'&&roundtrips.length>0&&!proofAvailable&&<p className="text-xs text-amber-200">A protected, fully closed round trip from the last 30 days is required. Pending, failed or older records cannot authorize this live account.</p>}
  </>}
  <label className="block text-xs">Maximum account equity · account currency<input aria-label="Maximum live equity" disabled={busy} type="number" min="0" step="any" value={maximum} onChange={e=>setMaximum(e.target.value)} className="mt-1 w-full rounded bg-zinc-900 p-2"/></label>
  <p className="text-xs text-zinc-500">Use the currency and equity shown in the account report. New entries stop if observed equity exceeds this ceiling.</p>
  <label className="block text-xs">Maximum risk per trade %<input aria-label="Maximum live risk" disabled={busy} type="number" min="0.1" max={riskCeiling} step="0.05" value={risk} onChange={e=>setRisk(Number(e.target.value))} className="ml-3 w-24 rounded bg-zinc-900 p-2"/></label>
  <label className="block text-xs">Type ENABLE LIVE EXECUTION<input aria-label="Live execution consent" disabled={busy} autoComplete="off" value={confirmation} onChange={e=>setConfirmation(e.target.value)} className="mt-1 w-full rounded bg-zinc-900 p-2"/></label>
  <div className="flex flex-wrap gap-3">
   <button disabled={busy||!selected||confirmation!=='ENABLE LIVE EXECUTION'||!Number.isFinite(Number(maximum))||Number(maximum)<=0||!Number.isFinite(risk)||risk<=0||risk>riskCeiling} onClick={()=>void act()} className="rounded border border-amber-700 px-3 py-2 text-xs disabled:opacity-40">Authorize this live account</button>
   {current&&<button disabled={busy} onClick={()=>void act(true)} className="rounded border border-red-900 px-3 py-2 text-xs text-red-300">Revoke live entries</button>}
  </div>
  {provider.toUpperCase().startsWith('MT5')&&<p className="text-xs text-zinc-400">HashiBridge also requires local consent for the real terminal. <button onClick={bridgeSetting} className="text-cyan-300 underline">Download its live setting</button>, add it to the bridge’s existing environment file and restart the bridge. Login and server checks still apply.</p>}
  {message&&<p role="status" className="text-xs text-amber-200">{message}</p>}
 </section>;
}
