import {test} from 'node:test';import assert from 'node:assert/strict';
import {validateOwnerForexTrial} from '../../supabase/functions/_shared/owner-forex-phase3-trial';
import {buildOwnerForexTrialCandidate} from '../../supabase/functions/_shared/owner-forex-phase3-market';
import {authorizeCanonicalAccountSignal} from '../../supabase/functions/_shared/production-account-authorization';
import {currentAccountAdoptionTruth} from '../../supabase/functions/_shared/account-adoption-truth';
import {assertOwnerForexExecutionQuote} from '../../supabase/functions/_shared/owner-forex-native-quote';
import {input} from './support/accountPolicyFixture';
import {mt5Spec,policy,capabilities} from './support/planningFixture';

async function fixture(environment='demo'){
 const boundary=Date.parse('2026-12-10T10:00:00Z'),now=boundary+10000,at=new Date(now).toISOString(),base=input(),strategyId='forex.custom-replacement-gold-rsi-h1-v1';
 const a:any={id:base.account.id,customer_id:base.account.customerId,immutable_identity:base.account.immutableIdentity,provider:'MT5_PERSONAL',provider_account_identity:'execution-terminal',environment,account_mode:'PERSONAL',policy_version:base.basePolicy.policy_version,policy_profile_id:base.basePolicy.policy_id,policy_preset:'BALANCED',enabled:true,execution_enabled:true,monitor_enabled:true,runtime_control:'START',provider_health:'HEALTHY',policy_overrides:{policy_configuration:{preset:'BALANCED',riskPerTradePct:1,maxLeverage:10,allowedSymbols:['XAUUSD'],allowedStrategies:['old-catalogue-id']}}};
 const draft=validateOwnerForexTrial(a,{id:a.customer_id,role:'admin'},[strategyId],.2,new Date(now+86400000).toISOString(),now);
 const profile={...draft,customer_id:a.customer_id,execution_account_id:a.id,provider_account_identity:a.provider_account_identity,provider:a.provider,environment:a.environment,account_mode:a.account_mode,policy_version:a.policy_version,profile_revision:'a0000000-0000-4000-8000-000000000001',authorized_by:a.customer_id,authorized_at:at};a.policy_overrides.owner_forex_phase3_trial=profile;
 const candles=Array.from({length:120},(_,i)=>{const close=i<116?100+i*.2:123-(i-115)*.7;return {symbol:'XAUUSD',market_type:'forex' as const,timeframe:'1h',source:'mt5_hashibridge:investor',open_time:new Date(boundary-(120-i)*3600000).toISOString(),open:close,high:close+.2,low:close-.2,close,volume:100};});
 const bid=candles.at(-1)!.close,ask=bid+.01,feed={candles,source:'mt5_hashibridge',lineage:{feed_identity:'investor',account_id:'investor-terminal',bridge_id:'investor-bridge',broker_symbol:'XAUUSD.r',market_open:true,stale:false,bid,ask,last_update_at:at}};
 const candidate=await buildOwnerForexTrialCandidate(a,strategyId,'XAUUSD',feed,null,now);assert.equal(candidate.state,'CANDIDATE');if(candidate.state!=='CANDIDATE')throw Error('NO_FIXTURE_SETUP');
 const contract={...mt5Spec('MT5_PERSONAL'),symbol:'XAUUSD',broker_symbol:'XAUUSD.r',contract_size:100,tick_size:.01,tick_value_account_currency:1,pip_size:.01,price_precision:2};
 const context={...base.context,environment:environment.toUpperCase(),updated_at:at,provider_contract:contract,session_state:{...base.context.session_state,current_time_utc:at},runtime_health:{...base.context.runtime_health,last_heartbeat_at:at}};
 const routing={...policy('MT5_PERSONAL'),allowed_environments:[environment.toUpperCase()],execution_mode:environment.toUpperCase()};
 const cap={...capabilities('MT5_PERSONAL'),provider_symbol:'XAUUSD.r',current_bid:bid,current_ask:ask,quote_observed_at:at,minimum_stop_distance_price:.01};
 return {at,now,x:{account:a,signal:{...candidate.signal,id:'private-signal'},strategy_plan:candidate.plan,owner_trial_profile:profile,owner_trial_confirmation:{...candidate.confirmation,signal_id:'private-signal'},owner_trial_permitted:true,measured_release:null,qualified_set:null,provisioning:null,policy:base.basePolicy,context,observed_at:at,contract,routing_policy:routing,capabilities:cap,connection:{state:'CONNECTED',capabilities:{trading:true}},assignment:{policy_version:a.policy_version},pending_orders:0,entitlement:{state:'ACTIVE',expiresAt:new Date(now+86400000).toISOString()},product:'FOREX_PERSONAL',evidence_hash:'private-account-source-hash'}};
}
function dbFor(x:any){let saved:any;return {get saved(){return saved},from(){throw Error('PRIVATE_TRIAL_MUST_NOT_READ_PUBLIC_SIGNAL_CONFIRMATION')},async rpc(name:string,args:any){if(name==='load_production_account_authorization_input')return{data:x};assert.equal(name,'commit_production_account_authorization');saved=args;return{data:args.p_decision}}};}
test('private owner admission reaches ordinary sizing and dispatch without a measured-release or public signal claim',async()=>{
 const f=await fixture(),db=dbFor(f.x);const decision=await authorizeCanonicalAccountSignal(db,{customerId:f.x.account.customer_id,accountId:f.x.account.id,signalId:'private-signal',idempotencyKey:'trial'},f.at);
 assert.ok(['ALLOW','REDUCE'].includes(decision.decision),JSON.stringify(decision));assert.ok(decision.authorizedRiskPct<=.2);assert.ok(decision.reasonCodes.includes('OWNER_AUTHORIZED_FORWARD_TRIAL'));
 assert.equal(db.saved.p_execution_plan.status,'PLANNED');assert.equal(db.saved.p_execution_plan.strategy_plan.identity.certification_status,'RESEARCH');assert.equal(db.saved.p_execution_plan.strategy_plan.provenance.measured_release_id,null);
 assert.equal(currentAccountAdoptionTruth(f.x,db.saved.p_execution_plan,f.now).account_id,f.x.account.id);
 const revoked=structuredClone(f.x);revoked.owner_trial_permitted=false;assert.throws(()=>currentAccountAdoptionTruth(revoked,db.saved.p_execution_plan,f.now),/CURRENT_OWNER/);
});
test('private trial authorization cannot substitute for live account permission',async()=>{
 const f=await fixture('live'),db=dbFor(f.x);const decision=await authorizeCanonicalAccountSignal(db,{customerId:f.x.account.customer_id,accountId:f.x.account.id,signalId:'private-signal',idempotencyKey:'live-without-consent'},f.at);
 assert.equal(decision.decision,'BLOCK');assert.ok(decision.reasonCodes.includes('LIVE_ENVIRONMENT_FORBIDDEN'));assert.equal(db.saved.p_execution_plan,null);
});
test('a current separately authorized live account keeps the same private trial and sizing authority',async()=>{
 const f=await fixture('live');
 const x:any={...f.x,live_authorization:{execution_account_id:f.x.account.id,customer_id:f.x.account.customer_id,expires_at:new Date(f.now+3600000).toISOString(),maximum_equity:10000,maximum_risk_pct:.25}};
 const db=dbFor(x),decision=await authorizeCanonicalAccountSignal(db,{customerId:x.account.customer_id,accountId:x.account.id,signalId:'private-signal',idempotencyKey:'authorized-live-trial'},f.at);
 assert.ok(['ALLOW','REDUCE'].includes(decision.decision),JSON.stringify(decision));assert.ok(decision.authorizedRiskPct<=.2);
 assert.equal(currentAccountAdoptionTruth(x,db.saved.p_execution_plan,f.now).live_permission_verified,true);
 x.live_authorization.maximum_equity=9999;assert.throws(()=>currentAccountAdoptionTruth(x,db.saved.p_execution_plan,f.now),/LIVE_PERMISSION/);
});
test('the execution quote is checked separately from the investor feed confirmation',async()=>{
 const f=await fixture();assert.doesNotThrow(()=>assertOwnerForexExecutionQuote(f.x,f.now));
 for(const change of [(x:any)=>x.capabilities.current_ask+=10,(x:any)=>x.contract.broker_symbol='foreign',(x:any)=>x.context.account_id='foreign',(x:any)=>x.observed_at=new Date(f.now-31000).toISOString(),(x:any)=>x.capabilities.quote_observed_at=new Date(f.now-31000).toISOString(),(x:any)=>delete x.capabilities.quote_observed_at]){const x=structuredClone(f.x);change(x);assert.throws(()=>assertOwnerForexExecutionQuote(x,f.now),/QUOTE|SPREAD/);}
});
test('owner risk remains bounded by both the current assignment and a lower live grant',async()=>{
 for(const [preference,grantRisk,maximum] of [[.15,.25,.15],[.2,.1,.1]]){
  const f=await fixture('live');
  const x:any={...f.x,assignment:{...f.x.assignment,risk_preference:preference},live_authorization:{execution_account_id:f.x.account.id,customer_id:f.x.account.customer_id,expires_at:new Date(f.now+3600000).toISOString(),maximum_equity:10000,maximum_risk_pct:grantRisk}};
  const db=dbFor(x),decision=await authorizeCanonicalAccountSignal(db,{customerId:x.account.customer_id,accountId:x.account.id,signalId:'private-signal',idempotencyKey:'bounded-private-trial'},f.at);
  assert.ok(['ALLOW','REDUCE'].includes(decision.decision),JSON.stringify(decision));assert.ok(decision.authorizedRiskPct<=maximum);assert.equal(decision.configuration.riskPerTradePct,maximum);
  assert.equal(currentAccountAdoptionTruth(x,db.saved.p_execution_plan,f.now).live_permission_verified,true);
 }
});
test('a lower risk value cannot authorize a foreign or revoked live grant',async()=>{
 for(const patch of [{customer_id:'other'},{revoked_at:'2026-12-10T10:00:00Z'}]){
  const f=await fixture('live');const x:any={...f.x,live_authorization:{execution_account_id:f.x.account.id,customer_id:f.x.account.customer_id,expires_at:new Date(f.now+3600000).toISOString(),maximum_equity:10000,maximum_risk_pct:.1,...patch}};
  const db=dbFor(x),decision=await authorizeCanonicalAccountSignal(db,{customerId:x.account.customer_id,accountId:x.account.id,signalId:'private-signal',idempotencyKey:'invalid-live-grant'},f.at);
  assert.equal(decision.decision,'BLOCK');assert.equal(db.saved.p_execution_plan,null);
 }
});
