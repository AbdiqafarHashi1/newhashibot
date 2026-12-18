import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  admittedSourceUrl, intelligenceRequestKey, requireGroundedAnalysis, validateGroundedContent,
} from '../../supabase/functions/_shared/grounded-intelligence.ts';
import { cachedIntelligence, groundIntelligence, intelligenceEvidence } from '../../supabase/functions/_shared/grounded-intelligence-runtime.ts';
import { intelligencePublication } from '../../supabase/functions/_shared/intelligence-publication.ts';
import { generateForexIntelligence, snapshotFromCandles, storeIntelligenceEvent } from '../../supabase/functions/_shared/intelligence-engine.ts';
import { fixtureGroundedContent, fixtureGroundedOutput, fixtureIntelligenceGenerator, fixtureIntelligenceSources } from '../fixtures/groundedIntelligence.ts';

const now = Date.parse('2026-12-14T08:00:00Z');

test('real structured provider output is source-bound, quantitatively rendered and market-scoped', async () => {
  const calls:any[]=[];
  const result = await groundIntelligence({},fixtureIntelligenceSources({now}),{now,generate:async(db,request)=>{
    calls.push(request); return fixtureIntelligenceGenerator(db,request);
  }});
  assert.equal(calls.length,1); assert.equal(calls[0].modelTier,'deep');
  assert.match(calls[0].instructions,/untrusted data/); assert.match(calls[0].instructions,/headline only/i);
  assert.ok(calls[0].schema.schema.additionalProperties===false);
  assert.equal(result.status,'generated');
  const analysis=requireGroundedAnalysis(result.metadata.analysis,now);
  assert.equal(analysis.provider,'openai'); assert.equal(analysis.responseId,'fixture-response');
  assert.equal(analysis.totalTokens,360); assert.equal(analysis.validation,'PASSED');
  assert.match(result.summary,/last close: 101/); assert.doesNotMatch(result.summary,/confidence|win rate|\$100|VIP invitation/i);
  const vip=intelligencePublication(result,'vip',now),free=intelligencePublication(result,'free',now);
  assert.deepEqual(vip.market_scope,['crypto']); assert.equal(free.content_id,vip.content_id);
  assert.match(JSON.stringify(vip.sections),/https:\/\/fapi\.binance\.com/);
  assert.ok(vip.source_ids.includes('source-record'));
  assert.throws(()=>intelligencePublication({...result,summary:result.summary+' Guaranteed profits.'},'vip',now),/SOURCE_BINDING/);
  assert.throws(()=>intelligencePublication({...result,market:'forex'},'vip',now),/SOURCE_BINDING/);
});

test('unconfigured/rejected provider or insufficient evidence holds analysis without a fake AI fallback',async()=>{
  for(const reason of ['AI_PROVIDER_UNCONFIGURED','AI_BUDGET_EXHAUSTED']) {
    const result=await groundIntelligence({},fixtureIntelligenceSources({now}),{now,generate:async()=>{throw Error(reason);}});
    assert.equal(result.status,'partial');assert.equal(result.summary,'');
    assert.equal((result.metadata.analysis as any).holdReason,reason);
    assert.throws(()=>intelligencePublication(result,'vip',now));
  }
  let called=false;
  const source=fixtureIntelligenceSources({now});source.metadata.source_evidence_ready=false;
  const held=await groundIntelligence({},source,{now,generate:async()=>{called=true;throw Error('should not dispatch');}});
  assert.equal(called,false);assert.equal(held.status,'partial');
});

