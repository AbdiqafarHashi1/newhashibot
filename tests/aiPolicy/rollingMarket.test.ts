import {test} from 'node:test';
import assert from 'node:assert/strict';
import {CandleWindows,PublicMarketQueue,type Windows} from '../../supabase/functions/_shared/opportunity-transport.ts';
import {allowAlternate,alternateContract,alternateRows,compareSources,alternateEvidence} from '../../supabase/functions/_shared/opportunity-fallback.ts';
import {bybitMarketReader,nativeMarket} from '../../supabase/functions/_shared/bybit-opportunity-market.ts';
import {bybitDiscoveryCached,bybitDiscoveryStart,rollBybitDiscoveryWindow} from '../../supabase/functions/_shared/bybit-discovery-rollup.ts';
import {launchSymbols} from './launchCoverage.fixtures.ts';
import {buildAiMultiTimeframeContext} from '../../supabase/functions/_shared/ai-opportunity-multiframe.ts';
import {aiOpportunityWirePayload,buildAiOpportunityInput,generateAiOpportunities} from '../../supabase/functions/_shared/ai-opportunity-generation.ts';
import {initialAiOpportunityState} from '../../supabase/functions/_shared/ai-opportunity-lifecycle.ts';
import {now,packet} from './gptFirst.fixtures.ts';
import {opportunityConsumerOptions,opportunityPolicy,opportunityResponse} from './aiOpportunity.fixtures.ts';
import {instrument,ticker} from './bybitMarket.fixtures.ts';
const symbol='BTCUSDT',row={symbol,source_symbol:symbol,market:'crypto' as const,position:0,enabled:true};
const widths:Record<string,number>={'5':300000,'15':900000,'60':3600000,'240':14400000,D:86400000};
const bars=(n:number,w:number,t:number)=>Array.from({length:n},(_,i)=>[String((Math.floor(t/w)-i)*w),'100','102','98','100','55','5500']);
test('cold restore, inflight dedupe, unchanged 4h and 1D, 5m incremental and UTC rollover',async()=>{
 let t=Math.floor(now/86400000)*86400000+1000,late=false;
 const requests:string[]=[];
 const fetcher:typeof fetch=async url=>{
  const u=new URL(String(url)),interval=u.searchParams.get('interval'),n=Number(u.searchParams.get('limit'));
  if(interval)requests.push(interval+':'+n);
  const list=interval?bars(n,widths[interval],t-(late?widths[interval]:0)):[u.pathname.endsWith('tickers')?ticker(symbol,t):instrument(symbol)];
  return Response.json({retCode:0,time:t,result:{category:'linear',symbol,list}});
 };
 const r=bybitMarketReader(fetcher,()=>t);
 await Promise.all([r.load(row,'5m'),r.load(row,'5m'),r.load(row,'4h'),r.context(symbol)]);
 assert.deepEqual(requests.sort(),['240:61','5:61','D:61']);
 requests.length=0;t+=300000;
 const cache=new CandleWindows(structuredClone(r.windows.changed));
 const restored=bybitMarketReader(fetcher,()=>t,undefined,cache);
 assert.equal((await restored.load(row,'5m')).observation?.closedAt,t-1000);
 await restored.load(row,'4h');await restored.context(symbol);
 assert.deepEqual(requests,['5:2']);
 t+=86400000;late=true;
 const next=bybitMarketReader(fetcher,()=>t,undefined,cache);
 assert.equal((await next.load(row,'4h')).observation,null);
 await assert.rejects(next.context(symbol),/GAP/);
 late=false;
 assert.ok((await next.load(row,'4h')).observation);
 assert.equal((await next.context(symbol)).daily.at(-1)?.at,Math.floor(t/86400000)*86400000);
 assert.deepEqual(requests.slice(-2),['240:7','D:2']);
});
test('429 honors Retry-After, sustained failures require permission, no switching in PUBLISH, breaker recovers',async()=>{
 let t=now,calls=0;
 const q=new PublicMarketQueue('BYBIT',async()=>++calls<=3?new Response('',{status:429,headers:{'Retry-After':'120'}}):Response.json({ok:true}),()=>t);
 const read=()=>q.read('kline',new URLSearchParams());
 for(let i=0;i<3;i++){
  await assert.rejects(read());t+=119000;await assert.rejects(read(),/CIRCUIT/);t+=1000;
 }
 assert.equal(calls,3);
 assert.equal(allowAlternate('SHADOW',false,q.receipt),false);
 assert.equal(allowAlternate('PUBLISH',true,q.receipt),false);
 assert.equal(allowAlternate('SHADOW',true,q.receipt),true);
 assert.ok((await read()).ok);q.healthy(now);assert.equal(allowAlternate('SHADOW',true,q.receipt),false);
 const waits:number[]=[];
 const timeout=new PublicMarketQueue('BYBIT',async()=>{throw Error();},()=>t,{},async ms=>{waits.push(ms);t+=ms;});
 await assert.rejects(timeout.read('kline',new URLSearchParams()));assert.equal(waits.length,2);assert.ok(waits[1]>waits[0]);
 assert.equal(allowAlternate('SHADOW',true,timeout.receipt),true);
 const limiter=new PublicMarketQueue('BINANCE',async()=>Response.json({}),()=>t,{},async ms=>{t+=ms;});
 const start=t;for(let i=0;i<9;i++)await limiter.read('klines',new URLSearchParams(),2);
 assert.equal(limiter.receipt.weight,18);assert.ok(t-start>=125);
});
const info={timezone:'UTC',symbols:[{symbol,baseAsset:'BTC',quoteAsset:'USDT',marginAsset:'USDT',status:'TRADING',contractType:'PERPETUAL',underlyingType:'COIN',filters:[{filterType:'PRICE_FILTER',tickSize:'0.1'}]}]};
test('foreign contracts, shifted UTC, different currencies, alias FX and divergence are quarantined',()=>{
 for(const bad of ['EURUSDUSDT','XAUUSDT','BTCUSD'])assert.throws(()=>alternateContract(info,bad));
 for(const patch of [{marginAsset:'USD'},{contractType:'SPOT'},{status:'HALTED'}])
  assert.throws(()=>alternateContract({...info,symbols:[{...info.symbols[0],...patch}]},symbol));
 assert.throws(()=>alternateRows([[1,2,3,4,5,6,300000]],'5m'));
 assert.throws(()=>compareSources(101,100));compareSources(100.01,100);
});
test('single USD-M shadow batch remains analysis only and cannot initialize a lifecycle',async()=>{
 const q=new PublicMarketQueue('BINANCE',async url=>{
  const u=new URL(String(url)),frame=u.searchParams.get('interval')!;
  if(u.pathname.endsWith('exchangeInfo'))return Response.json(info);
  if(frame){
   const w=widths[({'1d':'D','4h':'240','1h':'60','15m':'15','5m':'5'} as Record<string,string>)[frame]];
   return Response.json(bars(61,w,now).reverse().map(([t,...r])=>[Number(t),...r.slice(0,5),Number(t)+w-1,r[5]]));
  }
  return Response.json({symbol,time:now,closeTime:now,bidPrice:'100',askPrice:'100.01',bidQty:'1',askQty:'2',
   markPrice:'100',lastFundingRate:'0.0001',nextFundingTime:now+3600000,openInterest:'120',quoteVolume:'56000'});
 },()=>now);
 const {acquired,context}=await alternateEvidence(row,q,new CandleWindows());
 const triggers=acquired.slice(0,3).map(x=>x.observation),policy={...opportunityPolicy(),bybit_first:true,mode:'SHADOW' as const};
 const input=await buildAiOpportunityInput(triggers,policy,now,{...opportunityConsumerOptions(),analysisOnly:context,requested:1,failed:[],multiTimeframe:[buildAiMultiTimeframeContext(acquired,triggers,now)]});
 const response=await opportunityResponse(input),p=(response.structured as any).plans[0];
 Object.assign(p,{rank:1,rankReason:'Comparative structure given the supplied evidence',entryKind:'CONDITIONAL',rewardR:1.5,maxFundingBps:10,maxSpreadBps:5});
 let calls=0;
 const result=await generateAiOpportunities({},input,policy,async(_db,request)=>{
  calls++;const wire=request.input as any;
  assert.equal(wire.bybit,undefined);assert.deepEqual(wire.analysisOnly.daily,context.daily);
  assert(wire.analysisOnly.daily.every((bar:any)=>!Array.isArray(bar)&&typeof bar.at==='number'&&typeof bar.close==='number'));
  assert.match(request.instructions,/When input\.bybit is present, daily history/);
  assert.match(request.instructions,/analysisOnly\.daily remains original absolute OHLCV candle objects/);
  return response;
 },()=>now);
 assert.equal(calls,1);assert.equal(result.plans[0].source.provider,'BINANCE');
 assert.throws(()=>initialAiOpportunityState(result.plans[0]),/ANALYSIS_ONLY/);
 const primary=await packet();
 assert.ok(JSON.stringify(aiOpportunityWirePayload(primary.input)).length<50000);
});

