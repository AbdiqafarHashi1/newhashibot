import {test} from 'node:test';
import assert from 'node:assert/strict';
import {opportunity,SOURCE_AT,bar,feed} from './aiOpportunity.fixtures.ts';
import {advanceAiOpportunity,initialAiOpportunityState} from '../../supabase/functions/_shared/ai-opportunity-lifecycle.ts';
import {renderAiOpportunity} from '../../supabase/functions/_shared/ai-opportunity-publication.ts';
import {subscriberCopySafe,subscriberPrice} from '../../supabase/functions/_shared/subscriber-copy.ts';
import {PublicMarketQueue} from '../../supabase/functions/_shared/opportunity-transport.ts';
import {binanceTestnetFunding,binanceDemoReserveBps,assertSampleBook} from '../../supabase/functions/_shared/binance-demo-sampling.ts';
import {BYBIT_SOURCE,BYBIT_IDENTITY,BYBIT_BASIS} from '../../supabase/functions/_shared/bybit-opportunity-market.ts';
import {observeBinanceSamples} from '../../supabase/functions/_shared/binance-sampling-monitor.ts';

test('Telegram prices use compact levels without merging stops and entries',()=>{
 assert.equal(subscriberPrice(47005.3493,'BTCUSDT'),'47,005.35');
 assert.equal(subscriberPrice(59.1849286,'SOLUSDT'),'59.185');
 assert.equal(subscriberPrice(0.591929286,'DOTUSDT'),'0.5919');
 assert.equal(subscriberPrice(0.00002345123,'TINYUSDT'),'0.00002345');
 assert.equal(subscriberPrice(1.08452873,'EURUSD'),'1.08453');
 assert.equal(subscriberPrice(158.19459,'USDJPY'),'158.195');
 const levels=[0.59193,0.59194];
 assert.equal(new Set(levels.map(v=>subscriberPrice(v,'DOTUSDT',levels))).size,2);
 assert.throws(()=>subscriberPrice(Infinity));
});
async function timeout(exit:number,side:'buy'|'sell'='buy',takePart=false){
 const sell=side==='sell',plan=await opportunity({maxHoldBars:1,side,...(sell?{confirmation:{kind:'CLOSED_CANDLE' as const,operator:'BELOW' as const,price:100},stop:105,tp1:95,tp2:90}:{})});
 const t=SOURCE_AT+300000,now=t+310000;
 const active=advanceAiOpportunity(plan,initialAiOpportunityState(plan),feed(plan,t+10000,[bar(t,100,102,98,sell?99:101)],100),t+10000);
 const wrap=(event:any,state:any)=>({allowed:true,opportunity_id:plan.id,plan_hash:plan.provenance.planHash,event_id:event.id,plan,state,event,current_status:state.status});
 const entry=renderAiOpportunity(wrap(active.events.find(e=>e.type==='ACTIVE'),active.state),'vip_crypto',t+10000);
 assert.match(entry,/Entry until.*\n⏱ Time exit .*max hold 5m/);
 const result=advanceAiOpportunity(plan,active.state,feed(plan,now,[bar(t+300000,100,takePart?106:103,98,exit)]),now);
 const event=result.events.find(e=>e.type==='TIMEOUT')!,payload=wrap(event,result.state);
 const text=renderAiOpportunity(payload,'vip_crypto',now);
 assert.ok(subscriberCopySafe(text));assert.match(text,/Signal closed[\s\S]*before costs[\s\S]*Check your exchange/);
 assert.throws(()=>renderAiOpportunity({...payload,event:{...event,price:null}},'vip_crypto',now));
 assert.throws(()=>renderAiOpportunity({...payload,event:{...event,at:new Date(t+10000).toISOString()}},'vip_crypto',now));
 return text;
}
test('time exits report short and long moves, near-flat outcomes and weighted partial targets',async()=>{
 assert.match(await timeout(101),/Gain <b>\+1.00%/);
 assert.match(await timeout(101,'sell'),/Loss <b>−1.00%/);
 assert.match(await timeout(99,'sell'),/Gain <b>\+1.00%/);
 assert.match(await timeout(100.0002),/Near flat <b>up under 0\.01%/);
 assert.match(await timeout(99.99998),/Near flat <b>down under 0\.01%/);
 assert.match(await timeout(100),/Near flat <b>0%/);
 assert.match(await timeout(102,'buy',true),/Runner exit[\s\S]*TP1[\s\S]*\+3.50%/);
});
test('discovery spacing limits bursts and rechecks the circuit without pacing executable quotes',async()=>{
 let t=SOURCE_AT;const calls:number[]=[];
 const q=new PublicMarketQueue('BYBIT',async()=>{calls.push(t);return Response.json({retCode:0});},()=>t,{},async ms=>{t+=ms;});
 q.paceDiscoveryCandles();
 for(const path of ['kline','kline','kline','tickers'])await q.read(path,new URLSearchParams());
 assert.deepEqual(calls.map(s=>s-SOURCE_AT),[0,180,360,360]);
 q.failed('MARKET_RATE_LIMIT',t+60000);
 await assert.rejects(q.read('kline',new URLSearchParams()),/CIRCUIT/);assert.equal(calls.length,4);
});
test('other testnet origins retain the full ceiling and require fresh symbol evidence',async()=>{
 const symbol='BTCUSDT',now=SOURCE_AT,next=now+3600000;
 const receipt=await binanceTestnetFunding(symbol,async(url,init)=>{
  assert.equal(String(url),'https://demo-fapi.binance.com/fapi/v1/premiumIndex?symbol=BTCUSDT');assert.equal(init?.headers,undefined);assert.equal(init?.redirect,'error');
  return Response.json({symbol,time:now,nextFundingTime:next,lastFundingRate:'0.0001'});
 },()=>now);
 const p:any={market:'crypto',sourceSymbol:symbol,timeframe:'5m',maxHoldBars:11,source:{source:'BYBIT_LINEAR_KLINES',provider:'BYBIT',instrumentType:'USDT_PERPETUAL'},decision:{schema:'bybit-decision/v1',maxFundingBps:2}};
 const cost={binanceFunding:receipt};assert.equal(binanceDemoReserveBps(p,cost,now),0);
 p.maxHoldBars=12;assert.equal(binanceDemoReserveBps(p,cost,now),2);
 assert.throws(()=>binanceDemoReserveBps(p,cost,now+31000),/UNAVAILABLE/);
 p.maxHoldBars=36;assert.throws(()=>binanceDemoReserveBps(p,cost,now),/CEILING/);
 assert.throws(()=>binanceDemoReserveBps(p,{binanceFunding:{...receipt,symbol:'SOLUSDT'}},now),/UNAVAILABLE/);
});
test('owner Binance estimates the BTC swing from same-testnet settlements and the next scheduled funding',async()=>{
 const symbol='BTCUSDT',now=Date.parse('2026-12-21T05:00:04Z'),hour=3600000,start=Date.parse('2026-12-21T00:00:00Z');
 const p:any={origin:'STRATEGY_GPT',market:'crypto',sourceSymbol:symbol,timeframe:'1h',maxHoldBars:48,
  source:{provider:'BYBIT',source:'BYBIT_LINEAR_KLINES',instrumentType:'USDT_PERPETUAL'},decision:{schema:'bybit-decision/v1',maxFundingBps:30}};
 const premium={symbol,time:now-500,nextFundingTime:start+8*hour,lastFundingRate:'-0.0001'};
 const settled={symbol,fundingTime:start+1,fundingRate:'0.00009300',rateType:'Regular'};
 const previous={...settled,fundingTime:start-8*hour};
 const urls:string[]=[];
 const read=async(rows:any,plan=p,index=premium)=>{
  urls.length=0;
  const receipt=await binanceTestnetFunding(symbol,async(url,init)=>{
   urls.push(String(url));
   if(urls.at(-1)?.includes('premiumIndex'))return Response.json(index);
   if(init?.method!=='GET'||init.redirect!=='error'||init.headers)throw Error('UNEXPECTED_FUNDING_REQUEST');
   if(rows===null)throw Error('timeout');
   return rows instanceof Response?rows:Response.json(rows);
  },()=>now,plan);
  return ()=>binanceDemoReserveBps(plan,{binanceFunding:receipt},now);
 };
 const valid=await read([settled,previous]);
 assert.deepEqual(urls,[
  'https://demo-fapi.binance.com/fapi/v1/premiumIndex?symbol=BTCUSDT',
  'https://demo-fapi.binance.com/fapi/v1/fundingRate?symbol=BTCUSDT&limit=2'
 ]);
 assert(Math.abs(valid()-6)<1e-9); // six 1 bp payments, not 46
 for(const rows of [null,[],[settled],[previous,previous],[previous,settled,settled],
  [previous,{...settled,symbol:'ETHUSDT'}],[previous,{...settled,rateType:'Special'}],
  [previous,{...settled,fundingRate:'invalid'}],[previous,{...settled,fundingTime:now+1}],
  [previous,{...settled,fundingTime:start+hour}],Response.json({}, {status:429})])
  assert.throws(await read(rows),/FUNDING_CEILING_EXCEEDED/);
 await assert.rejects(read([previous,settled],p,{...premium,time:now-30001}),/FUNDING_UNAVAILABLE/);
 const scalp=await read([previous,settled],{...p,timeframe:'5m',maxHoldBars:6});
 assert.equal(scalp(),0);assert.equal(urls.length,1);
 const other=await read([previous,settled],{...p,origin:'OTHER'});
 assert.throws(other,/FUNDING_CEILING/);assert.equal(urls.length,1);
});

