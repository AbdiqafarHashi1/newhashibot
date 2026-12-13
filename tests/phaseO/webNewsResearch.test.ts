import assert from 'node:assert/strict';
import {test} from 'node:test';
import {generateAi,type AiGenerationRequest} from '../../supabase/functions/_shared/ai-generation.ts';
import {WEB_NEWS_DOMAINS,webNewsSourceUrl,readWebNewsReceipt} from '../../supabase/functions/_shared/web-news-contract.ts';
import {researchWebNews} from '../../supabase/functions/_shared/web-news-research.ts';
import {validateGroundedEvidence,groundedSourceSections,type GroundedAnalysis} from '../../supabase/functions/_shared/grounded-intelligence.ts';
import {groundIntelligence} from '../../supabase/functions/_shared/grounded-intelligence-runtime.ts';
import {intelligencePublication} from '../../supabase/functions/_shared/intelligence-publication.ts';
import {fixtureIntelligenceGenerator,fixtureIntelligenceSources} from '../fixtures/groundedIntelligence.ts';

const now=Date.parse('2026-12-13T09:00:00Z'),url='https://www.federalreserve.gov/newsevents/pressreleases/monetary20261212a.htm';
const req:AiGenerationRequest={operation:'web_news_research',requestKey:'web-news:forex:2026-12-13T09:v2',modelTier:'deep',webNews:{market:'forex',policyVersion:2},instructions:'Research current primary-source news.',input:{market:'forex',asOf:new Date(now).toISOString()},maxOutputTokens:2200};
const response=(extra:Record<string,unknown>={})=>({id:'resp_web',model:'gpt-6.2-sol',status:'completed',service_tier:'default',
 output:[{type:'web_search_call',id:'web_call',status:'completed',action:{type:'search',queries:['official monetary policy release']}},{type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text:'The central bank publication provides policy context; its effect on the currency remains conditional.',annotations:[{type:'url_citation',url,title:'Federal Reserve publication',start_index:0,end_index:10}]}]}],
 usage:{input_tokens:2100,output_tokens:800,total_tokens:2900,input_tokens_details:{cached_tokens:0,cache_write_tokens:0},output_tokens_details:{reasoning_tokens:400}},...extra});
