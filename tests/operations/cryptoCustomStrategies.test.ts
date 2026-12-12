import {test} from 'node:test';
import assert from 'node:assert/strict';
import {CUSTOM_CRYPTO_RULES,customCryptoDefinitions,customCryptoReleaseScope,evaluateCustomCrypto} from '../../supabase/functions/_shared/crypto-custom-strategies.ts';
import {cryptoDemoChoices,previewAccountMode,previewCryptoDemo} from '../../supabase/functions/_shared/crypto-custom-demo-preview.ts';
import {executionCandidateModeAllowed,executionStrategyChoices,selectableEntryReleases} from '../../supabase/functions/_shared/execution-strategy-selection.ts';
import {watchedStrategyCatalog} from '../../supabase/functions/_shared/watched-strategy-catalog.ts';
import type {StrategyEvaluationContext} from '../../supabase/functions/_shared/professional-strategies.ts';
const modes=['PERSONAL','PROP_EVALUATION','PROP_FUNDED','PROP_INSTANT'] as const;
test('eight unique candidates, two distinct entries per product; prior controls remain inspectable',()=>{
 assert.equal(new Set(CUSTOM_CRYPTO_RULES.map(r=>r.id)).size,8);
 for(const mode of modes){
  const rows=cryptoDemoChoices(mode);
  assert.equal(rows.filter(r=>r.status==='UNMEASURED').length,4);
  assert.ok(rows.some(r=>r.status==='HISTORICAL_REFERENCE'));
 }
 assert.ok(customCryptoDefinitions().every(d=>!d.config.enabled&&d.publicationMode==='SHADOW'));
});
test('generic route is measured Personal demo only; new Prop modes cannot fall through',()=>{
 const defs=watchedStrategyCatalog();
 for(const rule of CUSTOM_CRYPTO_RULES){
  assert.equal(executionCandidateModeAllowed(rule.id,rule.mode),rule.mode==='PERSONAL');
  assert.equal(executionStrategyChoices('BYBIT','live',[rule.id]).some(x=>x.id===rule.id),false);
  const d=defs.find(x=>x.id===rule.id);
  assert.equal(d?.config.enabled??false,false);
  const release={strategy_id:rule.id,state:'PROMOTED',release_kind:'FORWARD_DEMO',immutable_configuration:{minSignalGrade:'A',strategies:[{id:rule.id,enabled:true,version:'1.0.0',symbols:[...rule.symbols],timeframes:[rule.tf],maxBarsInTrade:rule.hold,minScore:75,minRiskReward:rule.rr-.2,parameters:{entry_engine_version:1}}]}};
  assert.equal(customCryptoReleaseScope(release),true);
  assert.equal(selectableEntryReleases([release],'demo').includes(rule.id),rule.mode==='PERSONAL');
  assert.equal(selectableEntryReleases([release],'live').includes(rule.id),false);
  assert.equal(customCryptoReleaseScope({...release,release_kind:'HISTORICAL'}),false);
 }
});
test('reject missing or unclosed candle inputs instead of fabricating entries',()=>{
 for(const rule of CUSTOM_CRYPTO_RULES){
  const ctx:StrategyEvaluationContext={symbol:rule.symbols[0],market:'crypto',timeframe:rule.tf,candles:[],evaluated_at:'2026-12-11T00:00:00Z',indicators:{} as StrategyEvaluationContext['indicators']};
  assert.equal(evaluateCustomCrypto(rule.id,ctx).status,'rejected');
 }
});
test('preview scope requires matching demo account; no request is sent for invalid scope',async()=>{
 const a={id:'demo',provider:'BYBIT',environment:'demo',account_mode:'PERSONAL'};
 assert.equal(previewAccountMode(a,'PERSONAL'),'PERSONAL');
 assert.throws(()=>previewAccountMode({...a,environment:'live'},'PERSONAL'),/DEMO_ACCOUNT_REQUIRED/);
 assert.throws(()=>previewAccountMode(a,'PROP_FUNDED'),/ACCOUNT_MODE_MISMATCH/);
 assert.throws(()=>previewAccountMode(a,'PROP_INSTANT'),/INSTANT_PREVIEW_SCOPE/);
 const request=(async()=>{throw Error('UNEXPECTED_NETWORK')}) as typeof fetch;
 await assert.rejects(previewCryptoDemo(a,{mode:'PERSONAL',strategy_id:'invalid',symbol:'BTCUSDT'},Date.parse('2026-12-11T00:00:00Z'),request),/STRATEGY_SCOPE/);
 const result=await previewCryptoDemo(a,{mode:'PERSONAL',strategy_id:CUSTOM_CRYPTO_RULES[0].id,symbol:'BTCUSDT'},Date.parse('2026-12-11T00:03:00Z'),request);
 assert.equal(result.dispatch_allowed,false);
 assert.equal(result.decision,'NO_TRADE');
});

