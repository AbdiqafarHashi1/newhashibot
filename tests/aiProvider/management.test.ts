import {immediateDemoVenue} from "../../supabase/functions/_shared/demo-entry-followup.ts";
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {manageAiCryptoPosition,aiCryptoOrderPlan,type AiCryptoVenue,type AiCryptoOrder,type AiCryptoPosition,type AiCryptoRequest} from '../../supabase/functions/_shared/ai-crypto-position-manager.ts';
import {aiManagementForOpportunity,type AiOpportunityPlan} from '../../supabase/functions/_shared/ai-opportunity-contract.ts';
import {createAiCryptoNativeVenue} from '../../supabase/functions/_shared/ai-crypto-native-venue.ts';
import {demoProtectionReads} from '../../supabase/functions/_shared/demo-native-readback.ts';
import {canonicalExecutionAccountId} from '../../supabase/functions/_shared/canonical-account-identity.ts';

const at='2026-12-13T12:00:00.000Z',later=(ms:number)=>new Date(Date.parse(at)+ms).toISOString();
function fixture(full=false,be=true,provider='BINANCE'){
  const source:AiOpportunityPlan={schema:'ai-opportunity-plan/v1',origin:'AI_ORIGIN',id:'11111111-1111-4111-8111-111111111111',policyVersion:1,market:'crypto',symbol:'BTCUSDT',sourceSymbol:'BTCUSDT',timeframe:'5m',track:'SCALP',side:'buy',
    source:{source:'BINANCE_USDM_KLINES',provider:'BINANCE',identity:'fixture:usdm',priceBasis:'bid',instrumentType:'USDT_PERPETUAL',observationId:'fixture:bar',closedAt:at},
    confirmation:{kind:'CLOSED_CANDLE',operator:'ABOVE',price:100},entry:{kind:'NEXT_OBSERVED_OPEN',maxChaseR:.25},stop:90,tp1:110,tp2:full?110:120,
    management:full?{kind:'FULL_TARGET',tp1Fraction:1,breakEvenAfterTp1:false}:{kind:'TP1_THEN_RUNNER',tp1Fraction:.5,breakEvenAfterTp1:be},expiresAt:later(600000),maxHoldBars:1,setupFamily:'independent-fixture',thesis:'Observed fixture breakout.',invalidationReason:'Close below original invalidation.',evidenceIds:['fixture:bar'],
    provenance:{generationId:'22222222-2222-4222-8222-222222222222',requestKey:'ai-opportunity:'+'a'.repeat(64),responseId:'fixture-response',provider:'openai',model:'fixture-model',promptVersion:'fixture/v1',policyHash:'b'.repeat(64),sourceHash:'c'.repeat(64),inputHash:'a'.repeat(64),generatedAt:at,planHash:'d'.repeat(64)}};
  const management=aiManagementForOpportunity(source);
  const order=(role:string,quantity:number,trigger:number|null,client:string)=>({role,quantity,trigger,provider,side:role==='ENTRY'?'BUY':'SELL',client_order_id:client,reduce_only:role!=='ENTRY',provider_payload:{symbol:'BTCUSDT',workingType:'MARK_PRICE'}});
  const plan:any={execution_plan_id:'fixture-plan',provider,routing:{account_id:'account',provider_symbol:'BTCUSDT',environment:provider==='BINANCE'?'TESTNET':'DEMO'},ai_management:management,
    strategy_plan:{decision:{action:'BUY'},provenance:{ai_origin:{opportunityId:source.id,planHash:source.provenance.planHash,sourcePolicyVersion:1}},evidence:{strategy_specific:{ai_origin:{plan:source,management:source.management}}},risk_proposal:{initial_stop:90,tp1:110,tp2:source.tp2,maximum_holding:{bars:1,timeframe:'5m'}}},
    risk_decision:{account:{customer_id:'customer'}},capital_allocation_plan:{allocation:{quantity:1}},orders:[order('ENTRY',1,null,'entry'),order('STOP_LOSS',1,90,'sl'),...(!full?[order('TAKE_PROFIT_1',.5,110,'tp1')]:[]),order('TAKE_PROFIT_2',full?1:.5,source.tp2,'tp2')]};
  const row:any={id:'row',customer_id:'customer',account_id:'native-account',execution_scope_key:'scope',execution_provider:provider.toLowerCase(),environment:plan.routing.environment.toLowerCase(),symbol:'BTCUSDT',direction:'buy',volume:1,entry_order_id:'1',raw_exchange_response:{certified_execution_plan_id:'fixture-plan',certified_execution_account_id:'account',ai_management:management}};
  return {plan,row};
}
class Venue implements AiCryptoVenue{
  orders=new Map<string,AiCryptoOrder>();pos:AiCryptoPosition|null={symbol:'BTCUSDT',side:'BUY',quantity:1,entryPrice:100,price:105};calls:string[]=[];uncertain=false;failBeReadback=false;
  constructor(){this.orders.set('entry',{id:'1',clientId:'entry',symbol:'BTCUSDT',side:'BUY',kind:'ENTRY',status:'FILLED',quantity:1,filledQuantity:1,averagePrice:100,triggerPrice:null,triggerReference:null,reduceOnly:false,updatedAt:at,fillOrderId:'1'});}
  async position(){return this.pos?structuredClone(this.pos):null;}
  async priceTick(){return .1;}
  async lookup(_symbol:string,clientId:string){if(this.failBeReadback&&clientId.startsWith('hbai_')&&this.orders.get(clientId)?.kind==='STOP')return null;return structuredClone(this.orders.get(clientId)??null);}
  async place(r:AiCryptoRequest){this.calls.push(`place:${r.kind}:${r.clientId}`);const id=String(this.orders.size+1);this.orders.set(r.clientId,{...r,id,status:'OPEN',filledQuantity:0,averagePrice:null,triggerReference:r.triggerReference??null,reduceOnly:true,updatedAt:at,fillOrderId:null});if(this.uncertain)throw Error('network response lost');return {id};}
  async cancel(o:AiCryptoOrder){this.calls.push(`cancel:${o.clientId}`);this.orders.get(o.clientId)!.status='CANCELED';}
  fill(client:string){const o=this.orders.get(client)!;o.status='FILLED';o.filledQuantity=o.quantity;o.averagePrice=o.triggerPrice??this.pos!.price;o.fillOrderId=o.id;o.updatedAt=later(1000);if(this.pos){this.pos.quantity-=o.quantity;if(this.pos.quantity<1e-9)this.pos=null;}}
}
const run=async(f:ReturnType<typeof fixture>,v:Venue,time=later(2000),writes:any[]=[])=>manageAiCryptoPosition({...f,venue:v,now:time,persist:async patch=>{writes.push(structuredClone(patch));Object.assign(f.row,structuredClone(patch));}});

