import {applyAiConsumerProfileChanges} from '../../supabase/functions/_shared/ai-consumer-profile-editing.ts';
import {AI_DEFAULT_CONSUMER_CATALOG as catalog} from '../../supabase/functions/_shared/ai-consumer-profiles.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {vipCandidate,selectVipCandidates,coordinateVipBatches,type VipCandidate} from '../../supabase/functions/_shared/vip-engine/unified-arbitration.ts';
import {SCANNER_AI_SCOPE,activeScannerAiPolicy,admittedScannerNews,scannerReviewInput,scannerReviewBatchKey,validateScannerAiOutput,type ScannerAiPolicy,type ScannerReviewInput} from '../../supabase/functions/_shared/scanner-ai-review.ts';
import {reviewScannerCandidates} from '../../supabase/functions/_shared/scanner-ai-review-runtime.ts';
import type {AiGenerationResult} from '../../supabase/functions/_shared/ai-generation.ts';
import {handleScannerAiAdminAction} from '../../supabase/functions/_shared/scanner-ai-review-admin.ts';
import {signalProfileReceipt,signalProfileReasons} from '../../supabase/functions/_shared/signal-consumer-profile.ts';
import type {OwnerGuidanceSnapshot} from '../../supabase/functions/_shared/owner-weekly-review.ts';

const now=Date.parse('2026-12-13T03:00:00Z');
const policy:ScannerAiPolicy={id:1,version:2,mode:'SHADOW',max_candidates:12,max_rank_shift:2,daily_review_limit:24,min_interval_seconds:300,timeout_ms:8000,max_output_tokens:2400,approved_by:'owner',approved_at:new Date(now-60000).toISOString(),valid_until:new Date(now+7*86400000).toISOString()};
function candidate(id:string,score=80,symbol='BTCUSDT',lane:VipCandidate['lane']='native',consumerCatalog=catalog):VipCandidate{
  const rows=Array.from({length:55},(_,i)=>({at:now-60000-(54-i)*900000,open:100+i/10,high:101+i/10,low:99+i/10,close:100.8+i/10,volume:100}));
  return {...vipCandidate(id,symbol,'vip_crypto','LONG',lane,106.2,103,112,rows,
    {strategyId:'CR-COMPRESSION',frame:'15m',source:lane==='native'?'BINANCE_SPOT_KLINES':'BINANCE_USDM_KLINES',regime:'Qualified native trend',entryExpiresAt:now+300000,management:'Native target and stop',maximumHoldingSeconds:2700},consumerCatalog),score};
}
const bindProfile=(c:VipCandidate,maximumHoldingSeconds:number|null)=>{
 c.context!.consumerProfile=signalProfileReceipt(c.channel,{...c.context!,maximumHoldingSeconds},catalog);return c;
};
const candidates=()=>[candidate('first',90),candidate('alternative',89,'BTCUSDT','legacy'),candidate('other',80,'ETHUSDT')];
const input=(cs=candidates(),p=policy)=>scannerReviewInput(cs,{catalog,pipelineMode:'PUBLISH',now,policy:p});
function claim(sourceId:string,text='The supplied close placement supports this comparison while the stop geometry remains a limitation.'){
  return {text,sourceIds:[sourceId],factRefs:[]};
}
function output(i:ScannerReviewInput,order=[...i.baselineOrder]){
  return {assessment:[claim('candidate:'+i.candidates[0].id)],ranking:order.map(id=>({candidateId:id,reason:claim('candidate:'+id)})),
    conflicts:i.conflictGroups.map(candidateIds=>({candidateIds,explanation:claim('candidate:'+candidateIds[0],'Opposing qualified directions require abstention until the original strategy rules resolve the conflict.')})),
    researchSuggestions:[{candidateIds:[i.candidates[0].id],hypothesis:claim('candidate:'+i.candidates[0].id,'A stronger close placement might help distinguish otherwise comparable native setups.'),validationPlan:'Compare the preserved baseline on held-out observations including costs, conflicts and drawdowns before proposing any rule change.'}],
    uncertainties:[claim('coverage','Current news coverage is unavailable, so external catalysts remain uncertain.')]};
}
const aiResult=(requestKey:string,structured:unknown):AiGenerationResult=>({text:JSON.stringify(structured),structured,provider:'openai',model:'fixture-model',responseId:'resp_fixture',requestId:'req_fixture',requestKey,generationId:'generation-fixture',inputTokens:500,outputTokens:300,totalTokens:800,reasoningTokens:50,cachedInputTokens:0,cacheWriteTokens:0,latencyMs:200,estimatedCostUsd:.01,generatedAt:new Date(now).toISOString()});