test('legacy receipts without a schedule use hourly exposure on all three horizons',()=>{
 const now=Date.parse('2026-12-20T07:31:25Z'),symbol='LINKUSDT';
 const cost={binanceFunding:{schema:'binance-testnet-funding/v1' as const,symbol,observedAt:'2026-12-20T07:31:23Z',
  nextFundingAt:'2026-12-20T08:00:00Z',rate:.0001}};
 const p:any={origin:'STRATEGY_GPT',market:'crypto',sourceSymbol:symbol,timeframe:'15m',maxHoldBars:16,
  source:{provider:'BYBIT',source:'BYBIT_LINEAR_KLINES',instrumentType:'USDT_PERPETUAL'},decision:{schema:'bybit-decision/v1',maxFundingBps:30}};
 const estimate=()=>binanceDemoReserveBps(p,cost,now);
 assert.equal(estimate(),4);
 cost.binanceFunding.rate=-.0001;
 assert.equal(estimate(),4);
 p.timeframe='5m';p.maxHoldBars=5;assert.equal(estimate(),0);
 p.maxHoldBars=12;assert.equal(estimate(),1);
 cost.binanceFunding.nextFundingAt=new Date(now+3600000).toISOString();assert.equal(estimate(),1);
 p.timeframe='1h';p.maxHoldBars=48;assert.throws(estimate,/CEILING/);
 cost.binanceFunding.rate=.00005;assert(Math.abs(estimate()-24)<1e-9);
 cost.binanceFunding.rate=0;assert.equal(estimate(),0);
 cost.binanceFunding.observedAt=new Date(now-30001).toISOString();assert.throws(estimate,/UNAVAILABLE/);
});

