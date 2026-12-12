import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ownerForexTrialAccountEligible,ownerForexTrialChoices,ownerForexTrialRiskCeiling,validateOwnerForexTrial,ownerForexTrialProfile,assertOwnerForexTrialLineage} from '../../supabase/functions/_shared/owner-forex-phase3-trial.ts';
import {buildOwnerForexTrialCandidate,enqueueOwnerForexPhase3Trials} from '../../supabase/functions/_shared/owner-forex-phase3-market.ts';
import type {StrategyCandle} from '../../supabase/functions/_shared/professional-strategies.ts';

const boundary=Date.parse('2026-12-10T10:00:00Z'),now=boundary+10000,H=3600000;
const id='forex.custom-replacement-gold-rsi-h1-v1',revision='a0000000-0000-4000-8000-000000000001';
function account(environment='demo',mode='PERSONAL'){
 const a:any={id:'execution',customer_id:'owner',provider_account_identity:'execution-terminal',provider:mode==='PERSONAL'?'MT5_PERSONAL':'MT5_PROP',environment,account_mode:mode,policy_version:'policy-v1',enabled:true,execution_enabled:true,runtime_control:'START',policy_overrides:{}};
 const draft=validateOwnerForexTrial(a,{id:'owner',role:'admin'},[id],.2,new Date(now+86400000).toISOString(),now);
 a.policy_overrides.owner_forex_phase3_trial={...draft,customer_id:a.customer_id,execution_account_id:a.id,provider_account_identity:a.provider_account_identity,provider:a.provider,environment:a.environment,account_mode:a.account_mode,policy_version:a.policy_version,profile_revision:revision,authorized_by:'owner',authorized_at:new Date(now).toISOString()};
 return a;
}
function feed(){
 const candles:StrategyCandle[]=Array.from({length:120},(_,i)=>{const close=i<116?100+i*.2:123-(i-115)*.7;return {symbol:'XAUUSD',market_type:'forex',timeframe:'1h',source:'mt5_hashibridge:owner-investor',open_time:new Date(boundary-(120-i)*H).toISOString(),open:close,high:close+.2,low:close-.2,close,volume:100};});
 const close=candles.at(-1)!.close;
 return {candles,source:'mt5_hashibridge',error:null,lineage:{feed_identity:'owner-investor',account_id:'investor-feed-account',bridge_id:'investor-bridge',broker_symbol:'XAUUSD.r',market_open:true,stale:false,bid:close,ask:close+.01,last_update_at:new Date(now-1000).toISOString()}};
}
async function candidate(a=account()){
 const c=await buildOwnerForexTrialCandidate(a,id,'XAUUSD',feed(),null,now);
 assert.equal(c.state,'CANDIDATE');if(c.state!=='CANDIDATE')throw Error('fixture needs entry');
 return {account:a,owner_trial_profile:a.policy_overrides.owner_forex_phase3_trial,owner_trial_permitted:true,signal:{...c.signal,id:'private-signal'},strategy_plan:c.plan,owner_trial_confirmation:{...c.confirmation,signal_id:'private-signal'}};
}