async function amendedDemo(){
  const f=fixture(false,true,'BYBIT'),v=new Venue();
  const check=(approvedBybitDemo=true,now=later(4000))=>manageAiCryptoPosition({...f,venue:v,now,approvedBybitDemo,
    demoClock:()=>now,persist:async patch=>{Object.assign(f.row,structuredClone(patch));}});
  await check(true,later(500));
  const sl=v.orders.get('sl')!;
  sl.triggerPrice=86;
  v.fill('sl');
  v.orders.get('tp1')!.status='CANCELED';
  v.orders.get('tp2')!.status='EXPIRED';
  v.calls=[];
  return {f,v,sl,check};
}
test('a terminal, amended owner demo stop reconciles exact fills twice without trading',async()=>{
  const {f,v,sl,check}=await amendedDemo();
  sl.averagePrice=85.9;
  for(let i=0;i<2;i++){
    const state=await check();
    assert.equal(state.state,'CLOSED');assert.equal(state.close_reason,'STOP');
    assert.equal(state.terminal_stop_amendment.planned_trigger,90);
    assert.equal(state.terminal_stop_amendment.observed_trigger,86);
    assert.equal(state.close_receipts.length,1);assert.equal(state.close_receipts[0].price,85.9);
    assert.equal(f.row.remaining_qty,0);assert.equal(state.commands.sl.request.triggerPrice,90);
    assert.deepEqual(v.calls,[]);
  }
});
test('trigger change cannot validate active protection, late exposure or unverified closure',async()=>{
  for(const mode of ['working','position','reopened','binding','reference','quantity','stale','missing','journal','cleanup','unapproved','live']){
    const {f,v,sl,check}=await amendedDemo();
    if(mode==='working')sl.status='OPEN';
    if(mode==='position')v.pos=new Venue().pos;
    if(mode==='reopened'){let i=0;v.position=async()=>i++?new Venue().pos:null;}
    if(mode==='binding')sl.id='another';
    if(mode==='reference')sl.triggerReference='LAST_PRICE';
    if(mode==='quantity')sl.filledQuantity=.75;
    if(mode==='stale')sl.updatedAt=at;
    if(mode==='missing'){sl.status='CANCELED';sl.filledQuantity=0;sl.averagePrice=null;sl.fillOrderId=null;}
    if(mode==='journal')delete f.row.raw_exchange_response.ai_monitor.commands.sl;
    if(mode==='cleanup')v.orders.get('tp1')!.status='OPEN';
    if(mode==='live'){f.plan.routing.environment='LIVE';f.row.environment='live';}
    await assert.rejects(check(mode!=='unapproved'),/AI_NATIVE_TRIGGER|AI_DEMO_AMENDED_STOP/,mode);
    assert.notEqual(f.row.lifecycle_state,'CLOSED',mode);assert.deepEqual(v.calls,[],mode);
  }
});

const grant={schema:'ai-demo-signal-mirror/v1',mode:'SAMPLE_ALL_PUBLISHED',provider:'BINANCE',environment:'TESTNET',
 accountId:'account',customerId:'customer',approvedBy:'customer',providerAccountIdentity:'native',accountPolicyVersion:'v',
 aiSourceVersion:1,approvedAt:at,reference:'test'} as const;