test('review context keeps native terms, source symbol, completed candles and missing news honest',()=>{
  const c=candidate('trail',80,'1000PEPEUSDT','legacy');c.context!.target=null;c.context!.management='Native ROI / indicator exit';
  bindProfile(c,2700);
  const i=input([c]);const e=i.evidence[0];
  assert.equal(e.symbol,'PEPEUSDT');assert.match(e.url!,/fapi\.binance.*symbol=1000PEPEUSDT/);
  assert.equal(e.facts.target,null);assert.equal(e.facts.entry,c.context!.entry);assert.equal(e.facts.stop,c.context!.stop);
  assert.equal(i.candidates[0].context!.bars.length,6);assert.match(String(i.evidence.at(-1)!.facts.newsScope),/unavailable/);
  assert.equal(i.baselineWinners[0],'trail');assert.equal(c.context!.target,null);
});
test('forex requires the exact selected feed identity and price basis; it never labels a spot series as futures',()=>{
  const c=candidate('fx',80,'EURUSD');c.channel='vip_forex_gold';c.context!.source='SIGNAL_FOREX_READER';
  c.context!.strategyId='FX-COMPRESSION';bindProfile(c,2700);
  assert.throws(()=>input([c]),/SOURCE_BINDING_REQUIRED/);
  const i=scannerReviewInput([c],{catalog,pipelineMode:'PUBLISH',now,policy,forexSource:{identity:'oanda:practice:feed',provider:'OANDA',priceBasis:'OANDA practice bid · reference price'}});
  assert.equal(i.evidence[0].source,'oanda:practice:feed');assert.equal(i.evidence[0].url,null);assert.match(String(i.evidence[0].facts.priceBasis),/practice bid/);
  assert.match(input([candidate('spot')]).evidence[0].url!,/^https:\/\/api\.binance\.com\/api\/v3\/klines/);
});
test('missing, malformed, future, expiring or oversized candidate evidence never reaches GPT',()=>{
  for(const mutate of [(c:VipCandidate)=>delete c.context,(c:VipCandidate)=>c.context!.bars[0].high=0,(c:VipCandidate)=>c.context!.bars.at(-1)!.at=now+60000,(c:VipCandidate)=>c.context!.entryExpiresAt=now+1000]){
    const c=candidate('bad');mutate(c);assert.throws(()=>input([c]),/CANDIDATE_EVIDENCE_INVALID/);
  }
  assert.throws(()=>input([candidate('same'),candidate('same')]),/CANDIDATE_BOUNDS/);
  assert.throws(()=>input(candidates(),{...policy,max_candidates:2}),/CANDIDATE_BOUNDS/);
});
test('bounded native frames retain their real source close instead of pretending to be a current tick',()=>{
  const c=candidate('m30');c.channel='vip_forex_gold';c.context!.source='SIGNAL_FOREX_READER';c.context!.strategyId='FX-BALANCE';c.context!.frame='30m';
  c.context!.bars=c.context!.bars.map((b,i)=>({...b,at:now-25*60000-(5-i)*1800000}));bindProfile(c,4*3600);
  const source={identity:'oanda:practice:feed',provider:'OANDA',priceBasis:'OANDA practice bid'};
  const read=()=>scannerReviewInput([c],{catalog,pipelineMode:'PUBLISH',now,policy,forexSource:source});
  const i=read();assert.equal(i.evidence[0].observedAt,new Date(now-25*60000).toISOString());assert.equal(i.evidence[0].facts.frame,'30m');
  c.context!.bars=c.context!.bars.map(b=>({...b,at:b.at-10*60000}));assert.throws(read,/CANDIDATE_EVIDENCE_INVALID/);
});
test('only fresh source news is admitted; GPT summaries and stale or secret-bearing URLs are not news',()=>{
  const e={id:'news',kind:'ARTICLE_EXCERPT',source:'Federal Reserve',url:'https://www.federalreserve.gov/newsevents/pressreleases/test.htm',symbol:null,observedAt:new Date(now-60000).toISOString(),retrievedAt:new Date(now-30000).toISOString(),expiresAt:new Date(now+600000).toISOString(),facts:{headline:'Policy statement',excerpt:'The official statement describes current policy conditions and material uncertainty. '.repeat(3),contentHash:'a'.repeat(64)}};
  const rows=[{market:'forex',metadata:{analysis_input_evidence:[e],analysis:{content:{text:'The model invented a source'}}}}];
  const admitted=admittedScannerNews(rows,now);assert.equal(admitted.length,1);assert.equal(admitted[0].facts.excerpt,e.facts.excerpt);
  for(const bad of [{...e,expiresAt:new Date(now-1).toISOString()},{...e,expiresAt:'not-a-date'},{...e,url:e.url+'?token=secret'},{...e,facts:{...e.facts,contentHash:'unverified'}}])assert.equal(admittedScannerNews([{market:'forex',metadata:{analysis_input_evidence:[bad]}}],now).length,0);
});
test('material batch key ignores polling clock and discovery order but changes for terms, source identity or policy',async()=>{
  const a=input(),b=scannerReviewInput([...candidates()].reverse(),{catalog,pipelineMode:'PUBLISH',now:now+1000,policy});
  const key=await scannerReviewBatchKey(a,2);assert.equal(key,await scannerReviewBatchKey(b,2));
  const changed=candidates();changed[0].context!.stop-=.1;
  assert.notEqual(key,await scannerReviewBatchKey(input(changed),2));assert.notEqual(key,await scannerReviewBatchKey(a,3));
  const other=input();other.evidence[0].source='different-feed';assert.notEqual(key,await scannerReviewBatchKey(other,2));
});
test('strict structured review can reorder only the qualified set within the displacement bound',()=>{
  const i=input(),o=output(i,['alternative','first','other']);
  assert.deepEqual(validateScannerAiOutput(o,i,1).ranking.map(r=>r.candidateId),['alternative','first','other']);
  assert.deepEqual([...selectVipCandidates(i.candidates,o.ranking.map(r=>r.candidateId))],['alternative','other']);
  assert.throws(()=>validateScannerAiOutput(o,i,0),/RANK_SHIFT_EXCEEDED/);
  for(const ids of [['alternative','first'],['alternative','alternative','other'],['new-candidate','first','other']])assert.throws(()=>validateScannerAiOutput(output(i,ids),i,2),/CANDIDATE_SET_CHANGED/);
});
test('opposing directions remain unconditional abstentions, including cross-venue aliases',()=>{
  const long=candidate('long',95,'PEPEUSDT'),short=candidate('short',94,'1000PEPEUSDT','legacy');
  short.direction='SHORT';short.context!.stop=110;short.context!.target=100;
  const i=input([long,short,candidate('other',90,'ETHUSDT')]),o=output(i);
  validateScannerAiOutput(o,i,2);assert.deepEqual(i.conflictIds,['long','short']);assert.deepEqual(i.baselineOrder,['other']);
  assert.throws(()=>validateScannerAiOutput({...o,ranking:[...o.ranking,{candidateId:'long',reason:claim('candidate:long')}]},i,2),/CANDIDATE_SET_CHANGED/);
  assert.throws(()=>validateScannerAiOutput({...o,conflicts:[]},i,2),/CONFLICTS_REQUIRED/);
  assert.deepEqual([...selectVipCandidates(i.candidates,['long','other','short'])],['other']);
});
test('a conflict-only batch explains the abstention without inventing a tradable candidate',()=>{
  const long=candidate('long'),short=candidate('short');short.direction='SHORT';short.context!.stop=110;short.context!.target=100;
  const i=input([long,short]),o=output(i);assert.deepEqual(i.baselineOrder,[]);assert.deepEqual(i.baselineWinners,[]);
  validateScannerAiOutput(o,i,0);assert.equal(o.ranking.length,0);assert.equal(o.conflicts.length,1);
  assert.deepEqual([...selectVipCandidates(i.candidates,[])],[]);
});
test('claims must cite actual candidate/source facts and cannot invent levels, probabilities or live rule changes',()=>{
  const i=input();
  for(const text of ['Expected win probability is excellent.','This setup has a 95% success rate.','Set your stop at the new level.','The price will rise from this setup.','See https://invented.example/news for evidence.']){
    const o=output(i);o.ranking[0].reason.text=text;assert.throws(()=>validateScannerAiOutput(o,i,2),/UNSUPPORTED_CLAIM|NUMERIC_CLAIM/);
  }
  const o=output(i);o.ranking[0].reason=claim('coverage');assert.throws(()=>validateScannerAiOutput(o,i,2),/REASON_UNGROUNDED/);
  const bad=output(i) as any;bad.ranking[0].reason.factRefs=[{sourceId:'candidate:first',field:'inventedTarget'}];assert.throws(()=>validateScannerAiOutput(bad,i,2),/FACT_REFERENCE_INVALID/);
  bad.ranking[0].reason.factRefs=[{sourceId:'candidate:first',field:'stop'}];validateScannerAiOutput(bad,i,2);
  bad.researchSuggestions[0].validationPlan='Change the production rule immediately to improve performance.';assert.throws(()=>validateScannerAiOutput(bad,i,2),/RESEARCH_VALIDATION_REQUIRED/);
});