test('an eight-asset rotation still covers all 40 series in one bounded input',async t=>{
 const {publicMock}=await import('./gptFirst.fixtures.ts');
 const symbols=['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT','DOGEUSDT','LINKUSDT','TRXUSDT'];
 let reads=0;
 const assets=await Promise.all(symbols.map(async s=>{
  const reader=bybitMarketReader(async url=>{reads++;return publicMock(url);},()=>now);
  const acquired=await Promise.all((['5m','15m','1h','4h'] as const).map(async frame=>{
   const r=await reader.load({...row,symbol:s,source_symbol:s},frame);
   return {observation:r.observation!,error:r.error,bars:r.feed.bars};
  }));
  const triggers=acquired.slice(0,3).map(a=>a.observation);
  return {triggers,multi:buildAiMultiTimeframeContext(acquired,triggers,now),context:await reader.context(s)};
 }));
 const input=await buildAiOpportunityInput(assets.flatMap(a=>a.triggers),{...opportunityPolicy(),bybit_first:true},now,
  {...opportunityConsumerOptions(symbols),requested:8,failed:[],multiTimeframe:assets.map(a=>a.multi),bybit:assets.map(a=>a.context)});
 const bytes=new TextEncoder().encode(JSON.stringify(aiOpportunityWirePayload(input))).length;
 t.diagnostic(reads+' GETs in a cold fixture. '+bytes+' wire bytes.');
 assert.equal(reads,56);assert.ok(bytes<110000);assert.equal(input.observations.length,24);
});

