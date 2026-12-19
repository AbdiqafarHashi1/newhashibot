import type {EdgeExecutionOwnership} from './execution-ownership.ts';

type Row=Record<string,any>;
// Discovery requires an account observation younger than five minutes. Use
// four-minute clock buckets so a scanner/monitor boundary cannot erase demand.
export const BYBIT_IDLE_MONITOR_INTERVAL_MS=4*60_000;
// The approved demo samples every published plan. Keep its flat observations
// inside track_current_provider_risk's 180-second continuity window, even
// while entries are paused. Only a new native poll can advance that window.
const DEMO_MIRROR_INTERVAL_MS=2*60_000;
const LEDGER_INTERVAL_MS=5*60_000;
const fields=['customer_id','provider','account_id','execution_instance_id','credential_ref','execution_scope_key','environment'] as const;
const sameScope=(row:Row,owner:EdgeExecutionOwnership)=>fields.every(key=>row?.[key]===owner[key]);
const at=(value:unknown)=>typeof value==='string'?Date.parse(value):NaN;

/** Idle scheduling is not native evidence. Only an authenticated scheduled fleet
 * pass may reuse the last successful flat observation to defer work. Explicit
 * entry refreshes, manual checks, baselines and any uncertain state still poll.
 * No proof, heartbeat, account freshness or financial row is written here. */
