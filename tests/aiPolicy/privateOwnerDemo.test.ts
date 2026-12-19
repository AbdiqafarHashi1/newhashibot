import {handleAiOpportunityAdminAction} from '../../supabase/functions/_shared/ai-opportunity-admin.ts';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseAiOpportunitySourceUse,sameAiOpportunitySourceUse,type AiOpportunitySourceUse} from '../../supabase/functions/_shared/ai-source-use.ts';
import {activeAiOpportunityPolicy,buildAiOpportunityInput,aiOpportunityWirePayload,aiOpportunityEvidenceScope,generateAiOpportunities,type AiOpportunityPolicy} from '../../supabase/functions/_shared/ai-opportunity-generation.ts';
import {parseAiConsumerDemand} from '../../supabase/functions/_shared/ai-consumer-demand.ts';
import {discoverAiOpportunities} from '../../supabase/functions/_shared/ai-opportunity-runtime.ts';
import {aiOpportunityHash} from '../../supabase/functions/_shared/ai-opportunity-contract.ts';
import {AI_DEFAULT_CONSUMER_CATALOG,AI_CONSUMER_PROFILES} from '../../supabase/functions/_shared/ai-consumer-profiles.ts';
import {opportunityPolicy,opportunityConsumerOptions,opportunityResponse} from './aiOpportunity.fixtures.ts';
import {now,packet,publicMock} from './gptFirst.fixtures.ts';

const privateUse={kind:'PRIVATE_OWNER_DEMO',scopeId:'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa'} satisfies AiOpportunitySourceUse;
const differentUse={kind:'PRIVATE_OWNER_DEMO',scopeId:'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb'} satisfies AiOpportunitySourceUse;
const policy=(mode:'SHADOW'|'PUBLISH'='SHADOW'):AiOpportunityPolicy=>({...opportunityPolicy(),bybit_first:true,mode,enabled_markets:['crypto'],source_use:privateUse});
const roster=[{market:'crypto' as const,symbol:'BTCUSDT',source_symbol:'BTCUSDT',enabled:true,position:0}];
const demand=()=>({revision:1,shadow:true,sourceUse:privateUse,scopes:[{profileId:'PERSONAL_CRYPTO',symbols:['BTCUSDT'],consumerCount:1,audienceCount:0,accountCount:1}]});

async function privateInput(sourceUse=privateUse){
 const {input}=await packet();
 return buildAiOpportunityInput(input.observations,{...policy(),source_use:sourceUse},now,{
  requested:2,failed:[],...opportunityConsumerOptions(['BTCUSDT','ETHUSDT'],['PERSONAL_CRYPTO']),multiTimeframe:input.multiTimeframe,bybit:input.bybit,
 });
}

test('source use is strict and private eligibility cannot silently broaden to forex or another provider',()=>{
 assert.deepEqual(parseAiOpportunitySourceUse(undefined),{kind:'COMMERCIAL'});
 assert(sameAiOpportunitySourceUse(undefined,{kind:'COMMERCIAL'}));
 assert(!sameAiOpportunitySourceUse(privateUse,differentUse));
 for(const invalid of [null,{},'PRIVATE_OWNER_DEMO',{kind:'PRIVATE_OWNER_DEMO'},{kind:'PRIVATE_OWNER_DEMO',scopeId:'owner'},{...privateUse,customerId:'leak'},{kind:'COMMERCIAL',scopeId:privateUse.scopeId}])
  assert.throws(()=>parseAiOpportunitySourceUse(invalid),/SOURCE_USE_INVALID/);
 assert(activeAiOpportunityPolicy(policy(),now));
 assert(!activeAiOpportunityPolicy({...policy(),bybit_first:false},now));
 assert(!activeAiOpportunityPolicy({...policy(),enabled_markets:['crypto','forex']},now));
 assert(!activeAiOpportunityPolicy({...policy(),source_use:{kind:'PRIVATE_OWNER_DEMO'}},now));
});

