import {test} from 'node:test';
import assert from 'node:assert/strict';
import {opportunity,opportunityPolicy,SOURCE_AT,iso,bar,feed} from './aiOpportunity.fixtures.ts';
import {advanceAiOpportunity,initialAiOpportunityState} from '../../supabase/functions/_shared/ai-opportunity-lifecycle.ts';
import {projectSubscriberMediaCard,subscriberPhotoCaption,type MediaSnapshot} from '../../supabase/functions/_shared/subscriber-media-card.ts';
import {renderAiOpportunity} from '../../supabase/functions/_shared/ai-opportunity-publication.ts';
import {admitAiCachedWebContext} from '../../supabase/functions/_shared/ai-opportunity-context.ts';
import {aiOpportunityCandidates} from '../../supabase/functions/_shared/ai-opportunity-runtime.ts';
import {handleAiOpportunityAdminAction} from '../../supabase/functions/_shared/ai-opportunity-admin.ts';
import {aiManagementForOpportunity,immutableAiManagement,aiMappedPrice,type AiPriceMapping} from '../../supabase/functions/_shared/ai-opportunity-contract.ts';
import {AI_CONSUMER_PROFILES,AI_DEFAULT_CONSUMER_CATALOG} from '../../supabase/functions/_shared/ai-consumer-profiles.ts';