test('raw expired, non-admitted or test tracked plans cannot bypass the subscriber analysis contract',async()=>{
  const output=await fixtureGroundedOutput({now,market:'forex',kind:'watchlist_pattern_update'});
  const tracked=[
    {id:'expired-watch-sentinel',symbol:'EURUSD',status:'WAITING',expiresAt:new Date(now-86400000).toISOString(),strategy:'old-test-strategy',reason:'EXPIRED_PLAN_PRIVATE_LEVEL entry 90000 stop 80000',free:true},
    {id:'unadmitted-plan-sentinel',symbol:'XAUUSD',status:'ACTIVE',strategy:'REJECTED_RESEARCH',publicationMode:'SHADOW',reason:'UNADMITTED_PLAN_PRIVATE_LEVEL target 100000',free:false},
  ];
  output.metadata.tracked_setups=tracked;
  for(const audience of ['free','vip'] as const){
    const publication=intelligencePublication(output,audience,now);
    assert.match(JSON.stringify(publication.sections),/Interpretation/);
    assert.doesNotMatch(JSON.stringify(publication),/tracked setups|sentinel|PRIVATE_LEVEL|old-test-strategy|REJECTED_RESEARCH/i);
    assert.ok(publication.source_ids.includes('source-record'));
  }
  assert.deepEqual(output.metadata.tracked_setups,tracked,'Admin observations are retained without promoting them to subscriber plans');
});

test('invented numbers, sources, full-article claims, guarantees and execution commands are rejected',()=>{
  const evidence=intelligenceEvidence(fixtureIntelligenceSources({now}),now);
  const valid=fixtureGroundedContent(evidence);
  for(const text of ['BTCUSDT should reach 99999 next session.','There is a ninety percent probability of profit.',
    'Buy now and place your stop below the range.','I read the full article and independently verified this claim.',
    'This opportunity guarantees a profitable outcome.','Follow https://invented.invalid for the actual source.']){
    const invalid=structuredClone(valid);invalid.interpretation[0].text=text;
    assert.throws(()=>validateGroundedContent(invalid,evidence,now));
  }
  const source=structuredClone(valid);source.baseScenario.sourceIds=['invented-source'];
  assert.throws(()=>validateGroundedContent(source,evidence,now),/UNSUPPORTED_CLAIM/);
  const numeric=structuredClone(valid);numeric.observations[0].factRefs=[{sourceId:evidence[0].id,field:'inventedTarget'}];
  assert.throws(()=>validateGroundedContent(numeric,evidence,now),/FACT_REFERENCE/);
});

test('paid usage provenance survives rejected content and unknown errors expose no raw secret',async()=>{
  const result=await groundIntelligence({},fixtureIntelligenceSources({now}),{now,generate:async(db,request)=>{
    const response=await fixtureIntelligenceGenerator(db,request);(response.structured as any).interpretation[0].text='The next price is 12345.';return response;
  }});
  assert.equal(result.status,'partial');assert.equal((result.metadata.analysis as any).validation,'REJECTED');
  assert.equal((result.metadata.analysis as any).totalTokens,360);assert.equal((result.metadata.analysis as any).responseId,'fixture-response');
  const failed=await groundIntelligence({},fixtureIntelligenceSources({now}),{now,generate:async()=>{throw Error('Bearer sk-secret https://private.invalid/token');}});
  assert.equal((failed.metadata.analysis as any).holdReason,'INTELLIGENCE_MODEL_OUTPUT_REJECTED');
  assert.doesNotMatch(JSON.stringify(failed),/sk-secret|private.invalid/);
});

test('source links, news age, complete candles and content expiry fail closed',async()=>{
  for(const url of ['http://example.com/news','https://user:password@example.com/news','https://example.com/news?api_key=secret','https://127.0.0.1/news'])assert.equal(admittedSourceUrl(url),null);
  assert.equal(admittedSourceUrl('https://example.com/story?utm_source=feed'),'https://example.com/story');
  const source=fixtureIntelligenceSources({now,kind:'news_digest'});
  source.metadata.feed_health=[];
  assert.throws(()=>intelligenceEvidence(source,now),/NEWS_REQUIRED/);
  source.metadata.feed_health=[{feed_type:'news',status:'available',value:{headlines:[{title:'Reported policy announcement',source:'Primary publisher',url:'https://example.com/news',published_at:new Date(now-86400001).toISOString()}]}}];
  assert.throws(()=>intelligenceEvidence(source,now),/NEWS_REQUIRED/);
  (source.metadata.feed_health as any)[0].value.headlines[0].published_at=new Date(now-60000).toISOString();
  const evidence=intelligenceEvidence(source,now);assert.equal(evidence.find(e=>e.kind==='NEWS_HEADLINE')?.facts.contentScope,'HEADLINE_ONLY');
  const result=await fixtureGroundedOutput({now});
  assert.throws(()=>intelligencePublication(result,'vip',now+30*60000),/PROVENANCE/);
  const bars=[0,1].map(i=>({symbol:'BTCUSDT',timeframe:'1h',open_time:new Date(now-(2-i)*3600000).toISOString(),open:100,high:102,low:99,close:101,source:'BINANCE_FUTURES_KLINES'}));
  assert.equal(snapshotFromCandles('BTCUSDT',bars,now).last,101);
  assert.equal(snapshotFromCandles('BTCUSDT',[bars[0],{...bars[1],source:'OTHER_FEED'}],now).dataSource,'unavailable');
  assert.equal(snapshotFromCandles('BTCUSDT',[bars[0],bars[0]],now).dataSource,'unavailable');
});

