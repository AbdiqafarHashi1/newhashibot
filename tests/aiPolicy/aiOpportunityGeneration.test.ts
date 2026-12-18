import {test} from 'node:test';
import assert from 'node:assert/strict';
import {activeAiOpportunityPolicy,buildAiOpportunityInput,opportunityPlansFromResponse,generateAiOpportunities,aiOpportunityEvidenceScope,AI_OPPORTUNITY_DECISION_POLICY,AI_OPPORTUNITY_MAX_INPUT_BYTES} from '../../supabase/functions/_shared/ai-opportunity-generation.ts';
import {aiOpportunityHash,canonicalAiValue,verifyAiOpportunityPlanHash} from '../../supabase/functions/_shared/ai-opportunity-contract.ts';
import {AI_DEFAULT_CONSUMER_CATALOG} from '../../supabase/functions/_shared/ai-consumer-profiles.ts';
import {parseAiConsumerCatalog} from '../../supabase/functions/_shared/ai-consumer-catalog.ts';
import {scannerObservation} from '../../supabase/functions/_shared/scanner-observation.ts';
import type {ReviewEvidence} from '../../supabase/functions/_shared/scanner-ai-review.ts';
import {createAiOpportunityFeed,loadAiOpportunitySourceQuote,AI_SPOT_BASIS,AI_SPOT_IDENTITY} from '../../supabase/functions/_shared/ai-opportunity-feed.ts';
import {opportunity,opportunityPolicy,opportunityResponse,observation,opportunityConsumerOptions,SOURCE_AT,iso} from './aiOpportunity.fixtures.ts';
const now=SOURCE_AT+10000;
test('one independent market batch uses real candles, admitted evidence and one bounded shared generation call',async()=>{
 const policy=opportunityPolicy(),input=await buildAiOpportunityInput([observation()],policy,now,{requested:2,failed:['EURUSD:FEED_UNAVAILABLE'],...opportunityConsumerOptions()});
 assert.equal(input.observations[0].strategyIds.length,0);assert.equal(input.coverage.available,1);assert.match(input.coverage.news,/unavailable/i);
 assert.deepEqual(input.consumerProfiles.map(p=>p.id),['PERSONAL_CRYPTO','SIGNAL_CRYPTO']);assert.deepEqual(input.decisionPolicy,AI_OPPORTUNITY_DECISION_POLICY);
 assert.deepEqual(input.entryQuality,{minimumWeightedRewardR:1.5,minimumTp1RewardR:1,minimumRunnerTp2RewardR:2,maximumChaseR:0.25,minimumStopAtr:0.5,maximumStopAtr:4,maximumTargetAtr:12,minimumNetRewardR:1});
 let calls=0;const response=await opportunityResponse(input);const r=await generateAiOpportunities({},input,policy,async(_db,request)=>{calls++;assert.equal(request.operation,'ai_opportunity_generation');assert.equal(request.requestKey,response.requestKey);assert.equal(request.modelTier,'deep');assert.equal(request.timeoutMs,8000);return response;},()=>now);
 assert.equal(calls,1);assert.equal(r.plans.length,1);assert(await verifyAiOpportunityPlanHash(r.plans[0]));assert.equal(r.plans[0].provenance.sourceHash,await aiOpportunityHash(observation()));assert.equal(r.plans[0].expiresAt,iso(SOURCE_AT+6*300000));
 assert.deepEqual(r.plans[0].consumerProfile,{schema:'ai-consumer-profile-binding/v1',revision:1,profileIds:['PERSONAL_CRYPTO','SIGNAL_CRYPTO']});
});
test('OFF, missing approvals, disabled tracks, future/stale evidence and forged responses never become plans',async()=>{
 const policy=opportunityPolicy();for(const altered of [{...policy,mode:'OFF'}, {...policy,valid_until:'garbage'}, {...policy,scalp_enabled:false,intraday_enabled:false}])assert.equal(activeAiOpportunityPolicy(altered,now),false);
 assert.equal(activeAiOpportunityPolicy({...policy,timeout_ms:60000},now),true);assert.equal(activeAiOpportunityPolicy({...policy,timeout_ms:60001},now),false);
 const stale=observation();stale.bars=stale.bars.slice(0,-1);await assert.rejects(buildAiOpportunityInput([stale],policy,now,{requested:1,failed:[],...opportunityConsumerOptions()}),/EVIDENCE_UNAVAILABLE/);
 const input=await buildAiOpportunityInput([observation()],policy,now,{requested:1,failed:[],...opportunityConsumerOptions()});const response=await opportunityResponse(input);
 await assert.rejects(opportunityPlansFromResponse(input,{...response,provider:'gemini'},now),/RECEIPT_OR_EXPIRY/);
 await assert.rejects(opportunityPlansFromResponse(input,{...response,requestKey:'another-request'},now),/RECEIPT_OR_EXPIRY/);
 const raw=structuredClone(response.structured) as any;raw.plans[0].evidenceIds.push('invented-headline');await assert.rejects(opportunityPlansFromResponse(input,{...response,structured:raw},now),/EVIDENCE_REFERENCE_INVALID/);
 raw.plans[0].evidenceIds.pop();raw.plans[0].stop=0;await assert.rejects(opportunityPlansFromResponse(input,{...response,structured:raw},now),/GEOMETRY/);
 await assert.rejects(buildAiOpportunityInput([observation()],{...policy,scalp_enabled:false},now,{requested:1,failed:[],...opportunityConsumerOptions()}),/NO_ELIGIBLE_CONSUMERS/);
});
test('a genuine no-opportunity result stays empty rather than using a fake template or trade quota',async()=>{
 const policy=opportunityPolicy(),input=await buildAiOpportunityInput([observation()],policy,now,{requested:1,failed:[],...opportunityConsumerOptions()}),response=await opportunityResponse(input);
 const empty={classification:'NO_OPPORTUNITY',assessment:'Current structure does not justify a new conditional plan.',uncertainty:'The supplied context remains mixed and incomplete.',plans:[]};response.structured=empty;
 let calls=0;const result=await generateAiOpportunities({},input,policy,async()=>{calls++;return response;},()=>now);
 assert.equal(calls,1);assert.deepEqual(result.plans,[]);assert.equal(input.decisionPolicy.defaultDecision,null);assert.equal(input.decisionPolicy.minimumPlans,0);assert.equal(input.decisionPolicy.retryForTrade,false);
 const withPlans=(await opportunityResponse(input)).structured as {plans:unknown[]};
 for(const structured of [{...empty,classification:'OPPORTUNITIES'}, {...empty,plans:withPlans.plans}])await assert.rejects(opportunityPlansFromResponse(input,{...response,structured},now),/OUTPUT_INVALID/);
});
test('invalid proposals fail once without a replacement call or a template signal',async()=>{
 const policy=opportunityPolicy(),input=await buildAiOpportunityInput([observation()],policy,now,{requested:1,failed:[],...opportunityConsumerOptions()}),response=await opportunityResponse(input);
 (response.structured as any).plans[0].maxChaseR=0.5;let calls=0;
 await assert.rejects(generateAiOpportunities({},input,policy,async()=>{calls++;return response;},()=>now),/PROFILE_CHASE_LIMIT/);assert.equal(calls,1);
});
test('plan text cannot invent certainty or a win rate while technical numbers and empty-result explanations remain valid',async()=>{
 const input=await buildAiOpportunityInput([observation()],opportunityPolicy(),now,{requested:1,failed:[],...opportunityConsumerOptions()}),response=await opportunityResponse(input);
 for(const [field,text] of [
  ['thesis','Guaranteed profit with a 99% win rate from this confirmed market structure.'],
  ['setupFamily','Risk-free continuation with certain profit'],
  ['invalidationReason','This setup cannot lose because the price will rise.'],
  ['thesis','The model gives this setup a confidence score of 98%.'],
 ]){const structured=structuredClone(response.structured) as any;structured.plans[0][field]=text;await assert.rejects(opportunityPlansFromResponse(input,{...response,structured},now),/UNSUPPORTED_PERFORMANCE_CLAIM/);}
 const technical=structuredClone(response.structured) as any;
 technical.plans[0].thesis='Price closed at 100 within the observed 98–102 range; a future close above 100 is required. The declared exit takes 50% at the first target.';
 assert.equal((await opportunityPlansFromResponse(input,{...response,structured:technical},now)).length,1);
 const empty={classification:'NO_OPPORTUNITY',assessment:'No win rate or probability of profit can be inferred from this mixed evidence.',uncertainty:'Returns are not guaranteed; current structure does not justify a conditional plan.',plans:[]};
 assert.deepEqual(await opportunityPlansFromResponse(input,{...response,structured:empty},now),[]);
});
test('new plans cannot claim an incompatible profile, horizon, management or unsupported price geometry',async()=>{
 const input=await buildAiOpportunityInput([observation()],opportunityPolicy(),now,{requested:1,failed:[],...opportunityConsumerOptions()}),response=await opportunityResponse(input);
 const cases:[string,(row:any)=>void,RegExp][]=[
  ['missing consumer',(r)=>delete r.profileIds,/OUTPUT_SCOPE/],
  ['undemanded consumer',(r)=>r.profileIds=['FUNDED_CRYPTO'],/OUTPUT_CONSUMER_SCOPE/],
  ['duplicate consumer',(r)=>r.profileIds=['SIGNAL_CRYPTO','SIGNAL_CRYPTO'],/OUTPUT_CONSUMER_SCOPE/],
  ['intraday on five minutes',(r)=>r.track='INTRADAY',/OUTPUT_SCOPE/],
  ['longer than subscriber hold',(r)=>r.maxHoldBars=13,/PROFILE_HOLDING_LIMIT/],
  ['fraction changed',(r)=>r.management.tp1Fraction=0.25,/PROFILE_MANAGEMENT_UNSUPPORTED/],
  ['unprotected runner',(r)=>r.management.breakEvenAfterTp1=false,/PROFILE_MANAGEMENT_UNSUPPORTED/],
  ['first target less than one R',(r)=>r.tp1=104,/PROFILE_REWARD_INSUFFICIENT/],
  ['runner less than two R',(r)=>r.tp2=109.9,/PROFILE_REWARD_INSUFFICIENT/],
  ['tiny structural stop',(r)=>r.stop=99,/OBSERVED_GEOMETRY/],
  ['wide structural stop',(r)=>r.stop=80,/OBSERVED_GEOMETRY/],
  ['distant target',(r)=>r.tp2=149,/OBSERVED_GEOMETRY/],
  ['invented confidence',(r)=>r.winProbability=0.99,/OUTPUT_SCOPE/],
 ];
 for(const [name,change,error] of cases){const structured=structuredClone(response.structured) as any;change(structured.plans[0]);await assert.rejects(opportunityPlansFromResponse(input,{...response,structured},now),error,name);}
});
test('demand scopes constrain each symbol and stable evidence identity excludes the request clock',async()=>{
 const policy=opportunityPolicy(),options={requested:2,failed:[],consumerCatalog:AI_DEFAULT_CONSUMER_CATALOG,consumerProfileIds:['SIGNAL_CRYPTO','PERSONAL_CRYPTO'] as const,
  consumerScopes:[{profileId:'SIGNAL_CRYPTO' as const,symbols:['BTCUSDT']},{profileId:'PERSONAL_CRYPTO' as const,symbols:['ETHUSDT']}],ownerGuidance:{revision:1,active:null}};
 const observations=[observation(),observation('ETHUSDT')],input=await buildAiOpportunityInput(observations,policy,now,options),later=await buildAiOpportunityInput(observations,policy,now+1000,options);
 assert.notEqual(await aiOpportunityHash(input),await aiOpportunityHash(later));assert.deepEqual(aiOpportunityEvidenceScope(input),aiOpportunityEvidenceScope(later));
 const response=await opportunityResponse(input);assert.deepEqual((response.structured as any).plans[0].profileIds,['SIGNAL_CRYPTO']);
 (response.structured as any).plans[0].profileIds=['PERSONAL_CRYPTO'];await assert.rejects(opportunityPlansFromResponse(input,response,now),/OUTPUT_CONSUMER_SCOPE/);
 await assert.rejects(buildAiOpportunityInput(observations,policy,now,{requested:2,failed:[],consumerCatalog:AI_DEFAULT_CONSUMER_CATALOG,consumerProfileIds:[],consumerScopes:[],ownerGuidance:{revision:1,active:null}}),/CONSUMER_SCOPE_REQUIRED/);
 await assert.rejects(buildAiOpportunityInput([observation()],policy,now,{requested:1,failed:[],...opportunityConsumerOptions(['ETHUSDT'])}),/NO_ELIGIBLE_CONSUMERS/);
 const tampered=structuredClone(input);(tampered.consumerProfiles[0] as any).maximumHoldingSeconds.SCALP=86400;
 await assert.rejects(opportunityPlansFromResponse(tampered,await opportunityResponse(tampered),now),/CONSUMER_INPUT_INVALID/);
});
test('generation uses the saved catalog revision and excludes a frame longer than the edited holding ceiling',async()=>{
 const changed:any={revision:2,profiles:AI_DEFAULT_CONSUMER_CATALOG.profiles.map(p=>({...structuredClone(p),revision:2}))};
 const personal=changed.profiles.find((p:any)=>p.id==='PERSONAL_CRYPTO');personal.allowedTracks=['SCALP'];personal.maximumHoldingSeconds={SCALP:300,INTRADAY:null};personal.preferredManagement='FULL_TARGET';
 const catalog=parseAiConsumerCatalog(changed),options={requested:1,failed:[],...opportunityConsumerOptions(['BTCUSDT'],['PERSONAL_CRYPTO'],catalog)};
 const input=await buildAiOpportunityInput([observation()],opportunityPolicy(),now,options);
 assert.equal(input.consumerProfileRevision,2);assert.equal(input.consumerProfiles[0].maximumHoldingSeconds.SCALP,300);assert.equal(input.consumerProfiles[0].preferredManagement,'FULL_TARGET');
 const response=await opportunityResponse(input),plans=await opportunityPlansFromResponse(input,response,now);
 assert.equal(plans[0].maxHoldBars,1);assert.equal(plans[0].consumerProfile!.revision,2);assert(await verifyAiOpportunityPlanHash(plans[0]));
 await assert.rejects(buildAiOpportunityInput([observation('BTCUSDT',now,'15m')],opportunityPolicy(),now,options),/NO_ELIGIBLE_CONSUMERS/);
 await assert.rejects(buildAiOpportunityInput([observation()],opportunityPolicy(),now,{...options,consumerCatalog:undefined} as any),/CATALOG_INVALID/);
 const invalid=structuredClone(response.structured) as any;invalid.plans[0].maxHoldBars=2;
 await assert.rejects(opportunityPlansFromResponse(input,{...response,structured:invalid},now),/PROFILE_HOLDING_LIMIT/);
});

