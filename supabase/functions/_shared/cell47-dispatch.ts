import {allowsDemoPropSignal,trialRiskCeiling,isInstantDemo,instantDemoDecision,instantDemoRisk} from './cell47-demo-engine-selection.ts';
import {certifyCell47Mt5Entry,prepareCell47Mt5Draft} from './cell47-mt5.ts';
import {cell47Selection} from './cell47-profile.ts';
import {cell47AccountPlan,planCell47Entry,cell47ReservedStopRisk,cell47ExecutionRisk,type Cell47AccountSnapshot} from './cell47-planner.ts';
import {flattenCell47BybitPosition,ownedCell47Bybit,prepareCell47BybitOrder,reconcileCell47BybitOrder} from './cell47-bybit.ts';
import {cell47TelegramMessage,cell47TelegramOperational} from './cell47-telegram.ts';
import {loadCell47ExecutionAuthority} from './cell47-execution-authority.ts';
import {isHyroInstantRules} from './hyro-instant-program.ts';
import {refreshHyroInstantReview} from './hyro-instant-evidence.ts';

function hyroInstantSnapshot(a:any,cycle:any,items:any[],now:number):Cell47AccountSnapshot&{openStopRiskCash:number;peakEquity:number}{
 const e=cycle?.evidence,age=now-Date.parse(e?.observed_at??'');
 if(!e||e.execution_account_id!==a.id||e.customer_id!==a.customer_id||e.provider_account_identity!==a.provider_account_identity||e.currency!=='USDT'||!(age>=0&&age<=90_000)||!Array.isArray(cycle.open_symbols)||!Array.isArray(e.closed_positions))throw Error('HYRO_CURRENT_ACCOUNT_EVIDENCE_REQUIRED');
 return {equity:e.equity,balance:e.balance,startingBalance:e.binding.initial_balance,dayOpenBalance:e.day_start_equity,
  openSymbols:[...new Set<string>([...cycle.open_symbols,...items.map(i=>String(i.signal.symbol))])],grossNotional:e.gross_notional,openStopRiskCash:e.open_stop_risk_cash,
  pendingEntries:e.open_orders+items.filter(i=>['CLAIMED','DISPATCHED','UNCERTAIN'].includes(i.state)).length,
  fundedReduced:false,recentClosed:e.closed_positions.map((p:any)=>({net:p.net_pnl,closedAt:Date.parse(p.closed_at)})),
  bookedMonthProfit:e.balance-e.cycle_baseline_balance,monthEnd:false,monthLocked:cycle.state!=='ACTIVE',now,peakEquity:e.equity,fixedDailyLossBasis:true};
}

