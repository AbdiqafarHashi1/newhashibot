import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PublicMarketQueue,CandleWindows} from '../../supabase/functions/_shared/opportunity-transport.ts';
import {bybitBars,bybitMarketReader,BYBIT_SOURCE,BYBIT_IDENTITY,BYBIT_BASIS} from '../../supabase/functions/_shared/bybit-opportunity-market.ts';
import {instrument,ticker} from './bybitMarket.fixtures.ts';
import {createBybitMarketReceiptCheckpoint} from '../../supabase/functions/_shared/shared-bybit-market-context.ts';

const now=Date.parse('2030-01-01T12:00:10Z'),width=300000,open=Math.floor(now/width)*width;
const bars=(at=open,count=61)=>Array.from({length:count},(_,i)=>[String(at-i*width),'100','102','98','101','50','5000']);
const row=(symbol='BTCUSDT')=>({symbol,source_symbol:symbol,market:'crypto' as const,enabled:true,position:0});

test('a transport failover retains one three-attempt budget, GET-only fixed hosts and a shared circuit',async()=>{
 let at=now;const hosts:string[]=[];
 const q=new PublicMarketQueue('BYBIT',async(url,init)=>{
  hosts.push(new URL(String(url)).host);assert.equal(init?.method,'GET');assert.equal(init?.redirect,'error');assert.equal(init?.headers,undefined);
  return new Response('',{status:503});
 },()=>at,{},async ms=>{at+=ms;});
 await assert.rejects(q.read('kline',new URLSearchParams({category:'linear',symbol:'BTCUSDT'})),/UNAVAILABLE/);
 assert.deepEqual(hosts,['api.bybit.com','api.bytick.com','api.bytick.com']);assert.equal(q.receipt.weight,3);assert.equal(q.receipt.failures,3);
 const before=hosts.length;await assert.rejects(q.read('tickers',new URLSearchParams()),/CIRCUIT/);assert.equal(hosts.length,before);
 const restored=new PublicMarketQueue('BYBIT',q.fetcher,()=>at,q.receipt);
 await assert.rejects(restored.read('kline',new URLSearchParams()),/CIRCUIT/);assert.equal(hosts.length,before);
});

test('HTTP restrictions, a native rate response and malformed JSON never trigger host switching',async()=>{
 for(const response of [()=>new Response('',{status:403}),()=>new Response('',{status:418}),()=>new Response('',{status:429}),
  ()=>new Response('',{status:451}),()=>new Response('',{status:404}),()=>Response.json({retCode:10006}),
  ()=>Response.json({retCode:10024}),()=>new Response('not-json',{status:200})]){
  const hosts:string[]=[];const q=new PublicMarketQueue('BYBIT',async url=>{hosts.push(new URL(String(url)).host);return response();},()=>now);
  try{await q.read('kline',new URLSearchParams());}catch{/* A provider denial remains a hold. */}
  assert.deepEqual(hosts,['api.bybit.com']);assert.equal(q.healthyStatus(),'PRIMARY_HEALTHY');
 }
});

test('the backup rate limit stops every frame and uses the later provider reset header',async()=>{
 let at=now;const hosts:string[]=[];
 const q=new PublicMarketQueue('BYBIT',async url=>{
  const host=new URL(String(url)).host;hosts.push(host);
  return host==='api.bybit.com'?new Response('',{status:502}):Response.json({retCode:10006},{headers:{'Retry-After':'60','X-Bapi-Limit-Reset-Timestamp':String(now+180000)}});
 },()=>at,{},async ms=>{at+=ms;});
 await assert.rejects(q.read('kline',new URLSearchParams()));
 assert.equal(q.receipt.reason,'MARKET_RATE_LIMIT');assert.equal(q.receipt.blockedUntil,now+180000);
 await assert.rejects(q.read('tickers',new URLSearchParams()),/CIRCUIT/);
 assert.deepEqual(hosts,['api.bybit.com','api.bytick.com']);assert.equal(q.receipt.failures,1);
});

