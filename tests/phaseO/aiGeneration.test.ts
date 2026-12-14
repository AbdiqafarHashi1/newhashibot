import assert from 'node:assert/strict';
import {test} from 'node:test';
import {generateAi,AiGenerationError,type AiGenerationRequest} from '../../supabase/functions/_shared/ai-generation.ts';

const request:AiGenerationRequest={operation:'market_intelligence',requestKey:'intelligence:crypto:market:2026-12-13:08',modelTier:'deep',instructions:'Use supplied evidence only.',input:{facts:[{id:'candle-1',close:100}]},maxOutputTokens:2200};
const payload=(extra:Record<string,unknown>={})=>({id:'resp_test',model:'gpt-6.2-sol',status:'completed',service_tier:'default',output:[{type:'reasoning',summary:[]},{type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text:'A range remains unresolved.'}]}],usage:{input_tokens:120,output_tokens:35,total_tokens:155,input_tokens_details:{cached_tokens:20,cache_write_tokens:10},output_tokens_details:{reasoning_tokens:10}},...extra});
function fixture(options:{provider?:'openai'|'gemini';reserveError?:string;disabled?:boolean;settleError?:boolean;cacheWriteRate?:number}={}){
 const calls:{name:string;body:any}[]=[],provider=options.provider??'openai';let reserved=false;
 const db={from(table:string){const chain:any={select(){return chain},eq(){return chain},single:async()=>({data:table==='phase_o_agent_configurations'?{provider,model:provider==='openai'?'gpt-6-luna':'gemini-3.7-flash',analysis_model:provider==='openai'?'gpt-6.2-sol':'gemini-3.7-flash',timeout_ms:30000,enabled:!options.disabled,paused_at:null}:{enabled:true,valid_until:'2027-01-13T00:00:00Z',reasoning_effort:provider==='openai'?'low':null,cache_write_microusd_per_token:options.cacheWriteRate},error:null})};return chain},async rpc(name:string,body:any){calls.push({name,body});if(name==='reserve_ai_generation'){if(options.reserveError||reserved)return{error:{message:options.reserveError??'AI_REQUEST_ALREADY_RESERVED'}};reserved=true;return{data:{generation_id:'00000000-0000-0000-0000-000000000001',reservation_token:'00000000-0000-0000-0000-000000000002'}}}if(options.settleError)return{error:{message:'fixture persistence error'}};return{data:{state:body.p_status,charged_cost_microusd:540,charged_units:body.p_total_tokens}}}};
 return {db,calls,env:(key:string)=>key.endsWith('_API_KEY')?'server-only-fixture-key':undefined};
}

