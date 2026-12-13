import {test} from 'node:test';
import assert from 'node:assert/strict';
import {aiManagementForOpportunity,immutableAiManagement,validateAiOpportunityPlan,verifyAiOpportunityPlanHash,aiTime} from '../../supabase/functions/_shared/ai-opportunity-contract.ts';
import {initialAiOpportunityState,advanceAiOpportunity,validateAiOpportunityState} from '../../supabase/functions/_shared/ai-opportunity-lifecycle.ts';
import {opportunity,SOURCE_AT,iso,bar,feed} from './aiOpportunity.fixtures.ts';
const W=300000;
test('immutable source hashing, explicit clocks and management binding prevent plan or provider amendments',async()=>{
 const p=await opportunity();assert(await verifyAiOpportunityPlanHash(p));
 const changed=structuredClone(p);changed.tp2=111;assert.equal(await verifyAiOpportunityPlanHash(changed),false);
 assert(Number.isNaN(aiTime('2030-01-01T09:00:00')));assert.equal(aiTime('2030-01-01T12:00:00+03:00'),SOURCE_AT);
 const management=aiManagementForOpportunity(p);const e:any={ai_management:management,strategy_plan:{provenance:{ai_origin:{opportunityId:p.id,planHash:p.provenance.planHash,sourcePolicyVersion:2}},evidence:{strategy_specific:{ai_origin:{plan:p,management:p.management}}},risk_proposal:{initial_stop:p.stop,tp1:p.tp1,tp2:p.tp2,maximum_holding:{bars:p.maxHoldBars,timeframe:p.timeframe}}}};
 assert.deepEqual(immutableAiManagement(e),management);assert.equal(immutableAiManagement({}),null);
 for(const change of [(v:any)=>v.ai_management.maxHoldingSeconds++, (v:any)=>v.ai_management.breakEvenAfterTp1=false,(v:any)=>v.strategy_plan.risk_proposal.tp2++, (v:any)=>delete v.ai_management]){const copy=structuredClone(e);change(copy);assert.throws(()=>immutableAiManagement(copy),/AI_IMMUTABLE_MANAGEMENT_REQUIRED/);}
 assert.throws(()=>validateAiOpportunityPlan({...p,winRate:99}),/PLAN_INVALID/);
});
test('only a future completed candle plus timely observed next open activates; source candle cannot confirm',async()=>{
 const p=await opportunity(),initial=initialAiOpportunityState(p);
 const no=advanceAiOpportunity(p,initial,feed(p,SOURCE_AT+20000,[bar(SOURCE_AT,100,104,99,103)],101),SOURCE_AT+20000);assert.equal(no.state.status,'WATCH');
 const now=SOURCE_AT+W+10000,r=advanceAiOpportunity(p,no.state,feed(p,now,[bar(SOURCE_AT+W)],101),now);
 assert.equal(r.state.status,'ACTIVE');assert.equal(r.state.entryPrice,101);assert.deepEqual(r.events.map(e=>e.type),['ARMED','ACTIVE']);assert.equal(r.state.confirmedAt,iso(SOURCE_AT+W));
});
test('missed next-open observation never becomes a retrospective or chased entry',async()=>{
 const p=await opportunity(),now=SOURCE_AT+W+100000;
 const late=advanceAiOpportunity(p,initialAiOpportunityState(p),feed(p,now,[bar(SOURCE_AT+W)],101),now);assert.equal(late.state.status,'EXPIRED');assert.equal(late.state.entryPrice,null);
 const chasedNow=SOURCE_AT+W+10000,chased=advanceAiOpportunity(p,initialAiOpportunityState(p),feed(p,chasedNow,[bar(SOURCE_AT+W)],104),chasedNow);assert.equal(chased.state.status,'INVALIDATED');
});
test('changed feed and candle gaps hold rather than manufacture missing outcomes',async()=>{
 const p=await opportunity(),now=SOURCE_AT+W+10000;
 const changed=feed(p,now,[bar(SOURCE_AT+W)],101);changed.identity='OTHER';const r=advanceAiOpportunity(p,initialAiOpportunityState(p),changed,now);assert.equal(r.state.status,'WATCH');assert.equal(r.state.holdReason,'AI_OPPORTUNITY_SOURCE_UNAVAILABLE');
 const gapNow=SOURCE_AT+2*W+10000,gap=advanceAiOpportunity(p,initialAiOpportunityState(p),feed(p,gapNow,[bar(SOURCE_AT+2*W)],101),gapNow);assert.equal(gap.state.status,'WATCH');assert.equal(gap.state.holdReason,'AI_OPPORTUNITY_DATA_GAP');
 const unfinished=advanceAiOpportunity(p,initialAiOpportunityState(p),feed(p,now,[bar(SOURCE_AT+2*W)],101),now);assert.equal(unfinished.state.holdReason,'AI_OPPORTUNITY_BARS_INVALID');
});
test('adverse-first ordering and post-TP1 break-even are immutable price observations',async()=>{
 const p=await opportunity(),now=SOURCE_AT+W+10000;const active=advanceAiOpportunity(p,initialAiOpportunityState(p),feed(p,now,[bar(SOURCE_AT+W)],101),now).state;
 const next=SOURCE_AT+2*W+10000,ambiguous=advanceAiOpportunity(p,active,feed(p,next,[bar(SOURCE_AT+2*W,101,112,94,108)]),next);assert.equal(ambiguous.state.closeReason,'SL');assert.equal(ambiguous.state.tp1Reached,false);
 const tp=advanceAiOpportunity(p,active,feed(p,next,[bar(SOURCE_AT+2*W,101,106,100,105)]),next);assert.equal(tp.state.status,'ACTIVE');assert.deepEqual(tp.events.map(e=>e.type),['TP1']);
 const end=SOURCE_AT+3*W+10000,be=advanceAiOpportunity(p,tp.state,feed(p,end,[bar(SOURCE_AT+3*W,105,112,100,109)]),end);assert.equal(be.state.closeReason,'BREAK_EVEN');assert.equal(be.events[0].price,101);assert(!be.events.some(e=>e.type==='TP2'));
 const tampered=structuredClone(tp.state);tampered.entryPrice=106;assert.throws(()=>validateAiOpportunityState(p,tampered),/ENTRY_INVALID/);
});
test('full-target closes as TP1, runner reaches TP2 and declared hold exits only on observed close',async()=>{
 for(const full of [false,true]){const p=await opportunity(full?{tp2:105,management:{kind:'FULL_TARGET',tp1Fraction:1,breakEvenAfterTp1:false}}:{});const now=SOURCE_AT+W+10000,active=advanceAiOpportunity(p,initialAiOpportunityState(p),feed(p,now,[bar(SOURCE_AT+W)],101),now).state,next=SOURCE_AT+2*W+10000;
  const done=advanceAiOpportunity(p,active,feed(p,next,[bar(SOURCE_AT+2*W,101,111,100,109)]),next);assert.equal(done.state.closeReason,full?'TP1':'TP2');assert.equal(done.state.status,'CLOSED');assert.deepEqual(advanceAiOpportunity(p,done.state,feed(p,next+10,[]),next+10).events,[]);}
 const p=await opportunity({maxHoldBars:1}),now=SOURCE_AT+W+10000,active=advanceAiOpportunity(p,initialAiOpportunityState(p),feed(p,now,[bar(SOURCE_AT+W)],101),now).state,next=SOURCE_AT+2*W+10000;
 const done=advanceAiOpportunity(p,active,feed(p,next,[bar(SOURCE_AT+2*W,101,103,99,102)]),next);assert.equal(done.state.closeReason,'TIMEOUT');assert.equal(done.events[0].price,102);
});
