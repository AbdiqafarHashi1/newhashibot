import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {advanceOwnerDemoLifecycle,buildDemoPlan,demoClientId,parseDemoRequest,OwnerDemoPreflightError,type DemoJournal,type DemoObservation,type DemoPlan,type DemoRules,type DemoRun,type DemoVenue,type NativeFill} from '../../supabase/functions/_shared/owner-demo-lifecycle.ts';
import {createOwnerDemoBybit} from '../../supabase/functions/_shared/owner-demo-bybit.ts';
import type {AiCryptoOrder,AiCryptoRequest} from '../../supabase/functions/_shared/ai-crypto-position-manager.ts';

const id='00000000-0000-4000-8000-000000000001';
const terminal=(o:AiCryptoOrder)=>!['OPEN','PARTIAL'].includes(o.status);
function fixture(){
 let now=Date.parse('2026-12-18T11:00:00Z'),quantity=0,foreign=false,uncertainEntry=false,unknownClose=false,missingFills=false,entryCalls=0,acknowledgeUnknown=false,entryFill:number|undefined;
 const hidden=new Set<string>(),failPost=new Set<string>();
 const orders=new Map<string,AiCryptoOrder>(),fills=new Map<string,NativeFill[]>(),cancelled:string[]=[],placed:AiCryptoRequest[]=[],history:DemoJournal[]=[];
 const run:DemoRun={id,created_at:new Date(now).toISOString(),scope:{maximum_leverage:20,maximum_test_risk:1},request:{symbol:'ETHUSDT',side:'BUY',notionalCap:50,maxHoldSeconds:20},
  journal:{schema:'owner-demo-lifecycle/v1',kind:'OPERATOR_DEMO_TEST',state:'PREFLIGHT',commands:{}}};
 const rules:DemoRules={tick:.01,step:.01,minQty:.01,minNotional:5,maxQty:100,bid:1499.9,ask:1500,mark:1500,leverage:10,observedAt:new Date(now).toISOString()};
 function nativeOrder(key:string,kind:AiCryptoOrder['kind'],qty:number,price:number|null=null):AiCryptoOrder{
  return {id:`native-${key}`,clientId:demoClientId(id,key),symbol:'ETHUSDT',side:kind==='ENTRY'?'BUY':'SELL',kind,status:'OPEN',quantity:qty,filledQuantity:0,averagePrice:null,
   triggerPrice:price,reduceOnly:kind!=='ENTRY',triggerReference:price?'MARK_PRICE':null,updatedAt:new Date(now).toISOString(),fillOrderId:null};
 }
 function fill(key:string,qty?:number,price=1500){
  const o=orders.get(key)!;const q=qty??o.quantity;
  o.filledQuantity=q;o.averagePrice=price;o.fillOrderId=o.id;o.status=q>=o.quantity?'FILLED':'CANCELED';o.updatedAt=new Date(now).toISOString();
  quantity+=o.kind==='ENTRY'?q:-q;
  fills.set(o.id,[{id:'fill-'+key,orderId:o.id,quantity:q,price,fee:.001,at:new Date(now).toISOString()}]);
 }
 const observe=async(allProducts=false):Promise<DemoObservation>=>({allProducts,observedAt:new Date(now).toISOString(),availableBalance:1000,walletBalance:1000,
  positions:[...(quantity>0?[{symbol:'ETHUSDT',size:String(quantity),positionIdx:0,side:'Buy',markPrice:rules.mark}]:[]),...(foreign?[{symbol:'BTCUSDT',size:'1',positionIdx:0,side:'Buy',markPrice:10000}]:[])],
  orders:[...orders].filter(([,o])=>!terminal(o)).map(([,o])=>({symbol:o.symbol,orderId:o.id,orderLinkId:o.clientId,positionIdx:0,side:o.side==='BUY'?'Buy':'Sell',orderStatus:'Untriggered',
   reduceOnly:o.reduceOnly,closeOnTrigger:true,orderType:'Market',triggerPrice:o.triggerPrice,triggerBy:'MarkPrice',qty:o.quantity,cumExecQty:o.filledQuantity,
   triggerDirection:o.kind==='STOP'?2:1}))});
 const venue:DemoVenue={
  observe,instrument:async()=>({...rules,observedAt:new Date(now).toISOString()}),priceTick:async()=>rules.tick,position:async()=>null,
  lookup:async(_symbol,client)=>{
   if(hidden.has(client.split('_').at(-1)!))return null;
   if(uncertainEntry&&!acknowledgeUnknown&&client===demoClientId(id,'entry'))return null;
   return structuredClone([...orders.values()].find(o=>o.clientId===client)??null);
  },
  enter:async(plan:DemoPlan)=>{
   entryCalls++;const entry=nativeOrder('entry','ENTRY',plan.quantity);orders.set('entry',entry);
   if(entryFill===0)entry.status='CANCELED';else fill('entry',entryFill);
   if(uncertainEntry)throw Error('OWNER_DEMO_TRANSPORT_TIMEOUT');return {id:entry.id};
  },
  place:async(request)=>{
   placed.push(structuredClone(request));const key=request.clientId.split('_').at(-1)!;
   const order=nativeOrder(key,request.kind,request.quantity,request.triggerPrice);orders.set(key,order);
   if(request.kind==='CLOSE'){fill(key);if(unknownClose)throw Error('OWNER_DEMO_TRANSPORT_TIMEOUT');}
   if(failPost.has(key))throw Error('OWNER_DEMO_TRANSPORT_TIMEOUT');
   return {id:order.id};
  },
  cancel:async(order)=>{cancelled.push(order.id);const actual=[...orders.values()].find(o=>o.id===order.id)!;actual.status='CANCELED';},
  fills:async(order)=>missingFills?[]:structuredClone(fills.get(order.id)??[]),
 };
 const step=async(forceClose=false)=>advanceOwnerDemoLifecycle({run,venue,now:()=>now,forceClose,save:async(j)=>{history.push(structuredClone(j));run.journal=structuredClone(j);}});
 return {run,venue,rules,orders,placed,cancelled,history,fill,step,hidden,failPost,get quantity(){return quantity;},get entryCalls(){return entryCalls;},set entryFill(v:number){entryFill=v;},
  set foreign(v:boolean){foreign=v;},set uncertainEntry(v:boolean){uncertainEntry=v;},set unknownClose(v:boolean){unknownClose=v;},set acknowledgeUnknown(v:boolean){acknowledgeUnknown=v;},set missingFills(v:boolean){missingFills=v;},advance(ms:number){now+=ms;},now:()=>now};
}
async function reachHold(f:ReturnType<typeof fixture>){for(let i=0;i<7&&f.run.journal.state!=='PROTECTED_HOLD';i++)await f.step();assert.equal(f.run.journal.state,'PROTECTED_HOLD',JSON.stringify(f.run.journal));}
async function complete(f:ReturnType<typeof fixture>,force=false){for(let i=0;i<12&&f.run.journal.state!=='COMPLETE';i++)await f.step(force);assert.equal(f.run.journal.state,'COMPLETE',JSON.stringify(f.run.journal));}