export async function deferIdleBybitMonitor(db:any,owner:EdgeExecutionOwnership,input:{automatic:boolean;activeStatuses:readonly string[]},now=Date.now()):Promise<Row|null>{
 if(!input.automatic||owner.provider!=='bybit'||!Number.isFinite(now)||!input.activeStatuses.length)return null;
 try{
  const found=await db.from('execution_account_runtime_proof')
   .select('customer_id,provider,account_id,execution_instance_id,credential_ref,execution_scope_key,environment,monitor_status,observed_at,account_state')
   .eq('execution_scope_key',owner.execution_scope_key).maybeSingle();
  const proof=found.data,state=proof?.account_state,snapshot=state?.bybit_snapshot,observed=at(proof?.observed_at);
  if(found.error||!sameScope(proof,owner)||proof.monitor_status!=='healthy'||!Number.isFinite(observed)||observed>now
   ||state?.monitor_health!=='healthy'||state.flat_verified!==true||state.native_reads?.positions!==true||state.native_reads?.orders!==true
   ||state.bybit_positions_count!==0||state.bybit_open_orders_count!==0||state.protections_missing!==0
   ||!Array.isArray(state.warnings)||state.warnings.length!==0
   ||snapshot?.schema!=='bybit-signed-account-snapshot/v1'||at(snapshot.observed_at)!==observed
   ||!Array.isArray(snapshot.positions)||!snapshot.positions.every((p:Row)=>p&&['string','number'].includes(typeof p.size)&&p.size!==''&&Number.isFinite(Number(p.size))&&Number(p.size)===0)
   ||!Array.isArray(snapshot.orders)||snapshot.orders.length!==0)return null;
  let nextPoll=(Math.floor(observed/BYBIT_IDLE_MONITOR_INTERVAL_MS)+1)*BYBIT_IDLE_MONITOR_INTERVAL_MS;
  if(now>=nextPoll)return null;
  const [accounts,checkpoint]=await Promise.all([
   db.from('connected_execution_accounts')
    .select('id,customer_id,provider,account_id,execution_instance_id,credential_ref,environment,account_mode,provider_health,last_synchronized_at,enabled,monitor_enabled')
    .eq('customer_id',owner.customer_id).eq('provider','bybit').eq('account_id',owner.account_id)
    .eq('execution_instance_id',owner.execution_instance_id).eq('credential_ref',owner.credential_ref).eq('environment',owner.environment).limit(2),
   db.from('execution_monitor_heartbeats')
    .select('customer_id,provider,account_id,execution_instance_id,credential_ref,execution_scope_key,environment,success,monitor_status,positions_seen,orders_seen,protections_missing,errors,metadata')
    .eq('execution_scope_key',owner.execution_scope_key).order('started_at',{ascending:false}).limit(1).maybeSingle(),
  ]);
  const a=accounts.data?.[0],h=checkpoint.data,reference=h?.metadata?.native_snapshot_reference,ledger=h?.metadata?.ai_native_ledger_archive;
  // Prop accounts retain their existing monitoring cadence and provider rules.
  if(accounts.error||!Array.isArray(accounts.data)||accounts.data.length!==1||!a?.id||a.account_mode!=='PERSONAL'
   ||a.enabled!==true||a.monitor_enabled!==true||String(a.provider_health).toLowerCase()!=='healthy'||at(a.last_synchronized_at)!==observed
   ||fields.filter(key=>key!=='execution_scope_key').some(key=>a[key]!==owner[key])
   ||checkpoint.error||!sameScope(h,owner)||h.success!==true||h.monitor_status!=='healthy'
   ||h.positions_seen!==0||h.orders_seen!==0||h.protections_missing!==0||!Array.isArray(h.errors)||h.errors.length!==0
   ||reference?.schema!=='owned-runtime-proof-reference/v1'||reference.executionScopeKey!==owner.execution_scope_key||at(reference.observedAt)!==observed)return null;
  const covered=at(ledger?.through);
  if(!['READY','DEFERRED'].includes(ledger?.state)||ledger.executionAuthority!==false||!ledger.archiveId||!ledger.receiptId
   ||at(ledger.observedAt)!==observed||at(ledger.targetThrough)!==observed||!Number.isFinite(covered)||covered>observed
   ||at(ledger.reconciledThrough)!==covered||at(ledger.highWaterThrough)!==covered
   ||ledger.state==='READY'&&covered!==observed
   ||ledger.state==='DEFERRED'&&(ledger.reason!=='AI_NATIVE_LEDGER_MAINTENANCE_NOT_DUE'||at(ledger.nextDueAt)!==covered+LEDGER_INTERVAL_MS))return null;
  // A history backlog or maintenance deadline cannot be hidden by idle mode.
  nextPoll=Math.min(nextPoll,covered+LEDGER_INTERVAL_MS);
  if(now>=nextPoll)return null;
  if(owner.environment==='demo'){
   const admin=await db.from('hashibot_profiles').select('id').eq('id',a.customer_id).eq('role','admin').maybeSingle();
   if(admin.error)return null;
   if(admin.data?.id===a.customer_id){
    const status=await db.rpc('admin_ai_demo_signal_mirror_status',{p_actor:a.customer_id,p_account:a.id});
    if(status.error||!status.data)return null;
    if(status.data.eligible===true&&status.data.enabled===true&&status.data.mode==='SAMPLE_ALL_PUBLISHED'){
     nextPoll=Math.min(nextPoll,(Math.floor(observed/DEMO_MIRROR_INTERVAL_MS)+1)*DEMO_MIRROR_INTERVAL_MS);
     if(now>=nextPoll)return null;
    }
   }
  }
  const pending=await Promise.all([
   db.from('execution_orders').select('id').eq('execution_scope_key',owner.execution_scope_key)
    .eq('environment',owner.environment).in('status',[...input.activeStatuses]).limit(1),
   db.from('crypto_account_execution_truth').select('id').eq('customer_id',owner.customer_id).eq('execution_account_id',a.id)
    .eq('provider','BYBIT').not('lifecycle_state','in','(CLOSED,REJECTED)').limit(1),
   db.from('account_signal_authorization_jobs').select('id').eq('customer_id',owner.customer_id).eq('execution_account_id',a.id)
    .or('state.eq.PENDING,dispatch_state.in.(CLAIMED,UNKNOWN)').limit(1),
  ]);
  if(pending.some(result=>result.error||!Array.isArray(result.data)||result.data.length!==0))return null;
  return {success:true,provider:'bybit',monitor_health:'healthy',state:'DEFERRED',reason:'FLAT_ACCOUNT_POLL_NOT_DUE',
   execution_scope_key:owner.execution_scope_key,environment:owner.environment,observed_at:proof.observed_at,
   next_poll_at:new Date(nextPoll).toISOString(),writes_skipped:true,provider_requests:0,execution_authority:false};
 }catch{
  // Efficiency is optional. A missing checkpoint or failed read must fall back
  // to normal native supervision, never skip or degrade an account by itself.
  return null;
 }
}
