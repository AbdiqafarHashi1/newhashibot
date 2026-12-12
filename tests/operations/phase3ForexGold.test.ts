import {test} from 'node:test';
import assert from 'node:assert/strict';
import {executionEntryDefinitions,phase3ForexRules,executionCandidateModeAllowed,evaluatePhase3ExnessReference,isRetiredPhase3Forex,phase3ExecutionEnvironmentAllowed} from '../../supabase/functions/_shared/execution-entry-strategies.ts';
import {phase3ForexReleaseScope,executionStrategyChoices,selectableEntryReleases} from '../../supabase/functions/_shared/execution-strategy-selection.ts';
import {watchedStrategyCatalog} from '../../supabase/functions/_shared/watched-strategy-catalog.ts';
import {goldTurboDraft,validateGoldTurboConfig} from '../../supabase/functions/_shared/gold-turbo-admin.ts';
import {TURBO_IDS} from '../../supabase/functions/_shared/gold-turbo-lease.ts';
import {phase3PropReview,type Phase3Evidence} from '../../supabase/functions/_shared/phase3-prop-programs.ts';
import {watchWidth} from '../../supabase/functions/_shared/conditional-contract.ts';
import type {StrategyCandle,StrategyEvaluationContext} from '../../supabase/functions/_shared/professional-strategies.ts';
test('Phase 3 historical and replacement identities retain native market and mode scope',()=>{
 const rules=phase3ForexRules();assert.equal(rules.length,11);
 for(const rule of rules){
  const d=executionEntryDefinitions().find(x=>x.id===rule.id)!;
  assert.deepEqual(d.config.allowed_symbols,rule.symbols);assert.equal(d.config.enabled,false);
  assert.equal(executionCandidateModeAllowed(d.id,'PERSONAL'),!isRetiredPhase3Forex(d.id)&&rule.modes?.includes('PERSONAL'));
  assert.equal(executionCandidateModeAllowed(d.id,'PROP_INSTANT'),!isRetiredPhase3Forex(d.id)&&rule.modes?.includes('PROP_INSTANT'));
  const release={id:'fixture',strategy_id:d.id,state:'PROMOTED',release_kind:'FORWARD_DEMO',immutable_configuration:{minSignalGrade:'A',strategies:[{id:d.id,version:d.version,enabled:true,minScore:d.config.min_score,minRiskReward:d.config.min_rr,maxBarsInTrade:d.config.max_bars_in_trade,symbols:d.config.allowed_symbols,timeframes:d.config.allowed_timeframes,parameters:{entry_engine_version:1}}]}};
  assert.equal(phase3ForexReleaseScope(release),!isRetiredPhase3Forex(d.id));
  assert.equal(phase3ForexReleaseScope({...release,release_kind:'HISTORICAL'}),!isRetiredPhase3Forex(d.id));
  assert.deepEqual(selectableEntryReleases([release],'demo'),isRetiredPhase3Forex(d.id)?[]:[d.id]);
  if(isRetiredPhase3Forex(d.id))assert.equal(executionStrategyChoices('MT5_PERSONAL','demo').some(x=>x.id===d.id),false);
  assert.deepEqual(selectableEntryReleases([release],'live'),[]);
  assert.deepEqual(selectableEntryReleases([{...release,release_kind:'HISTORICAL'}],'live'),isRetiredPhase3Forex(d.id)?[]:[d.id]);
  assert.equal(watchedStrategyCatalog([{...d.config,enabled:true}]).find(x=>x.id===d.id)?.config.enabled,false);
  assert.equal(executionStrategyChoices('MT5_PERSONAL','live',[d.id]).some(x=>x.id===d.id),!isRetiredPhase3Forex(d.id));
  assert.equal(executionStrategyChoices('MT5_PERSONAL','live').some(x=>x.id===d.id),false);
  assert.equal(phase3ForexReleaseScope({...release,immutable_configuration:{...release.immutable_configuration,strategies:release.immutable_configuration.strategies.map(s=>({...s,minScore:s.minScore+1}))}}),false);
 }
});
test('custom personal rejection supports native bidirectionality and rejects stale/non-native data',()=>{
 const id='forex.custom-personal-sweep-v1',d=executionEntryDefinitions().find(x=>x.id===id)!;
 const end=Date.parse('2026-12-10T10:00:00Z'),symbol='XAUUSD';
 function rows(tf:string,n:number):StrategyCandle[]{const w=watchWidth(tf as Parameters<typeof watchWidth>[0]);return Array.from({length:n},(_,i)=>({symbol,timeframe:tf,market_type:'forex',source:'mt5:fixture',open_time:new Date(Math.floor(end/w)*w-(n-i)*w).toISOString(),open:100,high:100.35,low:99.65,close:100,volume:100}));}
 const candles=rows('5m',120);Object.assign(candles.at(-1)!,{open:99.5,high:100.05,low:99.35,close:99.99});
 const ctx={symbol,market:'forex',timeframe:'5m',evaluated_at:new Date(end).toISOString(),candles,higher_timeframe_candles:rows('15m',64),indicators:{}} as StrategyEvaluationContext;
 const x=d.evaluate(ctx);assert.equal(x.status,'candidate',JSON.stringify(x));assert.equal(x.direction,'buy');
 const mirror=(a:readonly StrategyCandle[])=>a.map(b=>({...b,open:200-b.open,close:200-b.close,high:200-b.low,low:200-b.high}));
 assert.equal(d.evaluate({...ctx,candles:mirror(candles),higher_timeframe_candles:mirror(ctx.higher_timeframe_candles!)}).direction,'sell');
 assert.equal(d.evaluate({...ctx,candles:candles.map(b=>({...b,source:'TEST_NATIVE'}))}).rejection_reason,'CUSTOM_FOREX_BROKER_NATIVE_REQUIRED');
 const exness={...ctx,candles:candles.map(b=>({...b,source:'EXNESS_BROKER_BID_ASK'})),higher_timeframe_candles:ctx.higher_timeframe_candles!.map(b=>({...b,source:'EXNESS_BROKER_BID_ASK'}))};
 assert.equal(d.evaluate(exness).rejection_reason,'CUSTOM_FOREX_BROKER_NATIVE_REQUIRED');
 assert.equal(evaluatePhase3ExnessReference(id,exness).status,'candidate');
 assert.equal(evaluatePhase3ExnessReference(id,ctx).rejection_reason,'CUSTOM_FOREX_BROKER_NATIVE_REQUIRED');
 assert.equal(d.evaluate({...ctx,evaluated_at:new Date(end+91000).toISOString()}).status,'rejected');
});
const a={provider:'MT5_PERSONAL',environment:'demo',account_mode:'PERSONAL'};
const rapid={...goldTurboDraft(null),enabled:true,execution_style:'RAPID_BASKET',selection_mode:'SINGLE',strategy_ids:[TURBO_IDS[4]],risk_pct:1,daily_loss_pct:4,total_loss_pct:20,max_open_risk_pct:2,rapid_children:5,rapid_child_lots:.01,commission_quote_per_lot_per_side:0,slippage_quote_per_side:.02};
test('rapid configuration is a bounded separate profile, not prop or live authorization',()=>{
 assert.equal(validateGoldTurboConfig(a,rapid).rapid_children,5);
 for(const x of [{...rapid,rapid_children:6},{...rapid,risk_pct:3},{...rapid,strategy_ids:[TURBO_IDS[0]]}])assert.throws(()=>validateGoldTurboConfig(a,x));
 assert.equal(validateGoldTurboConfig({...a,environment:'live'},rapid).rapid_children,5);
 assert.throws(()=>validateGoldTurboConfig({...a,account_mode:'PROP_FUNDED'},rapid));
});
const now=Date.parse('2026-12-11T12:00:00Z');
const base:Phase3Evidence={program:'FTMO_TWO_STEP',stage:'PHASE_1',initial:10000,balance:10000,equity:10000,dayOpenBalance:10000,highestBookedBalance:10000,cycleStartBalance:10000,netCycleProfit:0,bestDayProfit:0,quickStrikeProfit:0,profitableDaysAtOnePct:0,tradingDays:0,elapsedDays:0,openRisk:0,openPositions:0,pendingOrders:0,observedAt:now,now,contractVerified:true,historyComplete:true,providerAccountId:'account',accountId:'account',automationPermitted:true,automationPlatform:'MT5',accountSizeUsd:10000,eaEntitlementVerified:true,grossPositiveCycleProfit:0,providerBreach:false,rewardOption:'TIMED',repeatCycle:false,eodConfirmed:true,newsClear:true,providerRewardEligible:false};
test('provider-specific floors, Quick Strike and minimum days',()=>{
 assert.equal(phase3PropReview(base).maximumFloor,9000);
 assert.equal(phase3PropReview({...base,equity:9499}).state,'BREACH_OR_FLOOR_LOCK');
 const f={...base,program:'FUNDEDNEXT_STELLAR_TWO_STEP' as const,balance:10800,equity:10800,highestBookedBalance:10800,netCycleProfit:800,grossPositiveCycleProfit:800,bestDayProfit:250,tradingDays:4};
 assert.notEqual(phase3PropReview(f).state,'PHASE_REVIEW');
 assert.equal(phase3PropReview({...f,tradingDays:5}).state,'PHASE_REVIEW');
 assert.equal(phase3PropReview({...f,tradingDays:5,quickStrikeProfit:240}).state,'QUICK_STRIKE_REVIEW');
 assert.equal(phase3PropReview({...f,historyComplete:false}).state,'EVIDENCE_REQUIRED');
});
test('instant balance-trailing rules and reward review are not interchangeable',()=>{
 const x={...base,stage:'INSTANT' as const,program:'FTMO_INSTANT' as const,balance:10300,equity:10300,highestBookedBalance:10500,netCycleProfit:300,grossPositiveCycleProfit:300,bestDayProfit:90,elapsedDays:14,providerRewardEligible:true};
 assert.equal(phase3PropReview(x).maximumFloor,9500);
 assert.equal(phase3PropReview(x).state,'REWARD_REVIEW');
 assert.notEqual(phase3PropReview({...x,bestDayProfit:100}).state,'REWARD_REVIEW');
 const n={...x,program:'FUNDEDNEXT_STELLAR_INSTANT' as const,highestBookedBalance:11000,elapsedDays:13};
 assert.equal(phase3PropReview(n).maximumFloor,10000);
 assert.equal(phase3PropReview(n).dailyFloor,null);
 assert.notEqual(phase3PropReview(n).state,'REWARD_REVIEW');
 assert.equal(phase3PropReview({...n,elapsedDays:14}).state,'REWARD_REVIEW');
 assert.equal(phase3PropReview({...n,equity:9999}).state,'BREACH_OR_FLOOR_LOCK');
 assert.equal(phase3PropReview({...n,elapsedDays:14}).dispatchAllowed,false);
});