test('a single half-open probe protects parallel timeframe reads and delayed candles count as stale',async()=>{
 let active=0,peak=0;
 const q=new PublicMarketQueue('BYBIT',async()=>{
  peak=Math.max(peak,++active);
  await new Promise<void>(resolve=>setTimeout(resolve,1));
  active--;
  return Response.json({retCode:0,time:now,result:{category:'linear',symbol,list:bars(61,300000,now-300000)}});
 },()=>now,{failures:3,blockedUntil:now-1});
 await Promise.all(Array.from({length:6},()=>q.read('kline',new URLSearchParams())));
 assert.equal(peak,1);
 q.healthy(now-300000);
 const reader=bybitMarketReader(q.fetcher,()=>now,q);
 for(let i=0;i<3;i++)assert.equal((await reader.load(row,'5m')).observation,null);
 assert.equal(q.receipt.reason,'MARKET_STALE');
 assert.equal(allowAlternate('SHADOW',true,q.receipt),true);
 assert.equal(allowAlternate('PUBLISH',true,q.receipt),false);
});

test('warm Bybit discovery closes 15m and 1h from complete 5m trades, excludes forming data and refuses gaps',async()=>{
 const open=Date.parse('2026-12-19T06:00:00Z'),t=open+1000;
 for(const [frame,width,n] of [['15m',900000,3],['1h',3600000,12]] as const){
  const key='BYBIT:BTCUSDT:'+frame;
  const snapshot=()=>({'BYBIT:BTCUSDT:5m':{open,rows:bars(61,300000,t)},[key]:{open:open-width,rows:bars(61,width,open-1)}});
  const cache=snapshot(),five=cache['BYBIT:BTCUSDT:5m'].rows;
  five[0][2]='500';five[0][5]='10000';five[1][4]='101';five[n][2]='105';five[n-1][3]='92';five[1][5]='0.007';
  const windows=new CandleWindows(cache);
  assert.equal(await rollBybitDiscoveryWindow(cache,windows,symbol,frame,t),true);
  assert.deepEqual(windows.changed[key].rows[1],[String(open-width),'100','105','92','101',String(55*(n-1)+.007),String(n*5500)]);
  assert.equal(windows.changed[key].rows.length,61);
  for(const change of [(c:any)=>c['BYBIT:BTCUSDT:5m'].rows.splice(2,1),(c:any)=>c[key].rows[0][1]='101',(c:any)=>c[key].open-=width,(c:any)=>c['BYBIT:BTCUSDT:5m'].rows[2][0]='0',(c:any)=>c[key].rows[8][4]='-4']){
   const c=snapshot();change(c);const w=new CandleWindows(c);
   assert.equal(await rollBybitDiscoveryWindow(c,w,symbol,frame,t),false);assert.deepEqual(w.changed,{});
  }
  assert.equal(await rollBybitDiscoveryWindow(cache,windows,'SOLUSDT',frame,t),false);
 }
});

