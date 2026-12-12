import {test} from 'node:test';import assert from 'node:assert/strict';
import {executionCandidatePresets,executionStrategyPresets,executionStrategyEvidence,executionStrategyDisplayName} from '../../supabase/functions/_shared/execution-strategy-presets';
import {validateExecutionStrategySelection} from '../../supabase/functions/_shared/execution-strategy-selection';
import {defaultTierStrategies} from '../../supabase/functions/_shared/execution-tier-presets';
import {executionResearchReference,RETAINED_EXECUTION_REFERENCES} from '../../supabase/functions/_shared/execution-research-references';
test('presets select reviewed exact configurations compatible with each account',()=>{
 for(const provider of ['MT5_PERSONAL','MT5_PROP','BINANCE','BYBIT'])for(const environment of ['demo','testnet','live']){
  const presets=executionStrategyPresets(provider,environment);
  if(environment==='live'){assert.deepEqual(presets,[]);continue;}
  for(const p of presets){assert(p.ids.length>0);assert(p.ids.every(id=>executionStrategyEvidence(id)||['crypto.complementary-ema-pullback','forex.complementary-ema-pullback'].includes(id)));assert.deepEqual(validateExecutionStrategySelection(provider,environment,p.ids),[...p.ids].sort());}
 }
 assert.deepEqual(executionStrategyPresets('UNKNOWN','demo'),[]);
 // The curated Prop defaults must not silently expand to the admin comparison list.
 const prop=executionStrategyPresets('MT5_PROP','demo');
 assert.deepEqual(prop.find(p=>p.id==='reviewed')?.ids,[
  'forex.native-rsi2-15-48-2-5-gbpusd-h24-v0.0008','forex.native-band-reentry-60-12-2-5',
 ]);
 assert.equal(prop.some(p=>p.id==='gold-compression'||p.id==='gold-momentum-focused'),false);
 assert(prop.find(p=>p.id==='all-reviewed-comparison')?.ids.includes('gold.frontier-compression-15-24-1.5-5-h96'));
 assert.deepEqual(executionStrategyPresets('MT5_PERSONAL','demo').find(p=>p.id==='gold')?.ids,[
  'gold.native-momentum-15-48-2-5','gold.native-band-reentry-15-48-3-5',
 ]);
 for(const [provider,environment] of [['BINANCE','testnet'],['BYBIT','demo']]){
  assert.deepEqual(executionStrategyPresets(provider,environment).find(p=>p.id==='reviewed')?.ids,['crypto.launch-trend-pullback-48-1.5-5']);
 }
 assert.equal(executionStrategyPresets('MT5_PROP','demo').find(p=>p.id==='all-reviewed-comparison')?.ids.length,10);
 assert.equal(executionStrategyPresets('BINANCE','testnet').find(p=>p.id==='all-reviewed-comparison')?.ids.length,6);
 assert.deepEqual(executionStrategyPresets('MT5_PERSONAL','demo').find(p=>p.id==='gold-momentum-focused')?.ids,['gold.native-momentum-15-48-2-5']);
 assert.equal(executionStrategyPresets('BINANCE','testnet').some(p=>p.id==='gold-momentum-focused'),false);
});
test('higher target names remain exact to the reviewed configuration',()=>{
 assert.match(executionStrategyDisplayName('gold.native-momentum-15-48-2-5','fallback'),/15m · 5R/);
 assert.equal(executionStrategyEvidence('gold.frontier-unreviewed'),null);
 assert.equal(executionStrategyDisplayName('unknown','fallback'),'fallback');
});
test('Instant keeps its mode-specific approved H1 default without inheriting Evaluation choices',()=>{
 const id='forex.custom-replacement-gold-rsi-h1-v1';
 for(const provider of ['MT5','MT5_PROP'])for(const environment of ['demo','live']){
  const presets=executionStrategyPresets(provider,environment,'PROP_INSTANT',[id]);
  assert.deepEqual(presets.find(p=>p.id==='reviewed')?.ids,[id]);
  assert.equal(presets.find(p=>p.id==='reviewed')?.label,'Forex & Gold · retained Gold H1 reference');
 }
 assert.deepEqual(executionStrategyPresets('MT5_PROP','live','PROP_INSTANT'),[]);
 assert.deepEqual(executionStrategyPresets('BINANCE','live','PROP_INSTANT',[id]),[]);
});
test('approved retained defaults select only exact source references while preserving unsupported scopes and release requirements',()=>{
 const crypto=RETAINED_EXECUTION_REFERENCES.CRYPTO_H4_20,gold=RETAINED_EXECUTION_REFERENCES.GOLD_H1;
 for(const [provider,mode,reference] of [
  ['BINANCE','PERSONAL',crypto],['BYBIT','PERSONAL',crypto],
  ['MT5_PERSONAL','PERSONAL',gold],['MT5_PROP','PROP_EVALUATION',gold],
  ['MT5_PROP','PROP_FUNDED',gold],['MT5_PROP','PROP_INSTANT',gold],
 ] as const)for(const environment of ['demo','testnet','live']){
  const approved=[...reference.strategyIds];
  assert.deepEqual(defaultTierStrategies(provider,environment,mode,approved),approved);
  assert.deepEqual(executionStrategyPresets(provider,environment,mode,approved).find(p=>p.id==='reviewed')?.ids,approved);
  assert.deepEqual(validateExecutionStrategySelection(provider,environment,approved,[],approved),approved);
  assert.equal(executionResearchReference(provider,mode)?.riskPolicyApplied,false);
  assert.equal(executionResearchReference(provider,mode)?.runtimeParity,'ENTRY_RECIPE_ONLY');
  assert.deepEqual(defaultTierStrategies(provider,'live',mode,[]),[]);
 }
 assert.deepEqual(defaultTierStrategies('MT5_PERSONAL','live','PROP_EVALUATION',gold.strategyIds),[]);
 assert.deepEqual(defaultTierStrategies('BYBIT','live','PROP_INSTANT',crypto.strategyIds),[]);
 assert.deepEqual(defaultTierStrategies('BINANCE','testnet','PERSONAL',gold.strategyIds),['crypto.launch-trend-pullback-48-1.5-5']);
 assert.equal(executionResearchReference('MT5_PROP','PERSONAL'),null);
 assert.equal(executionResearchReference('UNKNOWN','PERSONAL'),null);
});
test('Crypto Standard swing demo preset adds released continuation to the existing pullback',()=>{
 const continuation='crypto.m1-swing-continuation-4h-v1';
 const ids=['crypto.launch-trend-pullback-48-1.5-5',continuation];
 for(const [provider,environment] of [['BINANCE','testnet'],['BYBIT','demo']]){
  assert.deepEqual(executionCandidatePresets(provider,'PERSONAL',[],environment),[]);
  assert.deepEqual(executionCandidatePresets(provider,'PERSONAL',[continuation],environment)
   .find(p=>p.id==='crypto-standard-swing-demo')?.ids,ids);
  assert.deepEqual(validateExecutionStrategySelection(provider,environment,ids),[...ids].sort());
  assert.deepEqual(executionCandidatePresets(provider,'PERSONAL',[continuation],'live'),[]);
 }
});

test('retired mixed Personal demo cannot be selected even with both supplementary releases',()=>{
 const a='crypto.m1-swing-continuation-4h-v1',b='crypto.execution-vip-ema-scalp-v1';
 const mixed=(mode:string,environment:string,ids:string[])=>executionCandidatePresets('BINANCE',mode,ids,environment).find(p=>p.id==='crypto-mixed-demo');
 assert.equal(mixed('PERSONAL','testnet',[a]),undefined);
 assert.equal(mixed('PERSONAL','testnet',[b]),undefined);
 assert.equal(mixed('PERSONAL','testnet',[a,b]),undefined);
 assert.equal(mixed('PERSONAL','live',[a,b]),undefined);
 assert.equal(mixed('PROP_EVALUATION','testnet',[a,b]),undefined);
});
