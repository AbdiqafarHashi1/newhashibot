import test from 'node:test';
import assert from 'node:assert/strict';
import {assertAiCryptoNativeEntryCapacity} from '../../supabase/functions/_shared/ai-native-entry-capacity.ts';
import type {AiNativeRequest} from '../../supabase/functions/_shared/ai-crypto-native-venue.ts';
const now=Date.parse('2030-01-01T00:00:01Z');
const bybitPosition=(patch:Record<string,unknown>={})=>({symbol:'ETHUSDT',size:'1',avgPrice:'100',markPrice:'101',side:'Buy',positionIdx:0,leverage:'10',stopLoss:'95',takeProfit:'120',tpslMode:'Full',trailingStop:'0',activePrice:'0',...patch});
function fixture(provider:'BINANCE'|'BYBIT') {
 const receipt:any={schema:'ai-native-entry-capacity/v1',provider,accountId:'account',customerId:'customer',executionPlanId:'plan',providerSymbol:'BTCUSDT',physicalPositionsRequired:1,maximumPositions:2,reservedPhysicalPositions:0,expectedPositions:[],issuedAt:'2030-01-01T00:00:00Z',expiresAt:'2030-01-01T00:00:30Z'};
 const positions:any[]=[],orders:any[]=[],tracked:any[]=[];const calls:string[]=[];
 const request:AiNativeRequest=async(method,path,_params)=>{assert.equal(method,'GET');calls.push(path);return path.includes('position')?(provider==='BINANCE'?positions:{list:positions,nextPageCursor:'',_bybit_response_time:now}):path.includes('openAlgo')?{orders:[]}:(provider==='BINANCE'?orders:{list:orders,nextPageCursor:''});};
 return {receipt,positions,orders,tracked,calls,input:{provider,accountId:'account',customerId:'customer',planId:'plan',symbol:'BTCUSDT',receipt,tracked,request,clock:()=>now}};
}
for(const provider of ['BINANCE','BYBIT'] as const) {
 test(`${provider} final native check accepts complete flat inventory and retains reserved slots`,async()=>{
  const f=fixture(provider);f.receipt.reservedPhysicalPositions=1;
  assert.deepEqual(await assertAiCryptoNativeEntryCapacity(f.input),{physicalPositions:0,verifiedProtectionOrders:0});
  assert.equal(f.calls.length,provider==='BINANCE'?3:2);
  f.receipt.reservedPhysicalPositions=2;await assert.rejects(assertAiCryptoNativeEntryCapacity(f.input),/PHYSICAL_POSITION_CAPACITY/);
 });
 test(`${provider} manual positions and pending entries after authorization block the actual send`,async()=>{
  const f=fixture(provider);
  f.positions.push(provider==='BINANCE'?{symbol:'ETHUSDT',positionAmt:'1',entryPrice:'100',positionSide:'BOTH'}:bybitPosition());
  await assert.rejects(assertAiCryptoNativeEntryCapacity(f.input),/NATIVE_CAPACITY_CHANGED/);
  f.positions.length=0;f.orders.push({orderId:'manual',symbol:'ETHUSDT',orderType:'Limit',type:'LIMIT',status:'NEW',orderStatus:'New',reduceOnly:false});
  await assert.rejects(assertAiCryptoNativeEntryCapacity(f.input),/PENDING_ENTRY_CAPACITY/);
 });
 test(`${provider} existing native protection is not a slot; changed protection or quantity invalidates exposure`,async()=>{
  const f=fixture(provider);
  f.positions.push(provider==='BINANCE'?{symbol:'ETHUSDT',positionAmt:'1',entryPrice:'100',positionSide:'BOTH'}:bybitPosition());
  f.receipt.expectedPositions=[{symbol:'ETHUSDT',side:'BUY',quantity:1,entry_price:100,stop_loss:95}];
  f.tracked.push({symbol:'ETHUSDT',sl_order_id:'stop'});f.orders.push({orderId:'stop',symbol:'ETHUSDT',orderType:provider==='BINANCE'?'STOP_MARKET':'Market',stopOrderType:'StopLoss',side:'Sell',qty:'1',reduceOnly:true,triggerPrice:'95',status:'NEW',orderStatus:'Untriggered'});
  assert.deepEqual(await assertAiCryptoNativeEntryCapacity(f.input),{physicalPositions:1,verifiedProtectionOrders:1});
  f.orders[0].triggerPrice='90';await assert.rejects(assertAiCryptoNativeEntryCapacity(f.input),/PROTECTION_CHANGED/);
  f.orders[0].triggerPrice='95';f.orders[0].qty='.1';await assert.rejects(assertAiCryptoNativeEntryCapacity(f.input),/PROTECTION_CHANGED/);
  f.orders[0].qty='1';f.orders[0].side='Buy';await assert.rejects(assertAiCryptoNativeEntryCapacity(f.input),/PROTECTION_CHANGED/);
  f.orders[0].side='Sell';f.orders[0].orderStatus='Cancelled';await assert.rejects(assertAiCryptoNativeEntryCapacity(f.input),/PROTECTION_CHANGED/);
  f.orders[0].orderStatus='Untriggered';
  f.orders[0].triggerPrice='95';f.positions[0][provider==='BINANCE'?'positionAmt':'size']='2';await assert.rejects(assertAiCryptoNativeEntryCapacity(f.input),/NATIVE_CAPACITY_CHANGED/);
 });
}
test('Bybit continuation is mandatory and a repeated/missing page never becomes complete empty inventory',async()=>{
 const f=fixture('BYBIT');let positions=0;
 f.input.request=async(_method,path,params)=>{
  if(!path.includes('/position/'))return {list:[],nextPageCursor:''};
  positions++;return {list:[],nextPageCursor:positions===1?'next':params.cursor,_bybit_response_time:now};
 };
 await assert.rejects(assertAiCryptoNativeEntryCapacity(f.input),/PAGINATION_REPEATED/);
 f.input.request=async()=>({});await assert.rejects(assertAiCryptoNativeEntryCapacity(f.input),/INVENTORY_INCOMPLETE/);
});