test('one validated native 5m catch-up restores both missed closes without borrowing any forming data',async()=>{
 const open=Date.parse('2026-12-19T06:00:00Z'),t=open+305000;
 const stale=(width:number)=>({open:open-width,rows:bars(61,width,open-1)});
 const cache={'BYBIT:BTCUSDT:5m':stale(300000),'BYBIT:BTCUSDT:15m':stale(900000),'BYBIT:BTCUSDT:1h':stale(3600000)};
 const windows=new CandleWindows(cache),requests:string[]=[];
 const queue=new PublicMarketQueue('BYBIT',async url=>{
  const u=new URL(String(url)),n=Number(u.searchParams.get('limit'));
  requests.push(u.searchParams.get('interval')+':'+n);
  const list=bars(n,300000,t);
  list[0][2]='999';list[0][5]='10000';list[1][1]='101';list[1][3]='12';list[2][4]='99';
  return Response.json({retCode:0,time:t,result:{category:'linear',symbol,list}});
 },()=>t);
 const reader=bybitMarketReader(queue.fetcher,()=>t,queue,windows);
 assert.equal((await reader.load(row,'5m')).error,null);
 queue.failed('MARKET_RATE_LIMIT',t+60000);
 for(const [frame,width,n] of [['15m',900000,3],['1h',3600000,12]] as const){
  assert.equal(await rollBybitDiscoveryWindow(cache,windows,symbol,frame,t),true);
  const current=await reader.load(row,frame);
  assert.equal(current.error,null);
  assert.equal(current.observation?.closedAt,open);
  assert.equal(current.feed.currentOpen?.price,101);
  const rows=windows.changed['BYBIT:BTCUSDT:'+frame].rows;
  assert.deepEqual(rows[0],[String(open),'101','999','12','100','10055','11000']);
  assert.deepEqual(rows[1],[String(open-width),'100','102','98','99',String(n*55),String(n*5500)]);
 }
 assert.deepEqual(requests,['5:3']);
 assert.equal(queue.receipt.blockedUntil,t+60000);
 assert.equal(queue.receipt.reason,'MARKET_RATE_LIMIT');
});

test('late rollup uses exact UTC boundaries, rejects clock drift, stale bases and gaps',async()=>{
 const open=Date.parse('2026-12-19T06:00:00Z'),baseOpen=open+3300000,t=baseOpen+5000;
 const key='BYBIT:BTCUSDT:1h',base='BYBIT:BTCUSDT:5m';
 const snapshot=()=>({[base]:{open:baseOpen,rows:bars(61,300000,t)},[key]:{open:open-3600000,rows:bars(61,3600000,open-1)}});
 const cache=snapshot(),five=cache[base].rows,windows=new CandleWindows(cache);
 five[11][2]='888';five[12][4]='101';five[23][3]='91';five[24][2]='777';
 assert.equal(await rollBybitDiscoveryWindow(cache,windows,symbol,'1h',t),true);
 assert.deepEqual(windows.changed[key].rows[1],[String(open-3600000),'100','102','91','101','660','66000']);
 for(const clock of [t+300000,t-300000,t]){
  const c=snapshot(),w=new CandleWindows(c);
  if(clock===t)c[base].rows[22][0]=c[base].rows[23][0];
  assert.equal(await rollBybitDiscoveryWindow(c,w,symbol,'1h',clock),false);
  assert.deepEqual(w.changed,{});
 }
});

