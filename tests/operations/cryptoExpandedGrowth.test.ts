import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EXPANDED_GROWTH_ID as id,expandedGrowthDefinitions,expandedGrowthReleaseScope,EXPANDED_GROWTH_20_ID,EXPANDED_GROWTH_20_SYMBOLS} from '../../supabase/functions/_shared/crypto-expanded-growth.ts';
import {watchedStrategyCatalog} from '../../supabase/functions/_shared/watched-strategy-catalog.ts';
import {executionStrategyChoices,selectableEntryReleases,executionCandidateModeAllowed} from '../../supabase/functions/_shared/execution-strategy-selection.ts';
import {watchedCryptoInstrument,watchedHistoryBars} from '../../supabase/functions/_shared/strategy-runtime-parameters.ts';
const config=expandedGrowthDefinitions()[0].config;
const release={id:'fixture-growth-demo',strategy_id:id,state:'PROMOTED',release_kind:'FORWARD_DEMO',immutable_configuration:{minSignalGrade:'A',strategies:[{id,enabled:true,version:'1.0.0',maxBarsInTrade:192,minScore:75,minRiskReward:4.4,symbols:['BTCUSDT','ETHUSDT'],timeframes:['4h'],parameters:{entry_engine_version:1}}]}};
test('expanded growth is disabled by default; exact measured demo release only',()=>{
 assert.equal(config.allowed_symbols.length,10);
 assert.equal(watchedStrategyCatalog().find(d=>d.id===id)?.config.enabled,false);
 assert.equal(expandedGrowthReleaseScope(release),true);
 assert.equal(expandedGrowthReleaseScope({...release,release_kind:'HISTORICAL'}),false);
 for(const change of [{maxBarsInTrade:193},{symbols:['FAKEUSDT']},{parameters:{entry_engine_version:1,atr:4}},{timeframes:['15m']}]){
  const r={...release,immutable_configuration:{...release.immutable_configuration,strategies:[{...release.immutable_configuration.strategies[0],...change}]}};
  assert.equal(expandedGrowthReleaseScope(r),false);
 }
 assert.deepEqual(selectableEntryReleases([release],'demo'),[id]);
 assert.deepEqual(selectableEntryReleases([release],'live'),[]);
 assert.equal(executionStrategyChoices('BINANCE','live',[id]).some(c=>c.id===id),false);
 const watched=watchedStrategyCatalog([{...config,enabled:true}],[release]).filter(d=>d.id===id);
 assert.equal(watched[0].config.enabled,true);
 assert.equal(watchedHistoryBars(watched,'BTCUSDT','4h'),960);
 assert.equal(watchedCryptoInstrument(watched,'BTCUSDT','4h'),'USDT_PERPETUAL');
});

test('20-asset candidate has a separate exact scope, no live or Prop eligibility',()=>{
 const id=EXPANDED_GROWTH_20_ID,def=expandedGrowthDefinitions().find(x=>x.id===id)!;
 assert.equal(def.config.allowed_symbols.length,20);
 assert.equal(watchedStrategyCatalog().find(d=>d.id===id)?.config.enabled,false);
 const measured={...release,strategy_id:id,immutable_configuration:{...release.immutable_configuration,strategies:[{...release.immutable_configuration.strategies[0],id,symbols:[...EXPANDED_GROWTH_20_SYMBOLS]}]}};
 assert.equal(expandedGrowthReleaseScope(measured),true);
 assert.equal(expandedGrowthReleaseScope({...measured,immutable_configuration:{...measured.immutable_configuration,strategies:[{...measured.immutable_configuration.strategies[0],symbols:['BTCUSDT']}]}}),false);
 assert.deepEqual(selectableEntryReleases([measured],'demo'),[id]);
 assert.deepEqual(selectableEntryReleases([measured],'live'),[]);
 assert.equal(executionCandidateModeAllowed(id,'PROP_EVALUATION'),false);
 assert.equal(executionStrategyChoices('BINANCE','live',[id]).some(c=>c.id===id),false);
 const watched=watchedStrategyCatalog([{...def.config,enabled:true}],[measured]).filter(d=>d.id===id);
 assert.equal(watched[0].config.enabled,true);
 assert.equal(watchedHistoryBars(watched,'AAVEUSDT','4h'),960);
});