export async function sendCell47ManualIntent(db:any,token:string,id:string,request:typeof fetch=fetch){
 if(!await cell47TelegramOperational(db))throw Error('CELL47_TELEGRAM_PAUSED');
 const found=await db.from('cell47_account_intents').select('*').eq('id',id).eq('state','CLAIMED').maybeSingle();
 if(found.error||!found.data||!token)throw Error('CELL47_MANUAL_DELIVERY_NOT_READY');
 const item=found.data;
 const [binding,account]=await Promise.all([
  db.from('telegram_links').select('telegram_user_id').eq('user_id',item.customer_id).eq('status','connected').not('telegram_user_id','is',null).maybeSingle(),
  db.from('connected_execution_accounts').select('policy_overrides,enabled,execution_enabled,runtime_control').eq('id',item.execution_account_id).eq('customer_id',item.customer_id).single(),
 ]);
 const rules=account.data?.policy_overrides?.approved_prop_rules;
 if(binding.error||account.error||!binding.data?.telegram_user_id||rules?.firm_profile!=='BREAKOUT_1STEP_MANUAL'||rules.profile_revision!==item.profile_revision||!item.venue_execution?.entry)
  throw Error('CELL47_MANUAL_DELIVERY_NOT_READY');
 if(account.data.enabled!==true||account.data.execution_enabled!==true||!['START','RESUME'].includes(account.data.runtime_control))throw Error('CELL47_ACCOUNT_ENTRIES_PAUSED');
 const user=String(binding.data.telegram_user_id);
 const payload=cell47TelegramMessage(item.id,user,item.venue_execution.entry,rules.account_stage);
 const sender=await db.from('cell47_account_intents').update({telegram_user_id:user,state:'UNCERTAIN',updated_at:new Date().toISOString()}).eq('id',id).eq('state','CLAIMED').select('id').maybeSingle();
 if(sender.error||!sender.data)throw Error('CELL47_MANUAL_DELIVERY_ALREADY_CLAIMED');
 const result=await request(`https://api.telegram.org/bot${token}/sendMessage`,{
  method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload),signal:AbortSignal.timeout(8000),
 });
 const response=await result.json().catch(()=>null);
 if(!result.ok||!response?.ok||!response.result?.message_id)throw Error('CELL47_MANUAL_DELIVERY_UNCONFIRMED');
 const complete=await db.from('cell47_account_intents').update({state:'DISPATCHED',updated_at:new Date().toISOString()}).eq('id',id).eq('state','UNCERTAIN');
 if(complete.error)throw Error('CELL47_MANUAL_DELIVERY_RECEIPT_FAILED');
 return {success:true};
}