test('fourteen Bybit contracts complete 42 frames in fourteen reads with native TradFi overlap',async()=>{
 const open=Date.parse('2026-12-21T05:00:00Z'),t=open+13000,cache:Windows={};
 const windows=new CandleWindows(cache),calls:string[]=[];
 const queue=new PublicMarketQueue('BYBIT',async url=>{
  const u=new URL(String(url)),symbol=u.searchParams.get('symbol')!;
  calls.push(u.searchParams.get('interval')!);
  const list=bars(Number(u.searchParams.get('limit')),300000,t);
  return Response.json({retCode:0,time:t,result:{category:'linear',symbol,list}});
 },()=>t);
 const reader=bybitMarketReader(queue.fetcher,()=>t,queue,windows);
 const frames=['5m','15m','1h'] as const;
 for(const symbol of launchSymbols){
  const r={...row,symbol,source_symbol:symbol,market:nativeMarket(symbol)!} as const;
  for(const [frame,w] of [['5m',300000],['15m',900000],['1h',3600000]] as const){
   const rows=bars(61,w,open-1);
   rows[1][5]=String(55*w/300000)+'.000';rows[1][6]=String(5500*w/300000);
   cache['BYBIT:'+symbol+':'+frame]={open:open-w,rows};
  }
  assert(!bybitDiscoveryCached(cache,symbol,frames,t));
  assert.equal((await reader.load(r,'5m')).error,null);
  for(const frame of ['15m','1h'] as const){
   assert(await rollBybitDiscoveryWindow(cache,windows,symbol,frame,t));
   assert.equal((await reader.load(r,frame)).observation?.closedAt,open);
  }
  assert(bybitDiscoveryCached(cache,symbol,frames,t));
  assert(!bybitDiscoveryCached(cache,symbol,frames,t+300000));
 }
 assert.deepEqual(calls,Array(14).fill('5'));
 assert.equal(Object.keys(windows.changed).length,42);
});

test('a disputed native TradFi overlap falls back to the original venue and never retries 10006',async()=>{
 const open=Date.parse('2026-12-21T05:00:00Z'),t=open+13000,symbol='EURUSDUSDT';
 const key='BYBIT:'+symbol+':15m';
 const cache={'BYBIT:EURUSDUSDT:5m':{open,rows:bars(61,300000,t)},[key]:{open:open-900000,rows:bars(61,900000,open-1)}};
 cache[key].rows[1][5]='165';cache[key].rows[1][6]='16500.000001';
 const windows=new CandleWindows(cache),calls:string[]=[];
 assert.equal(await rollBybitDiscoveryWindow(cache,windows,symbol,'15m',t),false);
 assert.deepEqual(windows.changed,{});
 const queue=new PublicMarketQueue('BYBIT',async url=>{calls.push(String(url));return Response.json({retCode:10006});},()=>t);
 const reader=bybitMarketReader(queue.fetcher,()=>t,queue,windows),r={...row,symbol,source_symbol:symbol,market:'forex' as const};
 assert.equal((await reader.load(r,'15m')).observation,null);
 assert.equal((await reader.load(r,'1h')).observation,null);
 assert.equal(calls.length,1);
 assert.equal(new URL(calls[0]).hostname,'api.bybit.com');
 assert.equal(new URL(calls[0]).searchParams.get('interval'),'15');
 assert.equal(queue.receipt.blockedUntil,t+60000);
 assert.equal(queue.receipt.reason,'MARKET_RATE_LIMIT');
});

test('discovery varies its early slot and never reserves another delay for an existing recovery',()=>{
 const open=Date.parse('2026-12-21T05:00:00Z');
 const phases=new Set<number>();
 for(let i=0;i<7;i++){
  const slot=open+i*900000,start=bybitDiscoveryStart(slot+1000);
  assert(start>=slot+12000&&start<=slot+12750);
  assert.equal(start,bybitDiscoveryStart(slot+75000));
  assert(start+6400+60000<slot+81000);
  phases.add(start-slot);
 }
 assert.equal(phases.size,7);
 const cache={'BYBIT:BTCUSDT:5m':{open,rows:bars(61,300000,open)}};
 cache['BYBIT:BTCUSDT:5m'].rows[30][0]='0';
 assert(!bybitDiscoveryCached(cache,symbol,['5m'],open+75000));
});
