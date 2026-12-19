import test from 'node:test';
import assert from 'node:assert/strict';
import {nativeEntryMarket,nativeEntryRotation} from '../../supabase/functions/_shared/native-entry-rotation.ts';
import {rotationEntry} from '../../supabase/functions/_shared/conditional-market.ts';
import {FOREX_WEEKEND_REASON} from '../../supabase/functions/_shared/forex-market-session.ts';

test('final native Forex and Gold admission follows NY Friday close and Sunday reopen through DST',()=>{
 // The former final rotation blocked this valid winter Friday period at 20:00 UTC.
 assert.equal(nativeEntryRotation('EURUSDUSDT','2026-12-18T20:30:00Z',false,'forex').allowed,true);
 for(const [close,open]of [
  ['2026-12-18T21:59:00Z','2026-12-20T22:05:00Z'],
  ['2026-06-19T20:59:00Z','2026-06-21T21:05:00Z'],
  ['2026-03-06T21:59:00Z','2026-03-08T21:05:00Z'],
  ['2026-10-30T20:59:00Z','2026-11-01T22:05:00Z'],
 ])for(const symbol of ['EURUSDUSDT','XAUUSDT']){
  assert.equal(nativeEntryRotation(symbol,Date.parse(close)-1,false,'forex').allowed,true,close);
  for(const at of [Date.parse(close),Date.parse(open)-1]){
   const result=nativeEntryRotation(symbol,at,false,'forex');
   assert.equal(result.allowed,false);assert.equal(result.reason,FOREX_WEEKEND_REASON);
  }
  assert.equal(nativeEntryRotation(symbol,open,false,'forex').allowed,true,open);
 }
 assert.equal(nativeEntryRotation('XAUUSDT',NaN,false,'forex').allowed,false);
});

test('native crypto and other existing rotation retain their complete policy',()=>{
 for(const at of ['2026-12-18T20:30:00Z','2026-12-19T12:00:00Z','2026-12-21T08:00:00Z']){
  for(const [symbol,enabled,market]of [['ADAUSDT',false,'crypto'],['BTCUSD',true,undefined],['EURUSD',false,undefined]] as const){
   assert.deepEqual(nativeEntryRotation(symbol,at,enabled,market),rotationEntry(symbol,at,enabled,false,market));
  }
 }
});

test('legacy production Forex/Gold identity reaches the same final calendar without classifying unknown crypto',()=>{
 for(const [signalMarket,assetClass]of [['forex',undefined],['metal',undefined],[undefined,'FOREX'],[undefined,'GOLD']] as const){
  const market=nativeEntryMarket(undefined,signalMarket,assetClass);
  assert.equal(market,'forex');
  assert.equal(nativeEntryRotation('LEGACY_SYMBOL','2026-12-18T20:30:00Z',false,market).allowed,true);
  assert.equal(nativeEntryRotation('LEGACY_SYMBOL','2026-12-18T21:59:00Z',false,market).reason,FOREX_WEEKEND_REASON);
 }
 assert.equal(nativeEntryMarket('forex','crypto','CRYPTO'),'forex');
 assert.equal(nativeEntryMarket('crypto','crypto','CRYPTO'),'crypto');
 for(const [signalMarket,assetClass]of [['crypto','CRYPTO'],[undefined,undefined],['unknown','OTHER']] as const){
  const market=nativeEntryMarket(undefined,signalMarket,assetClass);
  assert.equal(market,undefined);
  assert.deepEqual(nativeEntryRotation('BTCUSDT','2026-12-19T12:00:00Z',false,market),rotationEntry('BTCUSDT','2026-12-19T12:00:00Z'));
 }
});