test('structured missing-order code is recognized on approved testnet conditional GETs only',async()=>{
 const missing=Object.assign(new Error('Order does not exist.'),{name:'BinanceApiError',path:'/fapi/v1/algoOrder',status:400,code:-2013});
 let calls=0;
 const req=async()=>{calls++;throw missing;};
 const scoped=demoProtectionReads(req,grant,'account','customer','TESTNET');
 const native=createAiCryptoNativeVenue('BINANCE',scoped);
 assert.equal(await native.lookup('BTCUSDT','sl','STOP'),null);assert.equal(calls,1);
 await assert.rejects(scoped('POST',missing.path,{clientAlgoId:'sl'}),e=>e===missing);
 assert.equal(calls,2);
 for(const outside of [demoProtectionReads(req,undefined,'account','customer','TESTNET'),
  demoProtectionReads(req,grant,'other','customer','TESTNET'),demoProtectionReads(req,grant,'account','customer','LIVE')]){
  await assert.rejects(createAiCryptoNativeVenue('BINANCE',outside).lookup('BTCUSDT','sl','STOP'),e=>e===missing);
 }
 let reads=0;
 const delayed=demoProtectionReads(async()=>{if(!reads++)throw missing;return {algoId:'42'};},grant,'account','customer','TESTNET');
 assert.deepEqual(await delayed('GET',missing.path,{algoId:'42'}),{algoId:'42'});assert.equal(reads,2);
 missing.code=-1021;await assert.rejects(native.lookup('BTCUSDT','sl','STOP'),e=>e===missing);
});
test('a delayed exact testnet readback repairs the journal without placing a duplicate',async()=>{
 const f=fixture(true),v=new Venue();await run(f,v);
 const cmd=f.row.raw_exchange_response.ai_monitor.commands.tp2;
 cmd.state='ACKNOWLEDGED';delete cmd.receipt;delete cmd.verified_at;
 const manage=()=>manageAiCryptoPosition({...f,venue:v,now:later(6000),demoClock:()=>later(7000),
  persist:async patch=>{Object.assign(f.row,structuredClone(patch));}});
 const original=cmd.order_id;cmd.order_id='other';
 assert.equal((await manage()).commands.tp2.state,'ACKNOWLEDGED');
 f.row.raw_exchange_response.ai_monitor.commands.tp2.order_id=original;
 const result=await manage();
 assert.equal(result.commands.tp2.state,'VERIFIED');assert.equal(result.commands.tp2.receipt.order_id,original);
 assert.equal(result.commands.tp2.verified_at,later(7000));assert.equal(v.calls.length,2);
});
test('native protection uses original source quantities and restart never repeats acknowledged orders',async()=>{
  const f=fixture(),v=new Venue();const s=await run(f,v);assert.equal(s.state,'PROTECTED');assert.equal(v.orders.get('tp1')!.quantity,.5);assert.equal(v.orders.get('tp2')!.quantity,.5);assert.equal(v.orders.get('sl')!.triggerPrice,90);
  await run(f,v);assert.equal(v.calls.filter(x=>x.startsWith('place:')).length,3);assert.equal(f.row.trailing_active,false);assert.equal(f.row.profit_lock_sl_active,false);
});
test('actual TP1 fill is required for break-even; verified replacement precedes old-stop cancellation',async()=>{
  const f=fixture(),v=new Venue(),writes:any[]=[];await run(f,v);v.pos!.price=115;await run(f,v);assert.equal(v.calls.filter(x=>x.startsWith('cancel:')).length,0);
  v.fill('tp1');await run(f,v,later(3000),writes);const be=[...v.orders.values()].find(o=>o.clientId.startsWith('hbai_'))!;
  assert.equal(be.triggerPrice,100);assert.equal(be.quantity,.5);assert.equal(f.row.raw_exchange_response.ai_monitor.state,'BREAKEVEN');assert.ok(writes.some(w=>w.raw_exchange_response.ai_monitor.breakeven?.state==='VERIFIED'));
  assert.ok(v.calls.indexOf(`place:STOP:${be.clientId}`)<v.calls.indexOf('cancel:sl'));
});
test('declared runner without break-even retains original stop and never introduces profit lock',async()=>{
  const f=fixture(false,false),v=new Venue();await run(f,v);v.fill('tp1');v.pos!.price=115;await run(f,v);assert.equal(v.orders.get('sl')!.status,'OPEN');assert.equal(v.orders.size,4);assert.equal(f.row.sl_moved_to_be,undefined);
});
test('unknown replacement acknowledgement retains old protection; later native lookup reconciles once',async()=>{
  const f=fixture(),v=new Venue();await run(f,v);v.fill('tp1');v.pos!.price=115;v.uncertain=true;v.failBeReadback=true;
  await run(f,v);assert.equal(v.orders.get('sl')!.status,'OPEN');const count=v.calls.length;
  await run(f,v);assert.equal(v.calls.length,count);v.failBeReadback=false;v.uncertain=false;await run(f,v);assert.equal(v.orders.get('sl')!.status,'CANCELED');assert.equal(v.calls.filter(c=>c.startsWith('place:STOP:hbai_')).length,1);
});
test('maximum holding closes exact remaining position and retains protection until native flat plus close fill',async()=>{
  const f=fixture(),v=new Venue();await run(f,v);await run(f,v,later(300000));const close=[...v.orders.values()].find(o=>o.kind==='CLOSE')!;
  assert.equal(close.quantity,1);assert.equal(v.orders.get('sl')!.status,'OPEN');assert.equal(f.row.raw_exchange_response.ai_monitor.state,'SAFETY_CLOSING');
  await run(f,v,later(301000));assert.equal(v.calls.filter(c=>c.startsWith('place:CLOSE:')).length,1);
  v.fill(close.clientId);await run(f,v,later(302000));assert.equal(f.row.status,'synced_closed');assert.equal(f.row.raw_exchange_response.ai_monitor.close_reason,'MAXIMUM_HOLD');assert.equal(f.row.raw_exchange_response.ai_monitor.close_receipt.fill_order_id,close.id);
});
test('FULL_TARGET uses one full target and reports full-target closure without invented TP1 partial or runner',async()=>{
  const f=fixture(true),v=new Venue();await run(f,v);assert.equal(v.orders.has('tp1'),false);assert.equal(v.orders.get('tp2')!.quantity,1);assert.equal(f.row.tp1_status,'not_applicable');assert.equal(f.row.tp1_confirmed,false);
  v.fill('tp2');await run(f,v);assert.equal(f.row.raw_exchange_response.ai_monitor.close_reason,'FULL_TARGET');assert.equal(f.row.raw_exchange_response.ai_monitor.tp1_fill,undefined);
});
test('partial entry cancels unfilled remainder, protects actual fill and closes only the owned quantity',async()=>{
  const f=fixture(),v=new Venue();Object.assign(v.orders.get('entry')!,{filledQuantity:.6,status:'PARTIAL'});v.pos!.quantity=.6;
  await run(f,v);assert.ok(v.calls.includes('cancel:entry'));assert.equal(v.orders.get('sl')!.quantity,.6);const close=[...v.orders.values()].find(o=>o.kind==='CLOSE')!;assert.equal(close.quantity,.6);
  v.fill(close.clientId);await run(f,v);assert.equal(f.row.raw_exchange_response.ai_monitor.state,'CLOSED');assert.equal(f.row.raw_exchange_response.ai_monitor.close_reason,'PARTIAL_ENTRY');
});
test('failed durable command write prevents external send, and changed source/quantity cannot enter manager',async()=>{
  const f=fixture(),v=new Venue();await assert.rejects(manageAiCryptoPosition({...f,venue:v,now:later(1000),persist:async patch=>{if(patch.raw_exchange_response.ai_monitor.commands.sl)throw Error('database failed');Object.assign(f.row,structuredClone(patch));}}),/database failed/);assert.equal(v.calls.length,0);
  const bad=fixture();bad.plan.ai_management.maxHoldingSeconds=600;assert.throws(()=>aiCryptoOrderPlan(bad.plan),/IMMUTABLE/);
  const fraction=fixture();fraction.plan.orders[2].quantity=.4;assert.throws(()=>aiCryptoOrderPlan(fraction.plan),/PARTIAL/);
});
test('Bybit native stop quantity reduction after TP1 is accepted only when it still covers the exact runner',async()=>{
  const f=fixture(false,false,'BYBIT'),v=new Venue();await run(f,v);v.fill('tp1');v.orders.get('sl')!.quantity=.5;await run(f,v);assert.equal(f.row.raw_exchange_response.ai_monitor.state,'TP1_PROTECTED');
  v.orders.get('sl')!.quantity=.4;await run(f,v,later(40000));assert.notEqual(f.row.raw_exchange_response.ai_monitor.state,'PROTECTED');
});
test('position shrink without native exits never fabricates TP1 or close receipts',async()=>{
  const f=fixture(),v=new Venue();await run(f,v);v.pos!.quantity=.5;const calls=v.calls.length;await run(f,v);assert.equal(f.row.raw_exchange_response.ai_monitor.state,'RECONCILING');assert.equal(f.row.raw_exchange_response.ai_monitor.tp1_fill,undefined);assert.equal(v.calls.length,calls);
});
test('Binance conditional trigger is resolved to actual filled order, not inferred from algo status or price',async()=>{
  const calls:string[]=[];const venue=createAiCryptoNativeVenue('BINANCE',async(_method,path)=>{calls.push(path);return path.endsWith('algoOrder')?{algoId:12,clientAlgoId:'target',symbol:'BTCUSDT',side:'SELL',positionSide:'BOTH',orderType:'TAKE_PROFIT_MARKET',quantity:'0.5',algoStatus:'FINISHED',actualOrderId:'55',triggerPrice:'110',reduceOnly:true,workingType:'MARK_PRICE',updateTime:Date.parse(at)}:{orderId:55,symbol:'BTCUSDT',side:'SELL',status:'FILLED',executedQty:'0.5',avgPrice:'110.2',updateTime:Date.parse(at)};});
  const o=await venue.lookup('BTCUSDT','target','TARGET','12');assert.equal(o!.fillOrderId,'55');assert.equal(o!.filledQuantity,.5);assert.equal(o!.averagePrice,110.2);assert.equal(calls.length,2);
});
test('Bybit falls back to native order history and validates order/account mode identities',async()=>{
  const venue=createAiCryptoNativeVenue('BYBIT',async(_method,path)=>path.endsWith('realtime')?{list:[]}:{list:[{orderId:'native-tp',orderLinkId:'target',symbol:'BTCUSDT',positionIdx:0,side:'Sell',orderType:'Market',orderStatus:'Filled',qty:'0.5',cumExecQty:'0.5',avgPrice:'110.1',triggerPrice:'110',triggerDirection:1,triggerBy:'MarkPrice',reduceOnly:true,updatedTime:String(Date.parse(at))}]});
  const o=await venue.lookup('BTCUSDT','target','TARGET');assert.equal(o!.status,'FILLED');assert.equal(o!.fillOrderId,'native-tp');
  await assert.rejects(venue.lookup('ETHUSDT','target','TARGET'),/SCOPE/);
});