test('owner trial choices are exact nonretired native identities per account mode',()=>{
 for(const mode of ['PERSONAL','PROP_EVALUATION','PROP_FUNDED','PROP_INSTANT'])for(const environment of ['demo','live']){
  const a=account(environment,mode);assert.equal(ownerForexTrialAccountEligible(a),true);
  const choices=ownerForexTrialChoices(a);assert.ok(choices.some(c=>c.id===id));
  assert.equal(choices.some(c=>c.id==='forex.custom-personal-sweep-v1'),false);
  assert.equal(choices.some(c=>c.id==='forex.custom-instant-reclaim-v1'),mode==='PROP_INSTANT');
  assert.equal(choices.some(c=>c.id==='forex.custom-funded-exhaustion-v1'),['PROP_EVALUATION','PROP_FUNDED'].includes(mode));
  for(const c of choices){assert.equal(c.frozen_strategy.version,'1.0.0');assert.deepEqual(c.frozen_strategy.parameters,{entry_engine_version:1});}
 }
 assert.equal(ownerForexTrialRiskCeiling(account()),2);assert.equal(ownerForexTrialRiskCeiling(account('live')),.25);
 assert.equal(ownerForexTrialRiskCeiling(account('demo','PROP_FUNDED')),.5);assert.equal(ownerForexTrialRiskCeiling(account('demo','PROP_INSTANT')),.25);
 assert.equal(ownerForexTrialAccountEligible({...account(),provider:'BYBIT'}),false);
});
test('configuration requires own-admin identity, finite expiry, exact selections and bounded risk',()=>{
 const a=account(),expires=new Date(now+86400000).toISOString();
 for(const actor of [{id:'other',role:'admin'},{id:'owner',role:'customer'}])assert.throws(()=>validateOwnerForexTrial(a,actor,[id],.2,expires,now),/ADMIN_ACCOUNT/);
 for(const ids of [[id,id],['forex.custom-personal-sweep-v1'],['made-up'],[]])assert.throws(()=>validateOwnerForexTrial(a,{id:'owner',role:'admin'},ids,.2,expires,now),/STRATEGY_SELECTION/);
 for(const risk of [0,NaN,Infinity,2.1])assert.throws(()=>validateOwnerForexTrial(a,{id:'owner',role:'admin'},[id],risk,expires,now),/RISK_LIMIT/);
 assert.throws(()=>validateOwnerForexTrial(account('live'),{id:'owner',role:'admin'},[id],.3,expires,now),/RISK_LIMIT/);
 for(const expiry of [null,new Date(now).toISOString(),new Date(now+31*86400000).toISOString()])assert.throws(()=>validateOwnerForexTrial(a,{id:'owner',role:'admin'},[id],.2,expiry,now),/FINITE_EXPIRY/);
});
test('persisted profile cannot survive identity, policy, mode, expiry or frozen-parameter drift',()=>{
 const a=account();assert.ok(ownerForexTrialProfile(a,now));
 for(const patch of [{customer_id:'foreign'},{provider_account_identity:'other'},{policy_version:'old'},{environment:'live'},{account_mode:'PROP_INSTANT'}])assert.equal(ownerForexTrialProfile({...a,...patch},now),null);
 for(const patch of [{authorized_by:'other'},{profile_revision:'not-a-revision'},{expires_at:new Date(now).toISOString()},{risk_pct:3},{strategies:[{...a.policy_overrides.owner_forex_phase3_trial.strategies[0],parameters:{entry_engine_version:2}}]}])assert.equal(ownerForexTrialProfile({...a,policy_overrides:{owner_forex_phase3_trial:{...a.policy_overrides.owner_forex_phase3_trial,...patch}}},now),null);
});
test('native producer keeps private source identity and unqualified research plan through admission',async()=>{
 const x=await candidate(),admission=assertOwnerForexTrialLineage(x,now);
 assert.equal(x.signal.source,'owner_trial');assert.equal(x.strategy_plan.identity.certification_status,'RESEARCH');assert.equal(x.strategy_plan.identity.publication_mode,'SHADOW');assert.equal(x.strategy_plan.provenance.measured_release_id,null);
 assert.equal(x.strategy_plan.provenance.owner_trial?.execution_account_id,'execution');assert.equal(x.owner_trial_confirmation.data_account_id,'investor-feed-account');
 assert.notEqual(x.owner_trial_confirmation.data_account_id,x.account.provider_account_identity);
 assert.equal(x.signal.expires_at,new Date(boundary+90000).toISOString());
 assert.equal(admission.eligibility.version,'owner-forex-trial-admission/v1');assert.equal(admission.eligibility.qualifiedSetId,null);assert.equal(admission.eligibility.qualifiedSetVersion,null);assert.equal(admission.riskPct,.2);
 const later=await buildOwnerForexTrialCandidate(x.account,id,'XAUUSD',feed(),null,now+1000);assert.equal(later.state,'CANDIDATE');if(later.state==='CANDIDATE')assert.equal(later.signal.signal_identity,x.signal.signal_identity);
 for(const mode of ['PROP_EVALUATION','PROP_FUNDED','PROP_INSTANT'])assert.equal(assertOwnerForexTrialLineage(await candidate(account('demo',mode)),now).eligibility.product,'FOREX_PROP');
});
test('private admission rejects public/foreign/revised signals and fabricated release claims',async()=>{
 const x=await candidate();
 assert.throws(()=>assertOwnerForexTrialLineage({...x,owner_trial_permitted:false},now),/CURRENT_OWNER/);
 for(const patch of [{source:'scanner'},{customer_id:'other'},{execution_account_id:'other'},{profile_revision:'old'},{strategy_version:'2.0.0'}])assert.throws(()=>assertOwnerForexTrialLineage({...x,signal:{...x.signal,...patch}},now),/SIGNAL_SCOPE/);
 const changed=structuredClone(x.strategy_plan);changed.provenance.measured_release_id='pretend-production-release';assert.throws(()=>assertOwnerForexTrialLineage({...x,strategy_plan:changed},now),/PLAN_LINEAGE/);
 const geometry=structuredClone(x.strategy_plan);geometry.risk_proposal.initial_stop=1;assert.throws(()=>assertOwnerForexTrialLineage({...x,strategy_plan:geometry},now),/FROZEN_CONFIGURATION/);
});
test('entry confirmation binds fresh completed bar and observed executable side without guessing',async()=>{
 const x=await candidate();
 for(const change of [{quote_observed_at:new Date(now-31000).toISOString()},{quote_observed_at:new Date(boundary-1).toISOString()},{bar_close_time:new Date(boundary+1).toISOString()},{bar_close_price:1},{signal_id:'other'},{source:'EXNESS_BROKER_BID_ASK'},{price:x.owner_trial_confirmation.bid}])assert.throws(()=>assertOwnerForexTrialLineage({...x,owner_trial_confirmation:{...x.owner_trial_confirmation,...change}},now),/CONFIRMATION|EVIDENCE|QUOTE/);
 const native=feed();await assert.rejects(buildOwnerForexTrialCandidate(x.account,id,'XAUUSD',{...native,lineage:{...native.lineage,stale:true}},null,now),/FRESH_NATIVE/);
 await assert.rejects(buildOwnerForexTrialCandidate(x.account,id,'XAUUSD',{...native,error:'MT5_DEDICATED_FEED_NOT_CONFIGURED'},null,now),/NOT_CONFIGURED/);
 await assert.rejects(buildOwnerForexTrialCandidate(x.account,id,'XAUUSD',{...native,candles:native.candles.map(b=>({...b,source:'SYNTHETIC'}))},null,now),/HISTORY_SCOPE/);
 const wide={...native,lineage:{...native.lineage,ask:native.lineage.ask+10}};await assert.rejects(buildOwnerForexTrialCandidate(x.account,id,'XAUUSD',wide,null,now),/QUOTE_MOVED/);
});