test('bounded native minimum plan rejects stale quotes, excess cap, leverage, foreign exposure and extra parameters',async()=>{
 const f=fixture(),o=await f.venue.observe(true),r=await f.venue.instrument('ETHUSDT');
 const p=buildDemoPlan(f.run,r,o,f.now());assert.equal(p.quantity,.02);assert(p.quantity*p.limitPrice<=50);assert(p.entryClientId.length<=36);
 for(const request of [{...f.run.request,notionalCap:51},{...f.run.request,symbol:'BTCUSDT'},{...f.run.request,side:'SELL'},{...f.run.request,host:'https://api.bybit.com'}])assert.throws(()=>parseDemoRequest(request));
 assert.throws(()=>buildDemoPlan({...f.run,request:{...f.run.request,notionalCap:10}},r,o,f.now()),/MINIMUM_EXCEEDS/);
 assert.throws(()=>buildDemoPlan(f.run,{...r,leverage:21},o,f.now()),/LEVERAGE/);
 assert.throws(()=>buildDemoPlan(f.run,r,o,f.now()+16000),/FRESH_PREFLIGHT/);
 f.foreign=true;await f.step();assert.equal(f.run.journal.state,'ABORTED');assert.equal(f.run.journal.final?.noEntrySubmission,true);assert.equal(f.entryCalls,0);
});

