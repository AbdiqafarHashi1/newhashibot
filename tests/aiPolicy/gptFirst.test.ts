import {test} from 'node:test';
import assert from 'node:assert/strict';
import {now,packet} from './gptFirst.fixtures.ts';
import {SOURCE_AT,feed,bar} from './aiOpportunity.fixtures.ts';
import {generateAiOpportunities,opportunityPlansFromResponse,BYBIT_SCHEMA} from '../../supabase/functions/_shared/ai-opportunity-generation.ts';
import {initialAiOpportunityState,advanceAiOpportunity,validateBybitEntry} from '../../supabase/functions/_shared/ai-opportunity-lifecycle.ts';
import {verifyAiOpportunityPlanHash} from '../../supabase/functions/_shared/ai-opportunity-contract.ts';
test('one strict analysis generates, classifies and ranks. Fresh reference and future trigger require no second call',async()=>{
 const {input,policy,response,output}=await packet();let calls=0;
 const {plans:[a,b]}=await generateAiOpportunities({},input,policy,async(_,r)=>{calls++;assert.equal(r.modelTier,'routine');assert.equal(r.schema,BYBIT_SCHEMA);return response;},()=>now);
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
 const retraced={...future,book:{...future.book,bid:100.9,ask:100.91}};
 assert.equal(advanceAiOpportunity(b,watch,retraced,t).state.status,'ARMED');
 assert.equal(advanceAiOpportunity(b,watch,{...future,currentOpen:{openedAt:new Date(t).toISOString(),price:100.9}},t).state.status,'INVALIDATED');
 assert.equal(advanceAiOpportunity(b,watch,{...future,book:undefined},t).state.status,'ARMED');
 assert.equal(advanceAiOpportunity(b,watch,future,t+90001).state.holdReason,'AI_OPPORTUNITY_SOURCE_UNAVAILABLE');
 assert.equal(advanceAiOpportunity(b,watch,{...future,observedAt:new Date(t+90001).toISOString()},t+90001).state.status,'EXPIRED');
 assert.equal(calls,1);
 output.plans[1].rank=1;await assert.rejects(opportunityPlansFromResponse(input,response,now),/RANKED/);
 output.plans=[];output.classification='NO_OPPORTUNITY';assert.deepEqual(await opportunityPlansFromResponse(input,response,now),[]);
});
test('separate 48–72h swing on 1h evidence enforces accumulated funding and profile limits',async()=>{
 const {opportunityPolicy}=await import('./aiOpportunity.fixtures.ts');
 const {input,response,output}=await packet({...opportunityPolicy(),bybit_first:true,swing_enabled:true,intraday_enabled:false}),id=input.observations[2].id;
 assert.equal(input.observations[2].frame,'1h');
 const row=output.plans[0];Object.assign(row,{observationId:id,evidenceIds:[id],track:'SWING',maxHoldBars:48});
 const [s]=await opportunityPlansFromResponse(input,response,now);
 assert.equal(initialAiOpportunityState(s,input.bybit![0].book,now).status,'ACTIVE');
 assert.throws(()=>validateBybitEntry(s,{...input.bybit![0].book,fundingRate:.001},now),/COST/);
 for(const maxHoldBars of [24,73]){row.maxHoldBars=maxHoldBars;await assert.rejects(opportunityPlansFromResponse(input,response,now));}
});

