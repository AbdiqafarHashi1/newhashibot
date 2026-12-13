import test from 'node:test';
import assert from 'node:assert/strict';
import {assertAiCryptoNativeEntryCapacity} from '../../supabase/functions/_shared/ai-native-entry-capacity.ts';
import type {AiNativeRequest} from '../../supabase/functions/_shared/ai-crypto-native-venue.ts';
const now=Date.parse('2030-01-01T00:00:01Z');
function fixture(provider:'BINANCE'|'BYBIT') {
 const receipt:any={schema:'ai-native-entry-capacity/v1',provider,accountId:'account',customerId:'customer',executionPlanId:'plan',providerSymbol:'BTCUSDT',physicalPositionsRequired:1,maximumPositions:2,reservedPhysicalPositions:0,expectedPositions:[],issuedAt:'2030-01-01T00:00:00Z',expiresAt:'2030-01-01T00:00:30Z'};
 const positions:any[]=[],orders:any[]=[],tracked:any[]=[];const calls:string[]=[];
 const request:AiNativeRequest=async(method,path,_params)=>{assert.equal(method,'GET');calls.push(path);return path.includes('position')?(provider==='BINANCE'?positions:{list:positions,nextPageCursor:''}):path.includes('openAlgo')?{orders:[]}:(provider==='BINANCE'?orders:{list:orders,nextPageCursor:''});};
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
  f.positions.push(provider==='BINANCE'?{symbol:'ETHUSDT',positionAmt:'1',entryPrice:'100',positionSide:'BOTH'}:{symbol:'ETHUSDT',size:'1',avgPrice:'100',side:'Buy',positionIdx:0});
  await assert.rejects(assertAiCryptoNativeEntryCapacity(f.input),/NATIVE_CAPACITY_CHANGED/);
  f.positions.length=0;f.orders.push({orderId:'manual',symbol:'ETHUSDT',orderType:'Limit',type:'LIMIT',status:'NEW',orderStatus:'New',reduceOnly:false});
  await assert.rejects(assertAiCryptoNativeEntryCapacity(f.input),/PENDING_ENTRY_CAPACITY/);
 });
 test(`${provider} existing native protection is not a slot; changed protection or quantity invalidates exposure`,async()=>{
  const f=fixture(provider);
  f.positions.push(provider==='BINANCE'?{symbol:'ETHUSDT',positionAmt:'1',entryPrice:'100',positionSide:'BOTH'}:{symbol:'ETHUSDT',size:'1',avgPrice:'100',side:'Buy',positionIdx:0});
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
  positions++;return positions===1?{list:[],nextPageCursor:'next'}:{list:[],nextPageCursor:params.cursor};
 };
 await assert.rejects(assertAiCryptoNativeEntryCapacity(f.input),/PAGINATION_REPEATED/);
 f.input.request=async()=>({});await assert.rejects(assertAiCryptoNativeEntryCapacity(f.input),/INVENTORY_INCOMPLETE/);
});
test('failed native read or expired/foreign capacity authority prevents sending, including slow inventory reads',async()=>{
 const f=fixture('BINANCE');f.input.request=async()=>{throw Error('provider unavailable');};
 await assert.rejects(assertAiCryptoNativeEntryCapacity(f.input),/provider unavailable/);
 const other=fixture('BYBIT');other.receipt.accountId='other';await assert.rejects(assertAiCryptoNativeEntryCapacity(other.input),/SCOPE_REQUIRED/);
 const slow=fixture('BINANCE');let tick=0;slow.input.clock=()=>++tick===1?now:now+30000;
 await assert.rejects(assertAiCryptoNativeEntryCapacity(slow.input),/RECEIPT_EXPIRED/);
});
