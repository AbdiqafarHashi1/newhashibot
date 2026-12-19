import test from 'node:test';
import assert from 'node:assert/strict';
import {forexMarketSession,isForexWeekendClosed,forexHoldingCrossesWeekend,FOREX_WEEKEND_REASON} from '../../supabase/functions/_shared/forex-market-session.ts';
import {aiOpportunityCandidates} from '../../supabase/functions/_shared/ai-opportunity-runtime.ts';
import {opportunityPolicy} from './aiOpportunity.fixtures.ts';
import {AI_DEFAULT_CONSUMER_CATALOG} from '../../supabase/functions/_shared/ai-consumer-profiles.ts';

const at=Date.parse;
const boundaries=[
 ['2026-12-18T21:59:00Z','2026-12-20T22:05:00Z'],
 ['2026-06-19T20:59:00Z','2026-06-21T21:05:00Z'],
 ['2026-03-06T21:59:00Z','2026-03-08T21:05:00Z'],
 ['2026-10-30T20:59:00Z','2026-11-01T22:05:00Z'],
];
test('Forex and Gold weekend boundaries follow New York DST, including both transition weekends',()=>{
 for(const [close,open]of boundaries){
  const c=at(close),o=at(open);
  assert.equal(isForexWeekendClosed('forex',c-1),false);
  for(const time of [c,c+1000,(c+o)/2,o-1]){
   const s=forexMarketSession(time);
   assert.equal(s.status,'WEEKEND_CLOSED');assert.equal(s.reason,FOREX_WEEKEND_REASON);
   assert.equal(s.previousCloseAt,c);assert.equal(s.nextOpenAt,o);
   assert.equal(isForexWeekendClosed('crypto',time),false);
  }
  assert.equal(isForexWeekendClosed('forex',o),false);
  assert.equal(forexMarketSession(o).previousCloseAt,c);
  assert.equal(forexMarketSession(o).previousOpenAt,o);
  assert(forexMarketSession(o).nextCloseAt>o);
 }
});
test('a planned swing ending exactly at closure is held, while Sunday reopen is eligible',()=>{
 const close=at(boundaries[0][0]),open=at(boundaries[0][1]);
 assert.equal(forexHoldingCrossesWeekend(close-3_600_000,3_599_999),false);
 assert.equal(forexHoldingCrossesWeekend(close-3_600_000,3_600_000),true);
 assert.equal(forexHoldingCrossesWeekend(open,24*3_600_000),false);
 assert.equal(isForexWeekendClosed('forex',NaN),true);
 assert.throws(()=>forexMarketSession(NaN),/TIME_INVALID/);
});
test('weekend discovery omits Forex acquisition without suppressing cryptocurrency',()=>{
 const saturday=at('2026-12-19T08:00:00Z'),program=opportunityPolicy(saturday);
 const roster=[{market:'crypto' as const,symbol:'BTCUSDT',source_symbol:'BTCUSDT',position:0,enabled:true},
  {market:'forex' as const,symbol:'EURUSD',source_symbol:'EURUSD',position:1,enabled:true}];
 const scopes=[{profileId:'SIGNAL_CRYPTO' as const,symbols:['BTCUSDT']},{profileId:'SIGNAL_FOREX' as const,symbols:['EURUSD']}];
 const rows=aiOpportunityCandidates(program,roster,saturday,scopes,AI_DEFAULT_CONSUMER_CATALOG);
 assert.deepEqual(rows.map(r=>r.row.symbol),['BTCUSDT']);
 const monday=at('2026-12-21T08:00:00Z');
 assert.deepEqual(aiOpportunityCandidates(opportunityPolicy(monday),roster,monday,scopes,AI_DEFAULT_CONSUMER_CATALOG).map(r=>r.row.symbol),['BTCUSDT','EURUSD']);
});
