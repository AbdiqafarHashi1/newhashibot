import {test} from 'node:test';
import assert from 'node:assert/strict';
import {forexWeekendEntryAllowed,crossesForexWeekend,forexWeekendPublicationSlot} from '../../supabase/functions/_shared/forex-weekend-policy.ts';
import {aiOpportunityCandidates} from '../../supabase/functions/_shared/ai-opportunity-runtime.ts';
import {advanceAiOpportunity,initialAiOpportunityState,validateBybitEntry} from '../../supabase/functions/_shared/ai-opportunity-lifecycle.ts';
import {AI_DEFAULT_CONSUMER_CATALOG} from '../../supabase/functions/_shared/ai-consumer-profiles.ts';
import {rotationEntry} from '../../supabase/functions/_shared/conditional-market.ts';
import {aiOpportunityDiagnostic,aiOpportunityDiagnosticState} from '../../supabase/functions/_shared/ai-opportunity-diagnostic.ts';
import {opportunity,opportunityPolicy,bar,feed,iso} from './aiOpportunity.fixtures.ts';

const at = (value:string) => Date.parse(value);
test('admin diagnostics distinguish entry limits from source outages and current from historical holds',()=>{
 const reason='AI_BYBIT_ENTRY_HELD:AI_BYBIT_ENTRY_CHASE_LIMIT';
 assert.equal(aiOpportunityDiagnostic(reason).kind,'ENTRY_HOLD');
 assert.match(aiOpportunityDiagnostic(reason).detail,/entry range/);
 assert.equal(aiOpportunityDiagnostic('AI_BYBIT_ENTRY_HELD:AI_BYBIT_FUNDING_COST_LIMIT').kind,'ENTRY_HOLD');
 assert.equal(aiOpportunityDiagnostic('AI_OPPORTUNITY_SOURCE_UNAVAILABLE').kind,'MARKET_DATA');
 const row={id:'event',opportunity_id:'plan',symbol:'BTCUSDT',reason,occurred_at:'2026-12-19T00:40:00Z',current_status:'ARMED',current_hold_reason:reason};
 assert.deepEqual(aiOpportunityDiagnosticState(row),{current:true,label:'Current hold'});
 assert.deepEqual(aiOpportunityDiagnosticState({...row,current_status:'EXPIRED',current_hold_reason:null}),{current:false,label:'Past diagnostic · expired'});
 assert.deepEqual(aiOpportunityDiagnosticState({...row,reason:'AI_OPPORTUNITY_SOURCE_UNAVAILABLE',current_status:'ACTIVE',current_hold_reason:null}),{current:false,label:'Recovered'});
});

test('Forex and native Gold entries follow New York winter, summer and DST transition weekends',()=>{
 for(const [close,fxOpen,goldOpen] of [
  ['2026-12-18T21:59:00Z','2026-12-20T22:05:00Z','2026-12-20T23:05:00Z'],
  ['2026-07-03T20:59:00Z','2026-07-05T21:05:00Z','2026-07-05T22:05:00Z'],
  ['2026-03-06T21:59:00Z','2026-03-08T21:05:00Z','2026-03-08T22:05:00Z'],
  ['2026-10-30T20:59:00Z','2026-11-01T22:05:00Z','2026-11-01T23:05:00Z'],
 ]){
  for(const symbol of ['EURUSD','EURUSDUSDT','XAUUSD','XAUUSDT']){
   const reopen=at(symbol.startsWith('XAU')?goldOpen:fxOpen);
   assert.equal(forexWeekendEntryAllowed('forex',at(close)-1,symbol),true);
   assert.equal(forexWeekendEntryAllowed('forex',at(close),symbol),false);
   assert.equal(forexWeekendEntryAllowed('forex',reopen-1,symbol),false);
   assert.equal(forexWeekendEntryAllowed('forex',reopen,symbol),true);
   assert.equal(forexWeekendEntryAllowed('crypto',at(close),symbol),true,'economic market decides, not a USDT suffix');
   assert.equal(crossesForexWeekend(at(close)-3600000,at(close)-1,symbol),false);
   assert.equal(crossesForexWeekend(at(close)-3600000,at(close),symbol),true);
   assert.equal(crossesForexWeekend(reopen,reopen+3600000,symbol),false);
  }
 }
 assert.throws(()=>forexWeekendEntryAllowed('forex',NaN),/CLOCK_INVALID/);
});