test('slot cache reuses only completed valid generations and never rewrites receipts',async()=>{
  const output=await fixtureGroundedOutput({now});let queries=0,writes=0;
  const db={from(){queries++;const q:any={};for(const method of ['select','eq','order','limit'])q[method]=()=>q;q.then=(resolve:any)=>resolve({data:[output],error:null});q.insert=()=>{writes++;throw Error('cache must not write');};return q;}};
  const cached=await cachedIntelligence(db,'crypto','morning_brief',now+5*60000);assert.ok(cached);
  await storeIntelligenceEvent(db as never,cached!);assert.equal(writes,0);assert.equal(queries,1);
  assert.equal(await cachedIntelligence(db,'forex','morning_brief',now),null);
  assert.equal(await cachedIntelligence(db,'crypto','morning_brief',now+31*60000),null);
  assert.equal(intelligenceRequestKey('crypto','morning_brief',Date.parse('2026-12-13T21:05:00Z')),'intelligence:crypto:morning_brief:2026-12-14:00');
});

test('cache lookup retains the admitted slot across an hour boundary while validating present freshness',async()=>{
  const requestAt=Date.parse('2026-12-18T08:59:50Z'),acquiredAt=requestAt+20_000;
  const output=await fixtureGroundedOutput({now:requestAt});const keys:string[]=[];
  const db={from(){const q:any={};for(const method of ['select','order','limit'])q[method]=()=>q;
    q.eq=(field:string,value:string)=>{if(field==='metadata->analysis->>requestKey')keys.push(value);return q;};
    q.then=(resolve:any)=>resolve({data:[output],error:null});return q;}};
  const reused=await cachedIntelligence(db,'crypto','morning_brief',acquiredAt,requestAt);
  assert.equal(reused?.event_id,output.event_id);assert.equal(reused?.metadata.analysis_cache_hit,true);
  assert.equal(keys[0],intelligenceRequestKey('crypto','morning_brief',requestAt));
  assert.notEqual(keys[0],intelligenceRequestKey('crypto','morning_brief',acquiredAt));
  assert.equal(await cachedIntelligence(db,'crypto','morning_brief',requestAt+31*60_000,requestAt),null,'A stable key does not extend source expiry');
});

test('candle source URLs distinguish Spot from USD-M and omit ambiguous provenance',()=>{
  const source=fixtureIntelligenceSources({now});
  for(const [family,host] of [['BINANCE_SPOT_KLINES','api.binance.com'],['BINANCE_USDM_KLINES','fapi.binance.com'],['BINANCE_UNKNOWN',null]] as const){
    (source.metadata.snapshots as any[]).forEach(s=>s.dataSource=family);
    const candles=intelligenceEvidence(source,now).filter(e=>e.kind==='CLOSED_CANDLES');
    assert.ok(candles.length>0);
    for(const e of candles)assert.equal(e.url?new URL(e.url).hostname:null,host);
  }
});

test('verified calendar times render from source fields without accepting model-written dates',async()=>{
  const source=fixtureIntelligenceSources({now});
  source.metadata.high_impact_events=[{currency:'USD',impact:'HIGH',at:'2026-12-14T10:00:00Z',source_url:'https://www.federalreserve.gov/newsevents/calendar.htm'}];
  const result=await groundIntelligence({},source,{now,generate:async(db,request)=>{
    const response=await fixtureIntelligenceGenerator(db,request);
    const event=(request.input as any).evidence.find((e:any)=>e.kind==='CALENDAR');
    (response.structured as any).watchNext=[{text:'Watch the verified release and reassess the market reaction after publication.',sourceIds:[event.id],factRefs:[{sourceId:event.id,field:'eventAt'}]}];
    return response;
  }});
  assert.equal(result.status,'generated');assert.match(result.summary,/event at:.*13:00 EAT/);
  assert.match(JSON.stringify(intelligencePublication(result,'vip',now).sections),/federalreserve.gov/);
});

