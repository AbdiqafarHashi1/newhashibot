import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createDemoPreflight} from '../../supabase/functions/_shared/strategy-demo-preflight.ts';
import {currentBinanceSandboxRule,binanceInstrumentRule} from '../../supabase/functions/_shared/automatic-symbol-rules.ts';
import {BYBIT_SOURCE,BYBIT_IDENTITY,BYBIT_BASIS,type BybitBook} from '../../supabase/functions/_shared/bybit-opportunity-market.ts';
import type {StrategyCandidate,StrategyAdmission,StrategyAdmissionPolicy} from '../../supabase/functions/_shared/strategy-gpt-candidates.ts';

const now=Date.parse('2030-01-02T00:00:10Z'),symbol='BTCUSDT';
const c={source:{source:BYBIT_SOURCE,provider:'BYBIT',identity:BYBIT_IDENTITY,priceBasis:BYBIT_BASIS},
 market:'crypto',symbol,sourceSymbol:symbol,side:'buy',confirmedAt:now-8000,entryExpiresAt:now+82000} as StrategyCandidate;
const a={eligible:true,entryLow:99.95,entryHigh:100.1} as StrategyAdmission;
const p={maximumSpreadBps:10,quoteMaxAgeMs:15000} as StrategyAdmissionPolicy;
const bybit={symbol,bid:99.99,ask:100,at:now-10} as BybitBook;
const instrument={symbol,status:'TRADING',contractType:'PERPETUAL',quoteAsset:'USDT',untrusted:'do not store',filters:[
 {filterType:'PRICE_FILTER',tickSize:'0.01'},{filterType:'MARKET_LOT_SIZE',minQty:'0.001',maxQty:'500',stepSize:'0.001'},
 {filterType:'MIN_NOTIONAL',notional:'5'}]};
const gold={...instrument,symbol:'XAUUSDT',pair:'XAUUSDT',contractType:'TRADIFI_PERPETUAL',baseAsset:'XAU',
 underlyingType:'COMMODITY',marginAsset:'USDT',orderTypes:['MARKET','STOP_MARKET','TAKE_PROFIT_MARKET','LIMIT']};
const quote={symbol,time:now-15,bidPrice:'100.00',askPrice:'100.01',bidQty:'12',askQty:'11',untrusted:'do not store'};
const active={rpc:async()=>({data:{bybit:'FRESH',binance:'STALE',id:'do not store'}})};
const owner={accountId:'owner',signalId:'signal'};
const noNetwork:typeof fetch=async()=>{throw Error('unexpected network');};

test('read the public testnet book and filters once in parallel, reusing Bybit and keeping preflight advisory',async()=>{
 const calls:string[]=[],rpc:string[]=[];
 const demo=createDemoPreflight({rpc:(name:string)=>{rpc.push(name);return active.rpc();}},true,async(url,opts)=>{
  calls.push(String(url));assert.equal(opts?.method,'GET');assert.equal(opts?.redirect,'error');assert.equal(opts?.headers,undefined);
  return Response.json(String(url).endsWith('/exchangeInfo')?{symbols:[instrument]}:quote);
 },()=>now);
 demo.start(c);demo.start(c);
 const receipt=await demo.snapshot(c,bybit,a,p);
 assert.equal(receipt?.bybit.status,'SOURCE_BOOK');assert.equal(receipt?.bybit.proof,'FRESH');
 assert.equal(receipt?.binance.status,'IN_RANGE');assert.equal(receipt?.binance.proof,'STALE');
 assert.ok(receipt?.binance.rule);assert.equal(JSON.stringify(receipt).includes('do not store'),false);
 assert.deepEqual(calls.sort(),['https://demo-fapi.binance.com/fapi/v1/exchangeInfo','https://demo-fapi.binance.com/fapi/v1/ticker/bookTicker?symbol=BTCUSDT']);
 assert.deepEqual(rpc,['owner_demo_preflight_status']);
 const db={rpc:async(name:string,args:any)=>{
  assert.equal(name,'owner_demo_preflight_rule');assert.deepEqual(args,{p_account:'owner',p_signal:'signal',p_symbol:symbol});
  return {data:receipt.binance.rule};
 }};
 const row=await currentBinanceSandboxRule(db,symbol,now,noNetwork,'testnet',owner);
 assert.equal(row.tick_size,0.01);assert.equal(row.min_qty,0.001);assert.equal(row.min_notional,5);
 assert.equal(row.environment,'testnet');assert.equal(row.symbol,symbol);
});