test('Friday close and Saturday review have one stable key each, in Nairobi time',()=>{
 const start=at('2026-12-18T21:59:00Z'),review=at('2026-12-19T07:00:00Z');
 assert.equal(forexWeekendPublicationSlot(start-1),null);
 const close=forexWeekendPublicationSlot(start)!;
 assert.equal(close.key,'forex-weekend:2026-12-18:FRIDAY_CLOSE');
 assert.equal(close.reviewAt,'2026-12-19T07:00:00.000Z');
 assert.deepEqual(forexWeekendPublicationSlot(review-1),close);
 const weekend=forexWeekendPublicationSlot(review)!;
 assert.equal(weekend.key,'forex-weekend:2026-12-18:WEEKEND_REVIEW');
 assert.equal(weekend.reopensAt,'2026-12-20T22:05:00.000Z');
 assert.equal(weekend.goldReopensAt,'2026-12-20T23:05:00.000Z');
 assert.deepEqual(forexWeekendPublicationSlot(at('2026-12-20T20:00:00Z')),weekend);
 assert.equal(forexWeekendPublicationSlot(at(weekend.reopensAt)),null);
});

test('all enabled styles can remain saved while weekend discovery selects only crypto',()=>{
 const now=at('2026-12-19T00:45:00Z'),program={...opportunityPolicy(now),bybit_first:true,swing_enabled:true};
 const roster=[{market:'crypto' as const,symbol:'BTCUSDT',source_symbol:'BTCUSDT',position:0,enabled:true},
  ...['XAUUSDT','EURUSDUSDT','GBPUSDUSDT','USDJPYUSDT'].map((symbol,i)=>({market:'forex' as const,symbol,source_symbol:symbol,position:i+1,enabled:true}))];
 const scopes=[{profileId:'SIGNAL_CRYPTO' as const,symbols:['BTCUSDT']},{profileId:'SIGNAL_FOREX' as const,symbols:roster.slice(1).map(r=>r.symbol)}];
 assert.deepEqual(aiOpportunityCandidates(program,roster,now,scopes,AI_DEFAULT_CONSUMER_CATALOG).map(r=>r.row.symbol),['BTCUSDT']);
 assert.equal(program.swing_enabled,true);assert.equal(program.scalp_enabled,true);assert.equal(program.intraday_enabled,true);
 for(const symbol of ['XAUUSDT','EURUSDUSDT','EURUSD'])assert.equal(rotationEntry(symbol,now,false,false,'forex').allowed,false);
 assert.equal(rotationEntry('BTCUSDT',now,false,false,'crypto').allowed,true);
 assert.throws(()=>validateBybitEntry({market:'forex',symbol:'EURUSDUSDT'} as any,undefined,now),/AI_FOREX_WEEKEND_CLOSED/);
});

test('the weekend cancels an unentered Forex watch while existing position stop management continues',async()=>{
 const sourceAt=at('2026-12-18T21:50:00Z'),template=await opportunity();
 const plan=await opportunity({market:'forex',symbol:'EURUSD',sourceSymbol:'EURUSD',
  source:{...template.source,source:'SIGNAL_FOREX_READER',provider:'oanda',identity:'oanda:practice:fixture',priceBasis:'BID',instrumentType:'FOREX_CFD',closedAt:iso(sourceAt)},
  expiresAt:iso(sourceAt+1800000),provenance:{...template.provenance,generatedAt:iso(sourceAt+10000)}});
 const before=sourceAt+300000+10000;
 const active=advanceAiOpportunity(plan,initialAiOpportunityState(plan),feed(plan,before,[bar(sourceAt+300000)],101),before).state;
 assert.equal(active.status,'ACTIVE');
 const weekend=sourceAt+600000+10000;
 const watch=advanceAiOpportunity(plan,initialAiOpportunityState(plan),feed(plan,weekend,[bar(sourceAt+300000),bar(sourceAt+600000)],101),weekend);
 assert.equal(watch.state.status,'INVALIDATED');assert.match(watch.events[0].reason,/weekend/);
 const stopped=advanceAiOpportunity(plan,active,feed(plan,weekend,[bar(sourceAt+600000,100,102,94,96)]),weekend);
 assert.equal(stopped.state.status,'CLOSED');assert.equal(stopped.state.closeReason,'SL');
});
