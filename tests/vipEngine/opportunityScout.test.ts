import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {scannerObservation,type ScannerObservation} from '../../supabase/functions/_shared/scanner-observation.ts';
import {buildScoutInput,selectScoutObservations,scoutBatchKey,validateScoutOutput,scoutPublications,sameScoutPublicationValue,type ScoutInput,type ScoutPolicy} from '../../supabase/functions/_shared/opportunity-scout.ts';
import {scoutScannerOpportunities,boundedScoutInput} from '../../supabase/functions/_shared/opportunity-scout-runtime.ts';
import {coordinateVipBatches} from '../../supabase/functions/_shared/vip-engine/unified-arbitration.ts';
import {handleOpportunityScoutAdminAction} from '../../supabase/functions/_shared/opportunity-scout-admin.ts';
import type {AiGenerationResult} from '../../supabase/functions/_shared/ai-generation.ts';

const now=Date.parse('2026-12-13T06:00:30Z');
const policy:ScoutPolicy={id:1,version:2,mode:'SHADOW',max_symbols:8,max_snapshots:12,max_hypotheses:3,daily_review_limit:12,min_interval_seconds:1800,timeout_ms:8000,max_output_tokens:2400,symbols:[],approved_at:new Date(now-60000).toISOString(),approved_by:'owner',valid_until:new Date(now+7*86400000).toISOString()};
function observation(symbol='BTCUSDT',frame:ScannerObservation['frame']='1h',forex=false,precise=false):ScannerObservation{
 const width={'5m':300000,'15m':900000,'30m':1800000,'1h':3600000,'4h':14400000,'1d':86400000}[frame],closed=Math.floor(now/width)*width;
 const rows=Array.from({length:60},(_,i)=>{const base=precise?10000.12345678901+i*.137892349:100+i/10;return {at:closed-(59-i)*width,open:base,high:base+(precise?1.12345678913:1),low:base-(precise?1.23345678123:1),close:base+(precise?.834523489127:.8),volume:precise?982763.0912738193+i*.023987623:100+i};});
 const source={source:forex?'SIGNAL_FOREX_READER' as const:'BINANCE_SPOT_KLINES' as const,provider:forex?'OANDA':'BINANCE',identity:forex?'oanda:practice:owner-feed':'https://api.binance.com/api/v3/klines',url:forex?null:`https://api.binance.com/api/v3/klines?symbol=${symbol}&interval=${frame}`,priceBasis:forex?'OANDA practice bid · reference price':'Binance Spot completed-candle reference'};
 return scannerObservation(symbol,forex?'vip_forex_gold':'vip_crypto',frame,rows,source,[forex?'FX-TREND':'NATIVE-TREND'],now)!;
}
const makeInput=(observations=[observation()],p=policy)=>buildScoutInput(observations,p,{now,pipelineMode:'PUBLISH',qualifiedCandidateCount:0});
const claim=(id:string,text:string,field?:string)=>({text,sourceIds:[id],factRefs:field?[{sourceId:id,field}]:[]});
function output(input:ScoutInput,empty=false){
 const s=input.snapshots[0];return {classification:empty?'NO_OPPORTUNITY':'WATCHLIST',assessment:[claim(s.id,'The observed range and mean alignment warrant a conditional review rather than a conclusion.')],
  opportunities:empty?[]:[{observationId:s.id,symbol:s.symbol,bias:'BULLISH',regime:claim(s.id,'Upward mean alignment is visible within the recorded candle window.','mean20'),
   hypothesis:claim(s.id,'Range compression could resolve upward if later closes strengthen.'),confirmation:claim(s.id,'A later close through the observed range high would strengthen the hypothesis.','rangeHigh'),
   invalidation:claim(s.id,'Weakness beneath the observed range low would undermine the hypothesis.','rangeLow'),strategyIds:s.strategyIds.slice(0,1)}],
  uncertainty:[claim('coverage','Current news is unavailable and the supplied candle window does not cover the full market history.')]};
}
const generated=(key:string,value:unknown):AiGenerationResult=>({text:JSON.stringify(value),structured:value,provider:'openai',model:'fixture-deep',responseId:'resp_scout',requestId:'req_scout',requestKey:key,generationId:'generation-fixture',inputTokens:600,outputTokens:500,totalTokens:1100,reasoningTokens:100,cachedInputTokens:0,cacheWriteTokens:0,latencyMs:200,estimatedCostUsd:.01,generatedAt:new Date(now).toISOString()});

