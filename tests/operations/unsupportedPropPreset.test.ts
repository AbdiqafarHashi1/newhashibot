import {test} from 'node:test';
import assert from 'node:assert/strict';
import {accountTierPreset,defaultTierStrategies} from '../../supabase/functions/_shared/execution-tier-presets.ts';
import {executionStrategyPresets} from '../../supabase/functions/_shared/execution-strategy-presets.ts';

test('Instant and unknown product stages cannot borrow Challenge, Funded, or Personal strategy presets',()=>{
 for(const [provider,mode] of [['MT5_PROP','PROP_INSTANT'],['MT5','PROP_UNKNOWN'],['BINANCE','PROP_EVALUATION'],['MT5_PROP','PERSONAL'],['MT5_PERSONAL','PROP_FUNDED']]){
  assert.equal(accountTierPreset(provider,mode),'PROP_UNSUPPORTED');
  for(const environment of ['demo','testnet','live']){
   assert.deepEqual(defaultTierStrategies(provider,environment,mode),[]);
   assert.deepEqual(executionStrategyPresets(provider,environment,mode),[]);
  }
 }
});
test('the supported Prop presets still retain their existing assignments',()=>{
 assert.equal(accountTierPreset('MT5_PROP','PROP_EVALUATION'),'PROP_CHALLENGE_PASS');
 assert.equal(accountTierPreset('MT5_PROP','PROP_FUNDED'),'PROP_FUNDED_INCOME');
 assert.equal(defaultTierStrategies('MT5_PROP','demo','PROP_EVALUATION').length,2);
 assert.equal(defaultTierStrategies('MT5_PROP','demo','PROP_FUNDED').length,2);
 assert.deepEqual(defaultTierStrategies('MT5_PROP','live','PROP_FUNDED'),[]);
});
