import {test} from 'node:test';
import assert from 'node:assert/strict';
import {accountTierPreset,defaultTierStrategies} from '../../supabase/functions/_shared/execution-tier-presets.ts';
import {executionStrategyPresets} from '../../supabase/functions/_shared/execution-strategy-presets.ts';

test('invalid provider modes and unknown product stages cannot borrow supported strategy presets',()=>{
 for(const [provider,mode] of [['MT5_PROP','PROP_UNKNOWN'],['MT5','PROP_UNKNOWN'],['BINANCE','PROP_EVALUATION'],['MT5_PROP','PERSONAL'],['MT5_PERSONAL','PROP_FUNDED'],['BINANCE','PROP_INSTANT'],['BYBIT','PROP_INSTANT'],['MT5_PERSONAL','PROP_INSTANT']]){
  assert.equal(accountTierPreset(provider,mode),'PROP_UNSUPPORTED');
  for(const environment of ['demo','testnet','live']){
   assert.deepEqual(defaultTierStrategies(provider,environment,mode),[]);
   assert.deepEqual(executionStrategyPresets(provider,environment,mode),[]);
  }
 }
});
test('supported MT5 Instant accounts use their distinct income tier and default selection',()=>{
 for(const provider of ['MT5','MT5_PROP']){
  assert.equal(accountTierPreset(provider,'PROP_INSTANT'),'PROP_INSTANT_INCOME');
  for(const mode of ['PROP_EVALUATION','PROP_FUNDED','PERSONAL'])assert.notEqual(accountTierPreset(provider,'PROP_INSTANT'),accountTierPreset(provider,mode));
  assert.deepEqual(defaultTierStrategies(provider,'demo','PROP_INSTANT'),['forex.custom-replacement-gold-rsi-h1-v1']);
  for(const mode of ['PROP_EVALUATION','PROP_FUNDED'])assert.notDeepEqual(defaultTierStrategies(provider,'demo','PROP_INSTANT'),defaultTierStrategies(provider,'demo',mode));
  assert.deepEqual(defaultTierStrategies(provider,'live','PROP_INSTANT'),[]);
  assert.deepEqual(executionStrategyPresets(provider,'live','PROP_INSTANT'),[]);
 }
});
test('the supported Prop presets still retain their existing assignments',()=>{
 assert.equal(accountTierPreset('MT5_PROP','PROP_EVALUATION'),'PROP_CHALLENGE_PASS');
 assert.equal(accountTierPreset('MT5_PROP','PROP_FUNDED'),'PROP_FUNDED_INCOME');
 assert.equal(defaultTierStrategies('MT5_PROP','demo','PROP_EVALUATION').length,2);
 assert.equal(defaultTierStrategies('MT5_PROP','demo','PROP_FUNDED').length,2);
 assert.deepEqual(defaultTierStrategies('MT5_PROP','live','PROP_FUNDED'),[]);
});