test('actual entry, full SL and split targets, bounded time close, own cleanup and native fill reconciliation',async()=>{
 const f=fixture();await reachHold(f);
 assert.equal(f.entryCalls,1);assert.equal(f.run.journal.protectionProof?.state,'protected');
 assert.deepEqual(f.placed.map(o=>[o.kind,o.quantity]),[['STOP',.02],['TARGET',.01],['TARGET',.01]]);
 assert.equal(f.history.find(j=>j.commands.entry)?.commands.entry.state,'REQUESTED');
 f.advance(21000);await complete(f);
 assert.equal(f.quantity,0);assert.equal(f.run.journal.final?.fillsReconciled,true);assert.equal(f.run.journal.final?.closeReason,'MAX_HOLD_TIME');
 assert.equal(f.run.journal.final?.tp1Observed,false);assert.equal(f.run.journal.final?.breakEvenPlaced,false);
 assert.equal(f.run.journal.final?.productionAiAdmissionCovered,false);assert.equal(f.run.journal.final?.productionManagerOrchestrationCovered,false);
 assert.equal(f.cancelled.length,3);assert(f.cancelled.every(x=>/^native-(stop|tp1|tp2)$/.test(x)));
 const before=f.entryCalls;await f.step();assert.equal(f.entryCalls,before);
});

test('unknown entry acknowledgement survives retries without a second entry and resumes by native client ID',async()=>{
 const f=fixture();f.uncertainEntry=true;await f.step();await f.step();
 assert.equal(f.run.journal.state,'RECONCILING_ENTRY');assert.equal(f.entryCalls,1);assert.equal(f.placed.length,0);
 f.acknowledgeUnknown=true;await reachHold(f);await complete(f,true);assert.equal(f.entryCalls,1);assert.equal(f.run.journal.final?.closeReason,'OPERATOR_REQUESTED_CLOSE');
});

test('unknown close acknowledgement is reconciled, never placed again',async()=>{
 const f=fixture();await reachHold(f);f.unknownClose=true;await complete(f,true);
 assert.equal(f.placed.filter(p=>p.kind==='CLOSE').length,1);assert.equal(f.run.journal.commands.close0.state,'UNKNOWN');assert.equal(f.run.journal.final?.flat,true);
});

test('unknown stop submission triggers own safety close without targets; cleanup waits for its native state',async()=>{
 const f=fixture();f.failPost.add('stop');f.hidden.add('stop');await f.step();
 assert.equal(f.run.journal.closeReason,'PROTECTION_NOT_CONFIRMED');assert.equal(f.placed.filter(p=>p.kind==='TARGET').length,0);
 await f.step();await f.step();assert.equal(f.run.journal.state,'RECONCILING_CLEANUP');assert.equal(f.quantity,0);
 assert.equal(f.placed.filter(p=>p.kind==='CLOSE').length,1);assert.equal(f.placed.filter(p=>p.kind==='TARGET').length,0);
 f.hidden.delete('stop');await complete(f);assert.equal(f.cancelled.length,1);assert.equal(f.run.journal.final?.fillsReconciled,true);
});