import {buildCell47AccountSelection} from '../../supabase/functions/_shared/prop-account-profile.ts';
import {demoPropChoices,allowsDemoPropSignal,isInstantDemo,instantDemoDecision,instantDemoRisk,trialRiskCeiling} from '../../supabase/functions/_shared/cell47-demo-engine-selection.ts';
import {planCell47Entry} from '../../supabase/functions/_shared/cell47-planner.ts';
test('normal engine setup persists the account-scoped strategy and retains Hyro demo scope',()=>{
 const a={id:'account',customer_id:'owner',provider:'bybit',environment:'demo',account_mode:'PROP_EVALUATION'};
 const id=demoPropChoices('PROP_EVALUATION').find(x=>x.id.startsWith('crypto.custom-'))!.id;
 const rules=buildCell47AccountSelection(a,'HYRO_BYBIT_2STEP','PHASE_1',10000,[id],'owner');
 assert.deepEqual(rules.strategy_lineup,[id]);
 const scoped={...a,policy_overrides:{approved_prop_rules:rules}};
 const signal={engine:id,symbol:'BTCUSDT',custom_version:id,fillRelative:false};
 assert.equal(allowsDemoPropSignal(scoped,signal),true);
 assert.equal(allowsDemoPropSignal(scoped,{...signal,custom_version:'other'}),false);
 assert.equal(allowsDemoPropSignal(scoped,{engine:'C1_FVG'}),false);
 assert.equal(allowsDemoPropSignal({...scoped,environment:'live'},signal),false);
 assert.equal(trialRiskCeiling(scoped,signal,.022),.0125);
 assert.throws(()=>buildCell47AccountSelection(a,'HYRO_BYBIT_2STEP','PHASE_1',10000,[id],'different'),/AUTHORIZED_ACCOUNT_SELECTION/);
 assert.throws(()=>buildCell47AccountSelection(a,'HYRO_BYBIT_2STEP','FUNDED',10000,[id],'owner'),/DEMO_STRATEGY_SELECTION/);
});
test('Instant uses its separate loss, exposure and target policy; cannot inherit funded risk',()=>{
 const a={id:'account',customer_id:'owner',provider:'bybit',environment:'demo',account_mode:'PROP_FUNDED'};
 const id=demoPropChoices('PROP_INSTANT').find(x=>x.id.startsWith('crypto.custom-'))!.id;
 const rules=buildCell47AccountSelection(a,'HYRO_BYBIT_2STEP','FUNDED',10000,[id],'owner',true);
 const scoped={...a,policy_overrides:{approved_prop_rules:rules}};
 assert.equal(isInstantDemo(scoped),true);
 assert.equal(isInstantDemo({...scoped,environment:'live'}),false);
 assert.equal(rules.demo_product,'INSTANT');
 assert.equal(rules.risk_per_trade,.0035);
 const snapshot={startingBalance:10000,dayOpenBalance:10000,equity:10000,balance:10000,pendingEntries:0,grossNotional:0,recentClosed:[],now:0,openStopRiskCash:0};
 assert.equal(instantDemoDecision(snapshot).action,'ENTER');
 assert.equal(instantDemoRisk(snapshot,.0125),.0035);
 assert.equal(instantDemoDecision({...snapshot,equity:9749}).reason,'DAILY_LOSS_GUARD');
 assert.equal(instantDemoDecision({...snapshot,equity:9549,dayOpenBalance:9600}).reason,'STATIC_GUARD');
 assert.equal(instantDemoDecision({...snapshot,equity:10300,balance:10300}).reason,'INSTANT_DEMO_TARGET');
 assert.equal(instantDemoDecision({...snapshot,grossNotional:2501}).action,'FLATTEN');
});