test('Gold RSI replacement is causal, source-bound and scoped',()=>{
 const id='forex.custom-replacement-gold-rsi-h1-v1',d=executionEntryDefinitions().find(x=>x.id===id)!;
 const end=Date.parse('2026-12-10T10:00:00Z'),w=3600000;
 const candles=Array.from({length:120},(_,i)=>{const close=i<116?100+i*.2:123-(i-115)*.7;return {symbol:'XAUUSD',market_type:'forex',timeframe:'1h',source:'mt5:fixture',open_time:new Date(end-(120-i)*w).toISOString(),open:close,high:close+.2,low:close-.2,close,volume:100} as StrategyCandle});
 const ctx={symbol:'XAUUSD',market:'forex',timeframe:'1h',evaluated_at:new Date(end).toISOString(),candles,indicators:{}} as StrategyEvaluationContext;
 const x=d.evaluate(ctx);assert.equal(x.status,'candidate',JSON.stringify(x));assert.equal(x.direction,'buy');assert.equal(x.risk_reward,1.5);
 assert.equal(d.evaluate({...ctx,symbol:'EURUSD'}).status,'rejected');assert.equal(d.evaluate({...ctx,evaluated_at:new Date(end+91000).toISOString()}).status,'rejected');
 const ref={...ctx,candles:candles.map(b=>({...b,source:'EXNESS_BROKER_BID_ASK'}))};assert.equal(d.evaluate(ref).status,'rejected');assert.equal(evaluatePhase3ExnessReference(id,ref).status,'candidate');
 assert.equal(d.config.enabled,false);
});

