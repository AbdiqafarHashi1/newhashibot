import assert from 'node:assert/strict';
import {test} from 'node:test';
import {buildCell47AccountSelection} from '../../supabase/functions/_shared/prop-account-profile.ts';
import {allowsDemoPropSignal,currentCell47SelectionScope,demoPropChoices,isInstantDemo} from '../../supabase/functions/_shared/cell47-demo-engine-selection.ts';
import {cell47ExecutionAuthority} from '../../supabase/functions/_shared/cell47-execution-authority.ts';

const customer={id:'customer-account',customer_id:'customer',provider:'bybit',environment:'demo',account_mode:'PERSONAL'};
test('verified admin can configure another customer while selection remains bound to that account',()=>{
 const id=demoPropChoices('PROP_EVALUATION').find(x=>x.id.startsWith('crypto.custom-'))!.id;
 const r=buildCell47AccountSelection(customer,'HYRO_BYBIT_2STEP','PHASE_1',10000,[id],'admin',false,{actorAuthorized:true});
 assert.equal(r.strategy_selection.selected_by,'admin');assert.equal(r.strategy_selection.customer_id,'customer');
 assert.equal(Object.hasOwn(r,'custom_demo_owner'),false);
 const account={...customer,policy_overrides:{approved_prop_rules:r}},signal={engine:id,symbol:'BTCUSDT',custom_version:id,fillRelative:false};
 assert.equal(allowsDemoPropSignal(account,signal),true);
 for(const change of [{id:'other-account'},{customer_id:'other-customer'},{environment:'live'},{provider:'binance'}])
  assert.equal(allowsDemoPropSignal({...account,...change},signal),false);
 assert.throws(()=>buildCell47AccountSelection(customer,'HYRO_BYBIT_2STEP','PHASE_1',10000,[id],'admin'),/AUTHORIZED_ACCOUNT_SELECTION/);
});
test('MT5 customers can select native Cell47 engines in demo or live without pretending custom Bybit parity',()=>{
 for(const environment of ['demo','live']){
  const account={...customer,provider:'MT5_PROP',account_mode:'PROP_EVALUATION',environment};
  const r=buildCell47AccountSelection(account,'CFT_2STEP','PHASE_1',10000,['C2_DONCHIAN'],'admin',false,{actorAuthorized:true});
  assert.equal(currentCell47SelectionScope(account,r),true);
  assert.equal(allowsDemoPropSignal({...account,policy_overrides:{approved_prop_rules:r}},{engine:'C2_DONCHIAN'}),true);
  assert.throws(()=>buildCell47AccountSelection(account,'CFT_2STEP','PHASE_1',10000,['crypto.custom-evaluation-retest-v2'],'customer'),/STRATEGY_SELECTION/);
 }
});
test('Instant customer selection remains a separate scoped policy and cannot become live by changing environment',()=>{
 const r=buildCell47AccountSelection(customer,'HYRO_BYBIT_2STEP','FUNDED',10000,['C1_FVG'],'admin',true,{actorAuthorized:true});
 const a={...customer,policy_overrides:{approved_prop_rules:r}};
 assert.equal(isInstantDemo(a),true);assert.equal(allowsDemoPropSignal(a,{engine:'C1_FVG'}),true);
 assert.equal(isInstantDemo({...a,environment:'live'}),false);
 assert.equal(r.risk_per_trade,.0035);assert.equal(r.strategy_selection.mode,'PROP_INSTANT');
});

const now=Date.parse('2026-12-12T09:00:00Z');
const live={id:'account',customer_id:'customer',environment:'live',policy_version:'v1',policy_preset:'PROP_FIRM',policy_overrides:{policy_configuration:{riskPerTradePct:.25}}};
const permission={execution_account_id:'account',customer_id:'customer',policy_version:'v1',policy_configuration:{preset:'PROP_FIRM',riskPerTradePct:.25},authorized_at:'2026-12-12T08:00:00Z',expires_at:'2026-12-12T10:00:00Z',revoked_at:null,maximum_equity:25000,maximum_risk_pct:.25,certification_run_id:'proof',demo_account_id:'demo'};
const roundtrip={id:'proof',execution_account_id:'demo',customer_id:'customer',strategy_id:'C2_DONCHIAN',strategy_version:'cell47/v1',status:'PASSED',protection_state:'VERIFIED'};
test('live Cell47 caps requested risk only after current account and exact engine roundtrip authority',()=>{
 assert.deepEqual(cell47ExecutionAuthority(live,'C2_DONCHIAN',10000,now,{environmentPermitted:true,permission,roundtrip}),{liveAuthorized:true,maximumRiskFraction:.0025});
 assert.throws(()=>cell47ExecutionAuthority(live,'C2_DONCHIAN',10000,now),/LIVE_PERMISSION/);
 assert.throws(()=>cell47ExecutionAuthority(live,'C1_FVG',10000,now,{environmentPermitted:true,permission,roundtrip}),/MATCHING_ROUNDTRIP/);
 assert.throws(()=>cell47ExecutionAuthority(live,'C2_DONCHIAN',25001,now,{environmentPermitted:true,permission,roundtrip}),/LIVE_PERMISSION/);
 for(const patch of [{customer_id:'other'},{execution_account_id:'other'},{policy_version:'v0'},{revoked_at:'2026-12-12T08:59:00Z'},{expires_at:'2026-12-12T09:00:00Z'},{maximum_risk_pct:.26},{maximum_risk_pct:NaN},{maximum_equity:Infinity},{policy_configuration:{preset:'PROP_FIRM',riskPerTradePct:.2}}])
  assert.throws(()=>cell47ExecutionAuthority(live,'C2_DONCHIAN',10000,now,{environmentPermitted:true,permission:{...permission,...patch},roundtrip}),/LIVE_PERMISSION/);
 assert.throws(()=>cell47ExecutionAuthority(live,'C2_DONCHIAN',10000,now,{environmentPermitted:false,permission,roundtrip}),/LIVE_PERMISSION/);
});
test('profile-aware Cell47 grants honor the stage ceiling without upgrading existing permissions',()=>{
 const scoped={...live,account_mode:'PROP_EVALUATION'};
 const grant={...permission,consent_version:'profile-aware-live/v2',maximum_risk_pct:1.25};
 assert.deepEqual(cell47ExecutionAuthority(scoped,'C2_DONCHIAN',10000,now,{environmentPermitted:true,permission:grant,roundtrip}),{liveAuthorized:true,maximumRiskFraction:.0125});
 for(const denied of [{...grant,consent_version:'bounded-live/v1'},{...grant,maximum_risk_pct:2.01}])
  assert.throws(()=>cell47ExecutionAuthority(scoped,'C2_DONCHIAN',10000,now,{environmentPermitted:true,permission:denied,roundtrip}),/LIVE_PERMISSION/);
 assert.throws(()=>cell47ExecutionAuthority({...scoped,account_mode:'PROP_FUNDED'},'C2_DONCHIAN',10000,now,{environmentPermitted:true,permission:grant,roundtrip}),/LIVE_PERMISSION/);
});