const bybitLookupOrder=(patch:Record<string,unknown>={})=>({orderId:'native-entry',orderLinkId:'entry',symbol:'ETHUSDT',positionIdx:0,
 side:'Buy',orderType:'Limit',orderStatus:'Filled',qty:'0.02',cumExecQty:'0.02',avgPrice:'1500',reduceOnly:false,
 triggerPrice:'0',triggerDirection:0,triggerBy:'',createdTime:String(Date.parse(at)-1000),updatedTime:String(Date.parse(at)),...patch});

test('Bybit exact lookup consumes every cursor page and collapses only the unchanged boundary order',async()=>{
 for(const kind of ['ENTRY','STOP','TARGET','CLOSE'] as const){
  const conditional=kind==='STOP'||kind==='TARGET',record=bybitLookupOrder(kind==='ENTRY'?{}:{side:'Sell',orderType:'Market',reduceOnly:true,
   ...(conditional?{triggerPrice:kind==='STOP'?'1490':'1510',triggerDirection:kind==='STOP'?2:1,triggerBy:'MarkPrice'}:{})});
  const calls:{path:string;params:Record<string,string|number|boolean>}[]=[];
  const venue=createAiCryptoNativeVenue('BYBIT',async(method,path,params)=>{
   assert.equal(method,'GET');calls.push({path,params});assert.equal(path,'/v5/order/realtime');
   if(!params.cursor)return {list:[record],nextPageCursor:'boundary'};
   assert.equal(params.cursor,'boundary');
   return {list:[{...record,updatedTime:String(Date.parse(at)+1000),cumExecValue:'30.0000'}],nextPageCursor:''};
  });
  const order=await venue.lookup('ETHUSDT','entry',kind,'native-entry');
  assert.equal(calls.length,2);assert.deepEqual(calls.map(c=>c.params),[
   {category:'linear',symbol:'ETHUSDT',orderId:'native-entry',limit:50},
   {category:'linear',symbol:'ETHUSDT',orderId:'native-entry',limit:50,cursor:'boundary'},
  ]);
  assert.equal(order?.id,'native-entry');assert.equal(order?.kind,kind);assert.equal(order?.filledQuantity,.02);
  assert.equal(order?.averagePrice,1500);assert.equal(order?.status,'FILLED');assert.equal(order?.fillOrderId,'native-entry');
 }
});