export async function ownedSnapshot(db:any,a:any,rules:any,items:any[],now:number):Promise<Cell47AccountSnapshot&{openStopRiskCash:number;peakEquity:number}>{
 const fresh=new Date(now-90_000).toISOString(),day=new Date(now).toISOString().slice(0,10);
 const [proof,tracking,closed,settlements]=await Promise.all([
  db.from('execution_account_runtime_proof').select('observed_at,account_state')
    .eq('customer_id',a.customer_id).eq('provider',a.provider).eq('account_id',a.account_id)
    .eq('execution_instance_id',a.execution_instance_id).eq('credential_ref',a.credential_ref).eq('environment',a.environment)
    .eq('monitor_status','healthy').gte('observed_at',fresh).lte('observed_at',new Date(now).toISOString()).maybeSingle(),
  db.from('account_observed_risk_tracking').select('*').eq('execution_account_id',a.id).eq('customer_id',a.customer_id).maybeSingle(),
  db.from('account_closed_provider_outcomes').select('closed_at,net_pnl,currency')
    .eq('execution_account_id',a.id).eq('customer_id',a.customer_id).gte('closed_at',rules.approved_at)
    .order('closed_at',{ascending:false}).limit(1000),
  db.from('cell47_account_intents').select('venue_execution').eq('execution_account_id',a.id).eq('customer_id',a.customer_id)
    .eq('profile_revision',rules.profile_revision).eq('state','CLOSED').limit(1000),
 ]);
 const raw=proof.data?.account_state,t=tracking.data;
 if(proof.error||tracking.error||closed.error||settlements.error||settlements.data?.length>=1000||!raw||!t||t.continuity_state!=='OBSERVED'||t.currency!=='USD'||t.tracking_day!==day||
    Date.parse(t.last_observed_at)!==Date.parse(proof.data.observed_at)||!Array.isArray(raw.positions)||!Array.isArray(raw.open_orders)||
    raw.positions.some((p:any)=>!Number.isFinite(Number(p.size??p.quantity)))||
    !Array.isArray(closed.data)||closed.data.length>=1000||closed.data.some((x:any)=>x.currency!=='USD'||!Number.isFinite(Number(x.net_pnl))))
  throw Error('CELL47_CURRENT_ACCOUNT_EVIDENCE_REQUIRED');
 const inFlight=items.filter(i=>['CLAIMED','DISPATCHED','UNCERTAIN'].includes(i.state));
 const positions=raw.positions.filter((p:any)=>Math.abs(Number(p.size??p.quantity))>0);
 if(positions.some((p:any)=>!items.some(i=>i.signal.symbol===p.symbol)))throw Error('CELL47_UNOWNED_ACCOUNT_EXPOSURE');
 // Missing stops must block new entries, not reconciliation of existing orders.
 const openStopRiskCash=positions.length?(()=>{
   try{return cell47ReservedStopRisk(positions.map((p:any)=>{
     const side=String(p.side).toUpperCase();
     if(!['BUY','SELL'].includes(side)||Number(p.position_idx??p.positionIdx)!==0)throw Error('CELL47_OPEN_STOP_EVIDENCE_REQUIRED');
     return {side:side==='BUY'?1:-1,mark:Number(p.markPrice??p.mark_price),stop:Number(p.stopLoss??p.stop_loss),units:Number(p.size??p.quantity)};
   }));}catch{return NaN;}
 })():0;
 const booked=[...closed.data,...(settlements.data??[]).map((x:any)=>x.venue_execution?.settlement).filter((x:any)=>x?.source==='BYBIT_CLOSED_PNL')];
 const daily=new Map<string,number>();
 for(const x of booked){const d=x.closed_at.slice(0,10);daily.set(d,(daily.get(d)??0)+Number(x.net_pnl));}
 const opening=Number(rules.initial_balance);
 const cap=.4*opening*Number(rules.evaluation_target);
 const credited=[...daily.values()].reduce((sum,pnl)=>sum+(pnl>0?Math.min(pnl,cap):pnl),0);
 const notional=positions.reduce((sum:number,p:any)=>sum+Math.abs(Number(p.positionValue??p.notional??(Number(p.size??p.quantity)*Number(p.markPrice??p.mark_price)))),0);
 return {
  equity:Number(t.last_equity),balance:Number(t.last_balance),peakEquity:Number(t.total_peak_equity),startingBalance:opening,dayOpenBalance:Number(t.daily_starting_balance),
  openSymbols:[...new Set<string>([...items,...positions].map(x=>String(x.signal?.symbol??x.symbol)))],
  grossNotional:notional,openStopRiskCash,pendingEntries:inFlight.length+raw.open_orders.filter((o:any)=>!(o.reduceOnly===true||o.reduceOnly==='true'||o.reduce_only===true||o.reduce_only==='true')).length,
  fundedReduced:false,recentClosed:booked.map((x:any)=>({net:Number(x.net_pnl),closedAt:Date.parse(x.closed_at)})),
  bookedMonthProfit:[...daily].filter(([d])=>d.slice(0,7)===day.slice(0,7)).reduce((sum,[,pnl])=>sum+pnl,0),
  monthEnd:false,monthLocked:false,now,creditedEvaluationProfit:credited,
 };
}

