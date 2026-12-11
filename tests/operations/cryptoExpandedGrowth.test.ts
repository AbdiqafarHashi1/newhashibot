import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EXPANDED_GROWTH_ID as id,expandedGrowthDefinitions,expandedGrowthReleaseScope} from '../../supabase/functions/_shared/crypto-expanded-growth.ts';
import {watchedStrategyCatalog} from '../../supabase/functions/_shared/watched-strategy-catalog.ts';
import {executionStrategyChoices,selectableEntryReleases} from '../../supabase/functions/_shared/execution-strategy-selection.ts';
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
