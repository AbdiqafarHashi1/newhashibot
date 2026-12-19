import {resolveSignalRuntimeSettings,type SignalRuntimeSettings} from '../../supabase/functions/_shared/signal-runtime-settings.ts';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {watchAiOpportunities} from '../../supabase/functions/_shared/ai-opportunity-runtime.ts';
import {AI_SPOT_IDENTITY,AI_SPOT_BASIS} from '../../supabase/functions/_shared/ai-opportunity-feed.ts';
import {initialAiOpportunityState,advanceAiOpportunity} from '../../supabase/functions/_shared/ai-opportunity-lifecycle.ts';
import {opportunity,opportunityPolicy,SOURCE_AT,iso,bar,feed} from './aiOpportunity.fixtures.ts';

const W=300_000;
async function fixture(){
 const source={source:'BINANCE_SPOT_KLINES' as const,provider:'BINANCE',identity:AI_SPOT_IDENTITY,priceBasis:AI_SPOT_BASIS,instrumentType:'SPOT' as const,observationId:'obs-btc',closedAt:iso(SOURCE_AT)};
 const plan=await opportunity({source}),initial=initialAiOpportunityState(plan);
 const state={now:SOURCE_AT+20_000,closedAt:SOURCE_AT,latestClose:99,fetchFailure:false,publicationFailures:0,feedReads:0};
 const program=opportunityPolicy(),row={id:plan.id,plan_hash:plan.provenance.planHash,version:initial.version,status:initial.status,plan,state:initial,mode:'PUBLISH'};
 const calls:{name:string;args:any}[]=[];
 const db={
  from(table:string){
   const q:any={};for(const name of ['select','eq','in','order','limit','single'])q[name]=()=>q;
   q.then=(resolve:any,reject:any)=>Promise.resolve({data:table==='ai_opportunity_program'?program:table==='ai_opportunity_roster'?[]:table==='ai_opportunity_plans'?[structuredClone(row)]:null,error:null}).then(resolve,reject);
   return q;
  },
  async rpc(name:string,args:any){
   calls.push({name,args});
   if(name==='advance_ai_opportunity'){
    assert.equal(args.p_expected_version,row.version);row.state=args.p_state;row.version=args.p_state.version;row.status=args.p_state.status;
    return {data:{state:'SAVED',version:row.version},error:null};
   }
   if(name==='publish_ai_opportunity_events'&&state.publicationFailures-->0)return {data:null,error:{message:'enqueue unavailable'}};
   return {data:name==='project_ai_opportunity_for_execution'?0:1,error:null};
  }
 };
 const fetcher:typeof fetch=async()=>{
  state.feedReads++;if(state.fetchFailure)return new Response('unavailable',{status:503});
  const values=Array.from({length:61},(_,i)=>{
   const opened=state.closedAt-(60-i)*W,close=i===59?state.latestClose:99;
   return [opened,99,Math.max(102,close),98,close,100,opened+W-1,9900,20,50,4950,'0'];
  });
  return new Response(JSON.stringify(values),{status:200});
 };
 const run=(runtime?:SignalRuntimeSettings)=>watchAiOpportunities(db,{now:()=>state.now,fetcher,runtime});
 return {plan,program,row,state,calls,run};
}

test('unchanged WATCH keeps checking live evidence and publication without repeated state writes',async()=>{
 const x=await fixture();
 for(let i=0;i<4;i++){x.state.now=SOURCE_AT+20_000+i*60_000;const r=await x.run();assert.equal(r.results[0].persistence,'UNCHANGED');}
 assert.equal(x.state.feedReads,4);assert.equal(x.calls.filter(c=>c.name==='advance_ai_opportunity').length,0);
 assert.equal(x.calls.filter(c=>c.name==='publish_ai_opportunity_events').length,4);
 assert.equal(x.row.version,1);assert.equal(x.row.state.evaluatedAt,x.plan.provenance.generatedAt);
});

test('new closed candle progress and source failure/recovery are persisted immediately',async()=>{
 const x=await fixture();x.state.closedAt=SOURCE_AT+W;x.state.now=SOURCE_AT+W+20_000;
 await x.run();assert.equal(x.row.state.lastClosedAt,iso(SOURCE_AT+W));assert.equal(x.row.version,2);
 x.state.fetchFailure=true;x.state.now+=10_000;await x.run();assert.equal(x.row.state.holdReason,'AI_OPPORTUNITY_SOURCE_UNAVAILABLE');assert.equal(x.row.version,3);
 x.state.now+=10_000;await x.run();assert.equal(x.row.version,3,'Repeated identical hold does not write another version');
 x.state.fetchFailure=false;x.state.now+=10_000;await x.run();assert.equal(x.row.state.holdReason,null);assert.equal(x.row.version,4);
});

test('an unchanged WATCH retries a failed publication enqueue',async()=>{
 const x=await fixture();x.state.publicationFailures=1;
 const held=await x.run();assert.equal(held.results[0].reason,'AI_OPPORTUNITY_PUBLICATION_UNAVAILABLE');
 x.state.now+=10_000;const retry=await x.run();assert.equal(retry.results[0].status,'WATCH');
 assert.equal(x.calls.filter(c=>c.name==='publish_ai_opportunity_events').length,2);assert.equal(x.row.version,1);
});

