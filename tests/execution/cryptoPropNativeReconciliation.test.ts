import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {BybitExchangeProvider} from '../../v2/execution/adapters/bybit/provider.js';
import {binancePropBracketCapability} from '../../v2/execution/adapters/binance/index.js';
import {BybitNativeVenue} from '../../v2/execution/prop-native/bybit.js';
import {NativeReconciler,withSixR,type Evidence,type Intent,type Journal,type NativeVenue} from '../../v2/execution/prop-native/reconciliation.js';
import {VenueJournal} from '../../v2/execution/prop-native/state.js';
import {NativePropWorker} from '../../v2/execution/prop-native/worker.js';

const intent=withSixR({strategy:'G',symbol:'BTCUSDT',side:'long',quantity:0.01,
  reference:100000,stopLoss:99000,tick:0.1,clientOrderId:'hb-smoke-fixture'});
const clone=<T>(value:T)=>structuredClone(value);
function fakeClock() {
  let now=0;
  return {now:()=>now,sleep:async (ms:number)=>{now+=ms;}};
}
const filled=()=>({terminal:true,filled:intent.quantity});
const position=(qty=intent.quantity)=>({side:'long' as const,quantity:qty,mark:100000,stop:0,target:0});
const empty=():Evidence=>({order:null,position:null,stopActive:false,targetActive:false,workingConditions:0});

test('async acknowledgement persists before sending, then verifies both venue protections', async () => {
  let sent=false, protect=0, written:Journal | undefined;
  const clock=fakeClock();
  const venue:NativeVenue={
    assertFlat:async()=>{},
    submit:async()=>{assert.equal(written?.status,'pending');sent=true;throw new Error('timeout after acceptance');},
    inspect:async()=>clock.now()<4000?empty():{
      order:filled(),position:{...position(),stop:99000,target:106000},stopActive:true,targetActive:true,workingConditions:2},
    protect:async()=>{protect++;},cancel:async()=>assert.fail('unexpected cancel'),reduceOnly:async()=>assert.fail('unexpected close'),
  };
  const worker=new NativeReconciler(venue,async s=>{written=clone(s);},clock);
  const result=await worker.start(intent);
  assert.equal(result.status,'protected');
  assert.equal(clock.now(),4000);
  assert.equal(protect,0);
  assert.equal(sent,true);
});

test('two missing-protection repairs lead to a size-bounded reduce-only close', async () => {
  let repairs=0, closed=false;
  const events:string[]=[];
  const venue:NativeVenue={
    assertFlat:async()=>{},submit:async()=>{},
    inspect:async()=>({order:filled(),position:closed?null:position(),stopActive:false,targetActive:false,workingConditions:0}),
    protect:async()=>{repairs++;events.push('repair');},cancel:async()=>assert.fail('terminal order should not cancel'),
    reduceOnly:async(_,p)=>{assert.equal(p.quantity,intent.quantity);events.push('reduce');closed=true;},
  };
  const worker=new NativeReconciler(venue,async()=>{},fakeClock());
  const outcome=await worker.start(intent);
  assert.equal(repairs,2);
  assert.deepEqual(events,['repair','repair','reduce']);
  assert.equal(outcome.status,'flat_after_recovery');
  assert.match(outcome.alerts[0].text,/two repairs/);
});

test('terminal partial fill is flattened for its actual quantity', async () => {
  let closed=false;
  const venue:NativeVenue={
    assertFlat:async()=>{},submit:async()=>{},
    inspect:async()=>({order:{terminal:true,filled:.004},position:closed?null:position(.004),stopActive:false,targetActive:false,workingConditions:0}),
    protect:async()=>assert.fail('partial fill failed size verification'),cancel:async()=>{},
    reduceOnly:async(_,p)=>{assert.equal(p.quantity,.004);closed=true;},
  };
  const result=await new NativeReconciler(venue,async()=>{},fakeClock()).start(intent);
  assert.equal(result.status,'flat_after_recovery');
});

