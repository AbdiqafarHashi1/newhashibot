import test from 'node:test';
import assert from 'node:assert/strict';
import {buildGoldTurboLease,loadGoldTurboLease,TURBO_IDS} from '../../supabase/functions/_shared/gold-turbo-lease.ts';
const now=1800000000000,scope={owner:'owner',account:'mt5',bridge:'bridge',worker:'worker'};
const account={id:'execution',customer_id:'owner',provider_account_identity:'mt5',provider:'MT5_PERSONAL',environment:'demo',account_mode:'PERSONAL',execution_enabled:true,runtime_control:'START',policy_overrides:{gold_turbo:{enabled:true,strategy_ids:[...TURBO_IDS],commission_quote_per_lot_per_side:1,slippage_quote_per_side:.005}}};
const mt5={id:'mt5',user_id:'owner',bridge_id:'bridge',credential_capability:'master',execution_enabled:true,operational:true,server:'Demo'};
const binding={customer_id:'owner',execution_account_id:'execution',state:'ACTIVE',entitlement_id:'ent'};
const entitlement={id:'ent',customer_id:'owner',execution_account_id:'execution',state:'ACTIVE',source:'VERIFIED_PAYMENT',valid_from:new Date(now-1000).toISOString(),valid_until:new Date(now+600000).toISOString()};
test('demo permission selects all five, expires within 30s and never changes environment or enables hedges',()=>{
 const lease=buildGoldTurboLease(account,mt5,binding,entitlement,scope,now);
 assert.equal(lease.strategy_ids.length,5);assert.equal(lease.expires_at_ms,now+30000);assert.equal(lease.environment,'demo');assert.equal(lease.hedge_enabled,false);assert.equal(lease.daily_loss_pct,1.5);
 assert.equal(buildGoldTurboLease({...account,runtime_control:'RESUME'},mt5,binding,entitlement,scope,now).environment,'demo');
});
test('finite subscription also caps lease expiry',()=>{
 assert.equal(buildGoldTurboLease(account,mt5,binding,{...entitlement,valid_until:new Date(now+1000).toISOString()},scope,now).expires_at_ms,now+1000);
});
test('profit mode reaches the local lease without changing demo risk or subscription',()=>{
 const a={...account,policy_overrides:{gold_turbo:{...account.policy_overrides.gold_turbo,profit_exit_mode:'STRATEGY_EXITS'}}};
 const lease=buildGoldTurboLease(a,mt5,binding,entitlement,scope,now);
 assert.equal(lease.profit_exit_mode,'STRATEGY_EXITS');assert.equal(lease.daily_loss_pct,1.5);assert.equal(lease.hedge_enabled,false);
 assert.throws(()=>buildGoldTurboLease({...a,policy_overrides:{gold_turbo:{...a.policy_overrides.gold_turbo,profit_exit_mode:'REMOVE_STOPS'}}},mt5,binding,entitlement,scope,now));
});
test('opening-range choice is server-scoped; failed replacement is not authorized',()=>{
 const configured=value=>({...account,policy_overrides:{gold_turbo:{...account.policy_overrides.gold_turbo,momentum_entry_variant:value}}});
 assert.equal(buildGoldTurboLease(configured('SESSION_BREAKOUT'),mt5,binding,entitlement,scope,now).momentum_entry_variant,'SESSION_BREAKOUT');
 assert.throws(()=>buildGoldTurboLease(configured('SIMPLE_PULLBACK'),mt5,binding,entitlement,scope,now));
});
test('foreign, unapproved live, Prop and disabled account states cannot receive local authority',()=>{
 for(const change of [{customer_id:'other'},{environment:'live'},{account_mode:'PROP_FUNDED'},{account_mode:'PROP_INSTANT'},{enabled:false},{execution_enabled:false},{runtime_control:'PAUSE_NEW_ENTRIES'}])
  assert.throws(()=>buildGoldTurboLease({...account,...change},mt5,binding,entitlement,scope,now));
 assert.throws(()=>buildGoldTurboLease(account,{...mt5,bridge_id:'other'},binding,entitlement,scope,now));
 assert.throws(()=>buildGoldTurboLease({...account,runtime_control:'EMERGENCY_STOP'},mt5,binding,entitlement,scope,now),/TURBO_EMERGENCY_STOP/);
});
const liveAccount=()=>({...account,environment:'live',policy_version:'policy-v1',policy_preset:'PERSONAL_GROWTH',policy_overrides:{...account.policy_overrides,policy_configuration:{riskPerTradePct:.2}}});
const permission=()=>({execution_account_id:'execution',customer_id:'owner',policy_version:'policy-v1',policy_configuration:{preset:'PERSONAL_GROWTH',riskPerTradePct:.2},maximum_equity:2000,maximum_risk_pct:.2,authorized_at:new Date(now-1000).toISOString(),expires_at:new Date(now+600000).toISOString(),revoked_at:null});
const liveAuthority=(patch={})=>({environment_permitted:true,permission:{...permission(),...patch}});
test('live lease uses exact current permission, caps decision/shared risk and expires with the grant',()=>{
 const lease=buildGoldTurboLease(liveAccount(),mt5,binding,entitlement,scope,now,liveAuthority({expires_at:new Date(now+15000).toISOString()}));
 assert.equal(lease.environment,'live');assert.equal(lease.risk_pct,.2);assert.equal(lease.max_open_risk_pct,.2);
 assert.equal(lease.live_permission.maximum_equity,2000);assert.equal(lease.live_permission.execution_account_id,'execution');assert.equal(lease.expires_at_ms,now+15000);
 const lower=liveAccount();lower.policy_overrides.gold_turbo={...lower.policy_overrides.gold_turbo,risk_pct:.1,max_open_risk_pct:.15};
 const reduced=buildGoldTurboLease(lower,mt5,binding,entitlement,scope,now,liveAuthority());assert.equal(reduced.risk_pct,.1);assert.equal(reduced.max_open_risk_pct,.15);
});
test('live permission cannot be reused for another account, stale policy, revoked grant or broader risk',()=>{
 for(const change of [{execution_account_id:'other'},{customer_id:'other'},{policy_version:'old'},{policy_configuration:{preset:'PERSONAL_GROWTH',riskPerTradePct:.1}},{expires_at:new Date(now).toISOString()},{authorized_at:new Date(now+1).toISOString()},{revoked_at:new Date(now).toISOString()},{maximum_equity:0},{maximum_equity:Infinity},{maximum_risk_pct:1},{maximum_risk_pct:0}])
  assert.throws(()=>buildGoldTurboLease(liveAccount(),mt5,binding,entitlement,scope,now,liveAuthority(change)),/LIVE_PERMISSION/);
 assert.throws(()=>buildGoldTurboLease(liveAccount(),mt5,binding,entitlement,scope,now,{...liveAuthority(),environment_permitted:false}),/LIVE_PERMISSION/);
 assert.throws(()=>buildGoldTurboLease(liveAccount(),{...mt5,account_type:'prop'},binding,entitlement,scope,now,liveAuthority()),/BRIDGE_SCOPE/);
 assert.throws(()=>buildGoldTurboLease(liveAccount(),{...mt5,execution_mode:'demo'},binding,entitlement,scope,now,liveAuthority()),/BRIDGE_SCOPE/);
});
test('a new profile-aware grant supports the configured rapid strategy while old grants keep their cap',()=>{
 const a=liveAccount();
 a.policy_overrides.gold_turbo={...a.policy_overrides.gold_turbo,strategy_ids:[TURBO_IDS[4]],execution_style:'RAPID_BASKET',risk_pct:1,max_open_risk_pct:2};
 const current=liveAuthority({consent_version:'profile-aware-live/v2',maximum_risk_pct:2});
 const lease=buildGoldTurboLease(a,mt5,binding,entitlement,scope,now,current);
 assert.equal(lease.risk_pct,1);assert.equal(lease.max_open_risk_pct,2);
 assert.equal(lease.live_permission.consent_version,'profile-aware-live/v2');
 assert.throws(()=>buildGoldTurboLease(a,mt5,binding,entitlement,scope,now,liveAuthority({maximum_risk_pct:2})),/LIVE_PERMISSION/);
 assert.throws(()=>buildGoldTurboLease(a,mt5,binding,entitlement,scope,now,liveAuthority({consent_version:'profile-aware-live/v2',maximum_risk_pct:5.01})),/LIVE_PERMISSION/);
});
test('live loader asks ordinary database authority and fails closed when it refuses or is unavailable',async()=>{
 const calls=[],rows={connected_execution_accounts:liveAccount(),execution_entitlement_bindings:binding,phase_h_entitlements:entitlement,account_live_permissions:permission()};
 let permitted=true,rpcError=null;
 const db={from(name){const filters=[];const q={select(){return q},eq(k,v){filters.push([k,v]);return q},in(){return q},async maybeSingle(){calls.push({name,filters});return {data:rows[name],error:null}}};return q},async rpc(name,args){calls.push({name,args});return {data:permitted,error:rpcError}}};
 assert.equal((await loadGoldTurboLease(db,mt5,scope,now)).environment,'live');
 assert.deepEqual(calls.find(c=>c.name==='execution_environment_permitted').args,{p_account:'execution'});
 assert.deepEqual(calls.find(c=>c.name==='account_live_permissions').filters,[['execution_account_id','execution'],['customer_id','owner']]);
 permitted=false;await assert.rejects(loadGoldTurboLease(db,mt5,scope,now),/LIVE_PERMISSION/);
 permitted=true;rpcError=Error('unavailable');await assert.rejects(loadGoldTurboLease(db,mt5,scope,now),/CONTROL_UNAVAILABLE/);
});
test('expired, revoked, unbound or unverified subscriptions fail closed',()=>{
 for(const change of [{state:'EXPIRED'},{revoked_at:new Date(now).toISOString()},{source:'NOT_CONFIGURED'},{valid_until:null},{valid_from:null},{valid_until:new Date(now-1).toISOString()}])
  assert.throws(()=>buildGoldTurboLease(account,mt5,binding,{...entitlement,...change},scope,now));
 assert.throws(()=>buildGoldTurboLease(account,mt5,{...binding,execution_account_id:'foreign'},entitlement,scope,now));
});
test('costs, risk limits and strategy list cannot be inferred or expanded',()=>{
 for(const change of [{daily_loss_pct:3},{risk_pct:5},{max_open_risk_pct:20},{commission_quote_per_lot_per_side:null},{strategy_ids:['made-up']},{strategy_ids:[]}]){
  const config={...account.policy_overrides.gold_turbo,...change};
  assert.throws(()=>buildGoldTurboLease({...account,policy_overrides:{gold_turbo:config}},mt5,binding,entitlement,scope,now));
 }
});