test('confirmation, source pause and watch expiry bypass idle-write suppression',async()=>{
 const confirm=await fixture();confirm.state.closedAt=SOURCE_AT+W;confirm.state.now=SOURCE_AT+W+10_000;confirm.state.latestClose=101;
 const activated=await confirm.run();assert.equal(activated.results[0].status,'ACTIVE');assert.equal(confirm.row.version,2);
 assert(confirm.calls.some(c=>c.name==='project_ai_opportunity_for_execution'));
 const paused=await fixture();paused.program.mode='OFF';await paused.run();assert.equal(paused.row.status,'INVALIDATED');assert.equal(paused.row.version,2);
 const expired=await fixture();expired.state.now=Date.parse(expired.plan.expiresAt)+1000;await expired.run();assert.equal(expired.row.status,'EXPIRED');assert.equal(expired.row.version,2);
});

test('ACTIVE freshness and projection continue even without a new closed candle',async()=>{
 const x=await fixture(),at=SOURCE_AT+W+10_000;
 const active=advanceAiOpportunity(x.plan,x.row.state,feed(x.plan,at,[bar(SOURCE_AT+W)],101),at).state;
 x.row.state=active;x.row.version=active.version;x.row.status=active.status;x.state.closedAt=SOURCE_AT+W;x.state.now=at+10_000;
 await x.run();assert.equal(x.row.version,active.version+1);assert.equal(x.row.state.evaluatedAt,iso(x.state.now));
 assert(x.calls.some(c=>c.name==='project_ai_opportunity_for_execution'));
});


test('runtime pause invalidates unentered plans without a feed and continues ACTIVE observations without new execution projection',async()=>{
 const paused=resolveSignalRuntimeSettings({revision:1,lane:'OFF',source_mode:'AI_ONLY',markets:['crypto'],crypto_symbol_budget:5},()=>undefined);
 const waiting=await fixture();await waiting.run(paused);assert.equal(waiting.row.status,'INVALIDATED');assert.equal(waiting.state.feedReads,0);
 const x=await fixture(),at=SOURCE_AT+W+10_000;
 const active=advanceAiOpportunity(x.plan,x.row.state,feed(x.plan,at,[bar(SOURCE_AT+W)],101),at).state;
 x.row.state=active;x.row.version=active.version;x.row.status=active.status;x.state.closedAt=SOURCE_AT+W;x.state.now=at+10_000;
 await x.run(paused);assert.equal(x.state.feedReads,1);assert.equal(x.row.version,active.version+1);
 assert.equal(x.calls.some(c=>c.name==='project_ai_opportunity_for_execution'),false);
 assert(x.calls.some(c=>c.name==='publish_ai_opportunity_events'));
});

test('watcher keeps lifecycle updates but defers a new-entry drain when a later provider hold cannot be persisted',async()=>{
 const {packet,now,publicMock}=await import('./gptFirst.fixtures.ts');
 const {opportunityPlansFromResponse}=await import('../../supabase/functions/_shared/ai-opportunity-generation.ts');
 const prepared=await packet(),plans=await opportunityPlansFromResponse(prepared.input,prepared.response,now);
 const rows=plans.map((plan,i)=>{const state=initialAiOpportunityState(plan,i?undefined:prepared.input.bybit![0].book,now);
  return {id:plan.id,mode:'PUBLISH',plan,plan_hash:plan.provenance.planHash,state,status:state.status,version:state.version};});
 let drained=0,receipt:any;const calls:string[]=[];
 const db={from(table:string){const q:any={};for(const key of ['select','eq','single','order','in','limit'])q[key]=()=>q;
  q.then=(resolve:any)=>Promise.resolve({data:table==='ai_opportunity_program'?prepared.policy:table==='ai_opportunity_roster'?[]:structuredClone(rows),error:null}).then(resolve);return q;},
  async rpc(name:string,args:any){calls.push(name);
   if(name==='ai_market_context')return {data:{windows:{},health:{}},error:null};
   if(name==='save_ai_market_context'){receipt=args;return {data:null,error:{message:'receipt unavailable'}};}
   if(name==='advance_ai_opportunity'){const row=rows.find(r=>r.id===args.p_opportunity_id)!;row.state=args.p_state;row.status=args.p_state.status;row.version=args.p_state.version;return {data:{state:'SAVED'},error:null};}
   if(name==='publish_ai_opportunity_events'||name==='project_ai_opportunity_for_execution')return {data:1,error:null};
   throw Error('UNEXPECTED_RPC:'+name);
  }};
 const result=await watchAiOpportunities(db,{now:()=>now,fetcher:async(url,init)=>new URL(String(url)).searchParams.get('symbol')==='ETHUSDT'?
  new Response('',{status:429,headers:{'Retry-After':'120'}}):publicMock(url,init),drain:async()=>{drained++;}});
 assert.equal(result.projected,1);assert.equal(drained,0);assert.equal(rows[0].status,'ACTIVE');assert.equal(rows[1].status,'WATCH');
 assert.equal(rows[1].state.holdReason,'AI_OPPORTUNITY_SOURCE_UNAVAILABLE');assert.equal(receipt.p_health.BYBIT.reason,'MARKET_RATE_LIMIT');
 assert(result.results.some(r=>r.reason==='AI_MARKET_RECEIPT_FAILED'));assert.equal(calls.filter(n=>n==='publish_ai_opportunity_events').length,2);
});