test('Bybit history fallback waits for complete empty realtime pages and retains the client-order scope',async()=>{
 const record=bybitLookupOrder(),calls:string[]=[];
 const venue=createAiCryptoNativeVenue('BYBIT',async(method,path,params)=>{
  assert.equal(method,'GET');assert.equal(params.orderLinkId,'entry');assert.equal(params.orderId,undefined);
  assert.equal(params.symbol,'ETHUSDT');calls.push(path+':'+String(params.cursor??''));
  if(path.endsWith('realtime'))return params.cursor?{list:[],nextPageCursor:''}:{list:[],nextPageCursor:'realtime-end'};
  return params.cursor?{list:[{...record}],nextPageCursor:''}:{list:[record],nextPageCursor:'history-end'};
 });
 assert.equal((await venue.lookup('ETHUSDT','entry','ENTRY'))?.id,'native-entry');
 assert.deepEqual(calls,['/v5/order/realtime:','/v5/order/realtime:realtime-end','/v5/order/history:','/v5/order/history:history-end']);
});

test('Bybit page-boundary fill, quantity, side and protection conflicts never become a confirmed order',async()=>{
 const record=bybitLookupOrder({side:'Sell',orderType:'Market',reduceOnly:true,triggerPrice:'1490',triggerDirection:2,triggerBy:'MarkPrice'});
 for(const patch of [
  {orderStatus:'PartiallyFilled'},{cumExecQty:'0.01'},{qty:'0.03'},{avgPrice:'1499'},
  {side:'Buy'},{orderType:'Limit'},{reduceOnly:false},{triggerPrice:'1480'},{triggerDirection:1},{triggerBy:'LastPrice'},
 ]){
  let reads=0;
  const venue=createAiCryptoNativeVenue('BYBIT',async(method,path,params)=>{
   reads++;assert.equal(method,'GET');assert.equal(path,'/v5/order/realtime');
   return params.cursor?{list:[{...record,...patch}],nextPageCursor:''}:{list:[record],nextPageCursor:'boundary'};
  });
  await assert.rejects(venue.lookup('ETHUSDT','entry','STOP','native-entry'),/AI_NATIVE_ORDER_PAGE_CONFLICT/,JSON.stringify(patch));
  assert.equal(reads,2);
 }
});

