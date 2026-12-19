import {test} from 'node:test';
import assert from 'node:assert/strict';
import {bybitBars,bybitBook,bybitContract,bybitMarketReader,nativeMarket,BYBIT_TRADFI} from '../../supabase/functions/_shared/bybit-opportunity-market.ts';
import {PublicMarketQueue} from '../../supabase/functions/_shared/opportunity-transport.ts';
const now=1800000000000;
import {instrument,ticker} from './bybitMarket.fixtures.ts';
test('V5 linear contract and fresh book required for exact FX and Gold perpetuals',()=>{
 assert.deepEqual(BYBIT_TRADFI,['XAUUSDT','EURUSDUSDT','GBPUSDUSDT','USDJPYUSDT']);
 for(const s of [...BYBIT_TRADFI,'BTCUSDT']){
  const c=bybitContract(s,instrument(s));assert.equal(bybitBook(c,ticker(s),now,now).ask,100.01);
  assert.throws(()=>bybitBook(c,ticker(s),now,now+15001));
  assert.throws(()=>bybitBook(c,{...ticker(s),ask1Price:'99'},now,now));
  for(const patch of [{status:'Settling'},{symbol:'wrong'},{contractType:'LinearFutures'},{unifiedMarginTrade:false},{lotSizeFilter:{}}])assert.throws(()=>bybitContract(s,{...instrument(s),...patch}));
 }
 for(const s of ['EURUSD+','EURUSDT','XAUUSD.s','GBPUSD'])assert.throws(()=>bybitContract(s,instrument(s)));
});
test('V5 current open is separate from continuous completed candles and errors fail closed',async()=>{
 const raw=Array.from({length:61},(_,i)=>[String(now-i*300000),'100','101','99','100','100','10000']);
 assert.equal(bybitBars(raw,'5m',now).bars.at(-1)?.at,now);
 assert.throws(()=>bybitBars(raw.slice(1),'5m',now));
 assert.throws(()=>bybitBars(raw.filter((_,i)=>i!==9),'5m',now));
 const reader=bybitMarketReader(async()=>Response.json({retCode:10006}),()=>now);
 const result=await reader.load({market:'forex',symbol:'XAUUSDT',source_symbol:'XAUUSDT',position:1,enabled:true},'5m');
 assert.equal(result.observation,null);assert.match(result.error!,/UNAVAILABLE/);
});

test('flat but genuine native candles remain usable for lifecycle tracking without creating discovery evidence',async()=>{
 const reader=bybitMarketReader(async url=>{
  const symbol=new URL(String(url)).searchParams.get('symbol');
  return Response.json({retCode:0,time:now,result:{category:'linear',symbol,
   list:Array.from({length:61},(_,i)=>[String(now-i*300000),'100','100','100','100','0','0'])}});
 },()=>now);
 const result=await reader.load({market:'forex',symbol:'GBPUSDUSDT',source_symbol:'GBPUSDUSDT',position:1,enabled:true},'5m');
 assert.equal(result.observation,null);assert.equal(result.error,'BYBIT_OBSERVATION_INVALID');
 assert.equal(result.feed.error,undefined,'no feed gap is invented from a zero-ATR discovery rejection');
 assert.equal(result.feed.bars.length,60);assert.equal(result.feed.bars.at(-1)?.at,now);
});

test('failed quotes settle their already-issued sibling before a caller checkpoints a longer Retry-After',async()=>{
 let release!:()=>void,started!:()=>void,at=now,calls=0,finished=false;
 const slow=new Promise<void>(resolve=>{release=resolve;}),bothStarted=new Promise<void>(resolve=>{started=resolve;});
 const fetcher:typeof fetch=async url=>{
  calls++;if(calls===2)started();
  if(String(url).includes('tickers')){await slow;at+=2000;return new Response('',{status:429,headers:{'Retry-After':'180'}});}
  return new Response('',{status:429,headers:{'Retry-After':'60'}});
 };
 const queue=new PublicMarketQueue('BYBIT',fetcher,()=>at),reader=bybitMarketReader(fetcher,()=>at,queue);
 const attempt=reader.quote('BTCUSDT').finally(()=>{finished=true;});
 await bothStarted;await new Promise<void>(resolve=>setImmediate(resolve));assert.equal(finished,false);
 release();await assert.rejects(attempt,/MARKET_PUBLIC_RESPONSE_UNAVAILABLE/);
 assert.equal(calls,2);assert.equal(queue.receipt.failures,2);assert.equal(queue.receipt.blockedUntil,now+182000);
});

test('failed context history also waits for an in-flight quote before checkpointing its longer provider hold',async()=>{
 let release!:()=>void,started!:()=>void,at=now,calls=0,finished=false;
 const slow=new Promise<void>(resolve=>{release=resolve;}),allStarted=new Promise<void>(resolve=>{started=resolve;});
 const fetcher:typeof fetch=async url=>{
  const path=new URL(String(url)).pathname;calls++;if(calls===3)started();
  if(path.endsWith('/tickers')){await slow;at+=2000;return new Response('',{status:429,headers:{'Retry-After':'180'}});}
  if(path.endsWith('/kline'))return new Response('',{status:429,headers:{'Retry-After':'60'}});
  return Response.json({retCode:0,time:at,result:{category:'linear',list:[instrument('BTCUSDT')]}});
 };
 const queue=new PublicMarketQueue('BYBIT',fetcher,()=>at),reader=bybitMarketReader(fetcher,()=>at,queue);
 const attempt=reader.context('BTCUSDT').finally(()=>{finished=true;});
 await allStarted;await new Promise<void>(resolve=>setImmediate(resolve));assert.equal(finished,false);
 release();await assert.rejects(attempt,/MARKET_PUBLIC_RESPONSE_UNAVAILABLE/);
 assert.equal(calls,3);assert.equal(queue.receipt.failures,2);assert.equal(queue.receipt.blockedUntil,now+182000);
});