function mockDb(mode:ScannerAiPolicy['mode']='SHADOW'){
  const state={catalog:structuredClone(catalog),guidance:{revision:1,active:null} as OwnerGuidanceSnapshot,guidanceUnavailable:false,policy:{...policy,mode},reviews:new Map<string,any>(),claims:0,finishes:0,reads:0,finishFailure:false,policyChanged:false};
  const db={from(name:string){state.reads++;const q:any={select:()=>q,eq:()=>q,in:()=>q,gte:()=>q,order:()=>q,limit:async()=>({data:[],error:null}),maybeSingle:async()=>({data:state.policy,error:null})};if(name!=='scanner_ai_review_policy'&&name!=='intelligence_events')throw Error('unexpected source');return q;},
    async rpc(name:string,args:any){
      if(name==='ai_consumer_profile_catalog')return {data:state.catalog.profiles,error:null};
      if(name==='load_ai_owner_guidance')return state.guidanceUnavailable?{data:null,error:{message:'OWNER_GUIDANCE_SNAPSHOT_UNAVAILABLE'}}:{data:structuredClone(state.guidance),error:null};
      if(name==='begin_scanner_ai_review'){
        state.claims++;const old=state.reviews.get(args.p_batch_key);if(old)return {data:{state:'CACHED',review:old},error:null};
        const i=args.p_input,row={id:'review-fixture',claim_token:'claim-fixture',batch_key:args.p_batch_key,scope:i.scope,pipeline_mode:i.pipelineMode,policy_version:state.policy.version,mode:state.policy.mode,status:'PENDING',expires_at:i.expiresAt,baseline_order:i.baselineOrder,baseline_winners:i.baselineWinners,selected_order:i.baselineOrder,selected_winners:i.baselineWinners};
        state.reviews.set(args.p_batch_key,row);return {data:{state:'CLAIMED',review:row},error:null};
      }
      if(name==='finish_scanner_ai_review'){
        state.finishes++;if(state.finishFailure)return {data:null,error:{message:'offline'}};
        const row=[...state.reviews.values()][0],reason=args.p_safe_reason??(state.policyChanged?'SCANNER_AI_POLICY_CHANGED':null),applied=!reason&&['RERANK','REVIEW'].includes(state.policy.mode),review=state.policy.mode==='REVIEW';
        const approved=args.p_output?.approvals?.filter((a:any)=>a.decision==='APPROVE').map((a:any)=>a.candidateId),effective=review?args.p_proposed_order?.filter((id:string)=>approved?.includes(id)):args.p_proposed_order;
        Object.assign(row,{status:reason?'FALLBACK':applied?review?'REVIEW_SELECTED':'RERANK_SELECTED':'SHADOW',safe_reason:reason,output:args.p_output,proposed_order:args.p_proposed_order,proposed_winners:args.p_proposed_winners,selected_order:applied?effective:review?[]:row.baseline_order,selected_winners:applied?args.p_proposed_winners:review?[]:row.baseline_winners,provenance:args.p_provenance,generation_id:args.p_generation_id});
        return {data:structuredClone(row),error:null};
      }
      throw Error('unexpected rpc '+name);
    }};
  return {db,state};
}
const options={scope:SCANNER_AI_SCOPE,pipelineMode:'PUBLISH',scannerRunId:'scanner-fixture',now:()=>now};
test('OFF, execution scope, no candidates and expired approval dispatch zero model calls',async()=>{
  let calls=0;const generate:any=async()=>{calls++;throw Error('must not run');};
  const {db,state}=mockDb('OFF');assert.equal((await reviewScannerCandidates(db,candidates(),{...options,generate})).receipt.status,'OFF');assert.equal(state.reads,1);
  state.policy.mode='RERANK';assert.equal((await reviewScannerCandidates(db,candidates(),{...options,scope:'OBSERVED_ACCOUNT_EXECUTION',generate})).receipt.reason,'SCANNER_AI_SCOPE_DENIED');
  assert.equal((await reviewScannerCandidates(db,[],{...options,generate})).receipt.status,'NO_CANDIDATES');
  state.policy.valid_until=new Date(now-1).toISOString();assert.equal((await reviewScannerCandidates(db,candidates(),{...options,generate})).receipt.reason,'SCANNER_AI_POLICY_INACTIVE');
  assert.equal(calls,0);assert.equal(state.claims,0);assert.equal(activeScannerAiPolicy(state.policy,now),false);
});
test('SHADOW records the genuine AI alternative but publishes the baseline; identical batch reuses one paid request',async()=>{
  const {db,state}=mockDb('SHADOW');let calls=0;
  const generate:any=async(_db:any,r:any)=>{calls++;assert.equal(r.operation,'scanner_candidate_review');assert.equal(r.maxOutputTokens,2400);return aiResult(r.requestKey,output(r.input,['alternative','first','other']));};
  const a=await reviewScannerCandidates(db,candidates(),{...options,generate});assert.equal(a.order,undefined);assert.equal(a.receipt.status,'SHADOW');assert.equal(a.receipt.applied,false);
  const row=[...state.reviews.values()][0];assert.deepEqual(row.selected_winners,['first','other']);assert.deepEqual(row.proposed_winners,['alternative','other']);
  const b=await reviewScannerCandidates(db,[...candidates()].reverse(),{...options,generate});assert.equal(b.receipt.cacheHit,true);assert.equal(b.order,undefined);assert.equal(calls,1);assert.equal(state.finishes,1);
});
test('expired unchanged reviews remain baseline even after the request interval; freshness never renews a paid receipt',async()=>{
  const {db}=mockDb('RERANK'),cs=candidates();for(const c of cs)c.context!.entryExpiresAt=now+600000;let calls=0;
  const generate:any=async(_db:any,r:any)=>{calls++;return aiResult(r.requestKey,output(r.input,['alternative','first','other']));};
  assert.equal((await reviewScannerCandidates(db,cs,{...options,generate})).receipt.applied,true);
  for(const delta of [91000,310000]){
    const r=await reviewScannerCandidates(db,cs,{...options,generate,now:()=>now+delta});assert.equal(r.order,undefined);assert.equal(r.receipt.cacheHit,true);assert.equal(r.receipt.reason,'SCANNER_AI_CACHED_REVIEW_UNUSABLE');
  }
  assert.equal(calls,1);
});
test('opt-in RERANK is durable before real coordinator selection and preserves plan/execution fields',async()=>{
  const {db}=mockDb('RERANK'),cs=candidates(),before=JSON.stringify(cs);let allowed:string[]=[];
  const generate:any=async(_db:any,r:any)=>aiResult(r.requestKey,output(r.input,['alternative','first','other']));
  const result=await coordinateVipBatches(async a=>{for(const c of cs.filter(c=>c.lane==='native'))a.collect(c);a.defer(async gate=>{allowed.push(...cs.filter(c=>c.lane==='native'&&gate(c)).map(c=>c.id));return {occupied:[],errors:[]};});return {occupied:[],errors:[]};},async(_,a)=>{a.collect(cs[1]);a.defer(async gate=>{if(gate(cs[1]))allowed.push(cs[1].id);return {};});return {};},{catalog,review:c=>reviewScannerCandidates(db,c,{...options,generate})});
  assert.equal(result.review!.applied,true);assert.deepEqual(allowed.sort(),['alternative','other']);assert.equal(JSON.stringify(cs),before);
});
test('invalid output, missing allowance, persistence failure and a paused policy each preserve baseline explicitly',async()=>{
  for(const failure of ['invalid','budget','persist','pause']){
    const {db,state}=mockDb('RERANK');state.finishFailure=failure==='persist';state.policyChanged=failure==='pause';
    const generate:any=async(_db:any,r:any)=>{if(failure==='budget')throw Error('AI_COST_CAP_EXHAUSTED');return aiResult(r.requestKey,output(r.input,failure==='invalid'?['new-id']:['alternative','first','other']));};
    const r=await reviewScannerCandidates(db,candidates(),{...options,generate});assert.equal(r.order,undefined,failure);assert.equal(r.receipt.applied,false,failure);assert.equal(r.receipt.status,'FALLBACK');assert.ok(r.receipt.reason);
  }
});
test('coordinator rejects a selected ID with changed terms and safely falls back when review throws',async()=>{
  const c=candidate('original');let mutatedAllowed=true,originalAllowed=false;
  await coordinateVipBatches(async a=>{a.collect(c);a.defer(async gate=>{mutatedAllowed=gate({...c,context:{...c.context!,stop:102}});originalAllowed=gate(c);return {occupied:[],errors:[]};});return {occupied:[],errors:[]};},async()=>({}),{catalog,review:async()=>{throw Error('offline');}});
  assert.equal(mutatedAllowed,false);assert.equal(originalAllowed,true);
});
test('admin saves preserve expiring optimistic authority and do not invoke generation',async()=>{
  let rpc:any;const db={rpc:async(name:string,args:any)=>{rpc={name,args};return {data:{...policy,version:3},error:null};}};
  await handleScannerAiAdminAction(db,'owner',{...policy,action:'SAVE_SCANNER_AI_POLICY',expected_version:2,mode:'OFF'});
  assert.equal(rpc.name,'save_scanner_ai_review_policy');assert.equal(rpc.args.p_actor,'owner');assert.equal(rpc.args.p_valid_until,null);
  await assert.rejects(handleScannerAiAdminAction(db,'owner',{...policy,action:'SAVE_SCANNER_AI_POLICY',expected_version:2,max_rank_shift:6}),/POLICY_INVALID/);
});
test('real scanner integration reviews only its primary VIP batch and never overwrites customer signal prose',()=>{
  const scanner=readFileSync('supabase/functions/market-scanner/index.ts','utf8');assert.match(scanner,/mode===vipMode\?\{catalog:consumerCatalog,loadCurrentCatalog:[^\n]+requireReview:aiReviewRequired,review:candidates=>reviewScannerCandidates/);assert.match(scanner,/scope:'VIP_SIGNAL_SELECTION'/);
  const reviewer=readFileSync('supabase/functions/_shared/scanner-ai-review-runtime.ts','utf8');assert.doesNotMatch(reviewer,/from\(['"]signals['"]\)|sendMessage|sendPhoto|fetch\(/);
});

const approvalOutput=(i:ScannerReviewInput,approved=['first'])=>({...output(i),approvals:i.baselineOrder.map(candidateId=>({candidateId,decision:approved.includes(candidateId)?'APPROVE':'HOLD',reason:claim('candidate:'+candidateId)}))});
test('required review needs one grounded approve/hold decision per qualified candidate',()=>{
 const i=input(candidates(),{...policy,mode:'REVIEW'});validateScannerAiOutput(approvalOutput(i),i,2,'REVIEW');
 for(const altered of [output(i),{...approvalOutput(i),approvals:approvalOutput(i).approvals.slice(1)},{...approvalOutput(i),approvals:approvalOutput(i).approvals.map(a=>({...a,reason:claim('coverage')}))}])assert.throws(()=>validateScannerAiOutput(altered,i,2,'REVIEW'),/SCANNER_AI_(?:APPROVAL|OUTPUT_SCHEMA)/);
});
test('required REVIEW admits only explicit approvals and reuses a still-current paid receipt',async()=>{
 const {db,state}=mockDb('REVIEW');let calls=0;
 const generate:any=async(_db:any,r:any)=>{calls++;assert.ok(r.schema.schema.properties.approvals);return aiResult(r.requestKey,approvalOutput(r.input));};
 const first=await reviewScannerCandidates(db,candidates(),{...options,requireReview:true,generate});assert.deepEqual(first.approvedIds,['first']);assert.equal(first.receipt.status,'REVIEW_SELECTED');
 assert.deepEqual([...state.reviews.values()][0].selected_winners,['first']);
 const same=await reviewScannerCandidates(db,candidates(),{...options,requireReview:true,generate});assert.deepEqual(same.approvedIds,['first']);assert.equal(same.receipt.cacheHit,true);assert.equal(calls,1);
 const stale=await reviewScannerCandidates(db,candidates(),{...options,requireReview:true,generate,now:()=>now+91000});assert.deepEqual(stale.approvedIds,[]);assert.equal(calls,1);
});
test('required hybrid review fails closed for OFF, optional modes, budget loss and an unpersisted response',async()=>{
 for(const mode of ['OFF','SHADOW','RERANK'] as const){const {db,state}=mockDb(mode);const r=await reviewScannerCandidates(db,candidates(),{...options,requireReview:true,generate:async()=>{throw Error('unexpected paid request');}});assert.deepEqual(r.approvedIds,[]);assert.equal(state.claims,0);}
 for(const failure of ['budget','persist','pause','malformed'] as const){const {db,state}=mockDb('REVIEW');state.finishFailure=failure==='persist';state.policyChanged=failure==='pause';
  const r=await reviewScannerCandidates(db,candidates(),{...options,requireReview:true,generate:async(_db,r)=>{if(failure==='budget')throw Error('AI_COST_CAP_EXHAUSTED');return aiResult(r.requestKey,failure==='malformed'?output(r.input as ScannerReviewInput):approvalOutput(r.input as ScannerReviewInput));}});
  assert.deepEqual(r.approvedIds,[],failure);assert.equal(r.receipt.applied,false,failure);
 }
});
test('coordinator requires approved immutable candidates and respects newly discovered AI symbol occupancy',async()=>{
 const cs=[candidate('first'),candidate('other',79,'ETHUSDT')];const committed:string[]=[];let discoveryCompleted=false;
 const lane=async(a:any)=>{cs.forEach(c=>a.collect(c));a.defer(async(gate:(c:VipCandidate)=>boolean)=>{cs.filter(gate).forEach(c=>committed.push(c.id));return {occupied:[],errors:[]};});return {occupied:[],errors:[]};};
 await coordinateVipBatches(lane,async()=>({}),{catalog,requireReview:true,review:async()=>({order:['first','other'],approvedIds:['first','other'],receipt:{status:'REVIEW_SELECTED'}}),discover:async()=>{discoveryCompleted=true;return {status:'COMPLETE'};},occupied:async()=>{assert.equal(discoveryCompleted,true);return new Set(['crypto:BTCUSDT']);}});
 assert.deepEqual(committed,['other']);
 committed.length=0;await coordinateVipBatches(lane,async()=>({}),{catalog,requireReview:true,review:async()=>{throw Error('offline');}});assert.deepEqual(committed,[]);
});

test('review receives the canonical audience brief and immutable actual holding and management',()=>{
 const c=candidate('fit'),i=input([c]);
 assert.deepEqual(i.consumerProfiles.map(p=>p.id),['SIGNAL_CRYPTO']);
 assert.equal(i.consumerProfiles[0].maximumHoldingSeconds.SCALP,3600);
 assert.equal(i.evidence[0].facts.maximumHoldingSeconds,2700);
 assert.equal(i.candidates[0].context!.consumerProfile!.management,c.context!.management);
 const changed=structuredClone(c);changed.context!.management='A different native exit';
 assert.throws(()=>input([changed]),/PROFILE_UNSUITABLE/);
 changed.context!.management=c.context!.management;changed.context!.consumerProfile!.revision=2 as 1;
 assert.throws(()=>input([changed]),/PROFILE_UNSUITABLE/);
});

test('unsupported swing, unbounded and excessive holds stop before a model request or durable claim',async()=>{
 const unbounded=bindProfile(candidate('unbounded'),null),tooLong=bindProfile(candidate('too-long'),3601),swing=candidate('swing');
 swing.context!.strategyId='crypto.daily-ema-trend';swing.context!.frame='1d';bindProfile(swing,null);
 for(const c of [unbounded,tooLong,swing]){
  const {db,state}=mockDb('REVIEW');let calls=0;
  const r=await reviewScannerCandidates(db,[c],{...options,requireReview:true,generate:async()=>{calls++;throw Error('must not run');}});
  assert.deepEqual(r.approvedIds,[]);assert.equal(r.receipt.status,'NO_SUITABLE_CANDIDATES');
  assert.equal(state.reads,0);assert.equal(state.claims,0);assert.equal(calls,0);
  assert.ok(signalProfileReasons(c,catalog).length);
 }
});

test('a mixed batch sends only suitable setups and does not turn an unfit opponent into a permission',async()=>{
 const {db}=mockDb('REVIEW');let calls=0;
 const long=candidate('long'),short=bindProfile(candidate('short'),null),other=candidate('other',75,'ETHUSDT');
 short.direction='SHORT';short.context!.stop=110;short.context!.target=100;
 const r=await reviewScannerCandidates(db,[long,short,other],{...options,requireReview:true,generate:async(_db,request)=>{
  calls++;const i=request.input as ScannerReviewInput;assert.deepEqual(i.candidates.map(c=>c.id),['other']);
  return aiResult(request.requestKey,approvalOutput(i,['other']));
 }});
 assert.equal(calls,1);assert.deepEqual(r.approvedIds,['other']);
 const empty=mockDb('REVIEW');
 const held=await reviewScannerCandidates(empty.db,[long,short],{...options,requireReview:true,generate:async()=>{throw Error('must not run');}});
 assert.deepEqual(held.approvedIds,[]);assert.deepEqual(held.receipt.conflictIds,['long','short']);assert.equal(empty.state.reads,0);
});

test('optional review fallback and even returned approvals cannot bypass standard compatibility or an opposing hold',async()=>{
 const fit=candidate('fit',85,'ETHUSDT'),unfit=bindProfile(candidate('unfit'),null),opponent=candidate('opponent',70);
 opponent.direction='SHORT';opponent.context!.stop=110;opponent.context!.target=100;
 const cs=[fit,unfit,opponent];
 for(const review of [async()=>{throw Error('offline');},async()=>({approvedIds:cs.map(c=>c.id),receipt:{status:'REVIEW_SELECTED'}})]){
  const committed:string[]=[];
  const result=await coordinateVipBatches(async a=>{
   cs.forEach(c=>a.collect(c));a.defer(async gate=>{cs.filter(gate).forEach(c=>committed.push(c.id));return {occupied:[],errors:[]};});return {occupied:[],errors:[]};
  },async()=>({}),{catalog,review});
  // A forged approval containing conflict IDs invalidates the entire selection;
  // a failed optional review still admits only the unrelated compatible setup.
  assert.ok(committed.every(id=>id==='fit'));assert.ok(result.selected<=1);
 }
});

test('required review can hold every compatible setup without a replacement request',async()=>{
 const {db,state}=mockDb('REVIEW');let calls=0;
 const r=await reviewScannerCandidates(db,candidates(),{...options,requireReview:true,generate:async(_db,request)=>{
  calls++;return aiResult(request.requestKey,approvalOutput(request.input as ScannerReviewInput,[]));
 }});
 assert.deepEqual(r.approvedIds,[]);assert.equal(r.receipt.status,'REVIEW_SELECTED');assert.equal(calls,1);assert.equal(state.claims,1);
 assert.deepEqual([...state.reviews.values()][0].selected_winners,[]);
});
test('hybrid review uses saved audience terms and holds disabled tracks before any paid request',async()=>{
 const edited=applyAiConsumerProfileChanges(catalog,'SIGNAL_CRYPTO',{maximumHoldingSeconds:{SCALP:1800,INTRADAY:14400},preferredManagement:'FULL_TARGET'},2);
 const {db,state}=mockDb('REVIEW');state.catalog=edited;let calls=0;
 const tooLong=candidate('longer-native',80,'BTCUSDT','native',edited);
 const held=await reviewScannerCandidates(db,[tooLong],{...options,requireReview:true,generate:async()=>{calls++;throw Error('must not run');}});
 assert.equal(held.receipt.status,'NO_SUITABLE_CANDIDATES');assert.equal(calls,0);assert.equal(state.claims,0);
 const fits=candidate('fits',80,'BTCUSDT','native',edited);fits.context!.consumerProfile!.maximumHoldingSeconds=1800;
 const original=structuredClone(fits.context);
 const result=await reviewScannerCandidates(db,[fits],{...options,requireReview:true,generate:async(_db,r)=>{
  calls++;const input=r.input as ScannerReviewInput;
  assert.equal(input.consumerProfiles[0].revision,2);assert.equal(input.consumerProfiles[0].preferredManagement,'FULL_TARGET');
  assert.equal(input.consumerProfiles[0].maximumHoldingSeconds.SCALP,1800);
  return aiResult(r.requestKey,approvalOutput(input,['fits']));
 }});
 assert.deepEqual(result.approvedIds,['fits']);assert.equal(calls,1);assert.deepEqual(fits.context,original);
 const disabled=applyAiConsumerProfileChanges(edited,'SIGNAL_CRYPTO',{maximumHoldingSeconds:{SCALP:null,INTRADAY:14400}},3);
 state.catalog=disabled;const disabledCandidate=candidate('disabled',80,'BTCUSDT','native',disabled);
 const noTrade=await reviewScannerCandidates(db,[disabledCandidate],{...options,requireReview:true,generate:async()=>{throw Error('must not run');}});
 assert.equal(noTrade.receipt.status,'NO_SUITABLE_CANDIDATES');assert.equal(state.claims,1);
});
test('a saved profile change during a model request or cache read cannot approve the old candidate',async()=>{
 const updated=applyAiConsumerProfileChanges(catalog,'SIGNAL_CRYPTO',{preferredManagement:'FULL_TARGET'},2);
 const running=mockDb('REVIEW');let calls=0;
 const result=await reviewScannerCandidates(running.db,candidates(),{...options,requireReview:true,generate:async(_db,r)=>{
  calls++;running.state.catalog=updated;return aiResult(r.requestKey,approvalOutput(r.input as ScannerReviewInput));
 }});
 assert.deepEqual(result.approvedIds,[]);assert.equal(result.receipt.reason,'SCANNER_AI_PROFILE_CHANGED');assert.equal(calls,1);
 assert.equal([...running.state.reviews.values()][0].safe_reason,'SCANNER_AI_PROFILE_CHANGED');
 const cached=mockDb('REVIEW');
 let cachedCalls=0;
 const model:any=async(_db:any,r:any)=>{cachedCalls++;return aiResult(r.requestKey,approvalOutput(r.input as ScannerReviewInput));};
 await reviewScannerCandidates(cached.db,candidates(),{...options,requireReview:true,generate:model});
 cached.state.catalog=updated;
 const stale=await reviewScannerCandidates(cached.db,candidates(),{...options,catalog,requireReview:true,generate:model});
 assert.deepEqual(stale.approvedIds,[]);assert.equal(stale.receipt.reason,'SCANNER_AI_PROFILE_CHANGED');assert.equal(cachedCalls,1);
});
test('missing catalog and a revision change before commit fail closed without changing existing candidate terms',async()=>{
 const fit=candidate('fit'),before=structuredClone(fit),updated=applyAiConsumerProfileChanges(catalog,'SIGNAL_FOREX',{preferredManagement:'FULL_TARGET'},2);
 for(const current of [null,updated]){
  const committed:string[]=[];
  const result=await coordinateVipBatches(async a=>{
   a.collect(fit);a.defer(async gate=>{if(gate(fit))committed.push(fit.id);return {occupied:[],errors:[]};});return {occupied:[],errors:[]};
  },async()=>({}),{catalog,loadCurrentCatalog:async()=>{if(!current)throw Error('catalog unavailable');return current;},review:async()=>({approvedIds:['fit'],receipt:{status:'REVIEW_SELECTED'}})});
  assert.equal(result.selected,0);assert.deepEqual(committed,[]);assert.deepEqual(fit,before);
 }
 let calls=0;
 const noCatalog=await reviewScannerCandidates({rpc:async()=>({data:null,error:{message:'missing'}})},[fit],{...options,generate:async()=>{calls++;throw Error('must not run');}});
 assert.deepEqual(noCatalog.approvedIds,[]);assert.equal(noCatalog.receipt.reason,'AI_CONSUMER_PROFILE_CATALOG_UNAVAILABLE');assert.equal(calls,0);
});

test('reviewed guidance reaches hybrid Signal Mode with a versioned receipt while frozen candidate terms stay unchanged',async()=>{
 const {db,state}=mockDb('REVIEW');
 state.guidance={revision:2,active:{id:'10000000-0000-4000-8000-000000000001',version:1,title:'Weekly owner review',
  content:'Examine breakout follow-through carefully where recent liquidity is thin. Hold when current evidence is inconclusive.',profileIds:['SIGNAL_CRYPTO'],
  periodStart:'2026-12-01T00:00:00.000Z',periodEnd:'2026-12-08T00:00:00.000Z',sourceFilename:'review.md',sha256:'a'.repeat(64),createdAt:'2026-12-09T00:00:00.000Z'}};
 const source=candidates(),before=structuredClone(source);let paidInput:ScannerReviewInput|undefined;
 const result=await reviewScannerCandidates(db,source,{...options,requireReview:true,generate:async(_db,r)=>{
  paidInput=r.input as ScannerReviewInput;assert.deepEqual(paidInput.ownerGuidance,state.guidance);
  assert.match(r.instructions,/not current market evidence/);
  return aiResult(r.requestKey,approvalOutput(paidInput));
 }});
 assert.equal(result.receipt.status,'REVIEW_SELECTED');assert.deepEqual(source,before);
 const receipt=[...state.reviews.values()][0];assert.equal(receipt.provenance.ownerGuidanceRevision,2);assert.equal(receipt.provenance.ownerGuidanceHash,'a'.repeat(64));
 assert.notEqual(await scannerReviewBatchKey(paidInput!,policy.version),await scannerReviewBatchKey({...paidInput!,ownerGuidance:{revision:3,active:null}},policy.version));
});

test('missing or changed active guidance cannot silently authorize hybrid candidates',async()=>{
 const missing=mockDb('REVIEW');missing.state.guidanceUnavailable=true;let calls=0;
 const held=await reviewScannerCandidates(missing.db,candidates(),{...options,requireReview:true,generate:async()=>{calls++;throw Error('unexpected');}});
 assert.deepEqual(held.approvedIds,[]);assert.equal(held.receipt.reason,'OWNER_GUIDANCE_SNAPSHOT_UNAVAILABLE');assert.equal(calls,0);assert.equal(missing.state.claims,0);
 const changed=mockDb('REVIEW');
 const stale=await reviewScannerCandidates(changed.db,candidates(),{...options,requireReview:true,generate:async(_db,r)=>{
  calls++;changed.state.guidance={revision:2,active:null};return aiResult(r.requestKey,approvalOutput(r.input as ScannerReviewInput));
 }});
 assert.equal(calls,1);assert.deepEqual(stale.approvedIds,[]);assert.equal(stale.receipt.reason,'SCANNER_AI_GUIDANCE_CHANGED');
 assert.equal([...changed.state.reviews.values()][0].safe_reason,'SCANNER_AI_GUIDANCE_CHANGED');
});