test('Bybit exact lookup rejects foreign identity and hedge mode on later pages without history fallback',async()=>{
 for(const patch of [{symbol:'BTCUSDT'},{orderLinkId:'other'},{orderId:'other'},{positionIdx:1},{positionIdx:2}]){
  let reads=0;const record=bybitLookupOrder();
  const venue=createAiCryptoNativeVenue('BYBIT',async(method,path,params)=>{
   reads++;assert.equal(method,'GET');assert.equal(path,'/v5/order/realtime');
   return params.cursor?{list:[{...record,...patch}],nextPageCursor:''}:{list:[record],nextPageCursor:'boundary'};
  });
  await assert.rejects(venue.lookup('ETHUSDT','entry','ENTRY','native-entry'),/AI_NATIVE_ORDER_QUERY_SCOPE_MISMATCH/);
  assert.equal(reads,2);
 }
});

test('Bybit duplicate orders within a page or distinct IDs across pages remain ambiguous',async()=>{
 const record=bybitLookupOrder();
 for(const samePage of [true,false]){
  const venue=createAiCryptoNativeVenue('BYBIT',async(method,path,params)=>{
   assert.equal(method,'GET');assert.equal(path,'/v5/order/realtime');
   return samePage?{list:[record,{...record}],nextPageCursor:''}:params.cursor?
    {list:[{...record,orderId:'second-native-id'}],nextPageCursor:''}:{list:[record],nextPageCursor:'boundary'};
  });
  await assert.rejects(venue.lookup('ETHUSDT','entry','ENTRY'),/AI_NATIVE_ORDER_LOOKUP_AMBIGUOUS/);
 }
});

test('Bybit missing lists, repeated cursors and unfinished page budgets fail closed before any fallback or write',async()=>{
 for(const scenario of ['malformed','repeated','limit'] as const){
  let reads=0;
  const venue=createAiCryptoNativeVenue('BYBIT',async(method,path)=>{
   reads++;assert.equal(method,'GET');assert.equal(path,'/v5/order/realtime');
   if(scenario==='malformed')return {nextPageCursor:'missing-list'};
   return {list:[bybitLookupOrder()],nextPageCursor:scenario==='repeated'?'repeat':'page-'+reads};
  });
  await assert.rejects(venue.lookup('ETHUSDT','entry','ENTRY','native-entry'),scenario==='malformed'?/AI_NATIVE_ORDER_LOOKUP_INCOMPLETE/:
   scenario==='repeated'?/PROVIDER_CURSOR_REPEATED/:/PROVIDER_SNAPSHOT_PAGE_LIMIT/);
  assert.equal(reads,scenario==='malformed'?1:scenario==='repeated'?2:5);
 }
});
test('unfilled entry expires by its original entry deadline and a dropped cancel retries only that observed order',async()=>{
  const f=fixture(),v=new Venue();Object.assign(v.orders.get('entry')!,{filledQuantity:0,status:'OPEN',averagePrice:null,fillOrderId:null});v.pos=null;
  let attempts=0;v.cancel=async(o)=>{v.calls.push(`cancel:${o.clientId}`);if(++attempts===1)throw Error('cancel response lost before native acceptance');v.orders.get(o.clientId)!.status='CANCELED';};
  await run(f,v,later(600001));assert.equal(v.calls.length,1);assert.equal(f.row.raw_exchange_response.ai_monitor.close_reason,'ENTRY_EXPIRED');
  await run(f,v,later(601000));assert.equal(v.calls.length,1);await run(f,v,later(606000));assert.equal(v.calls.length,2);
  await run(f,v,later(607000));assert.equal(f.row.status,'failed');assert.equal(v.calls.some(c=>c.startsWith('place:')),false);
});
test('persisted live management resolves exact native scope without broadening default sandbox identity authority',async()=>{
  const owner={customer_id:'customer',account_id:'native',execution_instance_id:'instance',credential_ref:'credential',execution_scope_key:'scope',environment:'live'};
  const account={id:'11111111-1111-4111-8111-111111111111',environment:'live'},filters:any[]=[];
  const query:any={select(){return this;},eq(k:string,v:string){filters.push([k,v]);return this;},limit(){return Promise.resolve({data:[account]});}},store={from:()=>query};
  await assert.rejects(canonicalExecutionAccountId(store,owner,'BINANCE'),/SANDBOX/);
  assert.equal(await canonicalExecutionAccountId(store,owner,'BINANCE',{allowPersistedLiveManagement:true}),account.id);assert.ok(filters.some(([k,v])=>k==='credential_ref'&&v==='credential'));
  account.environment='testnet';await assert.rejects(canonicalExecutionAccountId(store,owner,'BINANCE',{allowPersistedLiveManagement:true}),/SANDBOX/);
});

