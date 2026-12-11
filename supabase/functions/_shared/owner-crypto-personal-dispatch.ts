/** Owner-native Personal worker. Shared venue protection and reconciliation,
 * separate account risk and consent. Never submits without an atomic claim.
 */
import {ownedSnapshot} from './cell47-dispatch.ts';
import {ownedCell47Bybit,prepareCell47BybitOrder,reconcileCell47BybitOrder,flattenCell47BybitPosition} from './cell47-bybit.ts';
import {ownerPersonalProfile,ownerPersonalRisk,planOwnerPersonalEntry,ownerPersonalSignalAllowed} from './owner-crypto-personal-trial.ts';

export async function drainOwnerPersonalTrials(db:any,options:{enableBybit:boolean;request?:typeof fetch},now=Date.now()){
 const request=options.request??fetch,timestamp=new Date(now).toISOString();
 const [pending,open]=await Promise.all([
  db.from('cell47_account_intents').select('*').eq('state','PENDING').eq('signal->>owner_personal_trial','true').order('boundary').order('priority').limit(25),
  db.from('cell47_account_intents').select('*').in('state',['CLAIMED','DISPATCHED','PLACED','UNCERTAIN']).eq('signal->>owner_personal_trial','true').limit(250),
 ]);
 if(pending.error||open.error)throw Error('OWNER_PERSONAL_INTENT_LOOKUP');
 const items:any[]=open.data??[],accounts=new Map<string,any>(),result:{id:string;state:string}[]=[];
 for(const item of [...items,...(pending.data??[])]){
  try{
   if(!accounts.has(item.execution_account_id)){
    const found=await db.from('connected_execution_accounts').select('*').eq('id',item.execution_account_id).eq('customer_id',item.customer_id).single();
    if(found.error||!found.data)throw Error('OWNER_PERSONAL_ACCOUNT_REQUIRED');accounts.set(item.execution_account_id,found.data);
   }
   const a=accounts.get(item.execution_account_id),p=ownerPersonalProfile(a);
   if(!p||p.profile_revision!==item.profile_revision)throw Error('OWNER_PERSONAL_PROFILE_CHANGED');
   const siblings=items.filter(i=>i.execution_account_id===a.id);
   const tracked=await db.rpc('track_current_provider_risk',{p_customer:a.customer_id,p_account:a.id});
   const s=tracked.error||tracked.data?.state!=='READY'?null:await ownedSnapshot(db,a,p,siblings,now).catch(()=>null);
   const locks=await db.from('cell47_account_locks').select('reason').eq('execution_account_id',a.id).eq('profile_revision',p.profile_revision).in('scope',['STAGE',timestamp.slice(0,10)]).limit(1);
   if(locks.error)throw Error('OWNER_PERSONAL_LOCK_LOOKUP');
   let flatten=locks.data?.[0]?.reason;
   let decision:ReturnType<typeof ownerPersonalRisk>|null=null;
   try{if(s)decision=ownerPersonalRisk(p,s);}catch{if(item.state==='PENDING')throw Error('OWNER_PERSONAL_RISK_EVIDENCE_REQUIRED');}
   if(!flatten&&decision?.action==='FLATTEN'){
    flatten=decision.reason;
    const saved=await db.from('cell47_account_locks').upsert({execution_account_id:a.id,profile_revision:p.profile_revision,scope:flatten==='PERSONAL_DAILY_GUARD'?timestamp.slice(0,10):'STAGE',reason:flatten},{onConflict:'execution_account_id,profile_revision,scope',ignoreDuplicates:true});
    if(saved.error)throw Error('OWNER_PERSONAL_LOCK_PERSIST');
   }
   if(item.state!=='PENDING'){
    const venue=await ownedCell47Bybit(db,a,request);
    if(!flatten&&Number(item.venue_execution?.maximumHoldMs)>0&&now-Date.parse(item.boundary)>=Number(item.venue_execution.maximumHoldMs))flatten='PERSONAL_MAXIMUM_HOLD';
    let observed;
    try{observed=flatten?await flattenCell47BybitPosition(venue,item):await reconcileCell47BybitOrder(venue,item,now);}catch(e){
     if(!flatten&&e instanceof Error&&['CELL47_BYBIT_NATIVE_PROTECTION_REQUIRED','CELL47_BYBIT_NATIVE_TARGET_REQUIRED'].includes(e.message)){
      flatten='PERSONAL_PROTECTION_INCIDENT';
      const saved=await db.from('cell47_account_locks').upsert({execution_account_id:a.id,profile_revision:p.profile_revision,scope:'STAGE',reason:flatten},{onConflict:'execution_account_id,profile_revision,scope',ignoreDuplicates:true});
      if(saved.error)throw Error('OWNER_PERSONAL_LOCK_PERSIST');
      observed=await flattenCell47BybitPosition(venue,item);
     }else throw e;
    }
    if(observed.state==='PENDING'){result.push({id:item.id,state:'FLATTEN_PENDING'});continue;}
    const saved=await db.rpc('reconcile_cell47_bybit_intent',{p_intent:item.id,p_expected_state:item.state,p_state:observed.state,p_execution:observed.execution,...(flatten?{p_reason:flatten}:{})});
    if(saved.error||saved.data!==true)throw Error('OWNER_PERSONAL_RECONCILIATION_RECEIPT');
    item.state=observed.state;item.venue_execution=observed.execution;
    result.push({id:item.id,state:observed.state});continue;
   }
   if(!options.enableBybit)throw Error('BYBIT_EXECUTION_DISABLED');
   if(!(now-Date.parse(item.boundary)>=0)||Date.now()-Date.parse(item.boundary)>=90000){
    await db.from('cell47_account_intents').update({state:'EXPIRED',reason:'OWNER_PERSONAL_SETUP_STALE',updated_at:timestamp}).eq('id',item.id).eq('state','PENDING');continue;
   }
   if(!ownerPersonalSignalAllowed(a,item.signal))throw Error('OWNER_PERSONAL_STRATEGY_NOT_SELECTED');
   if(flatten||!s||decision?.action!=='ENTER')throw Error(flatten??decision?.reason??'OWNER_PERSONAL_RISK_EVIDENCE_REQUIRED');
   const permit=await db.rpc('owner_crypto_personal_permitted',{p_account:a.id,p_equity:s.equity});
   if(permit.error||permit.data!==true)throw Error('OWNER_PERSONAL_CURRENT_CONSENT_REQUIRED');
   const entry=planOwnerPersonalEntry(a,item.signal,s,decision.risk);
   if(!entry)throw Error('OWNER_PERSONAL_ENTRY_GEOMETRY');
   const venue=await ownedCell47Bybit(db,a,request),plan=await prepareCell47BybitOrder(venue,item.id,entry,Math.max(0,3*s.equity-s.grossNotional));
   const claim=await db.rpc('claim_owner_crypto_personal_entry',{p_intent:item.id,p_equity:s.equity,p_risk_pct:entry.risk*100,p_execution:plan});
   if(claim.error||claim.data!==true)throw Error('OWNER_PERSONAL_INTENT_NOT_CLAIMED');
   // Record locally immediately: an ambiguous provider response must reserve the account.
   items.push({...item,state:'UNCERTAIN',venue_execution:plan});
   const placed=await venue.post('/v5/order/create',plan.order);
   if(placed?.orderLinkId!==plan.order.orderLinkId||!placed.orderId)throw Error('OWNER_PERSONAL_ORDER_UNCONFIRMED');
   const saved=await db.from('cell47_account_intents').update({state:'DISPATCHED',updated_at:new Date().toISOString()}).eq('id',item.id).eq('state','UNCERTAIN').select('id').maybeSingle();
   if(saved.error||!saved.data)throw Error('OWNER_PERSONAL_ORDER_RECEIPT');
   result.push({id:item.id,state:'DISPATCHED'});
  }catch(e){
   const msg=e instanceof Error?e.message:'OWNER_PERSONAL_DISPATCH_FAILED',reason=/^[A-Z0-9_]{1,96}$/.test(msg)?msg:'OWNER_PERSONAL_DISPATCH_FAILED';
   await db.from('cell47_account_intents').update({reason,updated_at:new Date().toISOString()}).eq('id',item.id);
   result.push({id:item.id,state:reason});
  }
 }
 return result;
}