test('an empty approval list does no external work, and monitor calls bind one exact account',async()=>{
 const data:any[]=[],sent:any[]=[];
 const db={rpc:async(n:string)=>{assert.equal(n,'binance_sampling_monitor_accounts');return {data};},functions:{invoke:async(name:string,opts:any)=>{assert.equal(name,'binance-testnet-monitor');sent.push(opts.body);return {data:{success:true}};}}};
 await observeBinanceSamples(db);assert.equal(sent.length,0);
 data.push({customer_id:'owner',account_id:'test',execution_instance_id:'connection',execution_account_id:'account'});
 await observeBinanceSamples(db,()=>({}));assert.deepEqual(sent,[{source:'approved_binance_testnet_watch',...data[0]}]);
 data[0].execution_instance_id=null;await assert.rejects(observeBinanceSamples(db,()=>({})));assert.equal(sent.length,1);
});
test('final executable testnet gold side must have depth, a current reference and a valid spread, basis and entry range',()=>{
 const now=SOURCE_AT,expiresAt=new Date(now+10000).toISOString();
 const ref={price:100,observedAt:new Date(now).toISOString(),expiresAt,maximumBasisBps:5};
 const p:any={side:'buy',sourceSymbol:'XAUUSDT',symbol:'XAUUSDT',origin:'STRATEGY_GPT',market:'forex',stop:99,tp1:101,
  source:{provider:'BYBIT',source:BYBIT_SOURCE,instrumentType:'USDT_PERPETUAL',identity:BYBIT_IDENTITY,priceBasis:BYBIT_BASIS},
  expiresAt,decision:{schema:'bybit-decision/v1',rankExpiresAt:expiresAt,maxSpreadBps:4},collaboration:{schema:"strategy-gpt-collaboration/v1",entryLow:99.98,entryHigh:100.02}};
 const book={symbol:p.symbol,time:now,bidPrice:'99.99',askPrice:'100.01',askQty:'3',bidQty:'1'};
 assertSampleBook(p,ref,book,2,now);
 for(const bad of [{time:now-15001},{symbol:'ETHUSDT'},{askQty:'1'},{bidPrice:'99.9'},{askPrice:'100.03'},{time:now+1}])assert.throws(()=>assertSampleBook(p,ref,{...book,...bad},2,now));
 assert.throws(()=>assertSampleBook(p,{...ref,price:100.1},book,2,now),/PRICE_RANGE/);
 assert.throws(()=>assertSampleBook(p,ref,book,2,now+10000));
 assert.throws(()=>assertSampleBook(p,ref,{...book,bidPrice:100.02,askPrice:100.03},2,now),/PRICE_RANGE/);
 p.side='sell';p.stop=101;p.tp1=99;assertSampleBook(p,ref,book,1,now);assert.throws(()=>assertSampleBook(p,ref,book,2,now));
});

