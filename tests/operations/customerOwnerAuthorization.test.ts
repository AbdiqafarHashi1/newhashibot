import {test} from 'node:test';
import assert from 'node:assert/strict';
import {authorizeCanonicalAccountSignal} from '../../supabase/functions/_shared/production-account-authorization.ts';
import {currentAccountAdoptionTruth} from '../../supabase/functions/_shared/account-adoption-truth.ts';
import {ownerApprovedExecutionReleases} from '../../supabase/functions/_shared/owner-approved-execution-catalog.ts';
import {input as base} from './support/accountPolicyFixture.ts';
import {upstream,mt5Spec,policy,capabilities} from './support/planningFixture.ts';
const release=ownerApprovedExecutionReleases().find(r=>r.strategy_id==='forex.custom-replacement-eurusd-london-h1-v1')!;
function fixture(environment='demo'){
 const b=base(),at='2026-12-10T10:00:10.000Z',expires='2026-12-10T10:01:10.000Z',now=Date.parse(at);
 const config={preset:'BALANCED',riskPerTradePct:.2,allowedSymbols:['EURUSD'],allowedStrategies:[release.strategy_id],allowedSessions:['London']};
 const strategy:any=structuredClone(upstream('MT5_PERSONAL','forex',{stop:1.095,tp1:1.11,tp2:1.12}).approved_strategy_plan.strategy_plan);
 strategy.identity={...strategy.identity,strategy_id:release.strategy_id,strategy_version:release.strategy_version,certification_status:'RESEARCH'};
 strategy.entry_plan.expires_at=expires;strategy.market_context.timeframe='1h';
 strategy.provenance={...strategy.provenance,evaluated_at:at,owner_approved_release_id:release.id,owner_approved_release_version:release.release_version,owner_approved_configuration_hash:release.configuration_hash,measured_release_id:null,evaluated_parameters:release.immutable_configuration.strategies[0].parameters};
 const context={...b.context,environment:environment.toUpperCase(),updated_at:at,provider_contract:mt5Spec('MT5_PERSONAL'),session_state:{...b.context.session_state,current_time_utc:at},runtime_health:{...b.context.runtime_health,last_heartbeat_at:at}};
 const account={id:b.account.id,customer_id:b.account.customerId,immutable_identity:b.account.immutableIdentity,provider:'MT5_PERSONAL',environment,account_mode:'PERSONAL',enabled:true,execution_enabled:true,monitor_enabled:true,runtime_control:'START',provider_health:'HEALTHY',policy_profile_id:b.account.policyProfileId,policy_version:b.account.policyVersion,policy_preset:'BALANCED',policy_overrides:{policy_configuration:config}};
 return {at,now,x:{account,signal:{id:b.signal.signal_id,...b.signal,source:'scanner',strategy_id:release.strategy_id,strategy_version:release.strategy_version,timeframe:'1h',created_at:at,entry_low:b.signal.entry_price,status:'active',expires_at:expires},policy:b.basePolicy,context,observed_at:at,contract:mt5Spec('MT5_PERSONAL'),routing_policy:policy('MT5_PERSONAL',{execution_mode:environment.toUpperCase() as any}),capabilities:capabilities('MT5_PERSONAL'),strategy_plan:strategy,owner_approved_release:structuredClone(release),owner_approved_selection_valid:true,measured_release:null,qualified_set:null,provisioning:null,connection:{state:'CONNECTED',capabilities:{trading:true}},assignment:{policy_version:account.policy_version,risk_preference:.2},pending_orders:0,entitlement:{state:'ACTIVE',expiresAt:'2026-12-11T10:00:00Z'},product:'FOREX_PERSONAL',evidence_hash:'current-customer-account-evidence'}};
}
function database(x:any){let saved:any;return {get saved(){return saved},from(table:string){assert.equal(table,'signal_updates');const q:any={select:()=>q,eq:()=>q,order:()=>q,limit:()=>q,maybeSingle:async()=>({data:{signal_id:x.signal.id,new_status:'active',price:x.signal.entry_low,reason:'candle_entry_trigger',created_at:x.signal.created_at}})};return q},async rpc(name:string,args:any){if(name==='load_production_account_authorization_input')return {data:x};assert.equal(name,'commit_production_account_authorization');saved=args;return {data:args.p_decision}}};}
const authorize=(f:any,db:any)=>authorizeCanonicalAccountSignal(db,{customerId:f.x.account.customer_id,accountId:f.x.account.id,signalId:f.x.signal.id,idempotencyKey:'customer-approved'},f.at);
test('customer approval reaches the existing Brain, exact sizing and adoption while retaining RESEARCH evidence',async()=>{
 const f=fixture(),db=database(f.x),decision=await authorize(f,db);
 assert.ok(['ALLOW','REDUCE'].includes(decision.decision),JSON.stringify(decision));assert.ok(decision.reasonCodes.includes('OWNER_APPROVED_EXTERNAL_TEST'));assert.ok(decision.authorizedRiskPct<=.2);
 assert.equal(db.saved.p_execution_plan.status,'PLANNED');assert.equal(db.saved.p_execution_plan.strategy_plan.identity.certification_status,'RESEARCH');assert.equal(db.saved.p_execution_plan.strategy_plan.provenance.measured_release_id,null);assert.equal(f.x.qualified_set,null);
 assert.equal(db.saved.p_execution_plan.capital_allocation_plan.allocation.quantity,decision.executionIntent?.approvedQuantity);assert.equal(currentAccountAdoptionTruth(f.x,db.saved.p_execution_plan,f.now).account_id,f.x.account.id);
 for(const change of [(x:any)=>x.owner_approved_release.state='DISABLED',(x:any)=>x.owner_approved_selection_valid=false,(x:any)=>x.account.policy_overrides.policy_configuration.allowedStrategies=[],(x:any)=>x.account.runtime_control='PAUSE_NEW_ENTRIES',(x:any)=>x.entitlement.state='INACTIVE',(x:any)=>x.contract.tick_size=1,(x:any)=>x.context.daily_drawdown.is_violated=true]){const x=structuredClone(f.x);change(x);assert.throws(()=>currentAccountAdoptionTruth(x,db.saved.p_execution_plan,f.now));}
});
test('customer live approval still needs current permission and cannot exceed its lower risk bound',async()=>{
 const denied=fixture('live'),deniedDb=database(denied.x);assert.equal((await authorize(denied,deniedDb)).decision,'BLOCK');assert.equal(deniedDb.saved.p_execution_plan,null);
 const f=fixture('live'),x:any=f.x;x.live_authorization={execution_account_id:x.account.id,customer_id:x.account.customer_id,maximum_equity:10000,maximum_risk_pct:.1,expires_at:'2026-12-11T10:00:00Z'};
 const db=database(x),decision=await authorize(f,db);assert.ok(['ALLOW','REDUCE'].includes(decision.decision),JSON.stringify(decision));assert.ok(decision.authorizedRiskPct<=.1);assert.equal(currentAccountAdoptionTruth(x,db.saved.p_execution_plan,f.now).live_permission_verified,true);
 x.live_authorization.revoked_at=f.at;assert.throws(()=>currentAccountAdoptionTruth(x,db.saved.p_execution_plan,f.now),/LIVE_PERMISSION/);
});
test('customer availability does not override entitlement, provider health, strategy scope or a loss lock',async()=>{
 for(const change of [(x:any)=>x.entitlement.state='INACTIVE',(x:any)=>x.context.runtime_health.is_healthy=false,(x:any)=>x.context.daily_drawdown.is_violated=true,(x:any)=>x.connection.capabilities.trading=false]){
  const f=fixture();change(f.x);const db=database(f.x),decision=await authorize(f,db);assert.ok(['BLOCK','LOCK'].includes(decision.decision),JSON.stringify(decision));assert.equal(db.saved.p_execution_plan,null);
 }
 const revoked=fixture();revoked.x.owner_approved_release.state='DISABLED';await assert.rejects(authorize(revoked,database(revoked.x)),/OWNER_APPROVED/);
});
