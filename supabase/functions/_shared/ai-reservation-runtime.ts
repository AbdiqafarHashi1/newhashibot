import {observedAiReservationIds,type AiReservationSnapshotProof,type AiReservationTrackedOrder} from './ai-reservation-observation.ts';
import {edgeScopeKey} from './execution-ownership.ts';
import {stableFingerprint} from './strategy-plan.ts';
import {observedAiBybitWallet} from './crypto-ai-objective-evidence.ts';

type Row=Record<string,any>;
const check=(ok:unknown,reason:string):void=>{if(!ok)throw Error(reason);};
const number=(v:unknown)=>v!==null&&v!==undefined&&v!==''&&(typeof v==='number'||typeof v==='string')?Number(v):NaN;
const same=(a:unknown,b:unknown)=>Number.isFinite(number(a))&&Number.isFinite(number(b))&&Math.abs(number(a)-number(b))<=1e-6;

/** Native evidence only; the RPC owns locking, resetting stale observations and transitions. */
export async function reconcileAiReservationObservation(db:any,input:{customerId:string;accountId:string;signalId:string},now=new Date().toISOString()):Promise<{observedDecisionIds:readonly string[];providerEvidenceId:string}> {
  check(input.customerId&&input.accountId&&input.signalId,'AI_RESERVATION_SCOPE_REQUIRED');
  const loaded=await db.rpc('load_production_account_authorization_input',{p_customer_id:input.customerId,p_account_id:input.accountId,p_signal_id:input.signalId});
  check(!loaded.error&&loaded.data?.provider_evidence_id&&loaded.data?.context,'AI_RESERVATION_PROVIDER_CONTEXT_REQUIRED');
  const x=loaded.data,context=x.context;
  const [accountResult,evidenceResult,reservationsResult]=await Promise.all([
    db.from('connected_execution_accounts').select('*').eq('id',input.accountId).eq('customer_id',input.customerId).maybeSingle(),
    db.from('account_policy_evidence').select('*').eq('id',x.provider_evidence_id).eq('execution_account_id',input.accountId).eq('customer_id',input.customerId).maybeSingle(),
    db.from('ai_execution_reservations').select('*').eq('execution_account_id',input.accountId).eq('customer_id',input.customerId).in('state',['RESERVED','SUBMITTED','UNCERTAIN','OBSERVED']).limit(101),
  ]);
  check(!accountResult.error&&accountResult.data&&!evidenceResult.error&&evidenceResult.data&&!reservationsResult.error&&Array.isArray(reservationsResult.data)&&reservationsResult.data.length<=100,'AI_RESERVATION_BOUND_INPUTS_REQUIRED');
  const account:Row=accountResult.data,evidence:Row=evidenceResult.data,reservations:Row[]=reservationsResult.data,provider=String(account.provider).toUpperCase() as AiReservationSnapshotProof['provider'],mt5=provider.startsWith('MT5');
  const nativeId=String(mt5?account.provider_account_identity??'':account.account_id??'');
  check(['BINANCE','BYBIT','MT5_PERSONAL','MT5_PROP'].includes(provider)&&nativeId&&account.environment&&evidence.provider===provider
    &&evidence.execution_instance_id===account.execution_instance_id&&evidence.credential_ref===account.credential_ref
    &&Date.parse(evidence.observed_at)===Date.parse(x.observed_at)&&stableFingerprint(evidence.account_context)===stableFingerprint(context),'AI_RESERVATION_POLICY_PROOF_SCOPE_MISMATCH');
  const scopeKey=mt5?undefined:edgeScopeKey({customer_id:input.customerId,account_id:nativeId,execution_instance_id:String(account.execution_instance_id??''),provider:provider.toLowerCase() as 'binance'|'bybit'});
  let nativeQuery=db.from(mt5?'mt5_account_snapshots':'execution_account_runtime_proof').select('*').eq(mt5?'owner_id':'customer_id',input.customerId).eq('account_id',nativeId);
  if(!mt5)nativeQuery=nativeQuery.eq('provider',provider.toLowerCase()).eq('environment',String(account.environment).toLowerCase()).eq('execution_scope_key',scopeKey).eq('execution_instance_id',account.execution_instance_id).eq('credential_ref',account.credential_ref);
  const nativeResult=await nativeQuery.order(mt5?'captured_at':'observed_at',{ascending:false}).limit(1).maybeSingle();
  check(!nativeResult.error&&nativeResult.data,'AI_RESERVATION_NATIVE_SNAPSHOT_REQUIRED');
  const snapshot:Row=nativeResult.data,raw:Row=mt5?snapshot:snapshot.account_state,observed=String(mt5?snapshot.captured_at:snapshot.observed_at),at=Date.parse(now);
  check(raw&&Number.isFinite(Date.parse(observed))&&Date.parse(observed)<=at&&at-Date.parse(observed)<=30000&&Date.parse(observed)===Date.parse(evidence.observed_at)
    &&evidence.source_reference===`${mt5?'mt5':'crypto'}:${snapshot.id??observed}`,'AI_RESERVATION_NATIVE_SNAPSHOT_CHANGED');
  const nativeBybit=provider==='BYBIT'&&evidence.contract_specification?.account_currency==='USDT'?observedAiBybitWallet(raw):null;
  const finance=mt5?[raw.balance,raw.equity,raw.free_margin]:provider==='BINANCE'?[raw.account_total_wallet_balance,raw.account_total_margin_balance,raw.account_available_balance]:nativeBybit?[nativeBybit.balance,nativeBybit.equity,nativeBybit.freeMargin]:[raw.account_wallet_balance,raw.account_equity,raw.trading_available_balance];
  check(finance.every((v,i)=>same(v,[context.balance,context.equity,context.free_margin][i])),'AI_RESERVATION_NATIVE_FINANCIALS_CHANGED');
  let bridgeId:string|undefined;
  if(mt5){const terminal=await db.from('mt5_accounts').select('id,user_id,bridge_id').eq('id',nativeId).eq('user_id',input.customerId).maybeSingle();check(!terminal.error&&terminal.data?.bridge_id===snapshot.bridge_id&&snapshot.bridge_id,'AI_RESERVATION_NATIVE_BRIDGE_CHANGED');bridgeId=String(snapshot.bridge_id);}
  const nativePositions=mt5?raw.positions:provider==='BINANCE'?raw.open_binance_positions:raw.bybit_snapshot?.positions;
  const nativeOrders=mt5?raw.orders:provider==='BINANCE'?raw.open_binance_orders:raw.bybit_snapshot?.orders;
  const complete=mt5?raw.read_status?.positions===true&&raw.read_status?.orders===true:raw.native_reads?.positions===true&&raw.native_reads?.orders===true&&snapshot.monitor_status==='healthy';
  const proof:AiReservationSnapshotProof={schema:'ai-reservation-native-snapshot/v1',customerId:input.customerId,executionAccountId:input.accountId,providerAccountIdentity:nativeId,provider,environment:String(account.environment).toUpperCase() as AiReservationSnapshotProof['environment'],executionScopeKey:scopeKey,bridgeId,sourceReference:evidence.source_reference,observedAt:observed,positionsComplete:complete&&Array.isArray(nativePositions),ordersComplete:complete&&Array.isArray(nativeOrders),positions:[]};
  if(Array.isArray(nativePositions)){
    proof.positions=nativePositions.filter((p:Row)=>mt5||number(provider==='BINANCE'?p.positionAmt:p.size)!==0).map((p:Row)=>({
      positionId:mt5?String(p.ticket??''):null,positionIdentifier:mt5?String(p.identifier??p.ticket??''):null,symbol:String(p.symbol??''),
      side:mt5?String(p.side).toUpperCase() as 'BUY'|'SELL':provider==='BINANCE'?(number(p.positionAmt)>0?'BUY':'SELL'):String(p.side).toUpperCase() as 'BUY'|'SELL',
      quantity:Math.abs(number(mt5?p.quantity:provider==='BINANCE'?p.positionAmt:p.size)),entryPrice:number(mt5?p.entry_price:provider==='BINANCE'?p.entryPrice:p.avgPrice),
    }));
    if(!mt5&&nativePositions.some((p:Row)=>provider==='BINANCE'?p.positionSide!=='BOTH':number(p.positionIdx)!==0))proof.positionsComplete=false;
  }
  const planIds=[...new Set(reservations.map(r=>r.execution_plan_id))];
  let observedDecisionIds:readonly string[]=[];
  if(planIds.length){
    const [artifacts,transport]=await Promise.all([
      db.from('certified_runtime_artifacts').select('account_id,execution_plan').eq('account_id',input.accountId).in('execution_plan->>execution_plan_id',planIds).limit(101),
      mt5?db.from('mt5_account_execution_truth').select('*').eq('customer_id',input.customerId).eq('execution_account_id',input.accountId).eq('mt5_account_id',nativeId).eq('bridge_id',bridgeId).in('execution_plan_id',planIds).limit(101):
        db.from('execution_orders').select('*').eq('customer_id',input.customerId).eq('account_id',nativeId).eq('execution_scope_key',scopeKey).eq('execution_provider',provider.toLowerCase()).eq('environment',String(account.environment).toLowerCase()).in('raw_exchange_response->>certified_execution_plan_id',planIds).limit(101),
    ]);
    check(!artifacts.error&&Array.isArray(artifacts.data)&&artifacts.data.length<=100&&!transport.error&&Array.isArray(transport.data)&&transport.data.length<=100,'AI_RESERVATION_EXECUTION_RECEIPTS_UNAVAILABLE');
    const tracked:AiReservationTrackedOrder[]=[];
    for(const reservation of reservations){
      const plans=artifacts.data.filter((r:Row)=>r.execution_plan?.execution_plan_id===reservation.execution_plan_id),receipts=transport.data.filter((r:Row)=>(mt5?r.execution_plan_id:r.raw_exchange_response?.certified_execution_plan_id)===reservation.execution_plan_id);
      if(plans.length===1&&receipts.length===1)tracked.push({reservation,executionPlan:plans[0].execution_plan,...(mt5?{mt5Truth:receipts[0]}:{cryptoOrder:receipts[0]})});
    }
    observedDecisionIds=observedAiReservationIds(context,proof,tracked,now);
  }
  // [] is material: previously observed reservations without current proof must
  // return to SUBMITTED. The RPC rechecks freshness under the account lock.
  const marked=await db.rpc('mark_ai_execution_reservations_observed',{p_customer:input.customerId,p_account:input.accountId,p_decision_ids:observedDecisionIds,p_provider_evidence_id:evidence.id});
  check(!marked.error,'AI_RESERVATION_OBSERVATION_NOT_COMMITTED');
  return {observedDecisionIds,providerEvidenceId:String(evidence.id)};
}
