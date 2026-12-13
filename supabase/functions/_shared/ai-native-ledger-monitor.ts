import {AI_NATIVE_LEDGER_MAINTENANCE_MS,maintainAiCryptoNativeLedgerArchive} from './ai-native-ledger-archive.ts';

type Fields=Record<string,any>;
export interface AiNativeLedgerMonitorReceipt {
 state:'SKIPPED'|'READY'|'DEFERRED'|'CATCH_UP_REQUIRED'|'HELD';
 reason?:string;
 observedAt?:string;
 archiveId?:string;
 receiptId?:string;
 through?:string;
 reconciledThrough?:string;
 highWaterThrough?:string;
 targetThrough?:string;
 nextDueAt?:string;
 executionAuthority:false;
}
type Sync=(db:any,account:Fields,proof:Fields)=>Promise<any>;

/** Called only after the monitor has persisted this exact native snapshot.
 * Ledger maintenance is independent of entry/AI switches. A failed history
 * read remains a visible hold for new financial evidence, never an exception
 * that interrupts protection, close reconciliation, or the next account. */
export async function maintainAiNativeLedgerAfterProof(db:any,ownership:Fields,proof:Fields,sync:Sync=maintainAiCryptoNativeLedgerArchive):Promise<AiNativeLedgerMonitorReceipt>{
 try{
  const provider=String(ownership.provider??'').toLowerCase();
  const fields=['customer_id','account_id','execution_instance_id','credential_ref','execution_scope_key'] as const;
  if(!['binance','bybit'].includes(provider)||fields.some(key=>typeof ownership[key]!=='string'||!ownership[key])||
   String(proof.provider??'').toLowerCase()!==provider||fields.some(key=>proof[key]!==ownership[key])||
   String(proof.environment??'').toLowerCase()!==String(ownership.environment??'').toLowerCase()||
   proof.monitor_status!=='healthy'||typeof proof.observed_at!=='string'||!Number.isFinite(Date.parse(proof.observed_at)))throw Error('AI_NATIVE_LEDGER_EXACT_MONITOR_PROOF_REQUIRED');
  const scope=[ownership.customer_id,provider,ownership.account_id,ownership.execution_instance_id].join(':');
  if(scope!==ownership.execution_scope_key)throw Error('AI_NATIVE_LEDGER_EXACT_MONITOR_PROOF_REQUIRED');
  const found=await db.from('connected_execution_accounts').select('*')
   .eq('customer_id',ownership.customer_id).eq('provider',provider).eq('account_id',ownership.account_id)
   .eq('execution_instance_id',ownership.execution_instance_id).eq('credential_ref',ownership.credential_ref)
   .eq('environment',String(ownership.environment).toLowerCase()).limit(2);
  if(found.error||!Array.isArray(found.data)||found.data.length!==1)throw Error('AI_NATIVE_LEDGER_OWNED_MONITOR_ACCOUNT_REQUIRED');
  const account=found.data[0];
  if(!account.id||account.provider!==provider||['customer_id','account_id','execution_instance_id','credential_ref'].some(key=>account[key]!==ownership[key])||
   String(account.environment).toLowerCase()!==String(ownership.environment).toLowerCase())throw Error('AI_NATIVE_LEDGER_OWNED_MONITOR_ACCOUNT_REQUIRED');
  const result=await sync(db,account,proof);
  if(result?.state==='SKIPPED'&&result.reason==='AI_NATIVE_LEDGER_BASELINE_REQUIRED')return {state:'SKIPPED',reason:result.reason,observedAt:proof.observed_at,executionAuthority:false};
  const archive=result?.archive,through=Date.parse(archive?.through),target=Date.parse(proof.observed_at);
  if(!['READY','DEFERRED','CATCH_UP_REQUIRED'].includes(result?.state)||result.scope?.executionAccountId!==account.id||
   !Number.isFinite(through)||through>target||typeof archive.archiveId!=='string'||!archive.archiveId||typeof archive.receiptId!=='string'||!archive.receiptId||
   result.state==='READY'&&(through!==target||archive.state!=='READY'||Date.parse(archive.reconciledThrough)!==target||Date.parse(archive.highWaterThrough)!==target)||
   result.state==='DEFERRED'&&(through>=target||archive.state!=='READY'||Date.parse(archive.reconciledThrough)!==through||Date.parse(archive.highWaterThrough)!==through||
    result.reason!=='AI_NATIVE_LEDGER_MAINTENANCE_NOT_DUE'||Date.parse(result.targetThrough)!==target||Date.parse(result.nextDueAt)!==through+AI_NATIVE_LEDGER_MAINTENANCE_MS||target>=Date.parse(result.nextDueAt))||
   result.state==='CATCH_UP_REQUIRED'&&(through>=target||archive.state!=='PENDING'))throw Error('AI_NATIVE_LEDGER_MONITOR_RECEIPT_REQUIRED');
  const reason=typeof result.reason==='string'&&/^AI_NATIVE_LEDGER_[A-Z0-9_]+$/.test(result.reason)?result.reason:undefined;
  return {state:result.state,reason,observedAt:proof.observed_at,archiveId:archive.archiveId,receiptId:archive.receiptId,through:archive.through,reconciledThrough:archive.reconciledThrough,highWaterThrough:archive.highWaterThrough,targetThrough:proof.observed_at,...(result.state==='DEFERRED'?{nextDueAt:result.nextDueAt}:{}),executionAuthority:false};
 }catch(error){
  const message=error instanceof Error?error.message:String(error),reason=/^AI_NATIVE_LEDGER_[A-Z0-9_]+/.exec(message)?.[0]??'AI_NATIVE_LEDGER_SYNC_UNAVAILABLE';
  return {state:'HELD',reason,observedAt:typeof proof.observed_at==='string'?proof.observed_at:undefined,executionAuthority:false};
 }
}
