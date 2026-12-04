import assert from 'node:assert/strict';
import {test} from 'node:test';
import {buildCanonicalDemoBundle} from '../../supabase/functions/_shared/canonical-demo-release.ts';
import {LAUNCH_CANONICAL_REVIEWS} from '../../supabase/functions/_shared/launch-canonical-reviews.ts';
import {CRYPTO_VIP_CONFIG_IDS,VIP_CONFIG_IDS,assertVipStrategy} from '../../supabase/functions/_shared/vip-signal-policy.ts';
import {TEN_ASSET_SYMBOLS} from '../../supabase/functions/_shared/ten-asset-contract.ts';
import {watchedStrategyCatalog} from '../../supabase/functions/_shared/watched-strategy-catalog.ts';
import {runVipPaperSubscriber} from '../../supabase/functions/_shared/vip-paper-subscriber.ts';

const EMA='crypto.complementary-ema-pullback';
const personalOnly='crypto.m1-swing-continuation-4h-v1';
const released=CRYPTO_VIP_CONFIG_IDS.filter(id=>LAUNCH_CANONICAL_REVIEWS.some(r=>r.strategyId===id));
const bundle=buildCanonicalDemoBundle(released,LAUNCH_CANONICAL_REVIEWS);
const rows=bundle.strategies.map(s=>({strategy_name:s.strategyName,enabled:true,allowed_symbols:['UNTESTED'],allowed_timeframes:['5m']}));
const releases=bundle.strategies.map(s=>({id:'fixture:'+s.strategyId,strategy_id:s.strategyId,state:'PROMOTED',immutable_configuration:s.configuration}));

test('existing release fixtures put three VIP IDs on each of ten scanner pairs',()=>{
 assert.equal(TEN_ASSET_SYMBOLS.length,10);
 assert.deepEqual([...released].sort(),CRYPTO_VIP_CONFIG_IDS.filter(id=>id!==EMA).sort());
 const candidates=watchedStrategyCatalog(rows,releases).filter(d=>CRYPTO_VIP_CONFIG_IDS.includes(d.id));
 for(const d of candidates){
  if(d.id===EMA){assert.equal(d.config.enabled,false);continue;}
  assert.equal(d.lifecycle,'ENABLED');
  assert.deepEqual([...d.config.allowed_symbols].sort(),[...TEN_ASSET_SYMBOLS].sort());
  assert.deepEqual(d.config.allowed_timeframes,['4h']);
  assert.doesNotThrow(()=>assertVipStrategy(d.id));
 }
 assert.equal(candidates.filter(d=>d.config.enabled).length,3);
});

test('catalogue membership or a DB toggle cannot replace a measured release',()=>{
 const ema=watchedStrategyCatalog().find(d=>d.id===EMA)!;
 const supplied=[...rows,{strategy_name:ema.legacyName,enabled:true}];
 for(const d of watchedStrategyCatalog(supplied).filter(d=>CRYPTO_VIP_CONFIG_IDS.includes(d.id)))assert.equal(d.config.enabled,false);
 for(const d of watchedStrategyCatalog(supplied,releases.map(r=>({...r,state:'REVOKED'}))).filter(d=>CRYPTO_VIP_CONFIG_IDS.includes(d.id)))assert.equal(d.config.enabled,false);
});

test('Crypto VIP roster excludes Personal continuation and rejected research',()=>{
 assert.equal(CRYPTO_VIP_CONFIG_IDS.length,4);
 assert.equal(VIP_CONFIG_IDS.length,8);
 for(const id of [personalOnly,'crypto.native-failed-breakout-15-48-3-1.5-ltcusdt-h24-v0.006','research.prior-day-liquid-leader']){
  assert.throws(()=>assertVipStrategy(id),/VIP_STRATEGY_NOT_ADMITTED/);
  assert.throws(()=>runVipPaperSubscriber({strategy_id:id,expires_at:''} as never,{admitted_at:''} as never,{timeframe:'15m'} as never,''),/strategy_not_crypto_vip/);
 }
});
