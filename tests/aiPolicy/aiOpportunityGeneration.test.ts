import {test} from 'node:test';
import assert from 'node:assert/strict';
import {activeAiOpportunityPolicy,buildAiOpportunityInput,opportunityPlansFromResponse,generateAiOpportunities} from '../../supabase/functions/_shared/ai-opportunity-generation.ts';
import {aiOpportunityHash,verifyAiOpportunityPlanHash} from '../../supabase/functions/_shared/ai-opportunity-contract.ts';
import {createAiOpportunityFeed,loadAiOpportunitySourceQuote,AI_SPOT_BASIS,AI_SPOT_IDENTITY} from '../../supabase/functions/_shared/ai-opportunity-feed.ts';
import {opportunity,opportunityPolicy,opportunityResponse,observation,SOURCE_AT,iso} from './aiOpportunity.fixtures.ts';
const now=SOURCE_AT+10000;
test('one independent market batch uses real candles, admitted evidence and one bounded shared generation call',async()=>{
 const policy=opportunityPolicy(),input=await buildAiOpportunityInput([observation()],policy,now,{requested:2,failed:['EURUSD:FEED_UNAVAILABLE']});
 assert.equal(input.observations[0].strategyIds.length,0);assert.equal(input.coverage.available,1);assert.match(input.coverage.news,/unavailable/i);
 let calls=0;const response=await opportunityResponse(input);const r=await generateAiOpportunities({},input,policy,async(_db,request)=>{calls++;assert.equal(request.operation,'ai_opportunity_generation');assert.equal(request.requestKey,response.requestKey);assert.equal(request.modelTier,'deep');assert.equal(request.timeoutMs,8000);return response;},()=>now);
 assert.equal(calls,1);assert.equal(r.plans.length,1);assert(await verifyAiOpportunityPlanHash(r.plans[0]));assert.equal(r.plans[0].provenance.sourceHash,await aiOpportunityHash(observation()));assert.equal(r.plans[0].expiresAt,iso(SOURCE_AT+6*300000));
});
test('OFF, missing approvals, disabled tracks, future/stale evidence and forged responses never become plans',async()=>{
 const policy=opportunityPolicy();for(const altered of [{...policy,mode:'OFF'}, {...policy,valid_until:'garbage'}, {...policy,scalp_enabled:false,intraday_enabled:false}])assert.equal(activeAiOpportunityPolicy(altered,now),false);
 const stale=observation();stale.bars=stale.bars.slice(0,-1);await assert.rejects(buildAiOpportunityInput([stale],policy,now,{requested:1,failed:[]}),/EVIDENCE_UNAVAILABLE/);
 const input=await buildAiOpportunityInput([observation()],policy,now,{requested:1,failed:[]});const response=await opportunityResponse(input);
 await assert.rejects(opportunityPlansFromResponse(input,{...response,provider:'gemini'},now),/RECEIPT_OR_EXPIRY/);
 await assert.rejects(opportunityPlansFromResponse(input,{...response,requestKey:'another-request'},now),/RECEIPT_OR_EXPIRY/);
 const raw=structuredClone(response.structured) as any;raw.plans[0].evidenceIds.push('invented-headline');await assert.rejects(opportunityPlansFromResponse(input,{...response,structured:raw},now),/EVIDENCE_REFERENCE_INVALID/);
 raw.plans[0].evidenceIds.pop();raw.plans[0].stop=0;await assert.rejects(opportunityPlansFromResponse(input,{...response,structured:raw},now),/GEOMETRY/);
 const intradayInput=await buildAiOpportunityInput([observation()],{...policy,scalp_enabled:false},now,{requested:1,failed:[]});await assert.rejects(opportunityPlansFromResponse(intradayInput,await opportunityResponse(intradayInput),now),/OUTPUT_SCOPE/);
});
test('a genuine no-opportunity result stays empty rather than using a fake template or trade quota',async()=>{
 const input=await buildAiOpportunityInput([observation()],opportunityPolicy(),now,{requested:1,failed:[]}),response=await opportunityResponse(input);
 response.structured={classification:'NO_OPPORTUNITY',assessment:'Current structure does not justify a new conditional plan.',uncertainty:'The supplied context remains mixed and incomplete.',plans:[]};assert.deepEqual(await opportunityPlansFromResponse(input,response,now),[]);
});
test('account basis quote is an actual fresh last trade, never a re-timestamped candle open',async()=>{
 const base=await opportunity(),p=await opportunity({source:{...base.source,identity:AI_SPOT_IDENTITY,priceBasis:AI_SPOT_BASIS}});
 let calls=0;const quote=await loadAiOpportunitySourceQuote({},p,now,{clock:()=>now,fetcher:async(url,init)=>{calls++;assert.match(String(url),/^https:\/\/data-api\.binance\.vision\/api\/v3\/aggTrades\?symbol=BTCUSDT&limit=1$/);assert.equal(init?.method,'GET');return new Response(JSON.stringify([{T:now-1000,p:'100.1'}]));}});
 assert.equal(calls,1);assert.equal(quote.price,100.1);assert.equal(quote.quoteCurrency,'USDT');assert.equal(quote.observedAt,iso(now-1000));assert.equal(quote.expiresAt,iso(now+29000));
 await assert.rejects(loadAiOpportunitySourceQuote({},p,now,{clock:()=>now,fetcher:async()=>new Response(JSON.stringify([{T:now-30001,p:'100.1'}]))}),/STALE_OR_INVALID/);
 await assert.rejects(loadAiOpportunitySourceQuote({},base,now,{fetcher:async()=>{throw Error('must not call');}}),/SOURCE_CHANGED/);
});
test('a quote arriving during acquisition uses trusted receipt time without changing the provider observation',async()=>{
 const base=await opportunity(),p=await opportunity({source:{...base.source,identity:AI_SPOT_IDENTITY,priceBasis:AI_SPOT_BASIS}});
 let received=now;
 const read=(stamp:number)=>loadAiOpportunitySourceQuote({},p,now,{clock:()=>received,fetcher:async()=>{
  received=now+2000;return new Response(JSON.stringify([{T:stamp,p:'100.1'}]));
 }});
 const quote=await read(now+1000);
 assert.equal(quote.observedAt,iso(now+1000));assert.equal(quote.expiresAt,iso(now+31000));
 // Future relative to receipt is still invalid; age is also measured at
 // receipt, so a pre-request quote cannot gain extra life from a slow read.
 await assert.rejects(read(now+2001),/STALE_OR_INVALID/);
 await assert.rejects(read(now-29000),/STALE_OR_INVALID/);
 await assert.rejects(loadAiOpportunitySourceQuote({},p,now,{clock:()=>now-1,fetcher:async()=>new Response(JSON.stringify([{T:now-1000,p:'100.1'}]))}),/STALE_OR_INVALID/);
});
test('a slow source acquisition records its receipt clock without changing candle or current-open timestamps',async()=>{
 const raw=Array.from({length:61},(_,i)=>[SOURCE_AT-(60-i)*300000,'100','103','99','101','20',SOURCE_AT-(59-i)*300000-1,'2000',4,'10','1000','0']);
 const reader=createAiOpportunityFeed({}, {now,clock:()=>now+20000,fetcher:async()=>new Response(JSON.stringify(raw))});
 const r=await reader.load({market:'crypto',symbol:'BTCUSDT',source_symbol:'BTCUSDT',enabled:true,position:1},'5m');assert.equal(r.error,null);assert.equal(r.feed.observedAt,iso(now+20000));assert.equal(r.observation!.closedAt,SOURCE_AT);assert.equal(r.feed.currentOpen!.openedAt,iso(SOURCE_AT));
});