test('a full sixteen-symbol observation batch remains bounded and accepts at most the configured six eligible plans',async()=>{
 const symbols=Array.from({length:16},(_,i)=>`ASSET${i}USDT`),policy={...opportunityPolicy(),frames:['15m'] as ['15m'],max_symbols_per_pass:16,max_plans_per_run:6};
 const observations=symbols.map(symbol=>{const source=observation(symbol,now,'15m');return scannerObservation(symbol,'vip_crypto','15m',source.bars.map(b=>({...b,open:100.12345678912345,high:102.98765432101234,low:98.12345678901234,close:100.87654321098765,volume:123456.78901234567})),source,[],now)!;});
 const input=await buildAiOpportunityInput(observations,policy,now,{requested:16,failed:[],...opportunityConsumerOptions(symbols)});
 assert.equal(input.observations.length,16);assert.equal(input.maxPlans,6);
 const bytes=new TextEncoder().encode(canonicalAiValue(input)).length;assert(bytes>70000);assert(bytes<AI_OPPORTUNITY_MAX_INPUT_BYTES);
 const response=await opportunityResponse(input),structured=structuredClone(response.structured) as any,template=structured.plans[0];
 structured.plans=observations.slice(0,6).map(o=>({...structuredClone(template),observationId:o.id,evidenceIds:[o.id]}));
 const plans=await opportunityPlansFromResponse(input,{...response,structured},now);assert.equal(plans.length,6);assert.equal(new Set(plans.map(p=>p.symbol)).size,6);
 structured.plans.push({...structuredClone(template),observationId:observations[6].id,evidenceIds:[observations[6].id]});
 await assert.rejects(opportunityPlansFromResponse(input,{...response,structured},now),/OUTPUT_INVALID/);
 assert.equal(activeAiOpportunityPolicy({...policy,max_symbols_per_pass:17},now),false);assert.equal(activeAiOpportunityPolicy({...policy,max_plans_per_run:7},now),false);
 assert.equal(activeAiOpportunityPolicy({...policy,daily_generation_limit:192},now),true);assert.equal(activeAiOpportunityPolicy({...policy,daily_generation_limit:193},now),false);
});