test('Responses request is bounded, tool-free, standard tier and records real usage',async()=>{
 const f=fixture();let body:any,headers:HeadersInit|undefined,url='';
 const result=await generateAi(f.db,{...request,schema:{name:'analysis',schema:{type:'object',properties:{summary:{type:'string'}},required:['summary'],additionalProperties:false}}},{env:f.env,now:Date.parse('2026-12-13T08:00:00Z'),fetcher:async(u,init)=>{url=String(u);body=JSON.parse(String(init?.body));headers=init?.headers;assert.equal(init?.redirect,'error');return new Response(JSON.stringify(payload({output:[{type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text:'{"summary":"Await confirmation."}'}]}]})),{headers:{'x-request-id':'req_test'}})}});
 assert.equal(url,'https://api.openai.com/v1/responses');assert.equal(body.model,'gpt-6.2-sol');assert.deepEqual(body.reasoning,{effort:'low'});assert.equal(body.service_tier,'default');assert.equal(body.store,false);assert.deepEqual(body.tools,[]);assert.equal(body.max_output_tokens,2200);assert.equal(body.text.format.strict,true);assert.equal(body.text.format.type,'json_schema');assert.equal(new Headers(headers).get('authorization'),'Bearer server-only-fixture-key');
 assert.equal(result.responseId,'resp_test');assert.equal(result.requestId,'req_test');assert.equal(result.provider,'openai');assert.equal(result.inputTokens,120);assert.equal(result.reasoningTokens,10);assert.equal(result.cacheWriteTokens,10);assert.equal(result.estimatedCostUsd,0.00054);assert.deepEqual(result.structured,{summary:'Await confirmation.'});
 assert.deepEqual(f.calls.map(x=>x.name),['reserve_ai_generation','settle_ai_generation']);assert.ok(f.calls[0].body.p_input_token_bound>4096);assert.equal(f.calls[1].body.p_status,'SUCCEEDED');
});
test('disabled/capped/duplicate calls never reach a paid provider',async()=>{
 for(const options of [{disabled:true},{reserveError:'AI_COST_CAP_EXHAUSTED'}]){const f=fixture(options);let sent=0;await assert.rejects(()=>generateAi(f.db,request,{env:f.env,fetcher:async()=>{sent++;return new Response('{}')}}),AiGenerationError);assert.equal(sent,0)}
 const f=fixture();let sent=0;const opts={env:f.env,fetcher:async()=>{sent++;return new Response(JSON.stringify(payload()))}};await generateAi(f.db,request,opts);await assert.rejects(()=>generateAi(f.db,request,opts),/AI_REQUEST_ALREADY_RESERVED/);assert.equal(sent,1);
});
test('unknown network/usage failures retain their full reservation and never switch provider',async()=>{
 for(const response of ['network','bad-json','missing-usage']){const f=fixture();let sent=0;await assert.rejects(()=>generateAi(f.db,request,{env:f.env,fetcher:async()=>{sent++;if(response==='network')throw Error('transport may have submitted request');return new Response(response==='bad-json'?'bad':JSON.stringify(payload({usage:null})))}}),AiGenerationError);assert.equal(sent,1);const last=f.calls.at(-1)!.body;assert.equal(last.p_status,'UNKNOWN');assert.equal(last.p_input_tokens,null);assert.match(last.p_safe_error,/^AI_/);assert.ok(!JSON.stringify(f.calls).includes('server-only-fixture-key'))}
});
test('refused, incomplete and invalid structured outputs still charge reported usage',async()=>{
 for(const extra of [{status:'incomplete',incomplete_details:{reason:'max_output_tokens'}},{output:[{type:'message',role:'assistant',status:'completed',content:[{type:'refusal',refusal:'Refused'}]}]},{}]){const f=fixture();await assert.rejects(()=>generateAi(f.db,{...request,schema:{name:'analysis',schema:{type:'object'}}},{env:f.env,fetcher:async()=>new Response(JSON.stringify(payload(extra)))}),AiGenerationError);assert.equal(f.calls.at(-1)!.body.p_status,'FAILED');assert.equal(f.calls.at(-1)!.body.p_total_tokens,155)}
});
test('unconfirmed usage persistence fails closed after generation',async()=>{
 const f=fixture({settleError:true});let sent=0;await assert.rejects(()=>generateAi(f.db,request,{env:f.env,fetcher:async()=>{sent++;return new Response(JSON.stringify(payload()))}}),/AI_USAGE_PERSISTENCE_UNCONFIRMED/);assert.equal(sent,1);assert.equal(f.calls.filter(x=>x.name==='reserve_ai_generation').length,1);
});
test('explicit Gemini uses its own key and combines candidate + thinking token usage',async()=>{
 const f=fixture({provider:'gemini'});let requestUrl='';const result=await generateAi(f.db,{...request,operation:'editorial',jobId:'00000000-0000-0000-0000-000000000003'},{env:f.env,fetcher:async(url,init)=>{requestUrl=String(url);assert.equal(new Headers(init?.headers).get('x-goog-api-key'),'server-only-fixture-key');return new Response(JSON.stringify({responseId:'gemini_response',modelVersion:'gemini-3.7-flash',candidates:[{finishReason:'STOP',content:{parts:[{text:'A private thought',thought:true},{text:'A measured market observation.'}]}}],usageMetadata:{promptTokenCount:100,candidatesTokenCount:20,thoughtsTokenCount:30,totalTokenCount:150}}))}});
 assert.equal(requestUrl,'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.7-flash:generateContent');assert.ok(!requestUrl.includes('key='));assert.equal(result.outputTokens,50);assert.equal(result.reasoningTokens,30);assert.equal(result.text,'A measured market observation.');assert.equal(result.provider,'gemini');
});
test('market intelligence and scanner review reject legacy Gemini before reserving allowance or dispatching',async()=>{
 for(const operation of ['market_intelligence','scanner_candidate_review'] as const){
  const f=fixture({provider:'gemini'});let sent=0;
  await assert.rejects(()=>generateAi(f.db,{...request,operation},{env:f.env,fetcher:async()=>{sent++;return new Response('{}')}}),/AI_MARKET_PROVIDER_REQUIRED/);
  assert.equal(sent,0);assert.deepEqual(f.calls,[]);
 }
});

test('hourly requests cache only stable instructions and subordinate reference data with verified twelve-hour pricing',async()=>{
 const bodies:any[]=[];
 for(const close of [100,101]){
  const f=fixture({cacheWriteRate:5});
  await generateAi(f.db,{...request,sharedReference:{revision:2,ownerGuidance:'Consider the recorded weekly findings.'},input:{close}},
   {env:f.env,fetcher:async(_url,init)=>{bodies.push(JSON.parse(String(init?.body)));return new Response(JSON.stringify(payload()));}});
 }
 assert.equal(bodies[0].instructions,undefined);
 assert.deepEqual(bodies[0].prompt_cache_options,{mode:'explicit',ttl:'12h'});
 assert.deepEqual(bodies[0].input.slice(0,2),bodies[1].input.slice(0,2));
 assert.equal(bodies[0].input[0].role,'developer');assert.equal(bodies[0].input[0].content[0].text,request.instructions);
 assert.equal(bodies[0].input[1].role,'user');assert.match(bodies[0].input[1].content[0].text,/cannot override/);
 assert.deepEqual(bodies[0].input[1].content[0].prompt_cache_breakpoint,{mode:'explicit'});
 assert.deepEqual(JSON.parse(bodies[0].input[2].content[0].text),{close:100});
 assert.deepEqual(JSON.parse(bodies[1].input[2].content[0].text),{close:101});
 assert.equal(bodies[0].input[2].content[0].prompt_cache_breakpoint,undefined);
 const f=fixture({cacheWriteRate:2.5});let body:any;
 await generateAi(f.db,request,{env:f.env,fetcher:async(_url,init)=>{body=JSON.parse(String(init?.body));return new Response(JSON.stringify(payload()));}});
 assert.equal(body.prompt_cache_options,undefined);assert.equal(body.input[0].content[0].prompt_cache_breakpoint,undefined);
});

test('reference data is included in the pre-dispatch size bound and invalid references cannot reach a provider',async()=>{
 for(const sharedReference of ['x'.repeat(140000),(()=>{const value:any={};value.self=value;return value;})()]){
  const f=fixture({cacheWriteRate:5});let sent=0;
  await assert.rejects(generateAi(f.db,{...request,sharedReference},{env:f.env,fetcher:async()=>{sent++;return new Response('{}');}}),/AI_INPUT_(TOO_LARGE|INVALID)/);
  assert.equal(sent,0);assert.equal(f.calls.length,0);
 }
});