test('partial entry closes only the observed fill; a terminal unfilled IOC aborts without another submission',async()=>{
 const partial=fixture();partial.entryFill=.01;await complete(partial);
 assert.equal(partial.entryCalls,1);assert.deepEqual(partial.placed.map(p=>[p.kind,p.quantity]),[['CLOSE',.01]]);
 assert.equal(partial.run.journal.final?.closeReason,'PARTIAL_ENTRY_SAFETY_CLOSE');assert.equal(partial.run.journal.final?.entryQuantity,.01);
 const unfilled=fixture();unfilled.entryFill=0;await unfilled.step();assert.equal(unfilled.run.journal.state,'ABORTED');assert.equal(unfilled.run.journal.final?.entryTerminalUnfilled,true);assert.equal(unfilled.placed.length,0);
});

test('TP1 and break-even require actual complete native fills; replacement stop verified before original cancellation',async()=>{
 const crossed=fixture();await reachHold(crossed);crossed.rules.mark=1510;await crossed.step();assert(!crossed.orders.has('be'));
 // A quote crossing TP1 cannot create a fill or move the stop.
 assert.equal(crossed.run.journal.commands.tp1.order?.filledQuantity,0);
 const f=fixture();await reachHold(f);
 f.rules.mark=1505;f.fill('tp1',.01,1504);await f.step();assert(f.orders.has('be'));assert(!f.cancelled.includes('native-stop'));
 await f.step();assert(f.cancelled.includes('native-stop'));await f.step();
 await complete(f,true);assert.equal(f.run.journal.final?.tp1Observed,true);assert.equal(f.run.journal.final?.breakEvenPlaced,true);assert.equal(f.run.journal.final?.breakEvenFilled,false);
});

test('order status without execution receipts and foreign positions never trigger BE, cancellation or a close',async()=>{
 const f=fixture();await reachHold(f);const count=f.placed.length;f.fill('tp1',.01,1504);f.missingFills=true;await f.step();
 assert.equal(f.run.journal.state,'RECONCILING_NATIVE_OBSERVATION');assert.match(f.run.journal.lastError??'',/FILLS_UNRECONCILED/);assert.equal(f.placed.length,count);assert.equal(f.cancelled.length,0);
 f.missingFills=false;f.foreign=true;await f.step(true);assert.equal(f.run.journal.state,'RECOVERY_REQUIRED');assert.match(f.run.journal.lastError??'',/FOREIGN_EXPOSURE/);assert.equal(f.placed.length,count);
});

test('actual native stop fill is reported without fabricated TP1 or another close',async()=>{
 const f=fixture();await reachHold(f);f.fill('stop',.02,1492);await complete(f);
 assert.equal(f.run.journal.final?.stopObserved,true);assert.equal(f.run.journal.final?.tp1Observed,false);assert.equal(f.placed.filter(p=>p.kind==='CLOSE').length,0);
});

test('loss of durable persistence fence prevents entry provider mutation',async()=>{
 const f=fixture();await assert.rejects(advanceOwnerDemoLifecycle({run:f.run,venue:f.venue,now:f.now,save:async()=>{throw Error('OWNER_DEMO_LEASE_OR_VERSION_LOST');}}),/LEASE_OR_VERSION/);
 assert.equal(f.entryCalls,0);assert.equal(f.placed.length,0);
});

test('demo transport is host pinned, does not follow redirects, and rejects live credentials',async()=>{
 const ownership={provider:'bybit' as const,environment:'demo' as const,customer_id:'owner',account_id:'account',execution_instance_id:'instance',credential_ref:'ref',execution_scope_key:'owner:bybit:account:instance'};
 assert.throws(()=>createOwnerDemoBybit({apiKey:'test',apiSecret:'test',ownership:{...ownership,environment:'live'}}),/CREDENTIAL_SCOPE/);
 const calls:{url:string;body:any;redirect:unknown}[]=[];
 const v=createOwnerDemoBybit({apiKey:'fixture-key',apiSecret:'fixture-secret',ownership},async(url,options)=>{
  calls.push({url:String(url),body:JSON.parse(String(options?.body)),redirect:options?.redirect});
  return new Response(JSON.stringify({retCode:0,time:Date.now(),result:{orderId:'native-entry'}}));
 });
 const f=fixture(),p=buildDemoPlan(f.run,f.rules,await f.venue.observe(true),f.now());await v.enter(p);
 assert.equal(new URL(calls[0].url).hostname,'api-demo.bybit.com');assert.equal(calls[0].redirect,'error');assert.equal(calls[0].body.timeInForce,'IOC');assert.equal(calls[0].body.price,String(p.limitPrice));assert.equal(calls[0].body.reduceOnly,false);
});

