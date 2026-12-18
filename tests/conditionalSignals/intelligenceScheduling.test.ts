import {test} from 'node:test';
import assert from 'node:assert/strict';
import {settleIntelligenceMarkets,intelligenceAcquisitionTime} from '../../supabase/functions/_shared/intelligence-schedule.ts';
import {generateIntelligenceWhenAllowed} from '../../supabase/functions/_shared/telegram-content-policy.ts';

test('scheduled markets settle in order with one slot clock and advancing source clocks',async()=>{
 const requestAt=Date.parse('2026-12-18T09:00:00Z');let now=requestAt,active=0,peak=0;
 const calls:Array<{market:string;now:number;requestAt:number}>=[];
 const results=await settleIntelligenceMarkets(requestAt,async(market,time)=>{
  active++;peak=Math.max(peak,active);calls.push({market,...time});
  await Promise.resolve();now+=60_000;active--;return market;
 },()=>now);
 assert.equal(peak,1);assert.deepEqual(results,[{status:'fulfilled',value:'crypto'},{status:'fulfilled',value:'forex'}]);
 assert.deepEqual(calls,[{market:'crypto',now:requestAt,requestAt},{market:'forex',now:requestAt+60_000,requestAt}]);
});

test('a market error remains isolated and a late second market resumes on the next pass',async()=>{
 const requestAt=Date.parse('2026-12-18T09:00:00Z');let now=requestAt;
 const isolated=await settleIntelligenceMarkets(requestAt,async market=>{if(market==='crypto')throw Error('SOURCE_UNAVAILABLE');return 'forex receipt';},()=>now);
 assert.equal(isolated[0].status,'rejected');assert.deepEqual(isolated[1],{status:'fulfilled',value:'forex receipt'});
 const completed=new Set<string>(),generated:string[]=[];
 const run=async(market:string)=>{
  if(completed.has(market))return 'CACHED';
  generated.push(market);now+=71_000;completed.add(market);return 'GENERATED';
 };
 const first=await settleIntelligenceMarkets(requestAt,run,()=>now);
 assert.deepEqual(first[0],{status:'fulfilled',value:'GENERATED'});assert.equal(first[1].status,'rejected');
 assert.match(String((first[1] as PromiseRejectedResult).reason),/INTELLIGENCE_PASS_DEADLINE/);
 assert.deepEqual(generated,['crypto']);
 now=requestAt+300_000;
 const retry=await settleIntelligenceMarkets(now,run,()=>now);
 assert.deepEqual(retry,[{status:'fulfilled',value:'CACHED'},{status:'fulfilled',value:'GENERATED'}]);
 assert.deepEqual(generated,['crypto','forex']);
});

test('audience admission latency refreshes source time and cannot start a late paid generation',async()=>{
 const requestAt=Date.parse('2026-12-18T09:00:00Z');
 for(const delay of [15_000,71_000]){
  let now=requestAt,paid=0;const calls:Array<{now:number;requestAt:number}>=[];
  const db={rpc:async()=>{now+=delay;return {data:{allowed:true,version:1},error:null};}};
  const results=await settleIntelligenceMarkets(requestAt,async(market,time)=>generateIntelligenceWhenAllowed(db,
   {market,kind:'news_digest',at:new Date(requestAt)},async()=>{
    const acquired=intelligenceAcquisitionTime(time.requestAt,()=>now);calls.push(acquired);paid++;return 'GENERATED';
   }),()=>now);
  if(delay===15_000){
   assert.equal(paid,2);assert.deepEqual(calls,[{now:requestAt+15_000,requestAt},{now:requestAt+30_000,requestAt}]);
   assert.ok(results.every(r=>r.status==='fulfilled'));
  }else{
   assert.equal(paid,0);assert.deepEqual(calls,[]);assert.ok(results.every(r=>r.status==='rejected'));
   for(const r of results)assert.match(String((r as PromiseRejectedResult).reason),/INTELLIGENCE_PASS_DEADLINE/);
  }
 }
});