export async function drainCell47Accounts(db:any,options:{telegramToken:string;enableBybit:boolean;request?:typeof fetch},now=Date.now()){
 const request=options.request??fetch;
 const pending=await db.from('cell47_account_intents').select('*').eq('state','PENDING').not('signal','cs','{"owner_personal_trial":true}').order('boundary').order('priority').order('execution_account_id').limit(25);
 const open=await db.from('cell47_account_intents').select('*').in('state',['CLAIMED','DISPATCHED','PLACED','UNCERTAIN']).not('signal','cs','{"owner_personal_trial":true}').limit(250);
 if(pending.error||open.error)throw Error('CELL47_INTENT_LOOKUP_FAILED');
 const items:any[]=open.data??[],accounts=new Map<string,any>(),observedAccounts=new Set<string>();
 const result:{id:string;state:string}[]=[];
 const timestamp=new Date(now).toISOString();
 // Keep the risk clock current through quiet hours and month boundaries too.
 const selected=await db.from('connected_execution_accounts').select('*').eq('enabled',true)
  .eq('policy_overrides->approved_prop_rules->>bundle','CELL47_CRYPTO_PROP').in('provider',['MT5_PROP','bybit']).order('id').limit(100);
 if(selected.error)throw Error('CELL47_PROVIDER_ACCOUNT_LOOKUP_FAILED');
 const cycles=new Map<string,any>();
 for(const a of selected.data??[]){
  accounts.set(a.id,a);
  const r=a.policy_overrides.approved_prop_rules;
  if(isHyroInstantRules(r)){
   try{const current=await refreshHyroInstantReview(db,a,now);if(current)cycles.set(a.id,current);}catch{/* Existing native protection/reconciliation still continues below. */}
   observedAccounts.add(a.id);continue;
  }
  const tracked=await db.rpc('track_current_provider_risk',{p_customer:a.customer_id,p_account:a.id});
  if(tracked.error||tracked.data?.state!=='READY')continue;
  observedAccounts.add(a.id);
  if(r.account_stage==='FUNDED'&&!isInstantDemo(a)){
   const funded=await db.rpc('observe_cell47_funded',{p_account:a.id,p_revision:r.profile_revision});
   if(funded.error||!funded.data)continue;
   cycles.set(a.id,funded.data);
   if(a.provider==='MT5_PROP'&&funded.data.state==='CLOSING')
    await db.rpc('queue_cell47_mt5_harvest',{p_account:a.id,p_cycle:funded.data.id});
  }
 }
 const lastFourHours=new Date(Math.floor(now/14_400_000)*14_400_000).toISOString();
 const atrRow=await db.from('cell47_scan_batches').select('h4_atr').eq('boundary',lastFourHours).maybeSingle();
 for(const item of [...items,...(pending.data??[])]){
  try{
   if(!accounts.has(item.execution_account_id)){
    const found=await db.from('connected_execution_accounts').select('*').eq('customer_id',item.customer_id).eq('id',item.execution_account_id).single();
    if(found.error)throw Error('CELL47_AUTHORITY_ACCOUNT_REQUIRED');
    accounts.set(item.execution_account_id,found.data);
   }
   const a=accounts.get(item.execution_account_id),r=a.policy_overrides?.approved_prop_rules;
   const {firm,accountStage,profile}=cell47Selection(r?.firm_profile,r?.account_stage);
   const actualInstant=isHyroInstantRules(r);
   if(r.profile_revision!==item.profile_revision||r.policy_version!==a.policy_version||r.customer_id!==a.customer_id||r.execution_account_id!==a.id)throw Error('CELL47_ACCOUNT_POLICY_CHANGED');
   if(actualInstant&&!cycles.has(a.id)){
    try{const current=await refreshHyroInstantReview(db,a,now);if(current)cycles.set(a.id,current);}catch{if(item.state==='PENDING')throw Error('HYRO_CURRENT_ACCOUNT_EVIDENCE_REQUIRED');}
    observedAccounts.add(a.id);
   }
   if(!actualInstant&&!observedAccounts.has(a.id)&&profile.adapter!=='TELEGRAM_SIGNAL'){
    const tracked=await db.rpc('track_current_provider_risk',{p_customer:a.customer_id,p_account:a.id});
    if((tracked.error||tracked.data?.state!=='READY')&&item.state==='PENDING')throw Error('CELL47_PROVIDER_RISK_CONTINUITY_REQUIRED');
    observedAccounts.add(a.id);
   }
   const bybit=profile.adapter==='BYBIT_API';
   if(item.state==='PENDING'&&item.signal?.custom_demo===true&&(!(now-Date.parse(item.boundary)>=0)||now-Date.parse(item.boundary)>=90000)){
    await db.from('cell47_account_intents').update({state:'EXPIRED',reason:'CUSTOM_SETUP_STALE',updated_at:timestamp}).eq('id',item.id).eq('state','PENDING');continue;
   }
   if(item.state==='PENDING'&&!allowsDemoPropSignal(a,item.signal)){
    await db.from('cell47_account_intents').update({state:'BLOCKED',reason:'DEMO_ENGINE_NOT_SELECTED',updated_at:timestamp}).eq('id',item.id).eq('state','PENDING');continue;
   }
   const instant=isInstantDemo(a);
   if(r.demo_product==='INSTANT'&&!instant&&item.state==='PENDING')throw Error('INSTANT_DEMO_SCOPE_REQUIRED');
   const cycle=cycles.get(a.id);
   if(actualInstant&&item.state==='PENDING'&&(!cycle||cycle.state!=='ACTIVE'||cycle.review?.entryAllowed!==true))throw Error('HYRO_PROGRAM_CYCLE_ENTRY_LOCK');
   if(accountStage==='FUNDED'&&!isInstantDemo(a)&&!cycle&&item.state==='PENDING')throw Error('CELL47_FUNDED_LEDGER_NOT_READY');
   if(profile.adapter==='MT5_BRIDGE'){
    if(item.state!=='PENDING')continue;
    const tracking=await db.from('account_observed_risk_tracking').select('*').eq('execution_account_id',a.id).eq('customer_id',a.customer_id).maybeSingle();
    const snapshot=await db.from('mt5_account_snapshots').select('equity,balance,positions,orders,captured_at')
     .eq('owner_id',a.customer_id).eq('terminal_authenticated',true).eq('currency','USD')
     .eq('account_id',a.provider_account_identity).order('captured_at',{ascending:false}).limit(1).maybeSingle();
    const snap=snapshot.data;
    const track=tracking.data;
    if(snapshot.error||tracking.error||!snap||track?.continuity_state!=='OBSERVED'||track.currency!=='USD'
      ||Date.parse(track.last_observed_at)!==Date.parse(snap.captured_at)||track.tracking_day!==timestamp.slice(0,10)
      ||!(now-Date.parse(snap.captured_at)>=0&&now-Date.parse(snap.captured_at)<=45_000)
      ||!Array.isArray(snap.positions)||!Array.isArray(snap.orders)||snap.orders.length)throw Error('CELL47_MT5_PROVIDER_EVIDENCE_REQUIRED');
    const authority=await loadCell47ExecutionAuthority(db,a,item.signal.engine,Number(snap.equity),now);
    if(firm==='BRIGHT_2STEP'&&r.provider_rules?.contract!=='BRIGHT_2STEP_CURRENT')throw Error('CELL47_BRIGHT_CONTRACT_REQUIRED');
    if(cycle&&cycle.state!=='ACTIVE')throw Error('CELL47_PAYOUT_LOCK');
    if(cycle?.cooldown_until&&Date.parse(cycle.cooldown_until)>now)throw Error('CELL47_FUNDED_LOSS_COOLDOWN');
    const peers=items.filter(i=>i.execution_account_id===a.id);
    const openSymbols=peers.map(i=>String(i.signal.symbol));
    let grossNotional=0,openStopRiskCash=0;
    for(const position of snap.positions){
     if(!peers.some(i=>i.venue_execution?.payload?.symbol===position.symbol&&i.state==='PLACED'))
      throw Error('CELL47_MT5_UNOWNED_ACCOUNT_EXPOSURE');
     const spec=await db.from('mt5_symbol_specs').select('contract_size,tick_size,tick_value,quote_to_account_conversion').eq('account_id',a.provider_account_identity)
      .eq('broker_symbol',position.symbol).maybeSingle();
     const notional=Number(position.quantity)*Number(position.current_price)*Number(spec.data?.contract_size);
     if(spec.error||!Number.isFinite(notional)||notional<=0)throw Error('CELL47_MT5_NOTIONAL_EVIDENCE_REQUIRED');
     grossNotional+=notional;
     const side=String(position.side).toUpperCase(),mark=Number(position.current_price),stop=Number(position.sl),lots=Number(position.quantity);
     const tick=Number(spec.data?.tick_size),tickValue=Number(spec.data?.tick_value),conversion=Number(spec.data?.quote_to_account_conversion);
     if(!['BUY','SELL'].includes(side)||![tick,tickValue,conversion].every(x=>Number.isFinite(x)&&x>0))throw Error('CELL47_OPEN_STOP_EVIDENCE_REQUIRED');
     const rawRisk=cell47ReservedStopRisk([{side:side==='BUY'?1:-1,mark,stop,units:lots*tickValue/tick}]);
     openStopRiskCash+=rawRisk;
     if(!Number.isFinite(openStopRiskCash))throw Error('CELL47_OPEN_STOP_EVIDENCE_REQUIRED');
    }
    const facts={equity:Number(snap.equity),balance:Number(snap.balance),startingBalance:Number(r.initial_balance),
      dayOpenBalance:Number(track.daily_starting_balance),openSymbols,grossNotional,pendingEntries:0,bookedMonthProfit:0,
      fundedReduced:cycle?.funded_reduced===true,recentClosed:[],monthEnd:false,monthLocked:false,now};
    const risk=cell47AccountPlan(firm,accountStage,facts);
    if(risk.action!=='ENTER')throw Error(risk.reason);
    const cappedRisk=cell47ExecutionRisk(firm,facts,Math.min(trialRiskCeiling(a,item.signal,risk.risk),authority.maximumRiskFraction),openStopRiskCash);
    if(!(cappedRisk>0))throw Error('CELL47_DRAWDOWN_HEADROOM_EXHAUSTED');
    const entry=planCell47Entry(firm,item.signal,facts,Number(item.signal.reference),cappedRisk);
    if(!entry)throw Error('CELL47_MT5_ENTRY_INVALID');
    const draft=await prepareCell47Mt5Draft(db,a,entry,now);
    const command=certifyCell47Mt5Entry(a,item,draft,entry,facts.equity,now,authority.liveAuthorized);
    const saved=await db.rpc('enqueue_cell47_mt5_entry',{p_intent:item.id,p_payload:command.payload});
    if(saved.error||!saved.data)throw Error('CELL47_MT5_CERTIFIED_QUEUE_REJECTED');
    items.push({...item,state:'DISPATCHED',venue_execution:{payload:command.payload}});
    result.push({id:item.id,state:'DISPATCHED'});
    continue;
   }
   const siblings=items.filter(i=>i.execution_account_id===a.id);
   if(bybit&&!options.enableBybit&&item.state==='PENDING')throw Error('CELL47_BYBIT_ACTIVATION_DISABLED');

   if(item.state!=='PENDING'){
    if(!bybit)continue;
    const venue=await ownedCell47Bybit(db,a,request);
    // Management continues even with entries disabled. A transient risk read
    // must not prevent native TP1/protection reconciliation.
    const existingLocks=await db.from('cell47_account_locks').select('reason').eq('execution_account_id',a.id)
     .eq('profile_revision',r.profile_revision).in('scope',['STAGE',timestamp.slice(0,10)]).limit(1);
    if(existingLocks.error)throw Error('CELL47_GUARD_LOCK_LOOKUP_FAILED');
    let flattenReason=existingLocks.data?.[0]?.reason??(cycle?.state==='CLOSING'?'PAYOUT_HARVEST':undefined);
    if(actualInstant&&cycle?.review?.shouldFlatten===true)flattenReason=cycle.review.reasons?.[0]??'HYRO_PROGRAM_RISK_LOCK';
    const accountSnapshot=actualInstant?null:await ownedSnapshot(db,a,r,siblings,now).catch(()=>null);
    if(accountSnapshot&&!flattenReason){
     const guard=isInstantDemo(a)?instantDemoDecision({...accountSnapshot,pendingEntries:0}):cell47AccountPlan(firm,accountStage,{...accountSnapshot,pendingEntries:0});
     if(guard.action==='FLATTEN'&&['STATIC_GUARD','DAILY_LOSS_GUARD','DAILY_PROFIT_CAP','EVALUATION_TARGET','INSTANT_DEMO_TARGET','INSTANT_DEMO_EXPOSURE_LIMIT','INSTANT_DEMO_TARGET'].includes(guard.reason)){
      const scope=guard.reason.startsWith('DAILY_')?timestamp.slice(0,10):'STAGE';
      const locked=await db.from('cell47_account_locks').upsert({execution_account_id:a.id,profile_revision:r.profile_revision,scope,reason:guard.reason},{onConflict:'execution_account_id,profile_revision,scope',ignoreDuplicates:true});
      if(locked.error)throw Error('CELL47_GUARD_LOCK_NOT_PERSISTED');
      flattenReason=guard.reason;
     }
    }
    if(!flattenReason&&item.signal?.custom_demo===true&&Number(item.venue_execution?.maximumHoldMs)>0&&now-Date.parse(item.boundary)>=Number(item.venue_execution.maximumHoldMs))flattenReason='CUSTOM_MAXIMUM_HOLD';
    if(flattenReason){
     const closed=await flattenCell47BybitPosition(venue,item);
     if(closed.state==='CLOSED'){
      const saved=await db.rpc('reconcile_cell47_bybit_intent',{p_intent:item.id,p_expected_state:item.state,p_state:'CLOSED',p_execution:closed.execution,p_reason:flattenReason});
      if(saved.error)throw Error('CELL47_BYBIT_FLATTEN_RECEIPT_FAILED');
     }
     result.push({id:item.id,state:closed.state==='CLOSED'?'CLOSED':'FLATTEN_PENDING'});
     continue;
    }
    const observed=await reconcileCell47BybitOrder(venue,item,now,atrRow.data?.h4_atr?.[item.signal.symbol]);
    const saved=await db.rpc('reconcile_cell47_bybit_intent',{p_intent:item.id,p_expected_state:item.state,p_state:observed.state,p_execution:observed.execution});
    if(saved.error)throw Error('CELL47_BYBIT_RECONCILIATION_FAILED');
    result.push({id:item.id,state:observed.state});
    continue;
   }
   if(accountStage==='FUNDED'&&!isInstantDemo(a)){
    if(!cycle)throw Error('CELL47_FUNDED_LEDGER_REQUIRED');
    if(cycle.state!=='ACTIVE')throw Error('CELL47_PAYOUT_LOCK');
    if(cycle.cooldown_until&&Date.parse(cycle.cooldown_until)>now)throw Error('CELL47_FUNDED_LOSS_COOLDOWN');
   }
   const locks=await db.from('cell47_account_locks').select('reason').eq('execution_account_id',a.id).eq('profile_revision',r.profile_revision).in('scope',['STAGE',timestamp.slice(0,10)]).limit(1);
   if(locks.error||locks.data?.length)throw Error('CELL47_GUARD_LOCKED');
   const observedSnapshot=actualInstant?hyroInstantSnapshot(a,cycle,siblings,now):await ownedSnapshot(db,a,r,siblings,now);
   const snapshot={...observedSnapshot,fundedReduced:cycle?.funded_reduced===true};
   const decision=actualInstant?{action:cycle.review.entryAllowed?'ENTER':'HOLD',reason:cycle.review.reasons?.[0]??'HYRO_PROGRAM_CYCLE_ENTRY_LOCK',risk:cycle.review.maximumRiskFraction}:isInstantDemo(a)?instantDemoDecision(snapshot):cell47AccountPlan(firm,accountStage,snapshot);
   if(decision.action!=='ENTER'){
    if(decision.action==='FLATTEN'&&['STATIC_GUARD','DAILY_LOSS_GUARD','DAILY_PROFIT_CAP','EVALUATION_TARGET','INSTANT_DEMO_TARGET','INSTANT_DEMO_EXPOSURE_LIMIT','INSTANT_DEMO_TARGET'].includes(decision.reason)){
     const scope=decision.reason.startsWith('DAILY_')?timestamp.slice(0,10):'STAGE';
     const locked=await db.from('cell47_account_locks').upsert({execution_account_id:a.id,profile_revision:r.profile_revision,scope,reason:decision.reason},{onConflict:'execution_account_id,profile_revision,scope',ignoreDuplicates:true});
     if(locked.error)throw Error('CELL47_GUARD_LOCK_NOT_PERSISTED');
    }
    throw Error(decision.reason);
   }
   const authority=bybit?await loadCell47ExecutionAuthority(db,a,item.signal.engine,snapshot.equity,now):{maximumRiskFraction:Infinity};
   const requested=Math.min(trialRiskCeiling(a,item.signal,decision.risk),authority.maximumRiskFraction);
   const cappedRisk=isInstantDemo(a)?instantDemoRisk(snapshot,requested):cell47ExecutionRisk(firm,snapshot,requested,snapshot.openStopRiskCash);
   if(!(cappedRisk>0))throw Error('CELL47_DRAWDOWN_HEADROOM_EXHAUSTED');
   const entry=planCell47Entry(firm,item.signal,snapshot,Number(item.signal.reference),cappedRisk);
   if(!entry)throw Error('CELL47_PORTFOLIO_SLOT_OR_ENTRY_INVALID');
   if(isInstantDemo(a)){const room=.25*snapshot.startingBalance-snapshot.grossNotional;entry.quantity=Math.min(entry.quantity,Math.max(0,room)/Math.max(entry.reference,entry.fill)/1.01);if(!(entry.quantity>0))throw Error('INSTANT_DEMO_EXPOSURE_LIMIT');}
   const venue=bybit?await ownedCell47Bybit(db,a,request):null;
   const plan=venue?await prepareCell47BybitOrder(venue,item.id,entry,actualInstant?cycle.review.remainingNotional:instant?Math.max(0,.25*snapshot.startingBalance-snapshot.grossNotional):undefined,actualInstant?cycle.review.remainingMargin:undefined):{entry};
   const claim=bybit?await db.rpc('authorize_cell47_bybit_entry',{p_intent:item.id,p_equity:snapshot.equity,p_risk_pct:cappedRisk*100,p_execution:plan})
    :await db.rpc('claim_cell47_account_intent',{p_intent:item.id});
   if(claim.error||!claim.data)throw Error('CELL47_INTENT_NOT_CLAIMED');
   if(!venue){
    const saved=await db.from('cell47_account_intents').update({venue_execution:plan,updated_at:timestamp}).eq('id',item.id).eq('state','CLAIMED').select('id').maybeSingle();
    if(saved.error||!saved.data)throw Error('CELL47_VENUE_JOURNAL_REQUIRED');
   }
   if(venue&&'order' in plan){
    const placed=await venue.post('/v5/order/create',plan.order);
    if(placed?.orderLinkId!==plan.order.orderLinkId||!placed.orderId)throw Error('CELL47_BYBIT_ORDER_UNCONFIRMED');
    const confirmed=await db.from('cell47_account_intents').update({state:'DISPATCHED',updated_at:timestamp}).eq('id',item.id).eq('state','UNCERTAIN');
    if(confirmed.error)throw Error('CELL47_BYBIT_RECEIPT_PERSISTENCE_FAILED');
   }else await sendCell47ManualIntent(db,options.telegramToken,item.id,request);
   items.push({...item,state:'DISPATCHED'});
   result.push({id:item.id,state:'DISPATCHED'});
  }catch(error){
   const reason=error instanceof Error?error.message:'CELL47_DISPATCH_FAILED';
   const safe=/^[A-Z0-9_]{1,96}$/.test(reason)?reason:'CELL47_DISPATCH_FAILED';
   await db.from('cell47_account_intents').update({reason:safe,updated_at:timestamp}).eq('id',item.id);
   result.push({id:item.id,state:safe});
  }
 }
 return result;
}
