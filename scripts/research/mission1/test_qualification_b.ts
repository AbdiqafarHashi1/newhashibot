import {test} from 'node:test';
import assert from 'node:assert/strict';
import {evaluateFundingUnwind} from '../../../supabase/functions/_shared/crypto-funding-unwind.ts';
import {watchedStrategyCatalog} from '../../../supabase/functions/_shared/watched-strategy-catalog.ts';
import {watchedHistoryBars,watchedCryptoInstrument} from '../../../supabase/functions/_shared/strategy-runtime-parameters.ts';
import {assertVipStrategy} from '../../../supabase/functions/_shared/vip-signal-policy.ts';
import {discoverWatchedStrategies} from '../../../supabase/functions/_shared/watched-strategy-discovery.ts';
import {frozenStrategyConfirmation} from '../../../supabase/functions/_shared/frozen-strategy-confirmation.ts';
import {advanceConditionalSetup} from '../../../supabase/functions/_shared/conditional-signal-service.ts';
import type {StrategyCandle,StrategyEvaluationContext} from '../../../supabase/functions/_shared/professional-strategies.ts';
const id='crypto.m1-swing-continuation-4h-v1';
function fundingFixture(side=1) {
 const rows:StrategyCandle[]=Array.from({length:65},(_,i)=>{const c=100+side*i*.2;return {symbol:'BTCUSDT',market_type:'crypto',timeframe:'15m',open_time:new Date(i*900000).toISOString(),open:c,close:c,high:c+.5,low:c-.5,volume:100,source:'BINANCE_USDM_PUBLIC_API',instrument_type:'USDT_PERPETUAL'};});
 const b=rows.at(-1)!;b.open=b.close+side*.3;b.close-=side*.2;b.high=Math.max(b.open,b.close)+.2;b.low=Math.min(b.open,b.close)-.2;
 const at=65*900000;return {ctx:{symbol:'BTCUSDT',market:'crypto',timeframe:'15m',candles:rows,evaluated_at:new Date(at).toISOString()} as StrategyEvaluationContext,event:{fundingTime:64*900000,fundingRate:side*.0002}};
}
test('funding settlement hypothesis supports both unwind directions and ignores future rates',()=>{
 for(const side of [1,-1]) {const {ctx,event}=fundingFixture(side),r=evaluateFundingUnwind(ctx,[event]);assert.equal(r.status,'candidate');assert.equal(r.direction,side===1?'sell':'buy');assert.deepEqual(evaluateFundingUnwind(ctx,[event,{fundingTime:9999999999999,fundingRate:.01}]),r);}
});
test('funding absence, nonextreme rates, source mismatch and developing candles fail closed',()=>{
 const {ctx,event}=fundingFixture();assert.equal(evaluateFundingUnwind(ctx,[]).status,'rejected');assert.equal(evaluateFundingUnwind(ctx,[{...event,fundingRate:0}]).status,'rejected');
 assert.equal(evaluateFundingUnwind({...ctx,evaluated_at:new Date(Date.parse(ctx.evaluated_at)-1).toISOString()},[event]).status,'rejected');
 const rows=structuredClone(ctx.candles);rows[0].source='SPOT_PROXY';assert.equal(evaluateFundingUnwind({...ctx,candles:rows},[event]).status,'rejected');
});
test('continuation is discoverable but remains release and VIP gated',()=>{
 const d=watchedStrategyCatalog().find(d=>d.id===id)!;assert(d);assert.equal(d.config.enabled,false);assert.equal(d.lifecycle,'DISABLED');assert.throws(()=>assertVipStrategy(id),/VIP_STRATEGY_NOT_ADMITTED/);
 const scoped={...d,lifecycle:'ENABLED' as const,config:{...d.config,enabled:true}};
 assert.equal(watchedCryptoInstrument([scoped],'BTCUSDT','4h'),'USDT_PERPETUAL');assert.equal(watchedHistoryBars([scoped],'BTCUSDT','4h'),960);
 assert.equal(watchedCryptoInstrument([d],'BTCUSDT','4h'),'SPOT','disabled definitions cannot change data route');
 assert(!watchedStrategyCatalog().some(d=>d.id==='crypto.m1-volume-ignition-15m-v1'),'failed volume candidate is not routed');
});
test('research discovery, frozen reconfirmation and full-position lifecycle use actual production functions',()=>{
 const rows:StrategyCandle[]=Array.from({length:205},(_,i)=>{const c=100+i*.1;return {symbol:'BTCUSDT',market_type:'crypto',timeframe:'4h',open_time:new Date(i*14400000).toISOString(),open:c-.02,close:c,high:c+.5,low:c-.5,volume:100,quote_volume:1000,source:'BINANCE_USDM_PUBLIC_API',instrument_type:'USDT_PERPETUAL'};});
 const b=rows.at(-1)!;b.close+=1;b.high=b.close+.1;b.quote_volume=3000;b.volume=300;
 const at=205*14400000,base=watchedStrategyCatalog().find(d=>d.id===id)!;
 const d={...base,lifecycle:'ENABLED' as const,publicationMode:'SHADOW' as const,config:{...base.config,enabled:true,config_source:'research_authorization:v1:'+'a'.repeat(64),params:{entry_engine_version:1}}};
 const found=discoverWatchedStrategies({definitions:[d],symbol:'BTCUSDT',tf:'4h',rows,now:at});assert.equal(found.observations[0].evidence.raw_candidate,true);
 const s=found.setups[0];assert(s,JSON.stringify(found.observations[0].evidence.setup_admission_rejections));assert.equal(s.entryDecision!.executionEligible,false);assert.equal(s.entryDecision!.authorizationScope,'RESEARCH');
 assert.equal(s.origin!.thesis.family,'BREAKOUT');assert.equal(s.management!.partialFraction,0);assert.equal(s.tp1,s.tp2);
 assert.equal(frozenStrategyConfirmation(s,rows,at),'CONFIRMED');
 assert.match(s.origin!.plan.management_intent.partial_exits.join(' '),/no partial/i);
 const target={...b,open_time:new Date(at).toISOString(),open:s.trigger,high:s.tp2,low:s.trigger-.1,close:s.tp2};
 const closed=advanceConditionalSetup(s,target);assert.equal(closed.status,'CLOSED');assert.equal(closed.result,'TP2');
});
