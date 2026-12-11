import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {CRYPTO_MODE_PROFILES,evaluateCryptoModeEntries,evaluateCryptoModeEntry,cryptoModeEntryDefinitions} from '../../supabase/functions/_shared/crypto-mode-entries.ts';
import {estimateCycleLiquidation,previewCryptoPropCycle,type CycleRules,type CycleState,type CycleObservation,type CycleExitQuote} from '../../supabase/functions/_shared/crypto-prop-cycle-preview.ts';
import {watchedStrategyCatalog} from '../../supabase/functions/_shared/watched-strategy-catalog.ts';
import {executionCandidateModeAllowed} from '../../supabase/functions/_shared/execution-entry-strategies.ts';
import type {StrategyEvaluationContext,StrategyCandle} from '../../supabase/functions/_shared/professional-strategies.ts';
const at=1746445500000,step=900000,id='crypto.execution-personal-smart-break-retest-v1';
const data=JSON.parse(gunzipSync(readFileSync('docs/research/mission1-qualification-b-20261202/data/klines-BTCUSDT-15m-1746057600000-1754006400000.json.gz')).toString()) as number[][];
const rows:StrategyCandle[]=data.filter(r=>+r[0]+step<=at).slice(-240).map(r=>({symbol:'BTCUSDT',market_type:'crypto',timeframe:'15m',open_time:new Date(+r[0]).toISOString(),open:+r[1],high:+r[2],low:+r[3],close:+r[4],volume:+r[5],source:'BINANCE_USDM_PUBLIC_API',instrument_type:'USDT_PERPETUAL'}));
const ctx:StrategyEvaluationContext={symbol:'BTCUSDT',market:'crypto',timeframe:'15m',candles:rows,evaluated_at:new Date(at).toISOString(),indicators:{} as StrategyEvaluationContext['indicators']};
test('ten distinct mode profiles: identical single and batch evaluation on archived closed bars',()=>{
 assert.equal(CRYPTO_MODE_PROFILES.length,10);
 assert.equal(new Set(CRYPTO_MODE_PROFILES.map(x=>x.id)).size,10);
 assert.equal(new Set(CRYPTO_MODE_PROFILES.map(x=>x.mode)).size,5);
 const all=evaluateCryptoModeEntries(ctx);assert.equal(all.size,10);
 assert.deepEqual(all.get(id),evaluateCryptoModeEntry(id,ctx));
 const r=all.get(id)!;assert.equal(r.status,'candidate');assert.equal(r.direction,'sell');
 assert.equal(r.entry_low,93892.4);assert.ok(Math.abs(r.stop_loss-94260.15857142856)<1e-7);
 assert.equal(r.risk_reward,3);assert.equal(r.tp1,r.tp2);
});
test('reject invalid venue, future/gapped candles and mutable parameters',()=>{
 for(const patch of [{candles:rows.map(b=>({...b,instrument_type:'SPOT'}))},{evaluated_at:new Date(at-step).toISOString()},{candles:rows.filter((_,i)=>i!==20)},{strategy_parameters:{rr:99}}]){
  assert.equal(evaluateCryptoModeEntry(id,{...ctx,...patch} as StrategyEvaluationContext).status,'rejected');
 }
});
test('failed profiles are visible in explicit research catalogue only, never executable',()=>{
 const ids=new Set(cryptoModeEntryDefinitions().map(d=>d.id));assert.equal(ids.size,10);
 const regular=watchedStrategyCatalog();assert.ok(regular.every(d=>!ids.has(d.id)));
 const preview=watchedStrategyCatalog([],[],'crypto-mode').filter(d=>ids.has(d.id));
 assert.equal(preview.length,10);assert.ok(preview.every(d=>d.config.enabled===false&&d.lifecycle==='RESEARCH'));
 for(const d of preview)for(const mode of ['PERSONAL','PROP_EVALUATION','PROP_FUNDED','PROP_INSTANT'])assert.equal(executionCandidateModeAllowed(d.id,mode),false);
});
const now=1800000000000;
const rules:CycleRules={provider:'fixture',contractId:'c',accountId:'a',mode:'INSTANT',targetPct:3,maxRiskPct:.35,dailyLossPct:3,totalLossPct:6,drawdown:'TRAILING',providerFloor:23500,verifiedAt:now};
const state:CycleState={accountId:'a',contractId:'c',cycleId:'cycle',cycleStartBalance:25000,initialBalance:25000,dailyStartBalance:25000,peakEquity:25800,state:'ACTIVE'};
const quote:CycleExitQuote={positionId:'p1',accountId:'a',contractId:'c',observedAt:now,side:1,units:1,mark:100,bid:99.95,ask:100.05,feePerSide:.0005,slippageReserve:.001};
const obs:CycleObservation={accountId:'a',contractId:'c',observedAt:now,balance:25000,equity:25800,openStopRiskCash:20,positions:1,pendingOrders:0,bookedCycleProfit:0,exitQuotes:[quote]};
test('floating net target asks to close but cannot manufacture a booked payout',()=>{
 const estimate=estimateCycleLiquidation(obs,now);assert.ok(estimate!==null&&estimate<obs.equity&&estimate>25750);
 const p=previewCryptoPropCycle(rules,state,obs,now);assert.equal(p.action,'FLATTEN');assert.equal(p.state,'CLOSING');assert.equal(p.reason,'ESTIMATED_NET_TARGET');
 const closed={...obs,balance:25760,equity:25760,positions:0,bookedCycleProfit:760,exitQuotes:[]};
 assert.equal(previewCryptoPropCycle(rules,{...state,state:'CLOSING'},closed,now).state,'PAYOUT_LOCKED');
 assert.equal(previewCryptoPropCycle(rules,{...state,state:'CLOSING'},{...closed,bookedCycleProfit:700},now).reason,'TARGET_SETTLEMENT_SHORTFALL');
});
test('missing, duplicate, stale, foreign or pending exit evidence fails closed',()=>{
 for(const q of [{...obs,exitQuotes:[]},{...obs,pendingOrders:1},{...obs,exitQuotes:[{...quote,accountId:'foreign'}]},{...obs,exitQuotes:[{...quote,observedAt:now-5001}]},{...obs,positions:2,exitQuotes:[quote,quote]}])assert.equal(estimateCycleLiquidation(q,now),null);
 assert.notEqual(previewCryptoPropCycle(rules,state,{...obs,exitQuotes:[]},now).reason,'ESTIMATED_NET_TARGET');
});