test('actual acquired observations contain 32 completed bars and correctly measured range/indicator facts',()=>{
 const s=observation();assert.equal(s.bars.length,32);assert.equal(s.closedAt,Math.floor(now/3600000)*3600000);assert.equal(s.windowStart,s.bars[0].at);
 assert.equal(s.facts.rangeHigh,Math.max(...s.bars.map(b=>b.high)));assert.equal(s.facts.rangeLow,Math.min(...s.bars.map(b=>b.low)));
 assert.equal(s.facts.meanAlignment,'UPWARD_ALIGNMENT');assert.ok(s.facts.atr14>0);assert.ok(s.facts.mean50!<s.facts.mean20);assert.equal(s.facts.gapCount,0);
 const stale={...s,bars:s.bars.map(b=>({...b,at:b.at-3600000})),closedAt:s.closedAt-3600000};assert.equal(selectScoutObservations([stale],policy,now).length,0);
 const future={...s,bars:s.bars.map((b,i)=>i===31?{...b,at:now+60000}:b)};assert.equal(selectScoutObservations([future],policy,now).length,0);
});
test('zero qualified candidates still produce bounded market-balanced discovery from only the existing universe',()=>{
 const observations=[observation(),observation('ETHUSDT'),observation('XAUUSD','15m',true),observation('EURUSD','1h',true)];
 const i=makeInput(observations,{...policy,max_symbols:2,max_snapshots:2});assert.equal(i.qualifiedCandidateCount,0);assert.equal(i.snapshots.length,2);assert.equal(new Set(i.snapshots.map(s=>s.channel)).size,2);
 assert.equal(selectScoutObservations(observations,{...policy,symbols:['XAUUSD']},now)[0].symbol,'XAUUSD');assert.equal(selectScoutObservations(observations,{...policy,symbols:['NOTSCANNED']},now).length,0);
 assert.match(String(i.evidence.at(-1)!.facts.newsScope),/unavailable/);assert.equal(i.evidence.at(-1)!.facts.omittedSnapshots,2);
});
test('incorrect venue URLs, changed source symbols and missing source clocks cannot masquerade as observations',()=>{
 const s=observation();for(const bad of [{...s,url:'https://fapi.binance.com/fapi/v1/klines?symbol=BTCUSDT&interval=1h'},{...s,sourceSymbol:'ETHUSDT'},{...s,identity:''},{...s,closedAt:NaN}])assert.equal(selectScoutObservations([bad],policy,now).length,0);
 const fx=makeInput([observation('XAUUSD','1h',true)]);assert.equal(fx.evidence[0].url,null);assert.match(String(fx.evidence[0].facts.priceBasis),/OANDA practice bid/);
});
test('byte ceiling reduces real snapshot coverage deterministically and discloses omissions',()=>{
 const rows=Array.from({length:12},(_,i)=>[observation('COIN'+i+'USDT','5m',false,true),observation('COIN'+i+'USDT','15m',false,true)]).flat();
 const p={...policy,max_symbols:12,max_snapshots:24};const i=boundedScoutInput(rows,p,{now,pipelineMode:'PUBLISH',qualifiedCandidateCount:0});
 assert.ok(i.snapshots.length<24);assert.ok(i.snapshots.length>0);assert.ok(i.snapshots.every(s=>s.bars.length===32));assert.equal(i.evidence.at(-1)!.facts.omittedSnapshots,24-i.snapshots.length);
 assert.deepEqual(i.snapshots.map(s=>s.id),boundedScoutInput([...rows].reverse(),p,{now,pipelineMode:'PUBLISH',qualifiedCandidateCount:0}).snapshots.map(s=>s.id));
});
test('identical material data shares its key despite polling timestamps and zero-to-qualified counts',async()=>{
 const raw=[observation(),observation('XAUUSD','1h',true)],a=makeInput(raw),b=buildScoutInput([...raw].reverse(),policy,{now:now+1000,pipelineMode:'PUBLISH',qualifiedCandidateCount:3});
 const k=await scoutBatchKey(a,2,{ADMIN:1});assert.equal(k,await scoutBatchKey(b,2,{ADMIN:1}));assert.notEqual(k,await scoutBatchKey(a,3,{ADMIN:1}));
 const changed=structuredClone(a);changed.snapshots[0].facts.mean20+=.01;assert.notEqual(k,await scoutBatchKey(changed,2,{ADMIN:1}));
});
test('watchlist schema requires observed structure, distinct future conditions and actual existing strategy IDs',()=>{
 const i=makeInput(),o=output(i);validateScoutOutput(o,i,3);validateScoutOutput(output(i,true),i,3);
 for(const modify of [(v:any)=>v.opportunities[0].symbol='UNSCANNED',(v:any)=>v.opportunities[0].strategyIds=['invented-rule'],(v:any)=>v.opportunities[0].confirmation=v.opportunities[0].invalidation,(v:any)=>v.opportunities.push(v.opportunities[0])]){const bad=structuredClone(o);modify(bad);assert.throws(()=>validateScoutOutput(bad,i,3),/OPPORTUNITY_SCOUT_/);}
 const bad=structuredClone(o);bad.classification='NO_OPPORTUNITY';assert.throws(()=>validateScoutOutput(bad,i,3),/OUTPUT_INVALID/);
});
test('unsupported levels, probabilities, orders and fabricated evidence never become watchlist prose',()=>{
 const i=makeInput();for(const text of ['Buy the breakout immediately.','The expected win probability is high.','The structure is 95% reliable.','Set the stop loss at the new level.']){const o=output(i);o.opportunities[0].hypothesis.text=text;assert.throws(()=>validateScoutOutput(o,i,3),/CLAIM_INVALID|UNMEASURED_NUMBER/);}
 const bad=output(i);bad.opportunities[0].confirmation.factRefs=[{sourceId:i.snapshots[0].id,field:'inventedTarget'}];assert.throws(()=>validateScoutOutput(bad,i,3),/FACT_INVALID/);
 const ungrounded=output(i);ungrounded.opportunities[0].hypothesis.sourceIds=['coverage'];assert.throws(()=>validateScoutOutput(ungrounded,i,3),/HYPOTHESIS_UNGROUNDED/);
});
test('subscriber adapter labels watchlists, preserves measured facts and isolates paid market destinations',()=>{
 const i=makeInput([observation('XAUUSD','1h',true)]),o=validateScoutOutput(output(i),i,3),p=scoutPublications('review','a'.repeat(64),i,o,now)[0];
 assert.equal(p.source_type,'OPPORTUNITY_SCOUT');assert.equal(p.content_type,'WATCHLIST_UPDATE');assert.deepEqual(p.market_scope,['forex']);assert.match(p.title,/NOT A CONFIRMED SIGNAL/);assert.match(p.sections.map(s=>s.body).join('\n'),/separate confirmation|separate strategy/);assert.match(p.sections.map(s=>s.body).join('\n'),/OANDA practice bid/);
 assert.equal(p.source_ids[0],'review');assert.equal(p.expires_at,i.expiresAt);assert.equal(sameScoutPublicationValue(p,Object.fromEntries(Object.entries(p).reverse())),true);
});