test('rotating leader context stays attached and cannot authorize an opposing or unobserved trend',async()=>{
 const source=observation('SOLUSDT',now,'15m'),rows=Array.from({length:60},(_,i)=>{const close=94.1+i/10;return {at:SOURCE_AT-(59-i)*900000,open:close-.1,high:close+2,low:close-2,close,volume:100};});
 const observed=scannerObservation('SOLUSDT','vip_crypto','15m',rows,source,[],now)!;
 const marker:ReviewEvidence={id:'trend-candidate:'+observed.id,kind:'AI_TREND_CANDIDATE',source:'HASHIBOT_OBSERVED_TREND_SCREEN',symbol:observed.symbol,url:null,observedAt:iso(now),expiresAt:iso(now+120000),facts:{role:'ROTATING_TREND',direction:'buy',observationId:observed.id,quoteVolume24h:123456,efficiency:.8,screeningRank:1}};
 const optional=Array.from({length:20},(_,i):ReviewEvidence=>({id:'context:'+i,kind:'CONTEXT',source:'Fixture context',url:null,symbol:null,observedAt:iso(now),expiresAt:iso(now+120000),facts:{}}));
 const options={requested:1,failed:[],context:[...optional,marker],...opportunityConsumerOptions(['SOLUSDT'])};
 const onlyTrend=await buildAiOpportunityInput([observed],opportunityPolicy(),now,{...options,context:[marker]});assert.equal(onlyTrend.coverage.news,'Current news unavailable');
 const input=await buildAiOpportunityInput([observed],opportunityPolicy(),now,options);assert.equal(input.evidence.length,20);assert.equal(input.evidence[0].id,marker.id);
 const response=await opportunityResponse(input);assert.equal((await opportunityPlansFromResponse(input,response,now)).length,1);
 const opposite=structuredClone(response.structured) as any;Object.assign(opposite.plans[0],{side:'sell',stop:105,tp1:95,tp2:90});
 await assert.rejects(opportunityPlansFromResponse(input,{...response,structured:opposite},now),/ROTATING_TREND_REQUIRED/);
 const mixed=structuredClone(input);mixed.observations[0].facts.meanAlignment='MIXED_ALIGNMENT';
 await assert.rejects(opportunityPlansFromResponse(mixed,await opportunityResponse(mixed),now),/ROTATING_TREND_REQUIRED/);
 const inconsistent=structuredClone(input);inconsistent.observations[0].facts.mean20=101;
 await assert.rejects(opportunityPlansFromResponse(inconsistent,await opportunityResponse(inconsistent),now),/ROTATING_TREND_REQUIRED/);
 const empty={classification:'NO_OPPORTUNITY',assessment:'No qualifying conditional setup appears in this rotating candidate.',uncertainty:'A directional screen alone does not establish a suitable entry.',plans:[]};
 assert.deepEqual(await opportunityPlansFromResponse(input,{...response,structured:empty},now),[]);
 await assert.rejects(buildAiOpportunityInput([observed],opportunityPolicy(),now,{...options,context:[{...marker,expiresAt:iso(now)}]}),/TREND_CONTEXT_INVALID/);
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
