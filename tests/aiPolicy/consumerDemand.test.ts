import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseAiConsumerDemand} from '../../supabase/functions/_shared/ai-consumer-demand.ts';
import {aiOpportunityRotation,discoverAiOpportunities} from '../../supabase/functions/_shared/ai-opportunity-runtime.ts';
import {opportunityPolicy,opportunityResponse,SOURCE_AT} from './aiOpportunity.fixtures.ts';
import {generateAiOpportunities} from '../../supabase/functions/_shared/ai-opportunity-generation.ts';

const policy=opportunityPolicy(),now=SOURCE_AT+10000;
const roster=[{market:'crypto' as const,symbol:'BTCUSDT',source_symbol:'BTCUSDT',enabled:true,position:0},{market:'crypto' as const,symbol:'ETHUSDT',source_symbol:'ETHUSDT',enabled:true,position:1}];
const demand=()=>({revision:1,shadow:false,scopes:[{profileId:'EVALUATION_CRYPTO',symbols:['BTCUSDT'],consumerCount:1,audienceCount:0,accountCount:1}]});

test('account demand restricts research to its assets and compatible frames',()=>{
 const current=parseAiConsumerDemand(demand(),policy,roster);
 for(let i=0;i<10;i++){
  const selected=aiOpportunityRotation(policy,roster,now+i*60000,current.scopes);
  assert.equal(selected.length,1);assert.equal(selected[0].row.symbol,'BTCUSDT');assert(['15m','1h'].includes(selected[0].frame));
 }
 assert.deepEqual(aiOpportunityRotation({...policy,frames:['5m']},roster,now,current.scopes),[]);
});

test('unknown, cross-market, unconfigured, duplicate or stale profile demand cannot become all-consumer scope',()=>{
 for(const alter of [
  (d:any)=>{d.revision=2;},(d:any)=>{d.shadow=true;},(d:any)=>{d.scopes[0].profileId='EVALUATION_FOREX';},
  (d:any)=>{d.scopes[0].symbols=['SOLUSDT'];},(d:any)=>{d.scopes[0].consumerCount=0;},
  (d:any)=>{d.scopes.push(structuredClone(d.scopes[0]));},(d:any)=>{d.scopes[0].symbols=['BTCUSDT','BTCUSDT'];},
 ]){const value=demand();alter(value);assert.throws(()=>parseAiConsumerDemand(value,policy,roster),/AI_CONSUMER_DEMAND/);}
 const shadow=demand();shadow.shadow=true;shadow.scopes[0].consumerCount=0;shadow.scopes[0].accountCount=0;
 assert.equal(parseAiConsumerDemand(shadow,{...policy,mode:'SHADOW'},roster).shadow,true);
});

test('no enabled consumer and missing profile deployment produce no market fetch or paid request',async()=>{
 for(const broken of [false,true]){
  const calls:string[]=[];
  const db={from(table:string){const q:any={};for(const name of ['select','eq','order','single'])q[name]=()=>q;q.then=(resolve:any)=>Promise.resolve({data:table==='ai_opportunity_program'?policy:roster,error:null}).then(resolve);return q;},
   async rpc(name:string){calls.push(name);assert.equal(name,'ai_consumer_profile_demand');return broken?{data:null,error:{message:'function missing'}}:{data:{revision:1,shadow:false,scopes:[]},error:null};}};
  const result=await discoverAiOpportunities(db,{now:()=>now,fetcher:async()=>{throw Error('UNEXPECTED_MARKET_FETCH');},generate:async()=>{throw Error('UNEXPECTED_PAID_REQUEST');}});
  assert.equal(result.created,0);assert.equal(result.status,'HELD');
  assert.equal(result.reason,broken?'AI_CONSUMER_DEMAND_UNAVAILABLE':'AI_OPPORTUNITY_NO_ELIGIBLE_CONSUMERS');
  assert.deepEqual(calls,['ai_consumer_profile_demand']);
 }
});