test('unfilled limit times out, cancels and verifies flat; Binance has no atomic entry', async () => {
  let canceled=false;
  const clock=fakeClock();
  const venue:NativeVenue={
    assertFlat:async()=>{},submit:async()=>{},inspect:async()=>({...empty(),order:{terminal:canceled,filled:0}}),
    protect:async()=>assert.fail('unexpected repair'),cancel:async()=>{assert.ok(clock.now()>=15000);canceled=true;},
    reduceOnly:async()=>assert.fail('no position to close'),
  };
  const result=await new NativeReconciler(venue,async()=>{},clock).start({...intent,limitPrice:intent.reference});
  assert.equal(result.status,'flat_after_recovery');
  assert.equal(canceled,true);
  assert.equal(binancePropBracketCapability.atomicEntry,false);
});

test('mock Bybit transport checks actual attached order IDs, G trail and journal reload', async () => {
  let opened=false, stop=99000, target=106000;
  const writes:Record<string,unknown>[]=[];
  const transport:typeof fetch=async (input,options)=>{
    const url=new URL(String(input)); const query=url.searchParams;
    assert.equal(url.origin,'https://api-demo.bybit.com');
    const get=(result:unknown)=>Response.json({retCode:0,retMsg:'OK',result});
    if (options?.method==='POST') {
      const p=JSON.parse(String(options.body)); writes.push(p);
      if (url.pathname==='/v5/order/create') {
        assert.equal(p.tpslMode,'Full'); assert.equal(p.stopLoss,'99000'); assert.equal(p.takeProfit,'106000');
        opened=true;
        return get({orderId:'fixture',orderLinkId:intent.clientOrderId});
      }
      assert.equal(url.pathname,'/v5/position/trading-stop');
      stop=Number(p.stopLoss); target=Number(p.takeProfit);
      return get({});
    }
    if (url.pathname==='/v5/position/list') return get({list:opened?[{
      positionIdx:0,symbol:intent.symbol,side:'Buy',size:'0.01',markPrice:'100000',stopLoss:String(stop),takeProfit:String(target),
    }]:[]});
    if (query.get('orderLinkId')) return get({list:opened?[{
      symbol:intent.symbol,orderLinkId:intent.clientOrderId,orderStatus:'Filled',cumExecQty:'0.01',
    }]:[]});
    if (query.get('orderFilter')==='StopOrder') return get({list:opened?Object.entries({StopLoss:stop,TakeProfit:target})
      .map(([type, price])=>({symbol:intent.symbol,positionIdx:0,side:'Sell',parentOrderLinkId:intent.clientOrderId,
        stopOrderType:type,orderStatus:'Untriggered',orderType:'Market',triggerBy:'MarkPrice',triggerPrice:price,qty:'0.01'})):[]});
    return get({list:[]});
  };
  const tmp=await mkdtemp(join(tmpdir(),'prop-native-'));
  try {
    const path=join(tmp,'bot_state.json'), journal=new VenueJournal(path);
    const venue=new BybitNativeVenue(new BybitExchangeProvider({environment:'demo',apiKey:'fake',apiSecret:'fake',fetchImpl:transport}));
    const dry=new NativePropWorker(venue,journal);
    assert.equal((await dry.submit(intent)).status,'dry_run');
    assert.equal(writes.length,0);
    const worker=new NativePropWorker(venue,journal,false);
    assert.equal((await worker.submit(intent)).status,'protected');
    const restarted=new NativePropWorker(venue,new VenueJournal(path),false);
    assert.equal((await restarted.resume())?.status,'protected');
    const out=await restarted.hourly({closedAt:3600000,direction:'long',supertrend:99500});
    assert.equal(out?.status,'protected');
    const saved=JSON.parse(await readFile(path,'utf8')) as Journal;
    assert.equal(saved.intent.stopLoss,99500);
    assert.equal(saved.intent.takeProfit,106000);
    assert.equal(saved.lastConfirmedHour,3600000);
    await restarted.hourly({closedAt:7200000,direction:'long',supertrend:99200});
    assert.equal(writes.length,2);
  } finally {
    await rm(tmp,{recursive:true,force:true});
  }
});