test('Bybit discovery batches two markets, checks rights before network, projects only immediate and drains once',async()=>{
 const {discoverAiOpportunities}=await import('../../supabase/functions/_shared/ai-opportunity-runtime.ts');
 const {AI_CONSUMER_PROFILES}=await import('../../supabase/functions/_shared/ai-consumer-profiles.ts');
 const {publicMock}=await import('./gptFirst.fixtures.ts');
 const {opportunityPolicy,opportunityResponse}=await import('./aiOpportunity.fixtures.ts');
 const symbolList=['BTCUSDT','XAUUSDT'],calls:string[]=[];
 const roster=symbolList.map((symbol,position)=>({position,symbol,source_symbol:symbol,market:position?'forex':'crypto',enabled:true}));
 const program={...opportunityPolicy(),bybit_first:true};
 let licensed=false,reads=0,paid=0,drained=0;
 let saved:any[]=[];
 const db={
  from(table:string){
   const q:any={};for(const k of ['select','eq','in','gt','gte','order','limit','single','maybeSingle'])q[k]=()=>q;
   q.then=(resolve:any)=>Promise.resolve({data:table==='ai_opportunity_program'?program:table==='ai_opportunity_roster'?roster:[],error:null}).then(resolve);
   return q;
  },
  async rpc(name:string,args:any){
   calls.push(name);
   switch(name){
    case 'load_ai_owner_guidance':return {data:{revision:1,active:null}};
    case 'ai_consumer_profile_catalog':return {data:AI_CONSUMER_PROFILES};
    case 'ai_consumer_profile_demand':return {data:{revision:1,shadow:false,scopes:roster.flatMap(r=>['PERSONAL','SIGNAL'].map(prefix=>({
      profileId:prefix+'_'+r.market.toUpperCase(),symbols:[r.symbol],consumerCount:1,audienceCount:+(prefix==='SIGNAL'),accountCount:+(prefix==='PERSONAL')})))}};
    case 'ai_market_context':return {data:{rights:{BYBIT:licensed}}};
    case 'save_ai_market_context':return {data:null};
    case 'ai_unreviewed_opportunity_observations':return {data:args.p_observations.map((o:any)=>o.id)};
    case 'begin_ai_opportunity_generation':return {data:{state:'CLAIMED',run:{id:'fixture',claim_token:'fixture'}}};
    case 'finish_ai_opportunity_generation':saved=args.p_plans;return {data:{state:'COMPLETE',opportunity_ids:saved.map(x=>x.plan.id)}};
    case 'project_ai_opportunity_for_execution':return {data:1};
    case 'publish_ai_opportunity_events':return {data:0};
    default:throw Error('UNEXPECTED_RPC');
   }
  }
 };
 const run=()=>discoverAiOpportunities(db,{now:()=>now,fetcher:async url=>{reads++;return publicMock(url);},
  drain:async n=>{drained+=n;},
  generate:async(d,input,policy)=>generateAiOpportunities(d,input,policy,async()=>{
   paid++;
   assert.equal(input.observations.length,6);
   const r=await opportunityResponse(input),output=r.structured as any,examples=await packet();
   output.plans=symbolList.map((s,i)=>{
    const o=input.observations.find(x=>x.symbol===s&&x.frame==='5m')!;
    return {...examples.output.plans[i],observationId:o.id,evidenceIds:[o.id],
     profileIds:input.consumerScopes.filter(x=>x.symbols.includes(s)).map(x=>x.profileId)};
   });
   r.text=JSON.stringify(output);return r;
  },()=>now)});
 assert.equal((await run()).reason,'MARKET_COMMERCIAL_PERMISSION_REQUIRED');assert.equal(reads,0);assert.equal(paid,0);
 licensed=true;
 const result=await run();
 assert.equal(result.status,'COMPLETE',JSON.stringify(result));assert.equal(paid,1);assert.equal(reads,16);
 assert.deepEqual(saved.map(x=>x.plan.market),['crypto','forex']);
 assert.equal(calls.filter(x=>x==='publish_ai_opportunity_events').length,2);assert.equal(drained,1);
});