test('private input and source keys bind immutable scope while the GPT wire contains no scope identifier',async()=>{
 const input=await privateInput(),other=await privateInput(differentUse);
 assert.deepEqual(input.sourceUse,privateUse);
 assert.deepEqual(aiOpportunityEvidenceScope(input).sourceUse,privateUse);
 assert.notEqual(await aiOpportunityHash(input),await aiOpportunityHash(other));
 assert.notEqual(await aiOpportunityHash(aiOpportunityEvidenceScope(input)),await aiOpportunityHash(aiOpportunityEvidenceScope(other)));
 const wire=aiOpportunityWirePayload(input);
 assert(!JSON.stringify(wire).includes(privateUse.scopeId));
 assert(!Object.hasOwn(wire.input,'sourceUse'));
 assert.deepEqual(wire.sharedReference.consumerProfiles.map(p=>p.id),['PERSONAL_CRYPTO']);
 const broad=structuredClone(input);broad.consumerProfiles.push(AI_CONSUMER_PROFILES.find(p=>p.id==='SIGNAL_CRYPTO')!);
 assert.throws(()=>aiOpportunityWirePayload(broad),/PRIVATE_OWNER_DEMO_INPUT_REQUIRED/);
 const alternate=structuredClone(input);alternate.observations[0].source='BINANCE_USDM_KLINES';alternate.observations[0].provider='BINANCE';
 assert.throws(()=>aiOpportunityWirePayload(alternate),/PRIVATE_OWNER_DEMO_INPUT_REQUIRED/);
});

test('private demand accepts only its exact one-account scope and never an enabled VIP audience',()=>{
 const base=demand();assert.equal(parseAiConsumerDemand(base,policy(),roster,AI_DEFAULT_CONSUMER_CATALOG).scopes[0].accountCount,1);
 for(const change of [
  (d:any)=>{delete d.sourceUse;},(d:any)=>{d.sourceUse=differentUse;},
  (d:any)=>{d.scopes[0].audienceCount=1;d.scopes[0].consumerCount=2;},
  (d:any)=>{d.scopes[0].accountCount=2;d.scopes[0].consumerCount=2;},
  (d:any)=>{d.scopes[0].profileId='SIGNAL_CRYPTO';},
  (d:any)=>{d.scopes[0].accountCount=0;d.scopes[0].consumerCount=0;},
  (d:any)=>{d.scopes.push(structuredClone(d.scopes[0]));},
 ]){const candidate=structuredClone(base);change(candidate);assert.throws(()=>parseAiConsumerDemand(candidate,policy(),roster,AI_DEFAULT_CONSUMER_CATALOG),/DEMAND/);}
 const empty={...base,scopes:[]};assert.deepEqual(parseAiConsumerDemand(empty,policy(),roster,AI_DEFAULT_CONSUMER_CATALOG).scopes,[]);
 assert.throws(()=>parseAiConsumerDemand(base,{...policy(),source_use:{kind:'COMMERCIAL'}},roster,AI_DEFAULT_CONSUMER_CATALOG),/SOURCE_USE_MISMATCH/);
});

async function runtimeFixture(){
 const program=policy(),calls:{name:string;args:any}[]=[],reads:string[]=[],inputs:any[]=[];
 let scopeAllowed=false,marketUse:AiOpportunitySourceUse=privateUse,paid=0,failPrimary=false;
 const examples=await packet();
 const db={
  from(table:string){
   const q:any={};for(const k of ['select','eq','in','gt','gte','order','limit','single','maybeSingle'])q[k]=()=>q;
   q.then=(resolve:any)=>Promise.resolve({data:table==='ai_opportunity_program'?program:table==='ai_opportunity_roster'?roster:[],error:null}).then(resolve);return q;
  },
  async rpc(name:string,args:any){
   calls.push({name,args});
   switch(name){
    case 'load_ai_owner_guidance':return {data:{revision:1,active:null}};
    case 'ai_consumer_profile_catalog':return {data:AI_CONSUMER_PROFILES};
    case 'ai_consumer_profile_demand':return {data:{...demand(),shadow:program.mode==='SHADOW'}};
    case 'ai_market_context':return {data:{rights:{BYBIT:false,BINANCE:true},sourceUse:marketUse,privateScopeAllowed:scopeAllowed}};
    case 'save_ai_market_context':return {data:null};
    case 'ai_unreviewed_opportunity_observations':return {data:args.p_observations.map((o:any)=>o.id)};
    case 'begin_ai_opportunity_generation':inputs.push(args.p_input);return {data:{state:'CLAIMED',run:{id:'fixture',claim_token:'fixture'}}};
    case 'finish_ai_opportunity_generation':return {data:{state:'COMPLETE',opportunity_ids:args.p_plans.map((x:any)=>x.plan.id)}};
    case 'project_ai_opportunity_for_execution':return {data:1};
    case 'publish_ai_opportunity_events':throw Error('PRIVATE_PUBLICATION_MUST_NOT_BE_CALLED');
    default:throw Error('UNEXPECTED_RPC:'+name);
   }
  }
 };
 const run=()=>discoverAiOpportunities(db,{now:()=>now,fetcher:async url=>{
   reads.push(String(url));return failPrimary?new Response('Unavailable',{status:503}):publicMock(url);
  },generate:async(d,input,p)=>generateAiOpportunities(d,input,p,async(_,request)=>{
   paid++;assert(!JSON.stringify(request).includes(privateUse.scopeId));
   const response=await opportunityResponse(input),output=response.structured as any,o=input.observations.find(x=>x.frame==='5m')!;
   output.plans=[{...examples.output.plans[0],observationId:o.id,evidenceIds:[o.id],profileIds:['PERSONAL_CRYPTO']}];
   response.text=JSON.stringify(output);return response;
  },()=>now)});
 return {program,calls,reads,inputs,run,setAllowed:(value:boolean)=>{scopeAllowed=value;},setMarketUse:(value:AiOpportunitySourceUse)=>{marketUse=value;},failPrimary:()=>{failPrimary=true;},paid:()=>paid};
}