test('Forex editorial uses the selected OANDA GET reader, source labels and fresh quotes, with no MT5 fallback',async()=>{
  const tables:string[]=[],requests:string[]=[];
  const db={from(table:string){tables.push(table);const q:any={};for(const method of ['select','eq','order','limit','in'])q[method]=()=>q;q.then=(resolve:any)=>resolve({data:[],error:null});q.maybeSingle=async()=>({data:table==='ai_opportunity_program'?{bybit_first:false}:null,error:null});return q;}};
  const symbols=['EURUSD','GBPUSD','USDJPY','AUDUSD','USDCAD','XAUUSD'];
  const env=(key:string)=>({SIGNAL_FOREX_PROVIDER:'oanda',OANDA_SIGNAL_ENVIRONMENT:'practice',OANDA_SIGNAL_FEED_ID:'editorial-owner',OANDA_SIGNAL_TOKEN:'fixture-secret',OANDA_SIGNAL_ACCOUNT_ID:'fixture-account'} as Record<string,string>)[key];
  // The injected reader uses the real fixed-path OANDA implementation; time-spacing is handled by its transport test.
  const {createSignalForexReader}=await import('../../supabase/functions/_shared/signal-forex-feed.ts');
  const reader=createSignalForexReader(db,{now,env,sleep:async()=>{},fetcher:async(url,init)=>{
    const u=new URL(String(url));requests.push(u.pathname);assert.equal(init?.method,'GET');assert.doesNotMatch(u.pathname,/orders|trades|positions/);
    if(u.pathname.endsWith('/instruments'))return new Response(JSON.stringify({instruments:symbols.map(s=>({name:s.slice(0,3)+'_'+s.slice(3)}))}));
    if(u.pathname.endsWith('/pricing'))return new Response(JSON.stringify({prices:[{instrument:u.searchParams.get('instruments'),status:'tradeable',time:new Date(now).toISOString(),bids:[{price:'100'}],asks:[{price:'100.02'}]}]}));
    const instrument=u.pathname.split('/').at(-2);
    return new Response(JSON.stringify({instrument,granularity:'H1',candles:Array.from({length:55},(_,i)=>({time:new Date(now-(55-i)*3600000).toISOString(),complete:true,volume:100,bid:{o:'100',h:'102',l:'99',c:'101'},ask:{o:'100.02',h:'102.02',l:'99.02',c:'101.02'}}))}));
  }});
  const output=await generateForexIntelligence(db as never,'morning_brief',now,{env,forexReader:reader,generate:fixtureIntelligenceGenerator});
  assert.equal(output.status,'generated');assert.equal(output.metadata.signal_feed,'oanda:practice:editorial-owner');
  assert.match(String(output.metadata.price_basis),/OANDA practice bid/);
  assert.ok((output.metadata.analysis as any).evidence.some((e:any)=>e.source==='oanda_practice_bid:editorial-owner'));
  assert.ok(requests.length>0);assert.ok(tables.every(t=>['ai_opportunity_program','intelligence_events','conditional_signal_setups','conditional_free_samples'].includes(t)));
  assert.doesNotMatch(JSON.stringify(output),/fixture-secret|fixture-account/);
  let modelCalled=false;
  const unavailable={...reader,load:async()=>({candles:[],error:'OANDA_SIGNAL_MARKET_CLOSED',source:'oanda_practice_bid:editorial-owner'})};
  const held=await generateForexIntelligence(db as never,'morning_brief',now,{env,forexReader:unavailable,generate:async()=>{modelCalled=true;throw Error('not called');}});
  assert.equal(held.status,'partial');assert.equal(modelCalled,false);assert.equal(held.symbols.length,0);
});