function fixture(mode:ScoutPolicy['mode']='SHADOW'){
 const state={policy:{...policy,mode},rows:new Map<string,any>(),generated:0,readTables:[] as string[],enqueued:[] as any[],mutated:false,sourceAllowed:true,policyChanged:false,persistFailed:false,windowCalls:[] as any[],windowBlocked:new Set<string>(),windowError:false,windowMalformed:false};
 const db={from(name:string){state.readTables.push(name);const q:any={select:()=>q,eq:()=>q,in:()=>q,gte:()=>q,order:()=>q,limit:async()=>({data:[],error:null}),maybeSingle:async()=>({data:state.policy,error:null})};return q;},async rpc(name:string,args:any){
  if(name==='check_opportunity_scout_publication_window'){
   state.windowCalls.push(args);if(state.windowError)return {data:null,error:{message:'unavailable'}};
   return {data:{advisory:true,reserved:false,observed_at:new Date(now).toISOString(),expires_at:args.p_expires_at,channels:args.p_destinations.map((destination:string)=>({destination,allowed:!state.windowBlocked.has(destination),reason:state.windowBlocked.has(destination)?'EDITORIAL_EXPIRES_BEFORE_SLOT':null,available_at:new Date(now+68000).toISOString(),remaining:state.windowMalformed?0:6,program_version:3}))},error:null};
  }
  if(name==='begin_opportunity_scout'){const old=state.rows.get(args.p_batch_key);if(old)return {data:{state:'CACHED',review:structuredClone(old)},error:null};const i=args.p_input,row={id:'review-fixture',claim_token:'claim',batch_key:args.p_batch_key,scope:i.scope,pipeline_mode:i.pipelineMode,policy_version:state.policy.version,mode:state.policy.mode,status:'PENDING',expires_at:i.expiresAt,input_snapshot:structuredClone(i),source_symbols:[...new Set(i.snapshots.map((s:any)=>s.symbol))],snapshot_count:i.snapshots.length,qualified_candidate_count:i.qualifiedCandidateCount,publications:[]};state.rows.set(args.p_batch_key,row);return {data:{state:'CLAIMED',review:structuredClone(row)},error:null};}
  if(name==='finish_opportunity_scout'){if(state.persistFailed)return {data:null,error:{message:'offline'}};const row=[...state.rows.values()].find(r=>r.id===args.p_review_id);if(row.status!=='PENDING')return {data:structuredClone(row),error:null};const reason=args.p_safe_reason??(state.policyChanged?'OPPORTUNITY_SCOUT_POLICY_CHANGED':null),status=reason?'HELD':args.p_output.classification==='NO_OPPORTUNITY'?'NO_OPPORTUNITY':state.policy.mode==='WATCHLIST'&&row.pipeline_mode==='PUBLISH'?'WATCHLIST':'SHADOW';Object.assign(row,{status,safe_reason:reason,output:args.p_output,publications:status==='WATCHLIST'?args.p_publications:[],generation_id:args.p_generation_id,provenance:args.p_provenance});const copy=JSON.parse(JSON.stringify(row));if(state.mutated&&copy.publications[0])copy.publications[0].title='Altered';return {data:copy,error:null};}
  if(name==='opportunity_scout_publication_allowed')return {data:{allowed:state.sourceAllowed},error:null};
  if(name==='enqueue_canonical_lifecycle_event'){state.enqueued.push(args);return {data:'canonical-event',error:null};}throw Error('unexpected rpc '+name);
 }};
 const generate:any=async(_db:any,r:any)=>{state.generated++;assert.equal(r.operation,'opportunity_scout');assert.equal(r.input.snapshots[0].bars.length,32);return generated(r.requestKey,output(r.input));};
 return {db,state,generate};
}
const options={scope:'VIP_OPPORTUNITY_DISCOVERY',pipelineMode:'PUBLISH',scannerRunId:'run-fixture',now:()=>now};
const allowed:any=async()=>({allowed:true,version:1});
test('OFF and unavailable/disabled content controls make no paid or context query',async()=>{
 const {db,state,generate}=fixture('OFF');const r=await scoutScannerOpportunities(db,[observation()],[],{...options,generate,checkPolicy:allowed});assert.equal(r.status,'OFF');assert.equal(state.generated,0);assert.deepEqual(state.readTables,['opportunity_scout_policy']);
 state.policy.mode='SHADOW';for(const check of [async()=>({allowed:false,reason:'TELEGRAM_CONTENT_PAUSED'}),async()=>{throw Error('TELEGRAM_CONTENT_POLICY_UNAVAILABLE');}]){const result=await scoutScannerOpportunities(db,[observation()],[],{...options,generate,checkPolicy:check});assert.equal(result.status,'HELD');}
 assert.equal(state.generated,0);assert.ok(!state.readTables.includes('intelligence_events'));
 assert.equal((await scoutScannerOpportunities(db,[observation()],[],{...options,scope:'EXECUTION',generate,checkPolicy:allowed})).reason,'OPPORTUNITY_SCOUT_SCOPE_DENIED');
});
test('SHADOW genuinely scouts unqualified candles, reuses identical data and never queues a subscriber post',async()=>{
 const {db,state,generate}=fixture();const seen:string[]=[];const check:any=async(_db:any,x:any)=>{seen.push(x.audience);return {allowed:true,version:1};};
 const a=await scoutScannerOpportunities(db,[observation()],[],{...options,generate,checkPolicy:check});assert.equal(a.status,'SHADOW');assert.equal(a.qualifiedCandidates,0);assert.equal(state.generated,1);assert.deepEqual(seen,['ADMIN']);assert.equal(state.enqueued.length,0);
 const b=await scoutScannerOpportunities(db,[observation()],[],{...options,generate,checkPolicy:check,now:()=>now+1000});assert.equal(b.cacheHit,true);assert.equal(state.generated,1);
});
test('an expired unchanged batch is held without another paid request, including after the request interval',async()=>{
 const {db,state,generate}=fixture();await scoutScannerOpportunities(db,[observation()],[],{...options,generate,checkPolicy:allowed});
 for(const delta of [16*60000,31*60000]){const r=await scoutScannerOpportunities(db,[observation()],[],{...options,generate,checkPolicy:allowed,now:()=>now+delta});assert.equal(r.status,'HELD');assert.equal(r.cacheHit,true);}
 assert.equal(state.generated,1);assert.equal(state.enqueued.length,0);
});
test('WATCHLIST excludes paused market inputs and queues only exact validated source through the canonical path',async()=>{
 const {db,state,generate}=fixture('WATCHLIST');const check:any=async(_db:any,x:any)=>({allowed:x.audience==='VIP_FOREX_GOLD',version:1});
 const result=await scoutScannerOpportunities(db,[observation(),observation('XAUUSD','1h',true)],[],{...options,generate,checkPolicy:check});assert.equal(result.status,'WATCHLIST');assert.equal(state.generated,1);assert.equal(state.enqueued.length,1);
 assert.deepEqual(state.enqueued[0].p_destinations,['vip_forex_gold']);assert.equal(state.enqueued[0].p_event_type,'EDITORIAL');assert.equal(state.enqueued[0].p_signal_id,null);assert.equal(state.enqueued[0].p_payload.editorial.source_type,'OPPORTUNITY_SCOUT');
 assert.deepEqual([...state.rows.values()][0].source_symbols,['XAUUSD']);
});
test('policy change, persistence failure, altered publication or final source denial cannot publish',async()=>{
 for(const failure of ['policy','persist','mutation','source','paid']){
  const {db,state,generate}=fixture('WATCHLIST');state.policyChanged=failure==='policy';state.persistFailed=failure==='persist';state.mutated=failure==='mutation';state.sourceAllowed=failure!=='source';
  const g:any=failure==='paid'?async()=>{throw Error('AI_COST_CAP_EXHAUSTED');}:generate;
  const result=await scoutScannerOpportunities(db,[observation()],[],{...options,generate:g,checkPolicy:allowed});assert.equal(state.enqueued.length,0,failure);assert.ok(result.status==='HELD'||(result.deliveries as any[])?.every(d=>d.state==='HELD'),failure);
 }
});
test('a late channel pause and a shadow scanner pipeline suppress watchlist publication even under WATCHLIST policy',async()=>{
 const a=fixture('WATCHLIST');let checks=0;const check:any=async()=>({allowed:++checks===1,version:1});
 const held=await scoutScannerOpportunities(a.db,[observation()],[],{...options,generate:a.generate,checkPolicy:check});assert.equal(a.state.generated,1);assert.equal(a.state.enqueued.length,0);assert.equal((held.deliveries as any[])[0].state,'HELD');
 const b=fixture('WATCHLIST'),audiences:string[]=[];const permit:any=async(_db:any,x:any)=>{audiences.push(x.audience);return {allowed:true,version:1};};
 const r=await scoutScannerOpportunities(b.db,[observation()],[],{...options,pipelineMode:'SHADOW',generate:b.generate,checkPolicy:permit});assert.equal(r.status,'SHADOW');assert.deepEqual(audiences,['ADMIN']);assert.equal(b.state.enqueued.length,0);
});
test('the real coordinator passes unqualified observations after both deterministic commits, with no candidate mutation',async()=>{
 const trace:string[]=[],s=observation();const result=await coordinateVipBatches(async a=>{a.observe!(s);a.defer(async()=>{trace.push('native');return {occupied:[],errors:[]};});return {occupied:[],errors:[]};},async(_,a)=>{a.defer(async()=>{trace.push('legacy');return {};});return {};},{scout:async(observed,qualified)=>{trace.push('scout');assert.equal(observed.length,1);assert.equal(observed[0].bars.length,32);assert.equal(qualified.length,0);return {status:'SHADOW',createsSignals:false};}});
 assert.deepEqual(trace,['native','legacy','scout']);assert.equal(result.selected,0);assert.equal(result.scout!.status,'SHADOW');
});
test('admin CAS handler only saves bounded policy; real scan observations use fetched data without another market call',async()=>{
 let call:any;await handleOpportunityScoutAdminAction({rpc:async(n:string,a:any)=>{call={n,a};return {data:policy,error:null};}},'owner',{...policy,action:'SAVE_OPPORTUNITY_SCOUT_POLICY',expected_version:2,mode:'OFF'});assert.equal(call.n,'save_opportunity_scout_policy');assert.equal(call.a.p_actor,'owner');assert.equal(call.a.p_valid_until,null);
 await assert.rejects(handleOpportunityScoutAdminAction({},'owner',{...policy,action:'SAVE_OPPORTUNITY_SCOUT_POLICY',expected_version:2,symbols:['bad symbol']}),/POLICY_INVALID/);
 const source=readFileSync('supabase/functions/_shared/opportunity-scout-runtime.ts','utf8');assert.doesNotMatch(source,/fetch\(|from\(['"]signals['"]\)|sendMessage|sendPhoto|web_search/);
 assert.match(readFileSync('supabase/functions/_shared/vip-engine/native-runtime.ts','utf8'),/for\(const s of series\)/);
 assert.match(readFileSync('supabase/functions/market-scanner/index.ts','utf8'),/scout:aiConfiguration\?\.program\.mode==='OFF'\?\(observations,candidates\)=>scoutScannerOpportunities/);
});

test('public Scout checks actual expiry before a claim; all blocked rooms and unavailable preflight spend nothing',async()=>{
 for(const failure of ['blocked','rpc','malformed']){const {db,state,generate}=fixture('WATCHLIST');if(failure==='blocked')state.windowBlocked.add('vip_crypto');state.windowError=failure==='rpc';state.windowMalformed=failure==='malformed';
  const r=await scoutScannerOpportunities(db,[observation()],[],{...options,generate,checkPolicy:allowed});assert.equal(r.status,'HELD');assert.equal(state.generated,0);assert.equal(state.rows.size,0);assert.equal(state.enqueued.length,0);
  assert.equal(state.windowCalls[0].p_expires_at,makeInput().expiresAt);assert.equal(state.windowCalls[0].p_generation_timeout_ms,8000);
 }
});
test('blocked public markets are excluded before generation and five-minute source expiry is never extended',async()=>{
 const {db,state,generate}=fixture('WATCHLIST');state.windowBlocked.add('vip_crypto');const short=observation('XAUUSD','5m',true);
 const r=await scoutScannerOpportunities(db,[observation(),short],[],{...options,generate,checkPolicy:allowed});assert.equal(r.status,'WATCHLIST');assert.equal(state.generated,1);
 const row=[...state.rows.values()][0];assert.deepEqual(row.source_symbols,['XAUUSD']);assert.equal(Date.parse(row.expires_at),short.closedAt+7*60000);
 assert.equal(row.input_snapshot.snapshots[0].frame,'5m');assert.deepEqual(state.enqueued[0].p_destinations,['vip_forex_gold']);
 assert.equal(state.windowCalls.at(-1).p_expires_at,row.expires_at);
});
test('private SHADOW research ignores public slot availability even when WATCHLIST policy uses a shadow pipeline',async()=>{
 for(const mode of ['SHADOW','WATCHLIST'] as const){const {db,state,generate}=fixture(mode);state.windowError=true;state.windowBlocked.add('vip_crypto');
  const r=await scoutScannerOpportunities(db,[observation('BTCUSDT','5m')],[],{...options,pipelineMode:'SHADOW',generate,checkPolicy:allowed});
  assert.equal(r.status,'SHADOW');assert.equal(state.generated,1);assert.equal(state.windowCalls.length,0);assert.equal(state.enqueued.length,0);
 }
});
