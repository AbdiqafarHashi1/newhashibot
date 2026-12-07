import {test} from 'node:test';
import assert from 'node:assert/strict';
import {evaluateMissionCrypto,MISSION_CRYPTO_CONFIGS,missionCryptoDefinitions} from '../../../supabase/functions/_shared/mission1-crypto-candidates.ts';
import {LAUNCH_SYMBOLS} from '../../../supabase/functions/_shared/launch-strategy-families.ts';
import type {StrategyCandle,StrategyEvaluationContext} from '../../../supabase/functions/_shared/professional-strategies.ts';
function candles(symbol='BTCUSDT',tf='15m',side=1,slope=.02):StrategyCandle[] {
 const w=tf==='4h'?14400000:900000;
 return Array.from({length:205},(_,i)=>{const close=100+side*slope*i;return {symbol,market_type:'crypto',timeframe:tf,open_time:new Date(i*w).toISOString(),open:close-side*.01,close,high:close+.5,low:close-.5,volume:10,quote_volume:100,source:'BINANCE_USDM_PUBLIC_API',instrument_type:'USDT_PERPETUAL'};});
}
function breakout(rows:StrategyCandle[],side=1) {const b=rows.at(-1)!,p=rows.at(-2)!.close;b.open=p-side*.2;b.close=p+side*1;b.high=Math.max(b.open,b.close)+.05;b.low=Math.min(b.open,b.close)-.05;b.quote_volume=400;return rows;}
function context(rows:StrategyCandle[]):StrategyEvaluationContext {const b=rows.at(-1)!;return {symbol:b.symbol,market:'crypto',timeframe:b.timeframe,candles:rows,evaluated_at:new Date(Date.parse(b.open_time)+(b.timeframe==='4h'?14400000:900000)).toISOString()} as StrategyEvaluationContext;}
test('volume ignition and swing continuation support valid long/short geometry',()=>{
 for(const c of MISSION_CRYPTO_CONFIGS.filter(c=>!c.id.includes('relative')))for(const side of [1,-1]) {
  const r=evaluateMissionCrypto(context(breakout(candles('BTCUSDT',c.timeframe,side),side)),c.id);
  assert.equal(r.status,'candidate');assert.equal(r.direction,side===1?'buy':'sell');assert.ok(side*(r.entry_low-r.stop_loss)>0);assert.ok(side*(r.tp2-r.entry_low)>0);
 }
});
test('cross-sectional momentum requires all aligned peers and ranks both tails',()=>{
 const config=MISSION_CRYPTO_CONFIGS[1];
 for(const side of [1,-1]) {
  const peers=Object.fromEntries(LAUNCH_SYMBOLS.map(symbol=>[symbol,candles(symbol,'4h',side,symbol==='BTCUSDT'?.2:.01)]));
  breakout(peers.BTCUSDT,side);
  const ctx=context(peers.BTCUSDT),r=evaluateMissionCrypto(ctx,config.id,peers);
  assert.equal(r.status,'candidate');assert.equal(r.direction,side===1?'buy':'sell');
  delete peers.ETHUSDT;assert.equal(evaluateMissionCrypto(ctx,config.id,peers).rejection_reason,'ALIGNED_TEN_SYMBOL_UNIVERSE_REQUIRED');
 }
});
test('future or developing bars are rejected, prefix result is stable',()=>{
 const rows=breakout(candles()),ctx=context(rows),id=MISSION_CRYPTO_CONFIGS[0].id;
 const before=evaluateMissionCrypto(ctx,id),future={...rows.at(-1)!,open_time:ctx.evaluated_at,close:99999,high:99999};
 assert.deepEqual(evaluateMissionCrypto({...ctx,candles:[...rows,future].slice(0,rows.length)},id),before);
 assert.equal(evaluateMissionCrypto({...ctx,candles:[...rows,future]},id).status,'rejected');
 assert.equal(evaluateMissionCrypto({...ctx,evaluated_at:new Date(Date.parse(ctx.evaluated_at)-1).toISOString()},id).status,'rejected');
});
test('missing volume, mixed instrument, gaps and mutable parameters fail closed',()=>{
 const id=MISSION_CRYPTO_CONFIGS[0].id;
 for(const mutate of [(r:StrategyCandle[])=>{r[10].quote_volume=undefined;},(r:StrategyCandle[])=>{r[10].instrument_type='SPOT';},(r:StrategyCandle[])=>{r[10].open_time=r[9].open_time;}]) {
  const r=breakout(candles());mutate(r);assert.equal(evaluateMissionCrypto(context(r),id).status,'rejected');
 }
 assert.equal(evaluateMissionCrypto({...context(breakout(candles())),strategy_parameters:{rr:100}},id).status,'rejected');
});
test('fixed seed does not depend on preceding older history',()=>{
 const rows=breakout(candles()),ctx=context(rows),id=MISSION_CRYPTO_CONFIGS[0].id;
 assert.deepEqual(evaluateMissionCrypto(ctx,id),evaluateMissionCrypto({...ctx,candles:rows.slice(-200)},id));
});
test('all definitions remain disabled and shadow; relative context is not optional in effect',()=>{
 for(const d of missionCryptoDefinitions()){assert.equal(d.lifecycle,'DISABLED');assert.equal(d.publicationMode,'SHADOW');assert.equal(d.config.enabled,false);}
 assert.equal(evaluateMissionCrypto(context(breakout(candles('BTCUSDT','4h'))),MISSION_CRYPTO_CONFIGS[1].id).status,'rejected');
});