test('approved crypto testnet can follow a 9bp difference only with a confirmed strategy bracket and valid basis',()=>{
 const now=SOURCE_AT,expiresAt=new Date(now+10000).toISOString();
 const ref={price:100,observedAt:new Date(now).toISOString(),expiresAt,maximumBasisBps:50};
 const plan:any={side:'buy',sourceSymbol:'BTCUSDT',origin:'STRATEGY_GPT',market:'crypto',stop:99,tp1:101,expiresAt,
   decision:{schema:'bybit-decision/v1',rankExpiresAt:expiresAt,maxSpreadBps:4},collaboration:{schema:'strategy-gpt-collaboration/v1',entryLow:99,entryHigh:100.1}};
 const book={symbol:'BTCUSDT',time:now,bidPrice:'100.08',askPrice:'100.09',askQty:'3',bidQty:'1'};
 assertSampleBook(plan,ref,book,2,now);
 assert.throws(()=>assertSampleBook(plan,{...ref,maximumBasisBps:5},book,2,now),/PRICE_RANGE/);
 assert.throws(()=>assertSampleBook({...plan,collaboration:{entryLow:99,entryHigh:100.08}},ref,book,2,now),/PRICE_RANGE/);
 assert.throws(()=>assertSampleBook({...plan,tp1:100.09},ref,book,2,now),/PRICE_RANGE/);
 assert.throws(()=>assertSampleBook({...plan,origin:'AI_ORIGIN'},ref,book,2,now),/PRICE_RANGE/);
});