test('account AI discovery persists post-generation quote holds before committing or draining and does not double-count acquisition',async()=>{
 const {discoverAiOpportunities}=await import('../../supabase/functions/_shared/ai-opportunity-runtime.ts');
 const {AI_CONSUMER_PROFILES}=await import('../../supabase/functions/_shared/ai-consumer-profiles.ts');
 const {publicMock}=await import('./gptFirst.fixtures.ts');
 const {opportunityPolicy,opportunityResponse}=await import('./aiOpportunity.fixtures.ts');
 for(const saveFails of [false,true]){
  const program={...opportunityPolicy(),bybit_first:true},roster=[{symbol:'BTCUSDT',source_symbol:'BTCUSDT',market:'crypto',enabled:true,position:0}];
  const calls:{name:string,args:any}[]=[],requests:string[]=[];let generated=false,drained=0;
  const db={from(table:string){const q:any={};for(const key of ['select','eq','in','gt','gte','order','limit','single','maybeSingle'])q[key]=()=>q;
   q.then=(resolve:any)=>Promise.resolve({data:table==='ai_opportunity_program'?program:table==='ai_opportunity_roster'?roster:[],error:null}).then(resolve);return q;},
   async rpc(name:string,args:any){calls.push({name,args:structuredClone(args)});
    if(name==='load_ai_owner_guidance')return {data:{revision:1,active:null}};
    if(name==='ai_consumer_profile_catalog')return {data:AI_CONSUMER_PROFILES};
    if(name==='ai_consumer_profile_demand')return {data:{revision:1,shadow:false,sourceUse:{kind:'COMMERCIAL'},scopes:[{profileId:'PERSONAL_CRYPTO',symbols:['BTCUSDT'],consumerCount:1,audienceCount:0,accountCount:1}]}};
    if(name==='ai_market_context')return {data:{rights:{BYBIT:true},sourceUse:{kind:'COMMERCIAL'}}};
    if(name==='save_ai_market_context')return {data:null,error:saveFails&&generated?{message:'receipt unavailable'}:null};
    if(name==='ai_unreviewed_opportunity_observations')return {data:args.p_observations.map((o:any)=>o.id)};
    if(name==='begin_ai_opportunity_generation')return {data:{state:'CLAIMED',run:{id:'fixture',claim_token:'fixture'}}};
    if(name==='finish_ai_opportunity_generation'){assert.deepEqual(args.p_plans,[]);return {data:{state:'COMPLETE',opportunity_ids:[]}};}
    throw Error('UNEXPECTED_RPC:'+name);
   }};
  const result=await discoverAiOpportunities(db,{now:()=>now,fetcher:async(url,init)=>{requests.push(String(url));
   return generated&&String(url).includes('/tickers?')?new Response('',{status:429,headers:{'Retry-After':'120'}}):publicMock(url,init);},
   drain:async()=>{drained++;},generate:async(d,input,policy)=>{generated=true;return generateAiOpportunities(d,input,policy,async()=>{
    const response=await opportunityResponse(input),output=response.structured as any,example=await packet();
    const observation=input.observations.find(o=>o.frame==='5m')!;
    output.plans=[{...example.output.plans[0],observationId:observation.id,evidenceIds:[observation.id],profileIds:['PERSONAL_CRYPTO']}];
    response.text=JSON.stringify(output);return response;
   },()=>now);}});
  assert.equal(result.status,saveFails?'HELD':'COMPLETE',JSON.stringify(result));assert.equal(result.created,0);assert.equal(drained,0);
  if(saveFails)assert.equal(result.reason,'AI_MARKET_RECEIPT_FAILED');
  const saves=calls.filter(c=>c.name==='save_ai_market_context');assert.equal(saves.length,2);
  const late=saves[1].args.p_health.BYBIT;assert.equal(late.reason,'MARKET_RATE_LIMIT');assert.equal(late.blockedUntil,now+120000);
  assert.deepEqual(late.calls,{tickers:1});assert.equal(saves[0].args.p_health.BYBIT.weight+late.weight,requests.length);
  assert(calls.indexOf(saves[1])<calls.findIndex(c=>c.name==='finish_ai_opportunity_generation'));
 }
});