function paginatedBybit(pages:Record<string,any>[]) {
 const f=fixture('BYBIT'),baseRequest=f.input.request,reads:Record<string,string|number|boolean>[]=[];
 f.input.request=async(method,path,params)=>{
  assert.equal(method,'GET');
  if(path!=='/v5/position/list')return baseRequest(method,path,params);
  reads.push({...params});
  assert.deepEqual(Object.keys(params).sort(),['category','limit','settleCoin',...(params.cursor?['cursor']:[])].sort());
  assert.equal(params.category,'linear');assert.equal(params.settleCoin,'USDT');assert.equal(params.limit,200);
  assert.ok(reads.length<=pages.length,'must not request an unprovided position page');
  return structuredClone(pages[reads.length-1]);
 };
 return {...f,reads};
}
function protectExpected(f:ReturnType<typeof fixture>) {
 f.receipt.expectedPositions=[{symbol:'ETHUSDT',side:'BUY',quantity:1,entry_price:100,stop_loss:95}];
 f.tracked.push({symbol:'ETHUSDT',sl_order_id:'stop'});
 f.orders.push({orderId:'stop',symbol:'ETHUSDT',orderType:'Market',stopOrderType:'StopLoss',side:'Sell',qty:'1',reduceOnly:true,triggerPrice:'95',orderStatus:'Untriggered'});
}
const positionPage=(list:unknown,nextPageCursor:unknown='',at:unknown=now)=>({list,nextPageCursor,_bybit_response_time:at});

test('Bybit entry capacity counts a verified active cursor-boundary overlap once and keeps protection/reservation gates',async()=>{
 for(const gate of ['valid','reserved-slot','changed-stop','untracked-stop','pending-entry'] as const) {
  const f=paginatedBybit([
   positionPage([bybitPosition()],'ETHUSDT%2Copaque%3D1',now-100),
   positionPage([bybitPosition({markPrice:'102',updatedTime:'newer'})]),
  ]);
  protectExpected(f);
  if(gate==='reserved-slot')f.receipt.reservedPhysicalPositions=1;
  if(gate==='changed-stop')f.orders[0].triggerPrice='90';
  if(gate==='untracked-stop')f.tracked.length=0;
  if(gate==='pending-entry')f.orders.push({orderId:'manual',symbol:'SOLUSDT',orderType:'Limit',orderStatus:'New',reduceOnly:false});
  if(gate==='valid')assert.deepEqual(await assertAiCryptoNativeEntryCapacity(f.input),{physicalPositions:1,verifiedProtectionOrders:1});
  else await assert.rejects(assertAiCryptoNativeEntryCapacity(f.input),gate==='reserved-slot'?/PHYSICAL_POSITION_CAPACITY/:gate==='changed-stop'?/PROTECTION_CHANGED/:/PENDING_ENTRY_CAPACITY/);
  assert.deepEqual(f.reads.map(read=>read.cursor),[undefined,'ETHUSDT%2Copaque%3D1']);
 }
});

