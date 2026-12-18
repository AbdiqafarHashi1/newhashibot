import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readBybitAccountObservation, refreshBybitAccountAfterManagement, bybitMonitorFleetStatus } from '../../supabase/functions/_shared/bybit-account-observation.ts';
import {createAiCryptoNativeVenue} from '../../supabase/functions/_shared/ai-crypto-native-venue.ts';

const beforeAt='2030-01-01T09:00:00.000Z',afterAt='2030-01-01T09:00:02.000Z';
const wallet=(balance:string,margin='10')=>({list:[{accountType:'UNIFIED',totalWalletBalance:balance,totalEquity:balance,totalAvailableBalance:balance,totalInitialMargin:margin,totalPerpUPL:'0',coin:[{coin:'USDT',walletBalance:balance,equity:balance}]}]});
const position={symbol:'BTCUSDT',positionIdx:0,side:'Buy',size:'0.001',avgPrice:'90000',markPrice:'90000',leverage:'10',unrealisedPnl:'0'};
const stop={symbol:'BTCUSDT',orderId:'stop',orderStatus:'Untriggered',reduceOnly:true,qty:'0.001',triggerPrice:'89000'};
const open=()=>({wallet:wallet('1000'),positions:[position],orders:[stop],observedAt:beforeAt});

test('post-management close rereads balance, flat position and cleared orders before publishing new evidence',async()=>{
  const before=open(),original=structuredClone(before),calls:string[]=[];
  const after=await refreshBybitAccountAfterManagement(before,1,async(path,params)=>{
    calls.push(path);
    if(path.endsWith('wallet-balance')){assert.equal(params.accountType,'UNIFIED');return wallet('1008','0');}
    assert.equal(params.category,'linear');assert.equal(params.settleCoin,'USDT');return {list:[],_bybit_response_time:Date.parse(afterAt)};
  },()=>afterAt);
  assert.equal(calls.length,3);assert.equal((after.wallet.list as Record<string,unknown>[])[0].totalWalletBalance,'1008');
  assert.equal((after.wallet.list as Record<string,unknown>[])[0].totalInitialMargin,'0');assert.deepEqual(after.positions,[]);assert.deepEqual(after.orders,[]);
  assert.equal(after.observedAt,afterAt);assert.deepEqual(before,original);
});

test('an acknowledged close without a native fill continues to report open exposure and its protection',async()=>{
  const before=open();
  const after=await refreshBybitAccountAfterManagement(before,1,async path=>path.endsWith('wallet-balance')?wallet('1000'):({list:path.endsWith('position/list')?[position]:[stop],_bybit_response_time:Date.parse(afterAt)}),()=>afterAt);
  assert.equal(after.positions.length,1);assert.equal(after.orders[0].orderId,'stop');assert.equal((after.wallet.list as Record<string,unknown>[])[0].totalWalletBalance,'1000');
});

test('only fully observed idle accounts reuse the earlier observation without an extra provider request',async()=>{
  const flat={...open(),positions:[{symbol:'BTCUSDT',size:'0'}],orders:[]};
  const forbidden=async()=>{throw Error('idle account must not reread');};
  assert.equal(await refreshBybitAccountAfterManagement(flat,0,forbidden),flat);
  assert.equal(flat.observedAt,beforeAt);
  for(const before of [open(),{...flat,orders:[stop]}]){
    let count=0;
    await refreshBybitAccountAfterManagement(before,0,async path=>{count++;return path.endsWith('wallet-balance')?wallet('1000'):{list:[],_bybit_response_time:Date.parse(afterAt)};},()=>afterAt);
    assert.equal(count,3);
  }
});

