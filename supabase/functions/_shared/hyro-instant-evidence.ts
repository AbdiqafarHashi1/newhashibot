import {collectBybitPages} from './bybit-managed-protection.ts';
import {HYRO_INSTANT_PRESET,isHyroInstantRules,reviewHyroInstant,type HyroInstantEvidence} from './hyro-instant-program.ts';
import {isAiExecutionSelected,parseAiExecutionAccountPolicy} from './ai-execution-account-policy.ts';

type ReadBybit=(path:string,params:Record<string,string|number|boolean>)=>Promise<any>;
/** One bounded, complete signed-history window. Failure never advances coverage. */
export async function readHyroInstantHistory(read:ReadBybit,from:number,to:number){
 if(!Number.isSafeInteger(from)||!Number.isSafeInteger(to)||from<0||to<from||to-from>=7*86400000)throw Error('HYRO_HISTORY_WINDOW_INVALID');
 const page=(path:string,params:Record<string,string|number|boolean>)=>collectBybitPages(cursor=>read(path,{...params,startTime:from,endTime:to,...(cursor?{cursor}:{})}),5);
 const [transactions,executions,closed]=await Promise.all([
  page('/v5/account/transaction-log',{accountType:'UNIFIED',currency:'USDT',limit:50}),
  page('/v5/execution/list',{category:'linear',limit:100}),
  page('/v5/position/closed-pnl',{category:'linear',limit:100}),
 ]);
 for(const r of transactions){
  const time=Number(r.transactionTime);
  // Bybit documents blank funding on TRADE rows. Keep the original receipt;
  // only its non-applicable funding field may be interpreted as zero.
  const numeric=(key:string)=>typeof r[key]==='string'&&r[key]!==''&&Number.isFinite(Number(r[key]));
  const transfer=typeof r.type==='string'&&['TRANSFER_IN','TRANSFER_OUT'].includes(r.type);
  const funding=numeric('funding')||((r.type==='TRADE'||transfer)&&r.funding==='');
  const fee=numeric('fee')||(transfer&&r.fee==='');
  if(!r.id||typeof r.type!=='string'||!r.type||r.currency!=='USDT'||!Number.isSafeInteger(time)||time<from||time>to||!['change','cashBalance','cashFlow'].every(numeric)||!funding||!fee
   ||Math.abs(Number(r.change)-(Number(r.cashFlow)+Number(r.funding)-Number(r.fee)))>1e-7)throw Error('HYRO_SIGNED_TRANSACTION_REQUIRED');
 }
 for(const r of executions){
  const time=Number(r.execTime),funding=r.execType==='Funding';
  // Funding is a settlement execution, not an entry/exit order. Its fee must
  // later match the signed transaction log; do not drop it from history.
  if(!r.execId||(!funding&&!r.orderId)||!String(r.symbol).endsWith('USDT')||!Number.isSafeInteger(time)||time<from||time>to
   ||funding&&(typeof r.execFee!=='string'||r.execFee===''||!Number.isFinite(Number(r.execFee))))throw Error('HYRO_SIGNED_EXECUTION_REQUIRED');
 }
 for(const r of closed){const time=Number(r.updatedTime);if(!r.orderId||!String(r.symbol).endsWith('USDT')||!Number.isSafeInteger(time)||time<from||time>to)throw Error('HYRO_SIGNED_CLOSED_PNL_REQUIRED');}
 return {from:new Date(from).toISOString(),to:new Date(to).toISOString(),transactions,executions,closed};
}

/** Called only inside the existing credential-bound Bybit monitor after its proof
 * is persisted. No HTTP response or UI request can supply this read transport. */
export async function syncHyroInstantEvidence(db:any,ownership:any,read:ReadBybit,observedAt:string){
 const found=await db.from('connected_execution_accounts').select('*').eq('customer_id',ownership.customer_id)
  .eq('provider','bybit').eq('account_id',ownership.account_id).eq('execution_instance_id',ownership.execution_instance_id)
  .eq('credential_ref',ownership.credential_ref).eq('environment','demo').maybeSingle();
 if(found.error)throw Error('HYRO_ACCOUNT_EVIDENCE_SCOPE_UNAVAILABLE');
 const a=found.data;if(!a||a.policy_overrides?.approved_prop_rules?.firm_profile!==HYRO_INSTANT_PRESET)return {state:'NOT_APPLICABLE'};
 if(!isHyroInstantRules(a.policy_overrides.approved_prop_rules))throw Error('HYRO_SOURCE_PROGRAM_REQUIRED');
 const snapshot=await db.rpc('record_hyro_instant_snapshot',{p_account:a.id,p_observed_at:observedAt});
 if(snapshot.error||!snapshot.data)throw Error('HYRO_SIGNED_SNAPSHOT_NOT_PERSISTED');
 const cursor=await db.rpc('hyro_instant_history_cursor',{p_account:a.id});if(cursor.error||!cursor.data)throw Error('HYRO_HISTORY_CURSOR_REQUIRED');
 const issued=Date.parse(cursor.data.issued_at),until=Date.parse(observedAt),previous=Date.parse(cursor.data.history_until??'');
 const from=Math.max(issued,Number.isFinite(previous)?previous-60000:issued),to=Math.min(until,from+7*86400000-1);
 const h=await readHyroInstantHistory(read,from,to);
 const saved=await db.rpc('record_hyro_instant_history',{p_account:a.id,p_revision:a.policy_overrides.approved_prop_rules.profile_revision,
  p_from:h.from,p_to:h.to,p_transactions:h.transactions,p_executions:h.executions,p_closed:h.closed});
 if(saved.error)throw Error('HYRO_SIGNED_HISTORY_NOT_PERSISTED');
 return {state:to>=until?'CURRENT':'HISTORY_SYNCING',snapshot_id:snapshot.data.id,history_until:h.to};
}

/** Persist the numeric review against the exact immutable evidence fingerprint.
 * Customer entitlement and execution grants remain separate entry authorities. */
export async function refreshHyroInstantReview(db:any,account:any,now=Date.now()){
 const r=account.policy_overrides?.approved_prop_rules;
 if(!isHyroInstantRules(r))throw Error('HYRO_SOURCE_PROGRAM_REQUIRED');
 const loaded=await db.rpc('load_hyro_instant_review_input',{p_account:account.id,p_revision:r.profile_revision});
 if(loaded.error||!loaded.data?.evidence)throw Error('HYRO_COMPLETE_ACCOUNT_EVIDENCE_REQUIRED');
 const evidence={...loaded.data.evidence,now:new Date(now).toISOString()} as HyroInstantEvidence;
 const owner=isAiExecutionSelected(account)?parseAiExecutionAccountPolicy(account.policy_overrides.ai_execution):null;
 const review=reviewHyroInstant(evidence,owner?{mode:owner.harvest_mode,targetPct:owner.harvest_target_pct}:undefined);
 const saved=await db.rpc('record_hyro_instant_review',{p_account:account.id,p_revision:r.profile_revision,p_snapshot:evidence.snapshot_id,p_evidence_hash:loaded.data.evidence_hash,p_review:review});
 if(saved.error||!saved.data)throw Error('HYRO_REVIEW_EVIDENCE_CHANGED');
 return {...saved.data,review:saved.data.review??review,evidence,open_symbols:loaded.data.open_symbols??[],cycle_id:evidence.cycle_id,cycle_number:evidence.cycle_number,
  day_start_equity:evidence.day_start_equity,baseline_balance:evidence.cycle_baseline_balance};
}