test('Bybit entry capacity accepts exact flat boundary rows but rejects conflicting or repeated active inventory',async()=>{
 const flat=bybitPosition({size:'0'}),f=paginatedBybit([
  positionPage([flat],'next'),positionPage([{...flat,side:'',avgPrice:'0',updatedTime:'unused-flat-history'}]),
 ]);
 assert.deepEqual(await assertAiCryptoNativeEntryCapacity(f.input),{physicalPositions:0,verifiedProtectionOrders:0});
 for(const patch of [{size:'2'},{size:'0'},{side:'Sell'},{avgPrice:'99'},{leverage:'20'},{stopLoss:'90'},{activePrice:'105'}]) {
  const conflict=paginatedBybit([positionPage([bybitPosition()],'next'),positionPage([bybitPosition(patch)])]);protectExpected(conflict);
  await assert.rejects(assertAiCryptoNativeEntryCapacity(conflict.input),/BOUNDARY_CONFLICT/);
 }
 for(const pages of [
  [positionPage([bybitPosition(),bybitPosition()])],
  [positionPage([bybitPosition()],'middle'),positionPage([],'last'),positionPage([bybitPosition()])],
 ]) {
  const duplicate=paginatedBybit(pages);protectExpected(duplicate);
  await assert.rejects(assertAiCryptoNativeEntryCapacity(duplicate.input),/DUPLICATE/);
 }
});

test('Bybit entry inventory retains its four-page ceiling and validates raw page size and cursor shape',async()=>{
 const complete=paginatedBybit(Array.from({length:4},(_,i)=>positionPage([],i===3?'':`page-${i+1}`)));
 assert.deepEqual(await assertAiCryptoNativeEntryCapacity(complete.input),{physicalPositions:0,verifiedProtectionOrders:0});
 assert.equal(complete.reads.length,4);
 const incomplete=paginatedBybit(Array.from({length:4},(_,i)=>positionPage([],`page-${i+1}`)));
 await assert.rejects(assertAiCryptoNativeEntryCapacity(incomplete.input),/INVENTORY_INCOMPLETE/);assert.equal(incomplete.reads.length,4);
 for(const malformed of [positionPage(null),positionPage([],{}),positionPage(Array.from({length:201},()=>bybitPosition({size:'0'})))]) {
  const bad=paginatedBybit([malformed]);await assert.rejects(assertAiCryptoNativeEntryCapacity(bad.input),/INVENTORY_INCOMPLETE/);
 }
});

test('Bybit entry inventory requires fresh response evidence on every page and preserves receipt expiry',async()=>{
 for(const at of [undefined,now-15_001,now+1_001]) {
  const invalid={...positionPage([]),_bybit_response_time:at};
  for(const pages of [[invalid],[positionPage([],'next'),invalid]]) {
   await assert.rejects(assertAiCryptoNativeEntryCapacity(paginatedBybit(pages).input),/RESPONSE_STALE/);
  }
 }
 const slow=paginatedBybit([positionPage([],'next'),positionPage([])]),baseRequest=slow.input.request;
 let clock=now;slow.input.clock=()=>clock;
 slow.input.request=async(method,path,params)=>{
  const result=await baseRequest(method,path,params);
  if(path==='/v5/position/list')clock=now+30_000;
  return result;
 };
 await assert.rejects(assertAiCryptoNativeEntryCapacity(slow.input),/RECEIPT_EXPIRED|RESPONSE_STALE/);
 assert.equal(slow.reads.length,1,'expired capacity cannot fetch another position page');
});

test('slow Bybit order inventory cannot renew the already-read position evidence',async()=>{
 const f=fixture('BYBIT'),baseRequest=f.input.request;let clock=now;
 f.input.clock=()=>clock;
 f.input.request=async(method,path,params)=>{
  const result=await baseRequest(method,path,params);
  if(path==='/v5/order/realtime') {
   await new Promise<void>(resolve=>setImmediate(resolve));
   clock=now+15_001;
  }
  return result;
 };
 await assert.rejects(assertAiCryptoNativeEntryCapacity(f.input),/RESPONSE_STALE/);
 assert.ok(Date.parse(f.receipt.expiresAt)>clock,'the capacity receipt itself remains unexpired');
});
test('failed native read or expired/foreign capacity authority prevents sending, including slow inventory reads',async()=>{
 const f=fixture('BINANCE');f.input.request=async()=>{throw Error('provider unavailable');};
 await assert.rejects(assertAiCryptoNativeEntryCapacity(f.input),/provider unavailable/);
 const other=fixture('BYBIT');other.receipt.accountId='other';await assert.rejects(assertAiCryptoNativeEntryCapacity(other.input),/SCOPE_REQUIRED/);
 const slow=fixture('BINANCE');let tick=0;slow.input.clock=()=>++tick===1?now:now+30000;
 await assert.rejects(assertAiCryptoNativeEntryCapacity(slow.input),/RECEIPT_EXPIRED/);
});