test('failed or incomplete post-management reads do not replace prior evidence or claim a flat account',async()=>{
  const before=open(),original=structuredClone(before);
  await assert.rejects(refreshBybitAccountAfterManagement(before,1,async path=>{
    if(path.endsWith('wallet-balance'))throw Error('provider unavailable');
    return {list:[],_bybit_response_time:Date.parse(afterAt)};
  },()=>afterAt),/provider unavailable/);
  for(const invalid of ['wallet','positions','orders']){
    await assert.rejects(readBybitAccountObservation(async path=>{
      if(path.endsWith('wallet-balance'))return invalid==='wallet'?{list:[]}:wallet('1000');
      if(path.endsWith('position/list'))return {list:invalid==='positions'?null:[],_bybit_response_time:Date.parse(afterAt)};
      return invalid==='orders'?{list:[{symbol:'BTCUSDT'}]}:{list:[]};
    },()=>afterAt),/SNAPSHOT_MALFORMED/);
  }
  assert.deepEqual(before,original);
});

test('post-management evidence includes all provider pages before counts can be trusted',async()=>{
  const calls:string[]=[];
  const after=await readBybitAccountObservation(async(path,params)=>{
    calls.push(`${path}:${params.cursor??''}`);
    if(path.endsWith('wallet-balance'))return wallet('1000');
    if(path.endsWith('position/list'))return {list:[position],_bybit_response_time:Date.parse(afterAt)};
    return params.cursor?{list:[{...stop,orderId:'target'}]}:{list:[stop],nextPageCursor:'page-2'};
  },()=>afterAt);
  assert.equal(after.orders.length,2);assert.ok(calls.includes('/v5/order/realtime:page-2'));
});

test('fleet status counts failed account receipts even when their promises fulfilled',()=>{
  const healthy={status:'fulfilled' as const,value:{success:true,monitor_health:'healthy'}};
  assert.equal(bybitMonitorFleetStatus([healthy]).overall_status,'PASS');
  for(const failure of [
    {status:'fulfilled' as const,value:{success:false,monitor_health:'degraded'}},
    {status:'fulfilled' as const,value:{success:false,monitor_health:'healthy',blocker:'NO_API_KEYS'}},
    {status:'fulfilled' as const,value:{success:true,monitor_health:'rejected'}},
    {status:'rejected' as const,reason:Error('credential unavailable')},
  ]){
    assert.deepEqual(bybitMonitorFleetStatus([healthy,failure]),{overall_status:'DEGRADED',monitor_status:'DEGRADED',accounts_fulfilled:1,accounts_rejected:1});
  }
  assert.equal(bybitMonitorFleetStatus([]).overall_status,'DEGRADED');
});

test('native venue exact-position reads use complete pagination for flat and active boundary overlap',async()=>{
 for(const size of ['0','0.001']){
  const seen:(string|number|boolean|undefined)[]=[],at=Date.now();
  const venue=createAiCryptoNativeVenue('BYBIT',async(method,path,params)=>{
   assert.equal(method,'GET');assert.equal(path,'/v5/position/list');assert.equal(params.symbol,'BTCUSDT');seen.push(params.cursor);
   return {list:[{...position,size,markPrice:params.cursor?'90002':'90000'}],nextPageCursor:params.cursor?'':'boundary',_bybit_response_time:at};
  });
  const result=await venue.position('BTCUSDT');assert.deepEqual(seen,[undefined,'boundary']);
  if(size==='0')assert.equal(result,null);else assert.deepEqual(result,{symbol:'BTCUSDT',side:'BUY',quantity:.001,entryPrice:90000,price:90002});
 }
});

test('whole-account observation counts identical active boundary exposure once and preserves the latest native mark',async()=>{
 const after=await readBybitAccountObservation(async(path,params)=>{
  if(path.endsWith('wallet-balance'))return wallet('1000');
  if(path.endsWith('position/list'))return {list:[{...position,markPrice:params.cursor?'90002':'90000'}],nextPageCursor:params.cursor?'':'boundary',_bybit_response_time:Date.parse(afterAt)};
  return {list:[stop]};
 },()=>afterAt);
 assert.equal(after.positions.length,1);assert.equal(after.positions[0].size,'0.001');assert.equal(after.positions[0].markPrice,'90002');assert.equal(after.orders.length,1);
});