test('entrypoint requires a one-use operator ticket with cron auth, resolves stored credentials, and has no publication path',()=>{
 const code=readFileSync('supabase/functions/owner-bybit-demo-lifecycle/index.ts','utf8');
 assert(code.includes("['authenticated_jwt','hashibot_internal_secret','service_role']"));assert(code.includes('data.user?.id!==body.customer_id'));
 assert(code.includes("db.rpc('consume_owner_demo_invocation'"));assert(code.includes("req.headers.get('x-hashibot-owner-demo-ticket')"));
 assert(code.includes("ownershipFromRow(row!.scope,'bybit')"));assert(code.includes('resolveEdgeProviderCredential(db,ownership)'));
 assert(!code.includes('resolveOperatorProviderCredential'));assert(!/sendMessage|sendPhoto|telegram-router|insert\(.*ai_opportunity/.test(code));
 assert(readFileSync('supabase/config.toml','utf8').includes('[functions.owner-bybit-demo-lifecycle]\nverify_jwt = false'));
});

test('instrument failure receipt identifies the exact response and whitelists bounded native fields without loosening guards',async()=>{
 const ownership={provider:'bybit' as const,environment:'demo' as const,customer_id:'owner',account_id:'account',execution_instance_id:'instance',credential_ref:'ref',execution_scope_key:'owner:bybit:account:instance'};
 for(const failed of ['rules','quote','position'] as const){
  const venue=createOwnerDemoBybit({apiKey:'DO_NOT_STORE_KEY',apiSecret:'DO_NOT_STORE_SECRET',ownership},async(url)=>{
   const path=new URL(String(url)).pathname,source=path.includes('instruments')?'rules':path.includes('tickers')?'quote':'position';
   const row={symbol:'ETHUSDT',positionIdx:0,size:'0',leverage:'10',secret:'DO_NOT_STORE_RESPONSE'};
   return new Response(JSON.stringify({retCode:0,time:Date.now(),result:{category:'linear',list:source===failed&&failed==='rules'?[]:source===failed&&failed==='quote'?[row,row]:[row],
    nextPageCursor:source===failed&&failed==='position'?'DO_NOT_STORE_CURSOR':'',secret:'DO_NOT_STORE_RESULT'}}));
  });
  await assert.rejects(venue.instrument('ETHUSDT'),error=>{
   assert(error instanceof OwnerDemoPreflightError);assert.equal(error.message,failed==='position'?'PROVIDER_CURSOR_REPEATED':'OWNER_DEMO_EXACT_INSTRUMENT_REQUIRED');assert.equal(error.diagnostic.failedSource,failed);
   assert.equal(error.diagnostic.responses.rules.listCount,failed==='rules'?0:1);assert.equal(error.diagnostic.responses.quote.listCount,failed==='quote'?2:1);
   assert.equal(error.diagnostic.responses.position.cursorPresent,failed==='position');assert.deepEqual(error.diagnostic.responses.position.positions,[{positionIdx:0,size:0,leverage:10}]);
   assert(!JSON.stringify(error.diagnostic).includes('DO_NOT_STORE'));return true;
  });
 }
 const details=new OwnerDemoPreflightError('OWNER_DEMO_EXACT_INSTRUMENT_REQUIRED','position','ETHUSDT',{
  rules:{list:[]},quote:{list:[]},position:{list:Array.from({length:20},()=>({symbol:'unsafe symbol payload',positionIdx:'bad',size:'0',leverage:'20',apiKey:'HIDDEN'})),nextPageCursor:'HIDDEN'},
 }).diagnostic;
 assert.equal(details.responses.position.listCount,20);assert.equal(details.responses.position.symbols.length,3);assert.equal(details.responses.position.positions.length,3);
 assert(details.responses.position.symbols.every(s=>s==='INVALID_SYMBOL'));assert(!JSON.stringify(details).includes('HIDDEN'));
});

test('aborted instrument preflight durably records known account flatness and safe native diagnostics with no order commands',async()=>{
 const f=fixture();f.venue.instrument=async()=>{throw new OwnerDemoPreflightError('OWNER_DEMO_EXACT_INSTRUMENT_REQUIRED','position','ETHUSDT',{
  rules:{list:[{symbol:'ETHUSDT'}]},quote:{list:[{symbol:'ETHUSDT'}]},position:{list:[{symbol:'ETHUSDT',positionIdx:'0',size:'0',leverage:'10'}],nextPageCursor:'opaque'},
 });};
 await f.step();assert.equal(f.run.journal.state,'ABORTED');assert.equal(f.run.journal.preflight?.flat,true);assert.equal(f.run.journal.preflight?.allProducts,true);
 assert.equal(f.run.journal.preflight?.activePositionCount,0);assert.equal(f.run.journal.preflight?.openOrderCount,0);assert.equal(f.run.journal.preflight?.instrumentVerified,false);
 assert.equal(f.run.journal.preflightDiagnostic?.failedSource,'position');assert.equal(f.run.journal.preflightDiagnostic?.responses.position.cursorPresent,true);
 assert.deepEqual(f.run.journal.commands,{});assert.equal(f.entryCalls,0);assert.equal(f.placed.length,0);
});

test('position pagination admits only matching flat mode/size/leverage at a boundary and rejects used-field conflicts or incomplete evidence',async()=>{
 const ownership={provider:'bybit' as const,environment:'demo' as const,customer_id:'owner',account_id:'account',execution_instance_id:'instance',credential_ref:'ref',execution_scope_key:'owner:bybit:account:instance'};
 for(const mode of ['valid','boundary','reordered_boundary','numeric_equivalent','valuation_history','unused_fields','foreign','duplicate','conflicting_size','conflicting_leverage','conflicting_empty_size','conflicting_null_size','conflicting_boolean_leverage','conflicting_index','hedge','nonflat','loop','limit','malformed'] as const){
  const cursors:(string|null)[]=[];
  const venue=createOwnerDemoBybit({apiKey:'fixture',apiSecret:'fixture',ownership},async(input,options)=>{
   assert.equal(options?.method,'GET');const url=new URL(String(input));assert.equal(url.searchParams.get('symbol'),'ETHUSDT');
   let result:Record<string,unknown>;
   if(url.pathname.endsWith('/instruments-info'))result={category:'linear',list:[{symbol:'ETHUSDT',status:'Trading',contractType:'LinearPerpetual',quoteCoin:'USDT',settleCoin:'USDT',
    priceFilter:{tickSize:'.01'},lotSizeFilter:{qtyStep:'.01',minOrderQty:'.01',minNotionalValue:'5',maxOrderQty:'100'}}],nextPageCursor:''};
   else if(url.pathname.endsWith('/tickers'))result={category:'linear',list:[{symbol:'ETHUSDT',bid1Price:'1499.9',ask1Price:'1500',markPrice:'1500'}]};
   else{
    assert.equal(url.pathname,'/v5/position/list');const cursor=url.searchParams.get('cursor');cursors.push(cursor);
    const row={symbol:'ETHUSDT',positionIdx:mode==='hedge'?1:0,size:mode==='nonflat'?'.01':'0',leverage:'10',updatedTime:'1700000000000',markPrice:'1500',nestedNative:{b:2,a:1}};
    if(!cursor)result={category:'linear',list:[row],nextPageCursor:'ETHUSDT%2Cpage1'};
    else if(mode==='loop')result={category:'linear',list:[],nextPageCursor:'ETHUSDT%2Cpage1'};
    else if(mode==='limit')result={category:'linear',list:[],nextPageCursor:'ETHUSDT%2Cpage'+cursors.length};
    else result={category:'linear',list:mode==='foreign'?[{...row,symbol:'BTCUSDT'}]:mode==='duplicate'?[row,row]:mode==='boundary'?[row]:
     mode==='reordered_boundary'?[{nestedNative:{a:1,b:2},...Object.fromEntries(Object.entries(row).filter(([key])=>key!=='nestedNative').reverse())}]:
     mode==='numeric_equivalent'?[{...row,positionIdx:'0',size:'0.000',leverage:'10.00'}]:
     mode==='conflicting_size'?[{...row,size:'.01'}]:mode==='conflicting_leverage'?[{...row,leverage:'20'}]:
     mode==='conflicting_empty_size'?[{...row,size:''}]:mode==='conflicting_null_size'?[{...row,size:null}]:mode==='conflicting_boolean_leverage'?[{...row,leverage:true}]:mode==='conflicting_index'?[{...row,positionIdx:1}]:
     mode==='valuation_history'?[{...row,breakEvenPrice:'',avgPrice:'0',positionIMByMp:'',tpslMode:'Full',trailingStop:'',markPrice:'1501',cumRealisedPnl:'1',createdTime:'1700000000001',openTime:'0',positionMMByMp:'',seq:'-1',updatedTime:'1700000000001',positionBalance:'',curRealisedPnl:'0',positionStatus:'Normal',netDeltaRatio:''}]:
     mode==='unused_fields'?[{...row,nestedNative:{a:1,b:3},DO_NOT_EXPOSE_FIELD_VALUE:'PRIVATE'}]:
     mode==='malformed'?null:[],nextPageCursor:''};
   }
   return new Response(JSON.stringify({retCode:0,time:Date.now(),result}));
  });
  if(['valid','boundary','reordered_boundary','numeric_equivalent','valuation_history','unused_fields'].includes(mode)){const rules=await venue.instrument('ETHUSDT');assert.equal(rules.leverage,10);assert.equal(rules.minQty,.01);assert.equal(rules.mark,1500,'quote remains the price authority; position valuation is unused');}
  else await assert.rejects(venue.instrument('ETHUSDT'),error=>{
   assert(error instanceof OwnerDemoPreflightError);
   const expected=mode.startsWith('conflicting_')&&mode!=='conflicting_index'?'OWNER_DEMO_POSITION_BOUNDARY_CONFLICT':mode==='loop'?'PROVIDER_CURSOR_REPEATED':mode==='limit'?'PROVIDER_SNAPSHOT_PAGE_LIMIT':mode==='malformed'?'PROVIDER_SNAPSHOT_MALFORMED':mode==='hedge'||mode==='nonflat'?'OWNER_DEMO_FLAT_ONE_WAY_REQUIRED':'OWNER_DEMO_EXACT_INSTRUMENT_REQUIRED';
   assert.equal(error.message,expected,mode);
   if(mode.startsWith('conflicting_')&&mode!=='conflicting_index')assert.deepEqual(error.diagnostic.changedFields,[mode.includes('leverage')?'leverage':'size']);
   assert(!JSON.stringify(error.diagnostic).includes('DO_NOT_EXPOSE'));assert(!JSON.stringify(error.diagnostic).includes('PRIVATE'));return true;
  });
  assert.equal(cursors[0],null);assert.equal(cursors[1],'ETHUSDT%2Cpage1');assert.equal(cursors.length,mode==='limit'?5:2);
 }
});
