import {test} from 'node:test';
import assert from 'node:assert/strict';
import {now,packet} from './gptFirst.fixtures.ts';
import {SOURCE_AT,feed,bar} from './aiOpportunity.fixtures.ts';
import {generateAiOpportunities,opportunityPlansFromResponse,BYBIT_SCHEMA} from '../../supabase/functions/_shared/ai-opportunity-generation.ts';
import {initialAiOpportunityState,advanceAiOpportunity,validateBybitEntry} from '../../supabase/functions/_shared/ai-opportunity-lifecycle.ts';
import {verifyAiOpportunityPlanHash} from '../../supabase/functions/_shared/ai-opportunity-contract.ts';
test('one strict analysis generates, classifies and ranks. Fresh reference and future trigger require no second call',async()=>{
 const {input,policy,response,output}=await packet();let calls=0;
 const {plans:[a,b]}=await generateAiOpportunities({},input,policy,async(_,r)=>{calls++;assert.equal(r.schema,BYBIT_SCHEMA);return response;},()=>now);
 const q=input.bybit![0].book;
 assert.equal(initialAiOpportunityState(a,q,now).entryPrice,q.ask);
 assert.throws(()=>initialAiOpportunityState(a,{...q,at:now-16000},now));
 assert.throws(()=>initialAiOpportunityState(a,{...q,ask:102},now));
 assert.throws(()=>initialAiOpportunityState(a,{...q,bidSize:0},now));
 assert.equal(await verifyAiOpportunityPlanHash({...a,decision:{...a.decision!,rank:2}}),false);
 const watch=initialAiOpportunityState(b),t=SOURCE_AT+300000;
 assert.equal(watch.status,'WATCH');
 const future={...feed(b,t,[bar(t,100,103,98,102)],101),book:{...q,symbol:'ETHUSDT',bid:101,ask:101.01,mark:101,at:t}};
 assert.equal(advanceAiOpportunity(b,watch,future,t).state.status,'ACTIVE');
 assert.equal(advanceAiOpportunity(b,watch,{...future,book:undefined},t).state.status,'ARMED');
 assert.equal(advanceAiOpportunity(b,watch,future,t+90001).state.holdReason,'AI_OPPORTUNITY_SOURCE_UNAVAILABLE');
 assert.equal(advanceAiOpportunity(b,watch,{...future,observedAt:new Date(t+90001).toISOString()},t+90001).state.status,'EXPIRED');
 assert.equal(calls,1);
 output.plans[1].rank=1;await assert.rejects(opportunityPlansFromResponse(input,response,now),/RANKED/);
 output.plans=[];output.classification='NO_OPPORTUNITY';assert.deepEqual(await opportunityPlansFromResponse(input,response,now),[]);
});
test('separate 48–72h swing on 1h evidence enforces accumulated funding and profile limits',async()=>{
 const {input,response,output}=await packet(),id=input.observations[2].id;
 const row=output.plans[0];Object.assign(row,{observationId:id,evidenceIds:[id],track:'SWING',maxHoldBars:48});
 const [s]=await opportunityPlansFromResponse(input,response,now);
 assert.equal(initialAiOpportunityState(s,input.bybit![0].book,now).status,'ACTIVE');
 assert.throws(()=>validateBybitEntry(s,{...input.bybit![0].book,fundingRate:.001},now),/COST/);
 for(const maxHoldBars of [24,73]){row.maxHoldBars=maxHoldBars;await assert.rejects(opportunityPlansFromResponse(input,response,now));}
});