function database(a=account()){
 const calls:any[]=[],audits:any[]=[],seen=new Set<string>();let allowed=true;
 const db:any={calls,audits,set allowed(v:boolean){allowed=v},from(table:string){
  const q:any={select(){return q},eq(){return q},in(){return q},order(){return q},limit(){return q},async maybeSingle(){assert.equal(table,'phase_h_audit_events');return {data:audits.at(-1)??null,error:null}},async insert(row:any){assert.equal(table,'phase_h_audit_events');audits.push({...row,created_at:new Date(now).toISOString()});return {error:null}},then(resolve:any){assert.equal(table,'connected_execution_accounts');return Promise.resolve({data:[a],error:null}).then(resolve)}};return q;
 },async rpc(name:string,args:any){calls.push({name,args});if(name==='owner_forex_phase3_trial_permitted')return {data:allowed,error:null};assert.equal(name,'publish_owner_forex_trial_signal');const duplicate=seen.has(args.p_signal.signal_identity);seen.add(args.p_signal.signal_identity);return {data:{id:'private-signal',state:duplicate?'DUPLICATE':'PUBLISHED'},error:null}}};return db;
}
test('producer publishes only private account/revision-scoped RPC payloads and repeats are idempotent',async()=>{
 const db=database();let reads=0;const options={loadFeed:async()=>{reads++;return feed()}};
 const result=await enqueueOwnerForexPhase3Trials(db,now,options);assert.equal(result.published,1);assert.equal(reads,1);
 const call=db.calls.find((c:any)=>c.name==='publish_owner_forex_trial_signal');assert.equal(call.args.p_account,'execution');assert.equal(call.args.p_revision,revision);assert.equal(call.args.p_signal.source,'owner_trial');assert.equal(call.args.p_plan.provenance.measured_release_id,null);
 assert.equal((await enqueueOwnerForexPhase3Trials(db,now+1000,options)).published,0);
 assert.equal(db.audits.at(-1).event_type,'OWNER_FOREX_TRIAL_SCAN_STATUS');
});
test('permission denial and missing native feed remain visible and never create a candidate',async()=>{
 const denied=database(account('live'));denied.allowed=false;let reads=0;
 const blocked=await enqueueOwnerForexPhase3Trials(denied,now,{loadFeed:async()=>{reads++;return feed()}});assert.equal(reads,0);assert.equal(blocked.published,0);assert.equal(blocked.accounts[0].state,'BLOCKED');assert.deepEqual(blocked.accounts[0].reasons,['OWNER_FOREX_CURRENT_AUTHORITY_REQUIRED']);
 const missing=database(),native=feed();const absent=await enqueueOwnerForexPhase3Trials(missing,now,{loadFeed:async()=>({...native,error:'MT5_DEDICATED_FEED_NOT_CONFIGURED'})});
 assert.equal(absent.published,0);assert.deepEqual(absent.accounts[0].reasons,['MT5_DEDICATED_FEED_NOT_CONFIGURED']);assert.equal(missing.calls.some((c:any)=>c.name==='publish_owner_forex_trial_signal'),false);
});