test('Phase 3 profit objectives pause research entry review without claiming payout',()=>{
 const f={...base,stage:'FUNDED' as const,balance:10500,equity:10500,highestBookedBalance:10500,netCycleProfit:500,bestDayProfit:100};
 assert.equal(phase3PropReview(f).internalObjectivePct,5);
 assert.equal(phase3PropReview(f).state,'OBJECTIVE_REVIEW');
 assert.equal(phase3PropReview(f).riskHeadroom,0);
 assert.equal(phase3PropReview({...f,netCycleProfit:499}).state,'RESEARCH_ENTRY_CANDIDATE');
 const i={...f,program:'FTMO_INSTANT' as const,stage:'INSTANT' as const,balance:10300,equity:10300,highestBookedBalance:10300,netCycleProfit:300};
 assert.equal(phase3PropReview(i).internalObjectivePct,3);
 assert.equal(phase3PropReview(i).state,'OBJECTIVE_REVIEW');
 assert.equal(phase3PropReview(i).dispatchAllowed,false);
});
test('Phase 3 capability accepts MT5 demo/live without authorizing cross-market or retired candidates',()=>{
 const id='forex.custom-replacement-gold-rsi-h1-v1';
 assert.equal(phase3ExecutionEnvironmentAllowed(id,'MT5_PERSONAL','demo'),true);
 assert.equal(phase3ExecutionEnvironmentAllowed(id,'MT5_PROP','demo'),true);
 assert.equal(phase3ExecutionEnvironmentAllowed(id,'MT5_PERSONAL','live'),true);
 assert.equal(phase3ExecutionEnvironmentAllowed(id,'MT5_PERSONAL','testnet'),false);
 assert.equal(phase3ExecutionEnvironmentAllowed(id,'BYBIT','demo'),false);
 assert.equal(phase3ExecutionEnvironmentAllowed('forex.custom-personal-sweep-v1','MT5_PERSONAL','demo'),false);
 assert.equal(phase3ExecutionEnvironmentAllowed('crypto.unrelated','BYBIT','live'),true);
});

