import {personalCapitalSuitability} from './capital-suitability.ts';
import {resolveMt5TerminalRoute} from './mt5-account-routing.ts';
const number=(v:unknown)=>v!==null&&v!==undefined&&String(v).trim()!==''&&Number.isFinite(Number(v))?Number(v):null;
const safeRows=(value:unknown,keys:string[])=>Array.isArray(value)?value.slice(0,200).filter(r=>r&&typeof r==='object').map(r=>fields(r,keys)):null;
const fields=(row:Record<string,any>,keys:string[])=>Object.fromEntries(keys.map(k=>[k,row[k]??null]));
/** Safe read model only. No provider-wide wallet fallback and no financial defaults. */
export async function loadAccountOperationsDetail(db:any,customerId:string,accountId:string){
 const result=await db.from('connected_execution_accounts').select('id,customer_id,account_id,provider,account_mode,environment,provider_account_identity,policy_overrides,execution_instance_id,credential_ref,runtime_control,execution_enabled,last_synchronized_at,provider_health,phase_h_readiness').eq('id',accountId).eq('customer_id',customerId).maybeSingle();
 if(result.error||!result.data)throw Error('ACCOUNT_OWNERSHIP_REQUIRED');const account=result.data;
 let raw:Record<string,any>|null=null,observedAt:string|null=null,source:string|null=null;
 let equityHistory:{at:string;equity:number}[]=[];
 if(String(account.provider).toUpperCase().startsWith('MT5')){
  try{
   const route=resolveMt5TerminalRoute(account,customerId);
   const snapshots=()=>db.from('mt5_account_snapshots');
   const [snapshot,history]=await Promise.all([
    snapshots().select('balance,equity,margin,free_margin,floating_pnl,currency,captured_at,positions,orders')
     .eq('account_id',route.mt5AccountId).eq('owner_id',customerId).order('captured_at',{ascending:false}).limit(1).maybeSingle(),
    snapshots().select('captured_at,equity').eq('account_id',route.mt5AccountId).eq('owner_id',customerId)
     .order('captured_at',{ascending:false}).limit(48),
   ]);
   if(snapshot.error)throw snapshot.error;
   raw=snapshot.data;observedAt=raw?.captured_at??null;source='MT5_TERMINAL_SNAPSHOT';
   equityHistory=(history.data??[]).flatMap((row:Record<string,any>)=>{
    const equity=number(row.equity);return equity===null||typeof row.captured_at!=='string'?[]:[{at:row.captured_at,equity}];
   }).reverse();
  }catch(e){if(!(e instanceof Error)||!e.message.startsWith('MT5_'))throw e;}

 }else{
  const proof=await db.from('execution_account_runtime_proof').select('account_state,observed_at').eq('customer_id',customerId).eq('account_id',account.account_id).eq('execution_instance_id',account.execution_instance_id).eq('credential_ref',account.credential_ref).eq('provider',String(account.provider).toLowerCase()).eq('environment',account.environment).order('observed_at',{ascending:false}).limit(1).maybeSingle();if(proof.error)throw proof.error;raw=proof.data?.account_state??null;observedAt=proof.data?.observed_at??null;source='ACCOUNT_PROVIDER_MONITOR';
 }
 const provider=String(account.provider).toUpperCase(),finance=raw?provider.startsWith('MT5')?{balance:number(raw.balance),equity:number(raw.equity),freeMargin:number(raw.free_margin),usedMargin:number(raw.margin),unrealizedPnl:number(raw.floating_pnl),currency:raw.currency??null}:provider==='BINANCE'?{balance:number(raw.account_total_wallet_balance),equity:number(raw.account_total_margin_balance),freeMargin:number(raw.account_available_balance),usedMargin:number(raw.account_initial_margin),unrealizedPnl:number(raw.unrealized_pnl??raw.pnl_snapshot?.unrealized_pnl),currency:raw.provider_account_currency??null}:{balance:number(raw.account_wallet_balance),equity:number(raw.account_equity),freeMargin:number(raw.trading_available_balance),usedMargin:number(raw.account_initial_margin),unrealizedPnl:number(raw.account_unrealized_pnl),currency:raw.account_currency??null}:null;
 const [decisions,incidents,artifacts,outcomes,entitlements,dispatches,certifications]=await Promise.all([
 db.from('execution_account_policy_decisions').select('id,decision,reason_codes,authorized_risk_pct,approved_quantity,policy_version,created_at').eq('customer_id',customerId).eq('execution_account_id',accountId).order('created_at',{ascending:false}).limit(20),
 db.from(provider.startsWith('MT5')?'mt5_account_execution_truth':'crypto_account_execution_truth').select('id,symbol,lifecycle_state,incident_code,updated_at').eq('customer_id',customerId).eq('execution_account_id',accountId).in('lifecycle_state',['SUBMISSION_UNCERTAIN','RECONCILING','PROTECTION_INCIDENT','SAFETY_CLOSING']).order('updated_at',{ascending:false}).limit(20),
 db.from('certified_runtime_artifacts').select('id,evaluation_id,execution_plan,created_at').eq('account_id',accountId).eq('risk_decision->account->>customer_id',customerId).order('created_at',{ascending:false}).limit(10),
 db.from('account_closed_provider_outcomes').select('id,provider,closed_at,currency,net_pnl,source,source_ids').eq('customer_id',customerId).eq('execution_account_id',accountId).order('closed_at',{ascending:false}).limit(50),
 db.from('phase_h_entitlements').select('id,state,source,valid_until,product_code').eq('customer_id',customerId).eq('execution_account_id',accountId).order('created_at',{ascending:false}).limit(10),
 db.from('account_signal_authorization_jobs').select('id,signal_id,decision_id,state,last_error,dispatch_state,dispatch_receipt,updated_at').eq('customer_id',customerId).eq('execution_account_id',accountId).order('updated_at',{ascending:false}).limit(20),
 db.from('customer_system_certification_runs').select('id,status,provider,environment,symbol,protection_state,reason_code,started_at,completed_at').eq('customer_id',customerId).eq('execution_account_id',accountId).order('created_at',{ascending:false}).limit(10)
 ]);
 for(const r of [decisions,incidents,artifacts,outcomes,entitlements,dispatches,certifications])if(r.error)throw Error('ACCOUNT_DETAIL_READ_FAILED');
 const positionKeys=['ticket','identifier','symbol','side','type','size','volume','quantity','qty','positionAmt','entry_price','price_open','entryPrice','mark_price','markPrice','current_price','unrealized_pnl','unRealizedProfit','profit','stop_loss','take_profit','sl','tp','leverage'];
 const orderKeys=['ticket','symbol','side','type','order_id','orderId','qty','volume','volume_current','origQty','price','trigger_price','stopPrice','reduce_only','reduceOnly','status'];
 const positions=safeRows(raw?(provider==='BINANCE'?raw.provider_position_risk??raw.open_binance_positions:raw.positions):null,positionKeys);
 if(positions?.length&&account.policy_overrides?.approved_prop_rules?.bundle==='CELL47_CRYPTO_PROP'){
  const active=await db.from('cell47_account_intents').select('signal,venue_execution').eq('customer_id',customerId)
   .eq('execution_account_id',accountId).eq('state','PLACED').limit(10);
  for(const position of positions){
   const matches=(active.data??[]).filter((intent:any)=>(
    provider.startsWith('MT5')?intent.venue_execution?.payload?.symbol:intent.signal?.symbol
   )===position.symbol);
   const engine=matches.length===1?matches[0].signal?.engine:null;
   if(['C1_FVG','C2_DONCHIAN','C6_EMA20_50_PULLBACK'].includes(engine))position.engine=engine.split('_')[0];
  }
 }
 const orders=safeRows(raw?(provider==='BINANCE'?raw.open_binance_orders:provider==='BYBIT'?raw.open_orders:raw.orders):null,orderKeys);
 const riskState=await db.from('account_risk_state').select('equity_phase,base_risk_pct,applied_risk_pct,block_reason,observed_at').eq('execution_account_id',accountId).eq('customer_id',customerId).maybeSingle();
 return {runtime:{control:account.runtime_control??null,executionEnabled:account.execution_enabled===true,providerHealth:account.provider_health??null,lastSynchronizedAt:account.last_synchronized_at??null,readiness:account.phase_h_readiness??null},capitalSuitability:personalCapitalSuitability(account.account_mode,finance?.equity,finance?.currency),assignedStrategies:account.policy_overrides?.policy_configuration?.allowedStrategies??[],riskState:riskState.error||!riskState.data?null:fields(riskState.data,['equity_phase','base_risk_pct','applied_risk_pct','block_reason','observed_at']),observedAt,source,finance,equityHistory,positions,orders,dispatches:dispatches.data??[],certifications:certifications.data??[],outcomes:outcomes.data??[],entitlements:entitlements.data??[],truncated:{positions:positions?.length===200,orders:orders?.length===200,outcomes:outcomes.data?.length===50},policy:fields(account.policy_overrides?.policy_configuration??{},['riskPerTradePct','maxOpenRiskPct','maxLeverage','maxConcurrentPositions','maxDailyDrawdownPct','maxTotalDrawdownPct','allowedSymbols','allowedStrategies','allowedSessions','lossResponse']),decisions:decisions.data??[],incidents:incidents.data??[],plans:(artifacts.data??[]).map((x:any)=>({id:x.id,createdAt:x.created_at,evaluationId:x.evaluation_id,executionPlanId:x.execution_plan?.execution_plan_id??null,status:x.execution_plan?.status??null}))};
}
