import {test} from 'node:test';
import assert from 'node:assert/strict';
import {evaluateCommercialIntraday,commercialIntradayDefinitions,COMMERCIAL_INTRADAY_CONFIGS} from '../../../supabase/functions/_shared/crypto-commercial-intraday.ts';
import type {StrategyCandle,StrategyEvaluationContext} from '../../../supabase/functions/_shared/professional-strategies.ts';
function rows(symbol='BTCUSDT',side=1,slope=.2):StrategyCandle[]{return Array.from({length:128},(_,i)=>{const c=100+side*slope*i;return {symbol,market_type:'crypto',timeframe:'15m',open_time:new Date(i*900000).toISOString(),open:c-side*.1,close:c,high:c+.3,low:c-.3,volume:10000,quote_volume:2000000,source:'BINANCE_USDM_PUBLIC_API',instrument_type:'USDT_PERPETUAL'};});}
function ctx(r:StrategyCandle[]):StrategyEvaluationContext {return {symbol:r[0].symbol,market:'crypto',timeframe:'15m',candles:r,evaluated_at:new Date(128*900000).toISOString()} as StrategyEvaluationContext;}
function accept(r:StrategyCandle[],side=1){const b=r.at(-1)!;b.close+=side*.5;b.high=Math.max(b.open,b.close)+.1;b.low=Math.min(b.open,b.close)-.1;return r;}
test('funding acceptance is causal and supports long and short continuation',()=>{
 for(const side of [1,-1]){const r=accept(rows('BTCUSDT',side),side),c=ctx(r),f={fundingTime:127*900000,fundingRate:side*.0001};const result=evaluateCommercialIntraday(c,COMMERCIAL_INTRADAY_CONFIGS[3].id,{funding:[f]});assert.equal(result.status,'candidate');assert.equal(result.direction,side===1?'buy':'sell');assert.deepEqual(evaluateCommercialIntraday(c,COMMERCIAL_INTRADAY_CONFIGS[3].id,{funding:[f,{fundingTime:9999999999999,fundingRate:.002}]}),result);}
});
test('market expansion selects the aligned leader and rejects incomplete peers',()=>{
 for(const side of [1,-1]){const peers={BTCUSDT:accept(rows('BTCUSDT',side,.25),side),ETHUSDT:rows('ETHUSDT',side,.05),SOLUSDT:rows('SOLUSDT',side,.05)},external={peers,universe:['BTCUSDT','ETHUSDT','SOLUSDT']};const result=evaluateCommercialIntraday(ctx(peers.BTCUSDT),COMMERCIAL_INTRADAY_CONFIGS[0].id,external);assert.equal(result.status,'candidate');assert.equal(result.direction,side===1?'buy':'sell');assert.equal(evaluateCommercialIntraday(ctx(peers.BTCUSDT),COMMERCIAL_INTRADAY_CONFIGS[0].id,{...external,peers:{BTCUSDT:peers.BTCUSDT}}).status,'rejected');}
});
test('compression requires the separate acceptance candle, not just a breakout',()=>{
 const r=rows();for(const b of r){b.open=100;b.close=100;b.high=100.4;b.low=99.6;}
 Object.assign(r[126],{open:100,close:101,high:101.1,low:99.9});Object.assign(r[127],{open:101,close:101.3,high:101.4,low:100.8});
 const result=evaluateCommercialIntraday(ctx(r),COMMERCIAL_INTRADAY_CONFIGS[2].id);assert.equal(result.status,'candidate');assert.equal(result.direction,'buy');
 const mirror=r.map(b=>({...b,open:200-b.open,close:200-b.close,high:200-b.low,low:200-b.high}));assert.equal(evaluateCommercialIntraday(ctx(mirror),COMMERCIAL_INTRADAY_CONFIGS[2].id).direction,'sell');
 const failed=structuredClone(r);failed[127].low=100;assert.equal(evaluateCommercialIntraday(ctx(failed),COMMERCIAL_INTRADAY_CONFIGS[2].id).status,'rejected');
});
test('auction reclaim needs a failed escape and independent reclaim',()=>{
 const r=rows();r.forEach((b,i)=>Object.assign(b,{open:100.5,close:100.5+(i%2?.02:-.02),high:100.7,low:100.3}));
 Object.assign(r[114],{high:103,low:99});Object.assign(r[126],{open:99.1,high:99.7,low:98.8,close:99.5});Object.assign(r[127],{open:99.5,high:100.2,low:99.4,close:100.1});
 const result=evaluateCommercialIntraday(ctx(r),COMMERCIAL_INTRADAY_CONFIGS[1].id);assert.equal(result.status,'candidate');assert.equal(result.direction,'buy');
 const mirror=r.map(b=>({...b,open:200-b.open,close:200-b.close,high:200-b.low,low:200-b.high}));assert.equal(evaluateCommercialIntraday(ctx(mirror),COMMERCIAL_INTRADAY_CONFIGS[1].id).direction,'sell');
 const failed=structuredClone(r);failed[126].close=98.9;assert.equal(evaluateCommercialIntraday(ctx(failed),COMMERCIAL_INTRADAY_CONFIGS[1].id).status,'rejected');
});
test('future, duplicate, low-liquidity and mutable-parameter inputs cannot pass',()=>{
 const r=accept(rows()),c=ctx(r),id=COMMERCIAL_INTRADAY_CONFIGS[3].id,funding=[{fundingTime:127*900000,fundingRate:.0001}];
 const before=evaluateCommercialIntraday(c,id,{funding});assert.equal(before.status,'candidate');
 assert.equal(evaluateCommercialIntraday({...c,evaluated_at:new Date(128*900000-1).toISOString()},id,{funding}).status,'rejected');
 const duplicate=structuredClone(r);duplicate[5].open_time=duplicate[4].open_time;assert.equal(evaluateCommercialIntraday({...c,candles:duplicate},id,{funding}).status,'rejected');
 assert.equal(evaluateCommercialIntraday({...c,candles:r.map(b=>({...b,quote_volume:1}))},id,{funding}).status,'rejected');
 assert.equal(evaluateCommercialIntraday({...c,strategy_parameters:{target:99}},id,{funding}).status,'rejected');
 const all=[...r,{...r.at(-1)!,open_time:c.evaluated_at,close:99999,high:99999}];assert.deepEqual(evaluateCommercialIntraday({...c,candles:all.slice(0,128)},id,{funding}),before);assert.equal(evaluateCommercialIntraday({...c,candles:all},id,{funding}).status,'rejected');
});
test('all complementary mechanisms stay disabled, shadow and outside release authority',()=>{for(const d of commercialIntradayDefinitions()){assert.equal(d.lifecycle,'DISABLED');assert.equal(d.publicationMode,'SHADOW');assert.equal(d.config.enabled,false);}});