test('private shadow discovery requires exact live scope before network or GPT, records a plan, and sends no execution/publication',async()=>{
 const f=await runtimeFixture();
 assert.equal((await f.run()).reason,'AI_PRIVATE_OWNER_DEMO_SOURCE_REQUIRED');assert.equal(f.reads.length,0);assert.equal(f.paid(),0);
 f.setAllowed(true);f.setMarketUse(differentUse);
 assert.equal((await f.run()).reason,'AI_OPPORTUNITY_SOURCE_USE_MISMATCH');assert.equal(f.reads.length,0);assert.equal(f.paid(),0);
 f.setMarketUse(privateUse);
 const result=await f.run();assert.equal(result.status,'COMPLETE',JSON.stringify(result));assert.equal(result.created,1);assert.equal(f.paid(),1);
 assert(f.reads.every(url=>new URL(url).hostname==='api.bybit.com'));
 assert.deepEqual(f.inputs[0].sourceUse,privateUse);
 assert(!f.calls.some(c=>['project_ai_opportunity_for_execution','publish_ai_opportunity_events'].includes(c.name)));
});

test('private executable source asks canonical projection without invoking a publisher; failed Bybit never invokes Binance fallback',async()=>{
 const execution=await runtimeFixture();execution.setAllowed(true);execution.program.mode='PUBLISH';
 const result=await execution.run();assert.equal(result.status,'COMPLETE',JSON.stringify(result));
 assert.equal(execution.calls.filter(c=>c.name==='project_ai_opportunity_for_execution').length,1);
 assert(!execution.calls.some(c=>c.name==='publish_ai_opportunity_events'));
 const failed=await runtimeFixture();failed.setAllowed(true);failed.failPrimary();
 const held=await failed.run();assert.equal(held.reason,'AI_OPPORTUNITY_MULTIFRAME_EVIDENCE_UNAVAILABLE',JSON.stringify(held));
 assert.equal(failed.paid(),0);assert(failed.reads.length>0);
 assert(failed.reads.every(url=>['api.bybit.com','api.bytick.com'].includes(new URL(url).hostname)));
});


test('admin save carries the existing private binding to the canonical versioned RPC and rejects broadened UI drafts',async()=>{
 const full=policy(),{id,version,approved_by,approved_at,bybit_first,...editable}=full;void id;void version;void approved_by;void approved_at;void bybit_first;
 const program={...editable,valid_until:new Date(Date.now()+86400000).toISOString()},calls:{name:string;args:any}[]=[];
 const db={async rpc(name:string,args:any){calls.push({name,args});
  if(name==='ai_consumer_profile_catalog')return {data:AI_CONSUMER_PROFILES};
  if(name==='ai_consumer_profile_demand')return {data:demand()};
  assert.equal(name,'save_ai_opportunity_program');return {data:{program:{...full,...args.p_program,version:3},roster}};
 }};
 const result:any=await handleAiOpportunityAdminAction(db,'owner',{action:'SAVE_AI_OPPORTUNITY_PROGRAM',expected_version:2,program});
 assert.equal(result.state,'SAVED');assert.deepEqual(calls.find(c=>c.name==='save_ai_opportunity_program')!.args.p_program.source_use,privateUse);
 assert.equal(result.profile_ready,true);
 await assert.rejects(handleAiOpportunityAdminAction(db,'owner',{action:'SAVE_AI_OPPORTUNITY_PROGRAM',expected_version:2,program:{...program,enabled_markets:['crypto','forex']}}),/PROGRAM_INVALID/);
 await assert.rejects(handleAiOpportunityAdminAction(db,'owner',{action:'SAVE_AI_OPPORTUNITY_PROGRAM',expected_version:2,program:{...program,source_use:{...privateUse,customerId:'injected'}}}),/SOURCE_USE_INVALID/);
 assert.equal(calls.filter(c=>c.name==='save_ai_opportunity_program').length,1);
});