test('three parallel primary failures can recover native bars before opening a provider circuit',async()=>{
 const urls:URL[]=[];let at=now;
 const fetcher:typeof fetch=async url=>{
  const u=new URL(String(url));urls.push(u);
  if(u.host==='api.bybit.com')return new Response('',{status:503});
  return Response.json({retCode:0,time:at,result:{category:'linear',symbol:u.searchParams.get('symbol'),list:bars()}});
 };
 const q=new PublicMarketQueue('BYBIT',fetcher,()=>at,{},async ms=>{at+=ms;});
 const reader=bybitMarketReader(fetcher,()=>at,q,new CandleWindows());
 const results=await Promise.all(['BTCUSDT','ETHUSDT','SOLUSDT'].map(symbol=>reader.load(row(symbol),'5m')));
 assert(results.every(r=>r.observation&&r.error===null));assert.equal(q.receipt.failures,0);assert.equal(q.receipt.blockedUntil,0);
 assert.equal(q.healthyStatus(),'FALLBACK_HEALTHY');assert.equal(q.receipt.calls.kline,3);assert.equal(q.receipt.calls['api.bytick.com/kline'],3);
 assert(results.every(r=>r.observation?.source===BYBIT_SOURCE&&r.feed.identity===BYBIT_IDENTITY&&r.feed.priceBasis===BYBIT_BASIS));
});

test('a sibling rate limit during backup prevents later calls and checkpoints the longest hold after success',async()=>{
 let at=now,releasePrimary!:()=>void,releaseBackup!:()=>void,backupStarted!:()=>void;
 const primaryPending=new Promise<void>(r=>{releasePrimary=r;}),backupPending=new Promise<void>(r=>{releaseBackup=r;}),started=new Promise<void>(r=>{backupStarted=r;});
 const urls:URL[]=[],saved:any[]=[];
 const q=new PublicMarketQueue('BYBIT',async url=>{
  const u=new URL(String(url));urls.push(u);
  if(u.pathname.endsWith('/tickers')){await primaryPending;return new Response('',{status:429,headers:{'Retry-After':'180'}});}
  if(u.pathname.endsWith('/instruments-info'))return new Response('',{status:429,headers:{'Retry-After':'60'}});
  if(u.host==='api.bybit.com')return new Response('',{status:503});
  backupStarted();await backupPending;return Response.json({retCode:0});
 },()=>at,{},async ms=>{at+=ms;});
 const checkpoint=createBybitMarketReceiptCheckpoint({rpc:async(_name:string,args:any)=>{saved.push(structuredClone(args));return {error:null};}},q,()=>q.receipt.reason?'DEGRADED':q.healthyStatus());
 const candles=q.read('kline',new URLSearchParams());
 const late=q.read('tickers',new URLSearchParams()).catch(error=>error);
 await started;await assert.rejects(q.read('instruments-info',new URLSearchParams()),/UNAVAILABLE/);
 assert.equal(q.receipt.blockedUntil,at+60000);
 releasePrimary();assert.match((await late).message,/UNAVAILABLE/);assert.equal(q.receipt.blockedUntil,at+180000);
 const attempts=urls.length;await assert.rejects(q.read('kline',new URLSearchParams()),/CIRCUIT/);assert.equal(urls.length,attempts);
 releaseBackup();await candles;q.healthy(open);await checkpoint();await checkpoint();
 assert.equal(saved.length,1);assert.equal(saved[0].p_health.BYBIT.blockedUntil,at+180000);assert.equal(saved[0].p_health.BYBIT.reason,'MARKET_RATE_LIMIT');
 assert.equal(saved[0].p_health.BYBIT.status,'DEGRADED');assert.equal(saved[0].p_health.BYBIT.weight,urls.length);
 assert.equal(urls.filter(u=>u.host==='api.bytick.com').length,2);
});

