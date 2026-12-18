import {test} from 'node:test';
import assert from 'node:assert/strict';
import {aiOpportunityUsesBybit,createAiOpportunityFeed,type AiRosterRow} from '../../supabase/functions/_shared/ai-opportunity-feed.ts';
import {BYBIT_BASIS,BYBIT_IDENTITY,BYBIT_SOURCE} from '../../supabase/functions/_shared/bybit-opportunity-market.ts';
import {observedSignalForexQuote,type SignalForexReader,type SignalForexResult} from '../../supabase/functions/_shared/signal-forex-feed.ts';

const close=Date.parse('2026-12-18T15:00:00Z'),now=close+10_000,width=300_000;
const row=(symbol:string,market:'crypto'|'forex'='forex'):AiRosterRow=>({market,symbol,source_symbol:symbol,enabled:true,position:1});
const quoteAt=new Date(now-1000).toISOString();
function fixture(mutate:(result:SignalForexResult)=>void=()=>{}) {
 let reads=0;
 const reader:SignalForexReader={provider:'oanda',identity:'oanda:practice:owner',configurationError:null,priceBasis:'OANDA practice bid · reference price',
  async load(symbol,frame) {
   reads++;
   const result:SignalForexResult={error:null,source:'oanda_practice_bid:owner',
    candles:Array.from({length:60},(_,i)=>({symbol,market_type:'forex',timeframe:frame,open_time:new Date(close-(60-i)*width).toISOString(),
     open:1.1,high:1.101,low:1.099,close:1.1005,volume:100,source:'oanda_practice_bid:owner'})),
    lineage:{feed_identity:'oanda:practice:owner',last_update_at:quoteAt,bid:1.1004,ask:1.1006,market_open:true,stale:false}};
   mutate(result);return result;
  }};
 return {reader,reads:()=>reads};
}

test('crypto venue preference leaves canonical Forex on its configured analysis source',async()=>{
 const {reader,reads}=fixture();let cryptoRequests=0;
 const feed=createAiOpportunityFeed({}, {now,clock:()=>now,bybit:true,forexReader:reader,requireForexQuote:true,
  fetcher:async()=>{cryptoRequests++;throw Error('Canonical Forex must not call Bybit');}});
 const result=await feed.load(row('EURUSD'),'5m');
 assert.equal(result.error,null);assert.equal(result.feed.provider,'oanda');assert.equal(result.feed.identity,reader.identity);
 assert.equal(result.observation?.source,'SIGNAL_FOREX_READER');assert.equal(result.observation?.symbol,'EURUSD');
 assert.equal(result.forexQuote?.observedAt,quoteAt);assert.equal(result.forexQuote?.bid,1.1004);assert.equal(result.forexQuote?.ask,1.1006);
 assert.equal(result.forexQuote?.spreadBps,(1.1006-1.1004)/1.1004*10_000);
 assert.equal(reads(),1);assert.equal(cryptoRequests,0);
 assert(aiOpportunityUsesBybit(row('BTCUSDT','crypto'),{bybit:true}));
});

test('native Bybit Forex perpetuals remain explicit and cannot silently become broker CFDs',()=>{
 assert(aiOpportunityUsesBybit(row('EURUSDUSDT'),{bybit:true}));
 assert(aiOpportunityUsesBybit(row('XAUUSDT'),{bybit:true}));
 assert(!aiOpportunityUsesBybit(row('EURUSD'),{bybit:true}));
 assert(!aiOpportunityUsesBybit(row('XAUUSD'),{bybit:true}));
 assert(!aiOpportunityUsesBybit(row('EURUSDUSDT'),{bybit:true,forexSource:'configured'}));
});

test('source-bound lifecycle ignores changed discovery preferences and rejects changed broker identity',async()=>{
 const {reader}=fixture();
 const original={source:'SIGNAL_FOREX_READER',provider:reader.provider,identity:reader.identity,priceBasis:reader.priceBasis,
  instrumentType:'FOREX_CFD',observationId:'observed-source',closedAt:new Date(close).toISOString()} as const;
 const feed=createAiOpportunityFeed({}, {now,clock:()=>now,bybit:true,forexSource:'bybit',forexReader:reader});
 assert.equal((await feed.load(row('EURUSD'),'5m',original as never)).error,null);
 assert.equal((await feed.load(row('EURUSD'),'5m',{...original,identity:'oanda:live:another'} as never)).error,'AI_OPPORTUNITY_SOURCE_CHANGED');
 assert(aiOpportunityUsesBybit(row('XAUUSDT'),{forexSource:'configured'},
  {...original,source:BYBIT_SOURCE,provider:'BYBIT',identity:BYBIT_IDENTITY,priceBasis:BYBIT_BASIS,instrumentType:'USDT_PERPETUAL'}));
});

test('missing or unusable Forex quote is never reconstructed from a candle',async()=>{
 const cases:[(r:SignalForexResult)=>void,string][]=[
  [r=>{delete r.lineage;},'SIGNAL_FOREX_OBSERVED_QUOTE_REQUIRED'],
  [r=>{r.lineage!.last_update_at=new Date(now-120001).toISOString();},'SIGNAL_FOREX_OBSERVED_QUOTE_INVALID'],
  [r=>{r.lineage!.ask=1.09;},'SIGNAL_FOREX_OBSERVED_QUOTE_INVALID'],
  [r=>{r.lineage!.last_update_at=new Date(now+1).toISOString();},'SIGNAL_FOREX_OBSERVED_QUOTE_INVALID'],
  [r=>{r.lineage!.market_open=false;},'SIGNAL_FOREX_OBSERVED_QUOTE_INVALID'],
  [r=>{r.lineage!.feed_identity='oanda:practice:another';},'SIGNAL_FOREX_OBSERVED_QUOTE_IDENTITY_MISMATCH'],
 ];
 for(const [mutate,error] of cases){
  const {reader}=fixture(mutate),result=await createAiOpportunityFeed({}, {now,clock:()=>now,bybit:true,forexReader:reader,requireForexQuote:true}).load(row('EURUSD'),'5m');
  assert.equal(result.error,error);assert.equal(result.observation,null);assert.equal(result.forexQuote,undefined);
 }
});

test('MT5 quote metadata uses the bound owner feed and preserves observation time',()=>{
 const reader:SignalForexReader={provider:'mt5',identity:'mt5:owner',configurationError:null,priceBasis:'MT5 owner feed bid · reference price',load:async()=>{throw Error('unused');}};
 const result:SignalForexResult={source:'mt5_hashibridge',error:null,candles:[],lineage:{feed_identity:'owner',last_update_at:quoteAt,bid:153.12,ask:153.13,market_open:true,stale:false}};
 const quote=observedSignalForexQuote(reader,result,'USDJPY',now);
 assert.equal(quote.identity,'mt5:owner');assert.equal(quote.observedAt,quoteAt);assert.equal(quote.symbol,'USDJPY');
 assert.equal(Object.hasOwn(quote,'commission'),false);assert.equal(Object.hasOwn(quote,'funding'),false);
});
