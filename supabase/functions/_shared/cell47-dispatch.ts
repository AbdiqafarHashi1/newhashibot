import {prepareCell47Mt5Draft} from './cell47-mt5.ts';
import {cell47Risk,cell47Selection} from './cell47-profile.ts';
import {cell47AccountPlan,planCell47Entry,type Cell47AccountSnapshot} from './cell47-planner.ts';
import {flattenCell47BybitPosition,ownedCell47Bybit,prepareCell47BybitOrder,reconcileCell47BybitOrder} from './cell47-bybit.ts';
import {cell47TelegramMessage} from './cell47-telegram.ts';

export async function sendCell47ManualIntent(db:any,token:string,id:string,request:typeof fetch=fetch){
 const found=await db.from('cell47_account_intents').select('*').eq('id',id).eq('state','CLAIMED').maybeSingle();
 if(found.error||!found.data||!token)throw Error('CELL47_MANUAL_DELIVERY_NOT_READY');
 const item=found.data;
 const [binding,account]=await Promise.all([
  db.from('telegram_links').select('telegram_user_id').eq('user_id',item.customer_id).eq('status','connected').not('telegram_user_id','is',null).maybeSingle(),
  db.from('connected_execution_accounts').select('policy_overrides').eq('id',item.execution_account_id).eq('customer_id',item.customer_id).single(),
 ]);
 const rules=account.data?.policy_overrides?.approved_prop_rules;
 if(binding.error||account.error||!binding.data?.telegram_user_id||rules?.firm_profile!=='BREAKOUT_1STEP_MANUAL'||rules.profile_revision!==item.profile_revision||!item.venue_execution?.entry)
  throw Error('CELL47_MANUAL_DELIVERY_NOT_READY');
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

async function ownedSnapshot(db:any,a:any,rules:any,items:any[],now:number):Promise<Cell47AccountSnapshot>{
 const fresh=new Date(now-90_000).toISOString(),day=new Date(now).toISOString().slice(0,10);
 const [proof,tracking,closed]=await Promise.all([
  db.from('execution_account_runtime_proof').select('observed_at,account_state')
    .eq('customer_id',a.customer_id).eq('provider',a.provider).eq('account_id',a.account_id)
    .eq('execution_instance_id',a.execution_instance_id).eq('credential_ref',a.credential_ref)
    .eq('monitor_status','healthy').gte('observed_at',fresh).lte('observed_at',new Date(now).toISOString()).maybeSingle(),
  db.from('account_observed_risk_tracking').select('*').eq('execution_account_id',a.id).eq('customer_id',a.customer_id).maybeSingle(),
  db.from('account_closed_provider_outcomes').select('closed_at,net_pnl,currency')
    .eq('execution_account_id',a.id).eq('customer_id',a.customer_id).gte('closed_at',rules.approved_at)
    .order('closed_at',{ascending:false}).limit(1000),
 ]);
 const raw=proof.data?.account_state,t=tracking.data;
 if(proof.error||tracking.error||closed.error||!raw||!t||t.continuity_state!=='OBSERVED'||t.currency!=='USD'||t.tracking_day!==day||
    Date.parse(t.last_observed_at)!==Date.parse(proof.data.observed_at)||!Array.isArray(raw.positions)||!Array.isArray(raw.open_orders)||
    raw.positions.some((p:any)=>!Number.isFinite(Number(p.size??p.quantity)))||
    !Array.isArray(closed.data)||closed.data.length>=1000||closed.data.some((x:any)=>x.currency!=='USD'||!Number.isFinite(Number(x.net_pnl))))
  throw Error('CELL47_CURRENT_ACCOUNT_EVIDENCE_REQUIRED');
 const inFlight=items.filter(i=>['CLAIMED','DISPATCHED','UNCERTAIN'].includes(i.state));
 const positions=raw.positions.filter((p:any)=>Math.abs(Number(p.size??p.quantity))>0);
 if(positions.some((p:any)=>!items.some(i=>i.signal.symbol===p.symbol)))throw Error('CELL47_UNOWNED_ACCOUNT_EXPOSURE');
 const daily=new Map<string,number>();
 for(const x of closed.data){const d=x.closed_at.slice(0,10);daily.set(d,(daily.get(d)??0)+Number(x.net_pnl));}
 const opening=Number(rules.initial_balance);
 const cap=.4*opening*Number(rules.evaluation_target);
 const credited=[...daily.values()].reduce((sum,pnl)=>sum+(pnl>0?Math.min(pnl,cap):pnl),0);
 const notional=positions.reduce((sum:number,p:any)=>sum+Math.abs(Number(p.positionValue??p.notional??(Number(p.size??p.quantity)*Number(p.markPrice??p.mark_price)))),0);
 return {
  equity:Number(t.last_equity),balance:Number(t.last_balance),startingBalance:opening,dayOpenBalance:Number(t.daily_starting_balance),
  openSymbols:[...new Set<string>([...items,...positions].map(x=>String(x.signal?.symbol??x.symbol)))],
  grossNotional:notional,pendingEntries:inFlight.length+raw.open_orders.filter((o:any)=>!(o.reduceOnly===true||o.reduceOnly==='true'||o.reduce_only===true||o.reduce_only==='true')).length,
  fundedReduced:false,recentClosed:closed.data.map((x:any)=>({net:Number(x.net_pnl),closedAt:Date.parse(x.closed_at)})),
  bookedMonthProfit:[...daily].filter(([d])=>d.slice(0,7)===day.slice(0,7)).reduce((sum,[,pnl])=>sum+pnl,0),
  monthEnd:false,monthLocked:false,now,creditedEvaluationProfit:credited,
 };
}

export async function drainCell47Accounts(db:any,options:{telegramToken:string;enableBybit:boolean;request?:typeof fetch},now=Date.now()){
 const request=options.request??fetch;
 const pending=await db.from('cell47_account_intents').select('*').eq('state','PENDING').order('boundary').order('priority').order('execution_account_id').limit(25);
 const open=await db.from('cell47_account_intents').select('*').in('state',['CLAIMED','DISPATCHED','PLACED','UNCERTAIN']).limit(250);
 if(pending.error||open.error)throw Error('CELL47_INTENT_LOOKUP_FAILED');
 const items:any[]=open.data??[],accounts=new Map<string,any>();
 const result:{id:string;state:string}[]=[];
 const timestamp=new Date(now).toISOString();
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
   if(r.profile_revision!==item.profile_revision||r.policy_version!==a.policy_version||r.customer_id!==a.customer_id||r.execution_account_id!==a.id)throw Error('CELL47_ACCOUNT_POLICY_CHANGED');
   const bybit=profile.adapter==='BYBIT_API';
   if(profile.adapter==='MT5_BRIDGE'){
    const snapshot=await db.from('mt5_account_snapshots').select('equity,positions,orders,captured_at')
     .eq('account_id',a.provider_account_identity).order('captured_at',{ascending:false}).limit(1).maybeSingle();
    const snap=snapshot.data;
    if(snapshot.error||!snap||!(now-Date.parse(snap.captured_at)>=0&&now-Date.parse(snap.captured_at)<=45_000)
      ||!Array.isArray(snap.positions)||!Array.isArray(snap.orders)||snap.positions.length||snap.orders.length)throw Error('CELL47_MT5_FLAT_PREVIEW_EVIDENCE_REQUIRED');
    if(accountStage==='FUNDED')throw Error('CELL47_FUNDED_LEDGER_REQUIRED');
    const risk=cell47Risk(firm,accountStage,Number(snap.equity),Number(r.initial_balance),false).risk;
    const entry=planCell47Entry(firm,item.signal,{openSymbols:[],equity:Number(snap.equity),grossNotional:0},Number(item.signal.reference),risk);
    if(!entry)throw Error('CELL47_MT5_ENTRY_PREVIEW_INVALID');
    const draft=await prepareCell47Mt5Draft(db,a,entry,now);
    const saved=await db.from('cell47_account_intents').update({venue_execution:draft,reason:'CELL47_MT5_CERTIFIED_PLAN_REQUIRED'}).eq('id',item.id).eq('state','PENDING');
    if(saved.error)throw Error('CELL47_MT5_DRAFT_PERSISTENCE_FAILED');
    result.push({id:item.id,state:'CELL47_MT5_CERTIFIED_PLAN_REQUIRED'});
    continue;
   }
   const siblings=items.filter(i=>i.execution_account_id===a.id);
   if(bybit&&!options.enableBybit&&item.state==='PENDING')throw Error('CELL47_BYBIT_ACTIVATION_DISABLED');
   if(bybit&&a.environment==='live'&&item.state==='PENDING')throw Error('CELL47_LIVE_NATIVE_CERTIFICATION_REQUIRED');
   if(item.state!=='PENDING'){
    if(!bybit)continue;
    const venue=await ownedCell47Bybit(db,a,request);
    // Management continues even with entries disabled. A transient risk read
    // must not prevent native TP1/protection reconciliation.
    const existingLocks=await db.from('cell47_account_locks').select('reason').eq('execution_account_id',a.id)
     .eq('profile_revision',r.profile_revision).in('scope',['STAGE',timestamp.slice(0,10)]).limit(1);
    if(existingLocks.error)throw Error('CELL47_GUARD_LOCK_LOOKUP_FAILED');
    let flattenReason=existingLocks.data?.[0]?.reason;
    const accountSnapshot=await ownedSnapshot(db,a,r,siblings,now).catch(()=>null);
    if(accountSnapshot&&!flattenReason){
     const guard=cell47AccountPlan(firm,accountStage,{...accountSnapshot,pendingEntries:0});
     if(guard.action==='FLATTEN'&&['STATIC_GUARD','DAILY_LOSS_GUARD','DAILY_PROFIT_CAP','EVALUATION_TARGET'].includes(guard.reason)){
      const scope=guard.reason.startsWith('DAILY_')?timestamp.slice(0,10):'STAGE';
      const locked=await db.from('cell47_account_locks').upsert({execution_account_id:a.id,profile_revision:r.profile_revision,scope,reason:guard.reason},{onConflict:'execution_account_id,profile_revision,scope',ignoreDuplicates:true});
      if(locked.error)throw Error('CELL47_GUARD_LOCK_NOT_PERSISTED');
      flattenReason=guard.reason;
     }
    }
    if(flattenReason){
     const closed=await flattenCell47BybitPosition(venue,item);
     if(closed==='CLOSED'){
      const saved=await db.from('cell47_account_intents').update({state:'CLOSED',reason:flattenReason,updated_at:timestamp}).eq('id',item.id).eq('state',item.state);
      if(saved.error)throw Error('CELL47_BYBIT_FLATTEN_RECEIPT_FAILED');
     }
     result.push({id:item.id,state:closed==='CLOSED'?'CLOSED':'FLATTEN_PENDING'});
     continue;
    }
    const observed=await reconcileCell47BybitOrder(venue,item,now,atrRow.data?.h4_atr?.[item.signal.symbol]);
    const saved=await db.from('cell47_account_intents').update({state:observed.state,venue_execution:observed.execution,updated_at:timestamp}).eq('id',item.id).eq('state',item.state);
    if(saved.error)throw Error('CELL47_BYBIT_RECONCILIATION_FAILED');
    result.push({id:item.id,state:observed.state});
    continue;
   }
   // Funded entry requires a continuous native payout/throttle ledger.
   if(accountStage==='FUNDED')throw Error('CELL47_FUNDED_LEDGER_REQUIRED');
   const locks=await db.from('cell47_account_locks').select('reason').eq('execution_account_id',a.id).eq('profile_revision',r.profile_revision).in('scope',['STAGE',timestamp.slice(0,10)]).limit(1);
   if(locks.error||locks.data?.length)throw Error('CELL47_GUARD_LOCKED');
   const snapshot=await ownedSnapshot(db,a,r,siblings,now);
   const decision=cell47AccountPlan(firm,accountStage,snapshot);
   if(decision.action!=='ENTER'){
    if(decision.action==='FLATTEN'&&['STATIC_GUARD','DAILY_LOSS_GUARD','DAILY_PROFIT_CAP','EVALUATION_TARGET'].includes(decision.reason)){
     const scope=decision.reason.startsWith('DAILY_')?timestamp.slice(0,10):'STAGE';
     const locked=await db.from('cell47_account_locks').upsert({execution_account_id:a.id,profile_revision:r.profile_revision,scope,reason:decision.reason},{onConflict:'execution_account_id,profile_revision,scope',ignoreDuplicates:true});
     if(locked.error)throw Error('CELL47_GUARD_LOCK_NOT_PERSISTED');
    }
    throw Error(decision.reason);
   }
   const entry=planCell47Entry(firm,item.signal,snapshot,Number(item.signal.reference),decision.risk);
   if(!entry)throw Error('CELL47_PORTFOLIO_SLOT_OR_ENTRY_INVALID');
   const venue=bybit?await ownedCell47Bybit(db,a,request):null;
   const plan=venue?await prepareCell47BybitOrder(venue,item.id,entry):{entry};
   const claim=await db.rpc('claim_cell47_account_intent',{p_intent:item.id});
   if(claim.error||!claim.data)throw Error('CELL47_INTENT_NOT_CLAIMED');
   const saved=await db.from('cell47_account_intents').update({venue_execution:plan,...(venue?{state:'UNCERTAIN'}:{}),updated_at:timestamp}).eq('id',item.id).eq('state','CLAIMED').select('id').maybeSingle();
   if(saved.error||!saved.data)throw Error('CELL47_VENUE_JOURNAL_REQUIRED');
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