test('Binance keeps its existing per-attempt failure accounting without a host fallback',async()=>{
 let at=now;const failures:number[]=[],hosts:string[]=[];
 const q=new PublicMarketQueue('BINANCE',async url=>{hosts.push(new URL(String(url)).host);return new Response('',{status:503});},()=>at,{},async ms=>{failures.push(q.receipt.failures);at+=ms;});
 await assert.rejects(q.read('klines',new URLSearchParams()));
 assert.deepEqual(failures,[1,2]);assert.equal(q.receipt.failures,3);assert.equal(q.receipt.reason,'MARKET_HTTP_503');
 assert.deepEqual(hosts,['fapi.binance.com','fapi.binance.com','fapi.binance.com']);
});

test('native Gold keeps its exact contract, candles and quote through same-venue failover',async()=>{
 let at=now;const symbols:string[]=[],hosts:string[]=[];
 const fetcher:typeof fetch=async url=>{
  const u=new URL(String(url)),symbol=u.searchParams.get('symbol')!;symbols.push(symbol);hosts.push(u.host);
  if(u.host==='api.bybit.com')throw new TypeError('fixture connection reset');
  return Response.json({retCode:0,time:at,result:{category:'linear',symbol,list:u.pathname.endsWith('/kline')?bars():
   [u.pathname.endsWith('/tickers')?ticker(symbol,at):instrument(symbol)]}});
 };
 const q=new PublicMarketQueue('BYBIT',fetcher,()=>at,{},async ms=>{at+=ms;});
 const reader=bybitMarketReader(fetcher,()=>at,q,new CandleWindows());
 const result=await reader.load({...row('XAUUSDT'),market:'forex'},'5m'),quote=await reader.quote('XAUUSDT',true);
 assert.equal(result.error,null);assert.equal(result.feed.sourceSymbol,'XAUUSDT');assert.equal(result.observation?.provider,'BYBIT');assert.equal(quote.symbol,'XAUUSDT');
 assert(symbols.every(s=>s==='XAUUSDT'));assert.equal(hosts.filter(h=>h==='api.bybit.com').length,1);assert.equal(hosts.at(-1),'api.bytick.com');
});

test('a bad current cached series is repaired independently while another valid series needs no request',async()=>{
 const corrupt=bars();corrupt[9]=corrupt[8];
 const cache=new CandleWindows({'BYBIT:BTCUSDT:5m':{open,rows:corrupt},'BYBIT:ETHUSDT:5m':{open,rows:bars()}});
 const requests:string[]=[];
 const fetcher:typeof fetch=async url=>{
  const u=new URL(String(url)),symbol=u.searchParams.get('symbol');requests.push(symbol+':'+u.searchParams.get('limit'));
  return Response.json({retCode:0,time:now,result:{category:'linear',symbol,list:bars()}});
 };
 const reader=bybitMarketReader(fetcher,()=>now,undefined,cache);
 const [btc,eth]=await Promise.all([reader.load(row(),'5m'),reader.load(row('ETHUSDT'),'5m')]);
 assert.equal(btc.error,null);assert.equal(eth.error,null);assert.deepEqual(requests,['BTCUSDT:61']);
 assert.equal(btc.feed.bars.at(-1)?.at,open);assert.equal(eth.feed.bars.at(-1)?.at,open);
});

test('an invalid rolled cache suffix is rebuilt once; delayed fresh candles never borrow stale history',async()=>{
 const key='BYBIT:BTCUSDT:5m',prior=bars(open-width);prior[9]=prior[8];
 const cache=new CandleWindows({[key]:{open:open-width,rows:prior}}),requests:number[]=[];
 const result=await cache.read(key,width,now,async count=>{requests.push(count);return bars(open,count);},rows=>{bybitBars(rows,'5m',now);});
 assert.deepEqual(requests,[2,61]);assert.equal(result.length,61);assert.equal(cache.changed[key].open,open);
 const stale=new CandleWindows({[key]:{open:open-width,rows:bars(open-width)}});
 await assert.rejects(stale.read(key,width,now,async count=>bars(open-width,count),rows=>{bybitBars(rows,'5m',now);}),/DELAY_OR_GAP/);
 assert.equal(stale.changed[key],undefined);
});
