import {test} from 'node:test';
import assert from 'node:assert/strict';
import {packet,now} from './gptFirst.fixtures.ts';
import {SOURCE_AT,bar,feed} from './aiOpportunity.fixtures.ts';
import {opportunityPlansFromResponse} from '../../supabase/functions/_shared/ai-opportunity-generation.ts';
import {advanceAiOpportunity,initialAiOpportunityState,validateBybitEntry} from '../../supabase/functions/_shared/ai-opportunity-lifecycle.ts';
import {renderAiOpportunity} from '../../supabase/functions/_shared/ai-opportunity-publication.ts';

async function conditional(){
 const {input,response}=await packet(),[,plan]=await opportunityPlansFromResponse(input,response,now);
 const at=SOURCE_AT+300000;
 const book={...input.bybit![1].book,at,bid:101,ask:101.01,mark:101};
 const source={...feed(plan,at,[bar(at,100,103,98,102)],101),book};
 return {plan,at,book,source};
}

test('completed candles with a chased entry retain the gate reason and render an Admin entry hold',async()=>{
 const {plan,at,book,source}=await conditional();
 const result=advanceAiOpportunity(plan,initialAiOpportunityState(plan),{
  ...source,book:{...book,bid:103.99,ask:104,mark:104},
 },at);
 assert.equal(result.state.status,'ARMED');
 assert.equal(result.state.lastClosedAt,new Date(at).toISOString());
 assert.equal(result.state.holdReason,'AI_BYBIT_ENTRY_HELD:AI_BYBIT_ENTRY_CHASE_LIMIT');
 const event=result.events.find(e=>e.type==='DATA_GAP')!;
 assert.equal(event.reason,result.state.holdReason);
 const payload={allowed:true,opportunity_id:plan.id,plan_hash:plan.provenance.planHash,event_id:event.id,
  plan,state:result.state,event,current_status:'ARMED'};
 const text=renderAiOpportunity(payload,'admin',at);
 assert.match(text,/ENTRY HELD/);assert.match(text,/planned entry range/);
 assert.doesNotMatch(text,/MARKET DATA GAP|source continuity/);
 for(const audience of ['vip_crypto','vip_forex_gold','free'])assert.throws(()=>renderAiOpportunity(payload,audience,at),/PUBLICATION_INVALID/);
 // Historical queued diagnostics remain truthful even without the new detail.
 assert.match(renderAiOpportunity({...payload,event:{...event,reason:'AI_BYBIT_ENTRY_HELD'}},'admin',at),/ENTRY HELD/);
});

test('a real source failure still produces a market-data alert while quote and spread holds stay distinct',async()=>{
 const {plan,at,book,source}=await conditional();
 const initial=initialAiOpportunityState(plan);
 const missing=advanceAiOpportunity(plan,initial,{...source,error:'BYBIT_EVIDENCE_UNAVAILABLE'},at);
 const event=missing.events.find(e=>e.type==='DATA_GAP')!;
 assert.equal(missing.state.holdReason,'AI_OPPORTUNITY_SOURCE_UNAVAILABLE');
 assert.match(renderAiOpportunity({allowed:true,opportunity_id:plan.id,plan_hash:plan.provenance.planHash,
  event_id:event.id,plan,state:missing.state,event,current_status:'WATCH'},'admin',at),/MARKET DATA GAP/);
 const noQuote=advanceAiOpportunity(plan,initial,{...source,book:undefined},at);
 assert.equal(noQuote.state.holdReason,'AI_BYBIT_ENTRY_HELD:AI_BYBIT_FRESH_BOOK_REQUIRED');
 const spread=advanceAiOpportunity(plan,initial,{...source,book:{...book,ask:101.1}},at);
 assert.equal(spread.state.holdReason,'AI_BYBIT_ENTRY_HELD:AI_BYBIT_SPREAD_LIMIT');
 const retraced=advanceAiOpportunity(plan,initial,{...source,book:{...book,bid:100.98,ask:100.99}},at);
 assert.equal(retraced.state.holdReason,'AI_BYBIT_ENTRY_HELD:AI_BYBIT_CONFIRMATION_RETRACE');
});

test('funding reserves use actual settlement times and retain the declared funding cap',async()=>{
 const {plan,at,book}=await conditional();
 const capped={...plan,decision:{...plan.decision!,maxFundingBps:0.5}};
 const hold=plan.maxHoldBars*300000;
 const quote={...book,fundingRate:0.0001,nextFunding:at+hold+1};
 // A 1 bps quote does not create a charge when no settlement falls in the hold.
 assert.equal(validateBybitEntry(capped,quote,at),quote.ask);
 assert.throws(()=>validateBybitEntry(capped,{...quote,nextFunding:at+hold},at),/AI_BYBIT_FUNDING_COST_LIMIT/);
 assert.throws(()=>validateBybitEntry(capped,{...quote,nextFunding:at+1},at),/AI_BYBIT_FUNDING_COST_LIMIT/);
 // Three hourly settlements fall inside this three-hour window.
 const longer={...plan,maxHoldBars:36,decision:{...plan.decision!,maxFundingBps:2.5}};
 const hourly={...quote,fundingMinutes:60,nextFunding:at+60000};
 assert.throws(()=>validateBybitEntry(longer,hourly,at),/AI_BYBIT_FUNDING_COST_LIMIT/);
 assert.equal(validateBybitEntry({...longer,decision:{...longer.decision,maxFundingBps:3}},hourly,at),hourly.ask);
});