async function media(full=false){
 const p=await opportunity(full?{tp2:105,management:{kind:'FULL_TARGET',tp1Fraction:1,breakEvenAfterTp1:false}}:{}),t1=SOURCE_AT+310000,t2=SOURCE_AT+610000;
 const a=advanceAiOpportunity(p,initialAiOpportunityState(p),feed(p,t1,[bar(SOURCE_AT+300000)],101),t1),r=advanceAiOpportunity(p,a.state,feed(p,t2,[bar(SOURCE_AT+600000,101,106,100,105)]),t2),active=a.events.find(e=>e.type==='ACTIVE')!,tp1=r.events.find(e=>e.type==='TP1')!;
 const event=(e:typeof tp1)=>({id:crypto.randomUUID(),event_key:'ai-opportunity:'+e.id,event_type:'AI_OPPORTUNITY',event_version:1,occurred_at:e.at,payload:{source:'AI_ORIGIN',opportunity_id:p.id,plan_hash:p.provenance.planHash,event_id:e.id,market:p.market,symbol:p.symbol,event_type:e.type}});
 const snap:MediaSnapshot={event:event(tp1),parent:event(active),ai_origin:{plan:p,state:r.state,event:tp1,free_sampled:true}};
 return {p,snap,tp1,state:r.state,now:t2};
}
test('AI TP1 card requires its original active source, exact target and exact immutable management',async()=>{
 for(const full of [false,true]){
  const {snap,p}=await media(full),card=projectSubscriberMediaCard(snap,'vip_crypto');assert.equal(card.outcome,'TP1');assert.notEqual(card.audience,'free');assert.match(subscriberPhotoCaption(card),/Spot trade candles/);
  if(card.audience!=='free'){assert.equal(card.level,p.tp1);assert.equal(card.levels.length,full?3:4);assert.equal(card.observedBar,null);assert.equal(card.setupId,'ai-v1:'+p.id);}
  for(const change of [(s:MediaSnapshot)=>s.event.payload.event_type='TP2',(s:MediaSnapshot)=>s.parent.payload.event_type='WATCH',(s:MediaSnapshot)=>s.event.payload.plan_hash='0'.repeat(64),(s:MediaSnapshot)=>(s.ai_origin as any).event.price++]){const bad=structuredClone(snap);change(bad);assert.throws(()=>projectSubscriberMediaCard(bad,'vip_crypto'),/AI_OUTCOME/);}
  assert.throws(()=>projectSubscriberMediaCard(snap,'vip_forex_gold'),/AI_OUTCOME/);
 }
});
test('selected AI Free image and text retain the full linked signal while hiding internal provenance and thesis',async()=>{
 const {p,snap,state,tp1,now}=await media();assert.throws(()=>projectSubscriberMediaCard(snap,'free'),/QUALIFICATION/);
 const card=projectSubscriberMediaCard(snap,'free',structuredClone(snap));assert.equal(card.audience,'free');
 assert.ok('level' in card);assert.equal(card.level,p.tp1);assert.equal(card.levels.find(level=>level.label==='TP2')?.value,p.tp2);
 const serialized=JSON.stringify(card);for(const key of ['thesis','setupFamily'])assert(!serialized.includes(key));assert(!serialized.includes(p.thesis));
 assert.doesNotMatch(subscriberPhotoCaption(card),/ai-v1:|11111111|22222222|Ref /);
 const text=renderAiOpportunity({allowed:true,opportunity_id:p.id,plan_hash:p.provenance.planHash,event_id:tp1.id,plan:p,state,event:tp1,free_sampled:true,current_status:'ACTIVE'},'free',now).replace(/<[^>]*>/g,'');
 assert.match(text,/TP1 REACHED/);assert(!text.includes(p.thesis));assert.match(text,/Next target: 110/);assert.match(text,/Stop at entry: 101/);
 assert.doesNotMatch(text,/Ref |No outcome is guaranteed|Maximum hold from entry/);
 assert.throws(()=>renderAiOpportunity({allowed:true,opportunity_id:p.id,plan_hash:p.provenance.planHash,event_id:tp1.id,plan:p,state,event:tp1,free_sampled:false,current_status:'ACTIVE'},'free',now),/AI_OPPORTUNITY_PUBLICATION_INVALID/);
});
test('a single full target closes with TARGET HIT, without inventing a runner',async()=>{
 const {p,state,tp1,now}=await media(true);
 for(const audience of ['free','vip_crypto']){
  const text=renderAiOpportunity({allowed:true,opportunity_id:p.id,plan_hash:p.provenance.planHash,event_id:tp1.id,plan:p,state,event:tp1,free_sampled:true,current_status:'CLOSED'},audience,now);
  assert.match(text,/TARGET HIT/);assert.match(text,/Signal closed/);assert.doesNotMatch(text,/TP1 REACHED|TP2|Next target|runner/i);
 }
});
test('cached web context needs the successful matching paid receipt and remains labelled as a cited summary',()=>{
 const row={generation_id:'g',market:'crypto',request_key:'web-news:crypto:slot',report:'A sourced research summary. It is not a candle or independently verified article.',sources:[{url:'https://www.federalreserve.gov/newsevents/pressreleases/test.htm'}],as_of:iso(SOURCE_AT),expires_at:iso(SOURCE_AT+1800000)},receipt={id:'g',operation:'web_news_research',status:'SUCCEEDED',provider:'openai',request_key:row.request_key,response_id:'resp'};
 const admitted=admitAiCachedWebContext([row],[receipt],SOURCE_AT+10000,['crypto']);assert.equal(admitted.length,1);assert.equal(admitted[0].kind,'WEB_RESEARCH');assert.match(String(admitted[0].facts.retrievalNote),/not.*full article/);
 for(const bad of [{...receipt,status:'UNKNOWN'},{...receipt,request_key:'unrelated'},{...receipt,provider:'gemini'}])assert.deepEqual(admitAiCachedWebContext([row],[bad],SOURCE_AT+10000,['crypto']),[]);
 assert.deepEqual(admitAiCachedWebContext([{...row,sources:[{url:row.sources[0].url+'?token=secret'}]}],[receipt],SOURCE_AT+10000,['crypto']),[]);
 assert.deepEqual(admitAiCachedWebContext([row],[receipt],SOURCE_AT+1800001,['crypto']),[]);
});
test('shared acquisition excludes disabled markets and scalp-only hourly frames before focus ranking',()=>{
 const policy={...opportunityPolicy(),max_symbols_per_pass:2,frames:['5m','1h'] as ('5m'|'1h')[],intraday_enabled:false,enabled_markets:['crypto'] as 'crypto'[]},roster=[{market:'crypto' as const,symbol:'BTCUSDT',source_symbol:'BTCUSDT',enabled:true,position:1},{market:'crypto' as const,symbol:'ETHUSDT',source_symbol:'ETHUSDT',enabled:false,position:2},{market:'crypto' as const,symbol:'SOLUSDT',source_symbol:'SOLUSDT',enabled:true,position:3},{market:'forex' as const,symbol:'XAUUSD',source_symbol:'XAUUSD',enabled:true,position:4}];
 const scopes=[{profileId:'SIGNAL_CRYPTO' as const,symbols:['BTCUSDT','SOLUSDT']}];
 const selected=aiOpportunityCandidates(policy,roster,SOURCE_AT+10000,scopes,AI_DEFAULT_CONSUMER_CATALOG);assert.deepEqual(new Set(selected.map(x=>x.row.symbol)),new Set(['BTCUSDT','SOLUSDT']));assert(selected.every(x=>x.frame==='5m'));assert.deepEqual(aiOpportunityCandidates({...policy,mode:'OFF'},roster,SOURCE_AT+10000,scopes,AI_DEFAULT_CONSUMER_CATALOG),[]);
});
test('owner source save remains scoped, bounded and versioned without any paid model invocation',async()=>{
 const calls:any[]=[],policy=opportunityPolicy(),{id,version,approved_at,approved_by,...editable}=policy;void id;void version;void approved_at;void approved_by;
 const program={...editable,mode:'PUBLISH',valid_until:new Date(Date.now()+86400000).toISOString()},roster=[{market:'crypto',symbol:'BTCUSDT',source_symbol:'BTCUSDT',enabled:true}];
 const db={rpc:async(name:string,args:any)=>{calls.push({name,args});return {data:name==='ai_consumer_profile_catalog'?AI_CONSUMER_PROFILES:name==='ai_consumer_profile_demand'?{revision:1,shadow:false,scopes:[]}:{program:{...policy,...program,version:3},roster},error:null};}};
 const saved:any=await handleAiOpportunityAdminAction(db,'owner',{action:'SAVE_AI_OPPORTUNITY_PROGRAM',expected_version:2,program,roster});assert.equal(saved.profile_ready,true);const save=calls.find(c=>c.name==='save_ai_opportunity_program');assert.equal(save.args.p_actor,'owner');assert.equal(save.args.p_expected_version,2);
 for(const p of [{...program,account_order_authority:true},{...program,max_symbols_per_pass:17},{...program,valid_until:'2030-01-01T12:00:00'}])await assert.rejects(handleAiOpportunityAdminAction(db,'owner',{action:'SAVE_AI_OPPORTUNITY_PROGRAM',expected_version:2,program:p,roster}),/PROGRAM_INVALID|EXPIRY_REQUIRED/);
 assert.equal(calls.filter(c=>c.name==='save_ai_opportunity_program').length,1);
});
test('missing profile migration blocks enablement but preserves the existing emergency pause',async()=>{
 const policy=opportunityPolicy(),{id,version,approved_at,approved_by,...editable}=policy;void id;void version;void approved_at;void approved_by;
 const program={...editable,mode:'PUBLISH',valid_until:new Date(Date.now()+86400000).toISOString()},calls:string[]=[];
 const db={async rpc(name:string,args:any){calls.push(name);return name==='ai_consumer_profile_catalog'?{data:null,error:{message:'function missing'}}:{data:{program:{...policy,...args.p_program,version:3},roster:[]},error:null};}};
 await assert.rejects(handleAiOpportunityAdminAction(db,'owner',{action:'SAVE_AI_OPPORTUNITY_PROGRAM',expected_version:2,program}),/DEPLOYMENT_REQUIRED/);
 assert(!calls.includes('save_ai_opportunity_program'));
 const paused:any=await handleAiOpportunityAdminAction(db,'owner',{action:'SAVE_AI_OPPORTUNITY_PROGRAM',expected_version:2,program:{...program,mode:'OFF'}});
 assert.equal(paused.state,'SAVED');assert.equal(paused.program.mode,'OFF');assert.equal(paused.profile_ready,false);
});
test('private account price mapping preserves the source hash and rounds only toward a tighter declared plan',async()=>{
 const p=await opportunity(),mapping:AiPriceMapping={schema:'ai-price-mapping/v1',sourceCurrency:'USDT',executionCurrency:'USD',rate:.997,tickSize:.05,evidenceId:'verified-fx-conversion',observedAt:iso(SOURCE_AT+10000)};
 assert.equal(aiMappedPrice(p,p.stop,'STOP',mapping),94.75);assert.equal(aiMappedPrice(p,p.tp1,'TP1',mapping),104.65);assert.equal(aiMappedPrice(p,p.tp2,'TP2',mapping),109.65);
 const execution={ai_management:aiManagementForOpportunity(p),strategy_plan:{provenance:{ai_origin:{opportunityId:p.id,planHash:p.provenance.planHash,sourcePolicyVersion:p.policyVersion,priceMapping:mapping}},evidence:{strategy_specific:{ai_origin:{plan:p,management:p.management}}},risk_proposal:{initial_stop:94.75,tp1:104.65,tp2:109.65,maximum_holding:{bars:p.maxHoldBars,timeframe:p.timeframe}}}};
 assert.deepEqual(immutableAiManagement(execution),execution.ai_management);assert.equal(p.stop,95);
 const loose=structuredClone(execution);loose.strategy_plan.risk_proposal.initial_stop=94.7;assert.throws(()=>immutableAiManagement(loose),/IMMUTABLE/);
 assert.throws(()=>aiMappedPrice(p,p.tp1,'TP1',{...mapping,sourceCurrency:'USD'}),/AI_IMMUTABLE_MANAGEMENT_REQUIRED/);
 assert.throws(()=>aiMappedPrice(p,p.tp1,'TP1',{...mapping,observedAt:'2030-01-01T12:00:00'}),/AI_IMMUTABLE_MANAGEMENT_REQUIRED/);
});