test('separate quote quality from signal approval, using the executable side and never changing the entry bounds',async()=>{
 const approved=Object.freeze({...a});
 for(const [override,status] of [
  [{bidPrice:'99.80',askPrice:'99.81'},'PRICE_RANGE'],[{askPrice:'100.9'},'SPREAD'],
  [{bidPrice:'98.00',askPrice:'98.01'},'BASIS'],[{time:now+1},'STALE'],[{time:now-15001},'STALE'],
  [{askQty:'0'},'UNAVAILABLE'],[{symbol:'ETHUSDT'},'UNAVAILABLE'],[{bidPrice:'100.05'},'UNAVAILABLE'],
 ] as const){
  const demo=createDemoPreflight(active,true,async()=>Response.json({...quote,...override}),()=>now);
  demo.start(c);
  const receipt=await demo.snapshot(c,bybit,approved,p);
  assert.equal(receipt?.binance.status,status);assert.equal(receipt?.binance.rule,undefined);
 }
 const sell={...c,side:'sell' as const},demo=createDemoPreflight(active,true,async()=>Response.json({...quote,bidPrice:'99.94'}),()=>now);
 demo.start(sell);assert.equal((await demo.snapshot(sell,bybit,approved,p))?.binance.status,'PRICE_RANGE');
});

test('no calls for disabled, non-native or expired candidates, no public requests for unknown or inactive grants',async()=>{
 let count=0;
 const db={rpc:()=>{count++;throw Error('unexpected');}};
 const read:typeof fetch=async()=>{count++;throw Error('unexpected');};
 for(const [enabled,candidate] of [[false,c],[true,{...c,market:'forex'}],[true,{...c,sourceSymbol:'XAUUSDT'}],
  [true,{...c,entryExpiresAt:now}],[true,{...c,source:{...c.source,identity:'unknown'}}]] as const){
  const demo=createDemoPreflight(db,enabled,read,()=>now);
  demo.start(candidate);assert.notEqual((await demo.snapshot(candidate,bybit,a,p))?.binance.status,'IN_RANGE');
 }
 for(const unknown of [{},{rpc(){throw Error('unknown RPC');}},{rpc:async()=>({data:{binance:'INACTIVE'}})}]){
  const demo=createDemoPreflight(unknown,true,read,()=>now);demo.start(c);
  assert.equal((await demo.snapshot(c,bybit,a,p))?.binance.status,'NOT_CHECKED');
 }
 assert.equal(count,0);
});

test('a hung public book cannot delay publication indefinitely and rate limits end the pass',async()=>{
 const slow=createDemoPreflight(active,true,async()=>new Promise<Response>(()=>{}),()=>now);
 slow.start(c);
 const receipt=await slow.snapshot(c,bybit,a,p);
 assert.equal(receipt?.binance.status,'TIMEOUT');
 let calls=0;
 const limited=createDemoPreflight(active,true,async()=>{calls++;return new Response('',{status:429});},()=>now);
 limited.start(c);assert.equal((await limited.snapshot(c,bybit,a,p))?.binance.status,'UNAVAILABLE');
 limited.start({...c,symbol:'ETHUSDT',sourceSymbol:'ETHUSDT'});
 await Promise.resolve();assert.equal(calls,2);
});