test('Bybit manual partial and full exits require complete scoped execution and net P&L evidence',async()=>{
 const {bybitExternalExits}=await import('../../supabase/functions/_shared/bybit-exit-history.ts');
 const f=fixture(false,true,'BYBIT'),v=new Venue() as Venue&Pick<AiCryptoVenue,'externalExits'>;
 await run(f,v);const mutations=v.calls.length;
 let missing=false,stamp=Date.parse(later(3000));
 v.externalExits=async(entry,known,remaining,now)=>bybitExternalExits(async(method,path)=>{
  assert.equal(method,'GET');const quantity=String(1-remaining),symbol='BTCUSDT';
  const trade={symbol,execId:'entry-execution',orderId:'1',side:'Buy',execType:'Trade',execTime:String(stamp-2000),execPrice:'100',execQty:'1',closedSize:'0'};
  const reduction={symbol,orderId:'external',side:'Sell',closedSize:quantity};
  return {_bybit_response_time:stamp,list:path.endsWith('execution/list')?[trade,{...trade,...reduction,execTime:String(stamp-500),execId:'exit-execution',execPrice:'102',execQty:quantity,execFee:'0.02'}]:
   path.endsWith('closed-pnl')?missing?[]:[{...reduction,updatedTime:String(stamp-100),execType:'Trade',closedPnl:'1.96'}]:
    [{...reduction,orderStatus:'Filled',qty:quantity,cumExecQty:quantity,createType:'CreateByUser',positionIdx:0}]};
 },entry,known,remaining,now);
 v.pos!.quantity=.6;
 const partial=await run(f,v,later(3000));
 assert.equal(f.row.remaining_quantity,.6);assert.equal(partial.external_exits[0].quantity,.4);
 assert.equal(v.calls.length,mutations);
 v.pos=null;missing=true;
 await assert.rejects(run(f,v,later(3000)),/EXIT_HISTORY/);assert.notEqual(f.row.status,'synced_closed');
 missing=false;const done=await run(f,v,later(3000));
 assert.equal(done.close_reason,'USER_INITIATED_CLOSE');assert.equal(done.external_exits[0].net_pnl,1.96);
 assert.equal(done.external_exits[0].exit_fee,.02);assert.equal(f.row.remaining_quantity,0);
 assert.equal(v.calls.filter(x=>x.startsWith('place:')).length,3);
});
test('Bybit absent or stale positions are not flat',async()=>{
 for(const r of [{list:[],_bybit_response_time:Date.now()},{list:[{symbol:'BTCUSDT',size:'0',positionIdx:0}],_bybit_response_time:Date.now()-60000}]){
  await assert.rejects(createAiCryptoNativeVenue('BYBIT',async()=>r).position('BTCUSDT'),r.list.length?/BYBIT_POSITION_RESPONSE_STALE/:/AI_BYBIT_FRESH_POSITION_REQUIRED/);
 }
});

test('Bybit manual reduction with a lost stop closes only the verified remainder once', async () => {
 for (const stop of ['cancelled', 'missing']) {
  const f = fixture(false, true, 'BYBIT');
  const v = new Venue() as Venue & Pick<AiCryptoVenue,'externalExits'>;
  await run(f,v);
  v.pos!.quantity = .6;
  v.externalExits = async () => [{
   ...v.orders.get('entry')!, id:'manual', clientId:'user', fillOrderId:'manual', kind:'CLOSE',
   side:'SELL', quantity:.4, filledQuantity:.4, reduceOnly:true, origin:'USER_INITIATED',
   executionIds:['manual-fill'], fee:.02, netPnl:1.96,
  }];
  if (stop === 'missing') v.orders.delete('sl');
  else v.orders.get('sl')!.status='CANCELED';
  v.uncertain = true;
  const state = await run(f,v,later(3000));
  assert.equal(state.state,'SAFETY_CLOSING');
  assert.equal(state.close_reason,'PROTECTION_FAILURE');
  assert.equal(state.commands.sl.request.quantity,1);
  await run(f,v,later(4000));
  const close = [...v.orders.values()].find(o=>o.kind==='CLOSE')!;
  assert.equal(close.quantity,.6);
  assert.equal(close.reduceOnly,true);
  assert.equal(v.calls.filter(x=>x.startsWith('place:CLOSE')).length,1);
  assert.equal(v.calls.filter(x=>x.startsWith('place:STOP')).length,1);
  v.fill(close.clientId);
  assert.equal((await run(f,v,later(5000))).close_reason,'PROTECTION_FAILURE');
  assert.equal(f.row.status,'synced_closed');
 }
});

test('immediate and recurring management retain the signed V5 response clock and reject incomplete proofs',async()=>{
 const {freshBybitResult}=await import('../../supabase/functions/_shared/bybit-account-observation.ts');
 const now=Date.now();
 const result={list:[{symbol:'BTCUSDT',positionIdx:0,size:'0'}],_bybit_response_time:0};
 for(const time of [undefined,now-15001,now+1001])assert.throws(()=>freshBybitResult({time,result},now),/STALE/);
 assert.throws(()=>freshBybitResult({time:now},now),/INCOMPLETE/);
 const checked=freshBybitResult({result,time:now},now);
 assert.equal(checked._bybit_response_time,now);
 const position=await createAiCryptoNativeVenue('BYBIT',async()=>checked).position('BTCUSDT');
 assert.equal(position,null);
});