function adapterFixture(reserveError?:string){
 const calls:Array<{name:string;body:any}>=[];
 const db={from(table:string){const q:any={select(){return q},eq(){return q},single:async()=>({data:table==='phase_o_agent_configurations'?{provider:'openai',model:'gpt-6-luna',analysis_model:'gpt-6.2-sol',enabled:true,paused_at:null,timeout_ms:30000}:{enabled:true,valid_until:'2027-01-13T00:00:00Z',reasoning_effort:'low'}})};return q;},async rpc(name:string,body:any){calls.push({name,body});if(name==='reserve_ai_web_research')return reserveError?{error:{message:reserveError}}:{data:{generation_id:'gen_web',reservation_token:'claim_web'}};if(name!=='settle_ai_web_research')throw Error('Unexpected RPC');return{data:{state:body.p_status,charged_cost_microusd:22200}};}};
 return{db,calls,env:(key:string)=>key==='OPENAI_API_KEY'?'server-fixture':undefined};
}
test('hosted web search is explicit, restricted, one call and charged through the shared web allowance',async()=>{
 const f=adapterFixture();let body:any;
 const r=await generateAi(f.db,req,{now,env:f.env,fetcher:async(_,init)=>{body=JSON.parse(String(init?.body));return new Response(JSON.stringify(response()));}});
 assert.equal(body.tools[0].type,'web_search');assert.equal(body.max_tool_calls,1);assert.equal(body.tool_choice,'required');assert.equal(body.service_tier,'default');assert.deepEqual(body.tools[0].filters.allowed_domains,[...WEB_NEWS_DOMAINS]);assert.equal(body.store,false);
 assert.deepEqual(f.calls.map(x=>x.name),['reserve_ai_web_research','settle_ai_web_research']);assert.equal(f.calls[0].body.p_policy_version,2);assert.equal(f.calls[1].body.p_search_calls,1);assert.equal(f.calls[1].body.p_input_tokens,2100);assert.equal(r.webResearch?.sources[0].url,url);assert.equal(r.estimatedCostUsd,0.0222);
});
test('web tool choice cannot be attached to ordinary scanner/editorial calls and exhausted allowance never dispatches',async()=>{
 const f=adapterFixture('AI_COST_CAP_EXHAUSTED');let calls=0;
 await assert.rejects(generateAi(f.db,req,{now,env:f.env,fetcher:async()=>{calls++;return new Response('{}')}}),/AI_COST_CAP_EXHAUSTED/);assert.equal(calls,0);
 await assert.rejects(generateAi(f.db,{...req,operation:'scanner_candidate_review'},{now,env:f.env}),/AI_WEB_SCOPE_INVALID/);
 assert.equal(f.calls.length,1);
});
test('missing or hostile citations and excess tool calls cannot become publishable research',async()=>{
 for(const payload of [response({output:[{type:'web_search_call',status:'completed',action:{type:'search'}},{type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text:'No citations supplied.'}]}]}),response({output:[{type:'web_search_call',status:'completed',action:{type:'search'}},{type:'web_search_call',status:'completed',action:{type:'search'}}]}),response({output:[{type:'web_search_call',status:'completed',action:{type:'search'}},{type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text:'Claim',annotations:[{type:'url_citation',url:'https://federalreserve.gov.evil.example/news'}]}]}]})]){
  const f=adapterFixture();await assert.rejects(generateAi(f.db,req,{now,env:f.env,fetcher:async()=>new Response(JSON.stringify(payload))}),/^AiGenerationError: AI_WEB_/);assert.equal(f.calls.at(-1)?.body.p_status,'FAILED');assert.equal(f.calls.at(-1)?.body.p_total_tokens,2900);
 }
 assert.equal(webNewsSourceUrl('https://www.sec.gov/news?api_key=secret'),null);assert.equal(webNewsSourceUrl('https://user:pass@sec.gov/news'),null);assert.equal(webNewsSourceUrl('https://127.0.0.1/news'),null);
 assert.equal(readWebNewsReceipt(response()).searchCalls,1);
});
test('an uncertain web request retains unknown tool/usage status with one submission',async()=>{
 const f=adapterFixture();let sent=0;await assert.rejects(generateAi(f.db,req,{now,env:f.env,fetcher:async()=>{sent++;throw Error('unknown network result');}}),/AI_PROVIDER_NETWORK_UNCERTAIN/);
 assert.equal(sent,1);assert.equal(f.calls.at(-1)?.body.p_status,'UNKNOWN');assert.equal(f.calls.at(-1)?.body.p_search_calls,null);assert.equal(f.calls.at(-1)?.body.p_input_tokens,null);
});
test('OFF never invokes the paid generator; cached research carries attribution and retrieval time',async()=>{
 let generated=0;const policy={version:2,enabled:false,approved_by:'owner',approved_at:new Date(now-1000).toISOString(),valid_until:new Date(now+86400000).toISOString(),price_valid_until:new Date(now+86400000).toISOString()};
 const row={generation_id:'g1',request_key:req.requestKey,market:'forex',report:'The official publication provides monetary-policy context. Its date and relevance must be read separately from retrieval time.',sources:[{url,title:'Federal Reserve'}],as_of:new Date(now).toISOString(),expires_at:new Date(now+1800000).toISOString()};
 const db={from(table:string){const q:any={select(){return q},eq(){return q},maybeSingle:async()=>({data:table==='web_news_research_policy'?policy:row})};return q;}};
 const generate:typeof generateAi=async()=>{generated++;throw Error('should not generate');};
 assert.equal((await researchWebNews(db,'forex',{now,generate})).state,'OFF');assert.equal(generated,0);
 policy.enabled=true;const result=await researchWebNews(db,'forex',{now,generate});assert.equal(result.state,'CACHED');assert.equal(generated,0);assert.equal(result.evidence[0].kind,'WEB_RESEARCH');assert.equal(result.evidence[0].observedAt,row.as_of);
 const candles={id:'candle',kind:'CLOSED_CANDLES' as const,source:'Fixture feed',url:null,symbol:'EURUSD',observedAt:new Date(now-1000).toISOString(),retrievedAt:new Date(now).toISOString(),expiresAt:new Date(now+600000).toISOString(),facts:{lastClose:1.1}};
 validateGroundedEvidence([candles,...result.evidence],now);
 const labels=groundedSourceSections({sourceIds:[result.evidence[0].id],evidence:result.evidence}as GroundedAnalysis);assert.match(labels,/search-assisted summary/);assert.match(labels,/retrieved/);assert.ok(labels.includes(url));
 row.expires_at=new Date(now-1).toISOString();assert.equal((await researchWebNews(db,'forex',{now,generate})).state,'HELD');assert.equal(generated,0);
});

test('news digest uses cited web context with fresh candles and never replaces missing market evidence',async()=>{
 const source=fixtureIntelligenceSources({now,market:'crypto',kind:'news_digest'});
 source.metadata.feed_health=[];source.metadata.source_evidence_ready=false;
 let webCalls=0,analysisCalls=0;
 const webResearch:typeof researchWebNews=async()=>{webCalls++;return{state:'GENERATED',generationId:'web_paid_receipt',evidence:[{
  id:'web-news:paid-receipt',kind:'WEB_RESEARCH',source:'Primary-source web research',url:null,symbol:null,
  observedAt:new Date(now).toISOString(),retrievedAt:new Date(now).toISOString(),expiresAt:new Date(now+1800000).toISOString(),
  facts:{researchMemo:'A primary monetary-policy publication supplies context; market impact is conditional.',sourceUrls:url,contentScope:'SEARCH_ASSISTED_SUMMARY',retrievalNote:'The observation timestamp records retrieval, not the publication date.'},
 }]};};
 const generate:typeof generateAi=async(db,request)=>{analysisCalls++;const result=await fixtureIntelligenceGenerator(db,request);const web=(request.input as any).evidence.find((e:any)=>e.kind==='WEB_RESEARCH');
  (result.structured as any).interpretation.push({text:'The cited policy context may affect expectations, while the observed price response remains conditional.',sourceIds:[web.id],factRefs:[]});return result;};
 const result=await groundIntelligence({},source,{now,webResearch,generate});
 assert.equal(result.status,'generated');assert.equal(webCalls,1);assert.equal(analysisCalls,1);
 const published=JSON.stringify(intelligencePublication(result,'vip',now));assert.match(published,/search-assisted summary/);assert.match(published,/federalreserve.gov/);
 assert.ok((result.metadata.analysis as GroundedAnalysis).sourceIds.includes('web-news:paid-receipt'));
 const missing=structuredClone(source);missing.metadata.snapshots=[];const held=await groundIntelligence({},missing,{now,webResearch,generate});
 assert.equal(held.status,'partial');assert.equal(webCalls,1);assert.equal(analysisCalls,1);assert.equal(held.summary,'');
});