test('a completed empty result is not re-requested and a mixed batch analyzes only fresh candle evidence',async()=>{
 let clock=now,modelCalls=0;const reviewed=new Set<string>(),inputs:any[]=[];
 const program={...policy,enabled_markets:['crypto'] as 'crypto'[],frames:['15m','1h'] as ('15m'|'1h')[],min_interval_seconds:900};
 const fingerprint=(o:any)=>JSON.stringify({id:o.id,identity:o.identity,bars:o.bars});
 const db={
  from(table:string){const q:any={};for(const method of ['select','eq','in','gt','gte','order','limit','single','maybeSingle'])q[method]=()=>q;
   q.then=(resolve:any)=>Promise.resolve({data:table==='ai_opportunity_program'?program:table==='ai_opportunity_roster'?roster:['vip_engine_state','vip_native_signal_state'].includes(table)?null:[],error:null}).then(resolve);return q;},
  async rpc(name:string,args:any){
   if(name==='ai_consumer_profile_demand')return {data:{revision:1,shadow:false,scopes:[{profileId:'SIGNAL_CRYPTO',symbols:['BTCUSDT','ETHUSDT'],consumerCount:1,audienceCount:1,accountCount:0}]},error:null};
   if(name==='ai_unreviewed_opportunity_observations')return {data:args.p_observations.filter((o:any)=>!reviewed.has(fingerprint(o))).map((o:any)=>o.id),error:null};
   if(name==='begin_ai_opportunity_generation'){
    for(const o of args.p_input.observations){assert(!reviewed.has(fingerprint(o)));reviewed.add(fingerprint(o));}
    inputs.push(args.p_input);return {data:{state:'CLAIMED',run:{id:'run-'+inputs.length,claim_token:'fixture-claim'}},error:null};
   }
   if(name==='finish_ai_opportunity_generation'){assert.equal(args.p_reason,null);assert.deepEqual(args.p_plans,[]);return {data:{state:'NO_OPPORTUNITY',opportunity_ids:[]},error:null};}
   throw Error('UNEXPECTED_RPC:'+name);
  },
 };
 const fetcher:typeof fetch=async url=>{
  const frame=new URL(String(url)).searchParams.get('interval'),width=frame==='15m'?900000:3600000,closedAt=Math.floor(clock/width)*width;
  const values=Array.from({length:61},(_,i)=>{const opened=closedAt-(60-i)*width,close=100+i*.01;return [opened,close-.01,close+.5,close-.5,close,100,opened+width-1,10000,20,50,5000,'0'];});
  return new Response(JSON.stringify(values),{status:200});
 };
 const run=()=>discoverAiOpportunities(db,{now:()=>clock,fetcher,generate:async(d,input,p)=>generateAiOpportunities(d,input,p,async()=>{
  modelCalls++;const response=await opportunityResponse(input);response.structured={classification:'NO_OPPORTUNITY',assessment:'The current supplied evidence does not establish a suitable setup.',uncertainty:'Changing market conditions remain uncertain.',plans:[]};response.text=JSON.stringify(response.structured);return response;
 },()=>clock)});
 const first=await run();assert.equal(first.status,'NO_OPPORTUNITY');assert.equal(modelCalls,1);assert.equal(inputs[0].observations.length,2);
 clock+=20000;const repeated=await run();assert.equal(repeated.reason,'AI_MARKET_EVIDENCE_ALREADY_REVIEWED');assert.equal(modelCalls,1);
 clock=now+1800000;const next=await run();assert.equal(next.status,'NO_OPPORTUNITY');assert.equal(modelCalls,2);assert.equal(inputs[1].observations.length,1);assert.equal(inputs[1].observations[0].frame,'15m');
 assert(inputs[1].coverage.failed.some((reason:string)=>reason.endsWith(':ALREADY_REVIEWED_EVIDENCE')));
});