for(const provider of ['BINANCE','BYBIT'])for(const full of [true,false]){
 test(provider+' owner demo delayed fill, position and conditional visibility protect exactly once '+(full?'full':'split'),async()=>{
  const f=fixture(full,true,provider),v=new Venue();
  let reads=0,positions=0;
  const hidden=new Set<string>();
  const delayed:AiCryptoVenue={
   lookup:async(symbol,client,kind,id)=>{
    if(kind==='ENTRY'&&++reads===1)return null;
    if(kind==='ENTRY'&&reads===2)return {...v.orders.get('entry')!,status:'OPEN',filledQuantity:0,averagePrice:null,fillOrderId:null};
    if(kind!=='ENTRY'&&id&&!hidden.has(client)){hidden.add(client);return null;}
    return v.lookup(symbol,client);
   },
   position:async()=>++positions===1?null:v.position(),
   place:r=>v.place(r),cancel:o=>v.cancel(o),priceTick:()=>v.priceTick()
  };
  const venue=immediateDemoVenue(delayed,async()=>{});
  const pass=()=>manageAiCryptoPosition({...f,venue,now:later(2000),demoClock:()=>later(2100),persist:async patch=>{Object.assign(f.row,structuredClone(patch));}});
  const result=await pass();
  assert.equal(result.state,'PROTECTED');assert.equal(result.entry_fill.status,'FILLED');
  for(const key of full?['sl','tp2']:['sl','tp1','tp2'])assert.equal(result.commands[key].state,'VERIFIED');
  await pass();
  assert.equal(v.calls.filter(c=>c.startsWith('place:STOP')).length,1);
  assert.equal(v.calls.filter(c=>c.startsWith('place:TARGET')).length,full?1:2);
 });
}
test('reading the same completed order again cannot reset its holding clock on either venue',async()=>{
 for(const provider of ['BINANCE','BYBIT']){
  const f=fixture(true,true,provider),v=new Venue();await run(f,v);
  v.orders.get('entry')!.updatedAt=later(250000);
  await run(f,v,later(275000));assert.equal(f.row.expires_at,later(300000));
  assert.equal(v.calls.filter(x=>x.startsWith('place:CLOSE:')).length,0);
  await run(f,v,later(300000));assert.equal(v.calls.filter(x=>x.startsWith('place:CLOSE:')).length,1);
 }
});
test('a native target fill wins a race with an unfilled timer close intent',async()=>{
 const f=fixture(true),v=new Venue();await run(f,v);await run(f,v,later(300000));
 const stop=v.orders.get('sl')!;
 v.fill('tp2');await run(f,v,later(301000));
 assert.equal(f.row.close_reason,'FULL_TARGET');assert.equal(stop.status,'CANCELED');
 assert.equal([...v.orders.values()].find(o=>o.kind==='CLOSE')!.status,'CANCELED');
});

test('timer rechecks the exact remaining quantity after a target or an intervening position change',async()=>{
 for(const provider of ['BYBIT','BINANCE'])for(const change of ['larger','partial','repriced']){
  const f=fixture(false,true,provider),v=new Venue();
  await run(f,v);
  if(change==='larger')v.fill('tp1');
  const original=v.position.bind(v);
  let reads=0;
  v.position=async()=>{
   if(++reads===2){
    if(change==='partial')v.fill('tp1');
    if(change==='larger')return {...v.pos!,quantity:1};
    if(change==='repriced')return {...v.pos!,entryPrice:104};
   }
   return original();
  };
  const pending=await run(f,v,later(300000));
  assert.equal(pending.state,'RECONCILING');
  assert.equal(v.calls.filter(x=>x.startsWith('place:CLOSE')).length,0);
  assert.equal(v.orders.get('sl')?.status,'OPEN');
  assert.equal(v.orders.get('tp2')?.status,'OPEN');
  await run(f,v,later(301000));
  const close=[...v.orders.values()].find(o=>o.kind==='CLOSE')!;
  assert.equal(close.quantity,change==='repriced'?1:.5);
  assert.equal(close.reduceOnly,true);
  await run(f,v,later(302000));assert.equal(v.calls.filter(x=>x.startsWith('place:CLOSE')).length,1);
  v.fill(close.clientId);
  assert.equal((await run(f,v,later(303000))).state,'CLOSED');
 }
});

test('a flat read and a native target cannot hide an unresolved timer order',async()=>{
 for(const provider of ['BYBIT','BINANCE']){
  const f=fixture(true,true,provider),v=new Venue();
  await run(f,v);await run(f,v,later(300000));
  const close=[...v.orders.values()].find(o=>o.kind==='CLOSE')!;
  const original=v.lookup.bind(v);
  v.fill('tp2');
  v.lookup=async(s,c)=>c===close.clientId?null:original(s,c);
  assert.equal((await run(f,v,later(301000))).state,'CLEANUP_PENDING');
  assert.notEqual(f.row.status,'synced_closed');
  assert.equal(v.orders.get('sl')!.status,'OPEN');
  v.lookup=original;
  const done=await run(f,v,later(302000));
  assert.equal(done.state,'CLOSED');assert.equal(done.close_reason,'FULL_TARGET');
  assert.equal(close.status,'CANCELED');
  assert.equal(v.calls.filter(x=>x.startsWith('place:CLOSE')).length,1);
 }
});
