import {PERSONAL_CAPITAL_NOTICE} from '../../../supabase/functions/_shared/capital-suitability';
import {useCallback,useEffect,useRef,useState} from 'react';
import {AppLayout} from '../../components/layout/AppLayout';
import {AccountSnapshot} from '../../components/operations/AccountSnapshot';
import {CustomerStrategyAvailability} from '../../components/operations/CustomerStrategyAvailability';
import {HyroInstantStatus} from '../../components/operations/HyroInstantStatus';
import {LiveExecutionPermission} from '../../components/operations/LiveExecutionPermission';
import {HYRO_INSTANT_PRESET} from '../../../supabase/functions/_shared/hyro-instant-program';
import {usePreviewViewer} from '../../contexts/OwnerPreviewContext';
import {supabase} from '../../lib/supabase';
import {usePortalAccess} from '../../lib/portalAccess';
type Account={id:string;customer_id:string;display_label:string;provider:string;environment:string;account_mode:string;policy_profile_id:string|null;policy_version:string|null;policy_preset:string;runtime_control:string;execution_enabled:boolean;policy_overrides?:{approved_prop_rules?:{firm_profile?:string};owner_crypto_personal_trial?:{strategy_lineup?:string[];live_consent?:{expires_at:string;maximum_equity:number;maximum_risk_pct:number;demo_account_id:string}}}};
/** Customers review their accounts and grant/revoke their own live consent.
 * Connection, strategy and risk configuration remain in Admin operations. */
export default function Readiness(){
 const {subject:user}=usePreviewViewer();const userId=user?.id;
 const access=usePortalAccess(userId);
 const [accounts,setAccounts]=useState<Account[]>([]),[error,setError]=useState(''),[loading,setLoading]=useState(true);
 const [reportRevision,setReportRevision]=useState<Record<string,number>>({});const generation=useRef(0);
 const invalidate=useCallback(()=>{generation.current++;},[]);
 const load=useCallback(async()=>{
  const request=++generation.current;if(!userId){setLoading(false);return;}
  try{
   const {data,error:requestError}=await supabase.from('execution_accounts_safe').select('id,customer_id,display_label,provider,environment,account_mode,policy_profile_id,policy_version,policy_preset,runtime_control,execution_enabled,policy_overrides').eq('customer_id',userId);
   if(request!==generation.current)return;
   if(requestError)setError('Account reports could not be loaded.');
   else{setAccounts((data??[]) as Account[]);setError('');}
  }catch{if(request===generation.current)setError('Account reports could not be loaded.');}
  finally{if(request===generation.current)setLoading(false);}
 },[userId]);
 useEffect(()=>{setAccounts([]);setError('');setLoading(true);setReportRevision({});void load();return invalidate;},[load,invalidate]);
 async function permissionChanged(accountId:string){
  // Keep the permission panel mounted so its confirmation and request state are
  // not replaced mid-action. Refresh account data and only remount reports.
  await load();setReportRevision(current=>({...current,[accountId]:(current[accountId]??0)+1}));
 }
 return <AppLayout><main className="mx-auto max-w-6xl space-y-6 p-4 text-zinc-100 sm:p-8">
  <header><h1 className="text-3xl font-bold">My trading accounts</h1><p className="mt-2 text-zinc-400">Start or stop new entries and follow your balances, positions and results. Your assigned strategies and account limits are managed by your administrator.</p></header>
  <p className="text-sm text-amber-200">{PERSONAL_CAPITAL_NOTICE}</p>
  {error&&<p role="alert" className="text-amber-300">{error}</p>}
  {loading?<p>Loading your accounts…</p>:!accounts.length&&!error?<p>No trading accounts have been assigned. Contact support to arrange setup.</p>:accounts.map(a=><article key={a.id} className="min-w-0 space-y-4">
   <h2 className="sr-only">{a.display_label||a.provider}</h2>
   <AccountSnapshot key={`snapshot:${a.id}:${reportRevision[a.id]??0}`} accountId={a.id} compactAccount={a} allowStart={access.execution}/>
   {a.policy_overrides?.approved_prop_rules?.firm_profile===HYRO_INSTANT_PRESET&&<HyroInstantStatus accountId={a.id} customerId={a.customer_id}/>}
   {a.environment==='live'&&<LiveExecutionPermission accountId={a.id} provider={a.provider} mode={a.account_mode} ownerTrial={a.policy_overrides?.owner_crypto_personal_trial} onChanged={()=>permissionChanged(a.id)}/>}
   <details className="rounded-2xl border border-zinc-800 p-5"><summary className="cursor-pointer text-sm font-semibold">Assigned account details</summary><p className="mt-4 text-sm text-zinc-400">{a.provider} · {a.environment} · {a.account_mode.replaceAll('_',' ')}</p><p className="mt-2 break-words text-xs text-zinc-400">Policy: {a.policy_profile_id??'Awaiting assignment'} · {a.policy_version??'—'} · {a.policy_preset}</p><CustomerStrategyAvailability key={`availability:${a.id}:${reportRevision[a.id]??0}`} accountId={a.id}/></details>
  </article>)}
 </main></AppLayout>;
}