test('misbound, stale or missing hints fall back to ordinary contract lookup. Live and unrelated accounts skip the hint',async()=>{
 let reads=0;
 const cached={last_synced_at:new Date(now).toISOString()},query={select(){return this;},eq(){return this;},async maybeSingle(){return {data:cached};}};
 for(const hint of [null,{at:now,instrument,environment:'live'},{at:now-60001,instrument,environment:'testnet'},
  {at:now+1,instrument,environment:'testnet'},{at:now,instrument:{...instrument,symbol:'ETHUSDT'},environment:'testnet'},
  {at:now,instrument:{...instrument,filters:[]},environment:'testnet'}]){
  const db={from:()=>query,rpc:async()=>{reads++;return {data:hint};}};
  assert.equal(await currentBinanceSandboxRule(db,symbol,now,noNetwork,'testnet',owner),cached);
  assert.equal(await currentBinanceSandboxRule(db,symbol,now,noNetwork,'live',owner),cached);
  assert.equal(await currentBinanceSandboxRule(db,symbol,now,noNetwork,'testnet'),cached);
 }
 assert.equal(reads,6);
});

test('four linear candidates get independent testnet symbol and order-book checks, never aliases',async()=>{
 for(const name of ['XAUUSDT','EURUSDUSDT','GBPUSDUSDT','USDJPYUSDT']){
  for(const listed of [false,true]){
   const item:StrategyCandidate={...c,market:'forex',symbol:name,sourceSymbol:name};
   const calls:string[]=[];
   const demo=createDemoPreflight(active,true,async(url,opts)=>{
    const u=String(url);calls.push(u);assert.equal(opts?.method,'GET');
    if(u.endsWith('exchangeInfo'))return Response.json({symbols:[listed&&name===gold.symbol?gold:{...instrument,symbol:listed?name:'EURUSDT'}]});
    assert.ok(u.endsWith('symbol='+name));
    return listed?Response.json({...quote,symbol:name}):new Response('',{status:400});
   },()=>now);
   demo.start(item);const r=await demo.snapshot(item,{...bybit,symbol:name},a,p);
   assert.ok(calls.every(u=>u.startsWith('https://demo-fapi.binance.com/')));
   assert.equal(r?.binance.rule?.instrument.symbol,listed?name:undefined);
   if(name===gold.symbol&&listed){
    const hint=r?.binance.rule!;
    assert.equal(hint.instrument.contractType,gold.contractType);
    assert.equal(JSON.stringify(hint).includes('do not store'),false);
    const rule=await currentBinanceSandboxRule({rpc:async()=>({data:hint})},name,now,noNetwork,'testnet',{...owner,gold:true});
    assert.equal(rule.raw_exchange_info.baseAsset,'XAU');
   }
   assert.equal(r?.bybit.status,'SOURCE_BOOK');
  }
 }
});

test('gold requires exact demo-only metadata and both protective order types at every read',async()=>{
 const name=gold.symbol;
 const decode=(x:unknown)=>binanceInstrumentRule([x],name,now,'testnet',true);
 assert.equal(decode(gold).tick_size,.01);
 assert.throws(()=>binanceInstrumentRule([gold],name,now,'testnet'));
 assert.throws(()=>binanceInstrumentRule([gold],name,now,'live',true));
 assert.throws(()=>binanceInstrumentRule([{...gold,symbol}],symbol,now,'testnet',true));
 for(const other of [{contractType:'PERPETUAL'},{marginAsset:'USDC'},{underlyingType:'COIN'},{baseAsset:'XAG'},
  {pair:'XAGUSDT'},{quoteAsset:'BUSD'},{orderTypes:['MARKET','STOP_MARKET']},{status:'SETTLING'}]){
  assert.throws(()=>decode({...gold,...other}));
 }
 let reads=0;
 const cached={...decode(gold),tick_size:99};
 const db={rpc:async()=>({data:null}),from:()=>db,select:()=>db,eq:()=>db,maybeSingle:async()=>({data:cached})};
 const refetch:typeof fetch=async()=>{reads++;return Response.json({symbols:[gold]});};
 const read=()=>currentBinanceSandboxRule(db,name,now,refetch,'testnet',{...owner,gold:true});
 assert.equal((await read()).tick_size,.01);assert.equal(reads,0);
 cached.raw_exchange_info={...gold,contractType:'PERPETUAL'};
 assert.equal((await read()).raw_exchange_info.contractType,gold.contractType);assert.equal(reads,1);
 await assert.rejects(currentBinanceSandboxRule(db,name,now,refetch,'testnet',owner),/NOT_TRADABLE/);
});
