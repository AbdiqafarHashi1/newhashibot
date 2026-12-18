import type {AiCryptoOrder, AiCryptoOrderKind, AiCryptoRequest, AiCryptoVenue} from './ai-crypto-position-manager.ts';
import {bybitNativeProtectionProof} from './bybit-native-protection-proof.ts';

type Fields=Record<string,any>;
export interface DemoRequest {symbol:'ETHUSDT';side:'BUY';notionalCap:number;maxHoldSeconds:number}
export interface DemoRules {tick:number;step:number;minQty:number;minNotional:number;maxQty:number;bid:number;ask:number;mark:number;leverage:number;observedAt:string}
export type DemoInstrumentSource='rules'|'quote'|'position';
export interface DemoInstrumentSummary {
 listCount:number|null;exactSymbolCount:number;cursorPresent:boolean;symbols:string[];
 category:'linear'|'inverse'|'spot'|'option'|null;providerTime:number|null;
 positions:{positionIdx:number|null;size:number|null;leverage:number|null}[];
}
export class OwnerDemoPreflightError extends Error {
 readonly diagnostic:{schema:'owner-demo-instrument-evidence/v1';failedSource:DemoInstrumentSource|'contract'|'mode'|'values';requestedSymbol:string;responses:Record<DemoInstrumentSource,DemoInstrumentSummary>;changedFields?:string[]};
 constructor(reason:string,failedSource:DemoInstrumentSource|'contract'|'mode'|'values',symbol:string,responses:Record<DemoInstrumentSource,unknown>,changedFields:string[]=[]){
  super(reason);this.name='OwnerDemoPreflightError';
  const safeSymbol=(v:unknown)=>typeof v==='string'&&/^[A-Z0-9]{1,32}$/.test(v)?v:'INVALID_SYMBOL';
  const finite=(v:unknown)=>((typeof v==='number'||typeof v==='string'&&v.trim()!=='')&&Number.isFinite(Number(v)))?Number(v):null;
  const summarize=(source:DemoInstrumentSource):DemoInstrumentSummary=>{
   const r=responses[source]&&typeof responses[source]==='object'?responses[source] as Fields:{},list=Array.isArray(r.list)?r.list:null;
   return {listCount:list?.length??null,exactSymbolCount:list?.filter((p:unknown)=>!!p&&typeof p==='object'&&(p as Fields).symbol===symbol).length??0,
    cursorPresent:!!r.nextPageCursor,symbols:(list??[]).slice(0,3).map((p:unknown)=>safeSymbol(p&&typeof p==='object'?(p as Fields).symbol:null)),
    category:['linear','inverse','spot','option'].includes(r.category)?r.category:null,providerTime:finite(r._bybit_response_time),
    positions:source==='position'?(list??[]).slice(0,3).map((p:unknown)=>{const row=p&&typeof p==='object'?p as Fields:{};return {positionIdx:finite(row.positionIdx),size:finite(row.size),leverage:finite(row.leverage)};}):[]};
  };
  this.diagnostic={schema:'owner-demo-instrument-evidence/v1',failedSource,requestedSymbol:safeSymbol(symbol),responses:{rules:summarize('rules'),quote:summarize('quote'),position:summarize('position')}};
  if(changedFields.length){
   const safeFields=new Set('positionIdx riskId riskLimitValue symbol side size avgPrice positionValue tradeMode positionStatus autoAddMargin adlRankIndicator leverage breakEvenPrice positionBalance markPrice liqPrice bustPrice positionMM positionMMByMp positionIM positionIMByMp tpslMode takeProfit stopLoss trailingStop unrealisedPnl curRealisedPnl cumRealisedPnl seq isReduceOnly mmrSysUpdatedTime mmrSysUpdateTime leverageSysUpdatedTime sessionAvgPrice createdTime updatedTime openTime delta gamma vega theta netDeltaRatio'.split(' '));
   this.diagnostic.changedFields=[...new Set(changedFields.map(key=>safeFields.has(key)?key:'OTHER_NATIVE_FIELD'))].slice(0,20);
  }
 }
}
export interface DemoPlan extends DemoRequest {quantity:number;legQuantity:number;limitPrice:number;tick:number;step:number;entryClientId:string;quoteAt:string;createdAt:string}
export interface NativeFill {id:string;orderId:string;quantity:number;price:number;fee:number;at:string}
export interface DemoObservation {positions:Fields[];orders:Fields[];observedAt:string;allProducts:boolean;availableBalance:number;walletBalance:number}
export interface DemoVenue extends AiCryptoVenue {
 observe(allProducts?:boolean):Promise<DemoObservation>;
 instrument(symbol:string):Promise<DemoRules>;
 enter(plan:DemoPlan):Promise<{id:string}>;
 fills(order:AiCryptoOrder):Promise<NativeFill[]>;
}
export interface DemoCommand {
 request:{clientId:string;symbol:string;side:'BUY'|'SELL';kind:AiCryptoOrderKind;quantity:number;triggerPrice:number|null;triggerReference?:'MARK_PRICE';limitPrice?:number};
 requestedAt:string;state:'REQUESTED'|'ACKNOWLEDGED'|'UNKNOWN';ackId?:string;error?:string;
 order?:AiCryptoOrder;fills?:NativeFill[];
}
export interface DemoJournal {
 schema:'owner-demo-lifecycle/v1';kind:'OPERATOR_DEMO_TEST';state:string;
 commands:Record<string,DemoCommand>;plan?:DemoPlan;preflight?:Fields;protection?:{stop:number;tp1:number;tp2:number;entryPrice:number;quantity:number};
 lastError?:string;preflightDiagnostic?:OwnerDemoPreflightError['diagnostic'];closeReason?:string;deadline?:string;protectionProof?:Fields;final?:Fields;observedAt?:string;
}
export interface DemoRun {id:string;request:DemoRequest;scope:Fields;journal:DemoJournal;created_at:string}
function check(truth:unknown,reason:string):asserts truth {if(!truth)throw Error(reason);}
const positive=(n:unknown):n is number=>typeof n==='number'&&Number.isFinite(n)&&n>0;
const near=(a:number,b:number)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=Math.max(1e-10,Math.abs(b)*1e-8);
const working=(o:AiCryptoOrder)=>o.status==='OPEN'||o.status==='PARTIAL';
const cleanError=(error:unknown)=>String(error instanceof Error?error.message:error).match(/^[A-Z][A-Z0-9_:.-]{0,160}$/)?.[0]??'OWNER_DEMO_OPERATION_FAILED';
const round=(value:number,step:number,up=false)=>Number(((up?Math.ceil:Math.floor)(value/step+(up?-1e-9:1e-9))*step).toFixed(12));
export const demoClientId=(id:string,key:string)=>`ODT_${id.replaceAll('-','').slice(0,24)}_${key}`;

export function parseDemoRequest(value:unknown):DemoRequest {
 check(!!value&&typeof value==='object'&&!Array.isArray(value),'OWNER_DEMO_BOUNDED_REQUEST_REQUIRED');
 const v=value as Fields;
 check(Object.keys(v).sort().join(',')==='maxHoldSeconds,notionalCap,side,symbol'&&v.symbol==='ETHUSDT'&&v.side==='BUY'
  &&positive(v.notionalCap)&&v.notionalCap<=50&&v.notionalCap>=1&&Number.isInteger(v.maxHoldSeconds)&&v.maxHoldSeconds>=10&&v.maxHoldSeconds<=60,'OWNER_DEMO_BOUNDED_REQUEST_REQUIRED');
 return {symbol:'ETHUSDT',side:'BUY',notionalCap:v.notionalCap,maxHoldSeconds:v.maxHoldSeconds};
}

export function buildDemoPlan(run:DemoRun,rules:DemoRules,observation:DemoObservation,now:number):DemoPlan {
 const request=parseDemoRequest(run.request);
 check(observation.allProducts&&observation.positions.every(p=>Number(p.size)===0)&&observation.orders.length===0,'OWNER_DEMO_FLAT_ACCOUNT_REQUIRED');
 check(Number.isFinite(Date.parse(observation.observedAt))&&now-Date.parse(observation.observedAt)>=-1000&&now-Date.parse(observation.observedAt)<=15000
  &&Number.isFinite(Date.parse(rules.observedAt))&&now-Date.parse(rules.observedAt)>=-1000&&now-Date.parse(rules.observedAt)<=15000,'OWNER_DEMO_FRESH_PREFLIGHT_REQUIRED');
 check([rules.tick,rules.step,rules.minQty,rules.minNotional,rules.maxQty,rules.bid,rules.ask,rules.mark,rules.leverage].every(positive)
  &&rules.ask>=rules.bid&&rules.leverage<=Number(run.scope.maximum_leverage),'OWNER_DEMO_NATIVE_RULES_OR_LEVERAGE_REQUIRED');
 const limitPrice=round(rules.ask*1.001,rules.tick,true);
 // Both target legs must independently meet native quantity and notional minima.
 const legQuantity=round(Math.max(rules.minQty,rules.minNotional/(rules.bid*.99)),rules.step,true);
 const quantity=round(2*legQuantity,rules.step,true);
 check(positive(quantity)&&quantity<=rules.maxQty&&quantity*limitPrice<=request.notionalCap,'OWNER_DEMO_MINIMUM_EXCEEDS_NOTIONAL_CAP');
 check(positive(observation.availableBalance)&&observation.availableBalance>=quantity*limitPrice/rules.leverage+1,'OWNER_DEMO_AVAILABLE_MARGIN_REQUIRED');
 check(quantity*limitPrice*.007<=Number(run.scope.maximum_test_risk),'OWNER_DEMO_APPROVED_RISK_CAP_EXCEEDED');
 check((rules.ask-rules.bid)/rules.bid<=.002&&Math.abs(rules.mark-rules.ask)/rules.ask<=.003,'OWNER_DEMO_QUOTE_SPREAD_OR_MARK_DIVERGENCE');
 return {...request,quantity,legQuantity,limitPrice,tick:rules.tick,step:rules.step,entryClientId:demoClientId(run.id,'entry'),quoteAt:rules.observedAt,createdAt:new Date(now).toISOString()};
}

/** Isolated operator scenario. Native transport, order lookup, reduce-only
 * protection and exchange proofs are shared with production. AI signal/risk
 * admission and manageAiCryptoPosition orchestration are deliberately not forged. */
export async function advanceOwnerDemoLifecycle(input:{run:DemoRun;venue:DemoVenue;save:(journal:DemoJournal)=>Promise<void>;now?:()=>number;forceClose?:boolean}):Promise<DemoJournal> {
 const {run,venue}=input,j=structuredClone(run.journal),clock=input.now??Date.now;
 if(['COMPLETE','ABORTED'].includes(j.state))return j;
 check(j.schema==='owner-demo-lifecycle/v1'&&j.kind==='OPERATOR_DEMO_TEST'&&j.commands&&typeof j.commands==='object','OWNER_DEMO_JOURNAL_REQUIRED');
 const save=async()=>{j.observedAt=new Date(clock()).toISOString();await input.save(structuredClone(j));};
 const validate=async(key:string,o:AiCryptoOrder)=>{
  const cmd=j.commands[key],r=cmd.request;
  check(o.clientId===r.clientId&&o.symbol===r.symbol&&o.side===r.side&&o.kind===r.kind&&!!o.id
   &&(!cmd.ackId||cmd.ackId===o.id)&&positive(o.quantity)&&o.quantity<=r.quantity+1e-9
   &&Number.isFinite(o.filledQuantity)&&o.filledQuantity>=0&&o.filledQuantity<=o.quantity+1e-9,'OWNER_DEMO_NATIVE_ORDER_SCOPE_MISMATCH');
  check(r.kind==='ENTRY'?!o.reduceOnly:o.reduceOnly,'OWNER_DEMO_REDUCE_ONLY_MISMATCH');
  if(r.triggerPrice!==null)check(near(Number(o.triggerPrice),r.triggerPrice)&&o.triggerReference==='MARK_PRICE','OWNER_DEMO_TRIGGER_MISMATCH');
  const fills=await venue.fills(o);
  check(near(fills.reduce((n,f)=>n+f.quantity,0),o.filledQuantity)
   &&fills.every(f=>f.orderId===(o.fillOrderId??o.id)&&positive(f.quantity)&&positive(f.price)&&Number.isFinite(f.fee)
    &&Date.parse(f.at)>=Date.parse(cmd.requestedAt)-1000&&Date.parse(f.at)<=clock()+1000),'OWNER_DEMO_NATIVE_FILLS_UNRECONCILED');
  if(o.filledQuantity>0)check(positive(o.averagePrice)&&near(fills.reduce((n,f)=>n+f.quantity*f.price,0)/o.filledQuantity,o.averagePrice),'OWNER_DEMO_NATIVE_FILL_PRICE_MISMATCH');
  cmd.order=o;cmd.fills=fills;return o;
 };
 const lookup=async(key:string)=>{
  const c=j.commands[key];if(!c)return null;
  const o=await venue.lookup(c.request.symbol,c.request.clientId,c.request.kind,c.ackId);
  return o?validate(key,o):null;
 };
 const issue=async(key:string,request:DemoCommand['request'])=>{
  if(j.commands[key])return lookup(key); // An uncertain submission is never blindly replayed.
  check(request.clientId===demoClientId(run.id,key)&&request.clientId.length<=36,'OWNER_DEMO_CLIENT_ID_REQUIRED');
  j.commands[key]={request,requestedAt:new Date(clock()).toISOString(),state:'REQUESTED'};
  await save(); // Also renews and verifies both leases immediately before the only POST.
  try{
   const receipt=request.kind==='ENTRY'?await venue.enter(j.plan!):await venue.place(request as AiCryptoRequest);
   j.commands[key].ackId=receipt.id;j.commands[key].state='ACKNOWLEDGED';
  }catch(error){j.commands[key].state='UNKNOWN';j.commands[key].error=cleanError(error);}
  await save();return lookup(key);
 };
 const cancel=async(key:string,order:AiCryptoOrder)=>{
  check(j.commands[key]?.order?.id===order.id&&order.clientId===demoClientId(run.id,key),'OWNER_DEMO_CANCEL_OWN_ORDER_ONLY');
  if(!working(order))return;
  // Cancellation is idempotent for this exact native order, and each retry
  // first observes it still open. No symbol/account-wide cancel is possible.
  (j as Fields).cancellations??={};(j as Fields).cancellations[key]={orderId:order.id,requestedAt:new Date(clock()).toISOString()};
  await save();
  try{await venue.cancel(order);}catch(error){j.lastError=cleanError(error);}
  await save();
 };
 try{
  if(!j.plan){
   const observation=await venue.observe(true);
   let rules:DemoRules;
   try{rules=await venue.instrument(run.request.symbol);}catch(error){
    j.preflight={observedAt:observation.observedAt,allProducts:observation.allProducts,
     flat:observation.positions.every(p=>Number(p.size)===0)&&observation.orders.length===0,
     activePositionCount:observation.positions.filter(p=>Number(p.size)>0).length,openOrderCount:observation.orders.length,
     walletBalance:observation.walletBalance,availableBalance:observation.availableBalance,instrumentVerified:false};
    throw error;
   }
   j.preflight={observedAt:observation.observedAt,allProducts:true,flat:observation.positions.every(p=>Number(p.size)===0)&&observation.orders.length===0,
    walletBalance:observation.walletBalance,availableBalance:observation.availableBalance,leverage:rules.leverage};
   j.plan=buildDemoPlan(run,rules,observation,clock());j.state='READY';await save();
  }
  const p=j.plan;
  if(!j.commands.entry){
   if(input.forceClose){j.state='ABORTED';j.final={flat:!!j.preflight?.flat,ownOrdersRemaining:0,noEntrySubmission:true};await save();return j;}
   // Re-read under the durable shared lease immediately before entry. Reject
   // a stale plan instead of choosing another price/size for the same run.
   const fresh=await venue.observe(true);
   check(fresh.positions.every(x=>Number(x.size)===0)&&fresh.orders.length===0&&clock()-Date.parse(p.quoteAt)<=15000,'OWNER_DEMO_ENTRY_PREFLIGHT_CHANGED');
   await issue('entry',{clientId:p.entryClientId,symbol:p.symbol,side:'BUY',kind:'ENTRY',quantity:p.quantity,triggerPrice:null,limitPrice:p.limitPrice});
  }
  const entry=await lookup('entry');
  if(!entry){j.state='RECONCILING_ENTRY';await save();return j;}
  if(working(entry)){await cancel('entry',entry);j.state='RECONCILING_ENTRY';await save();return j;}
  const ownOrders:Record<string,AiCryptoOrder>={entry};
  for(const key of Object.keys(j.commands).filter(k=>k!=='entry')){const order=await lookup(key);if(order)ownOrders[key]=order;}
  const exits=Object.entries(ownOrders).filter(([key])=>key!=='entry'),exitQuantity=exits.reduce((n,[,o])=>n+o.filledQuantity,0);
  check(exitQuantity<=entry.filledQuantity+1e-9,'OWNER_DEMO_EXIT_QUANTITY_EXCEEDS_ENTRY');
  const remainder=Math.max(0,entry.filledQuantity-exitQuantity),observation=await venue.observe(),positions=observation.positions.filter(x=>Number(x.size)>0);
  const foreignOrders=observation.orders.filter(o=>!Object.values(j.commands).some(c=>c.request.clientId===o.orderLinkId&&c.request.symbol===o.symbol&&(!c.ackId||c.ackId===String(o.orderId))));
  check(foreignOrders.length===0&&positions.every(x=>x.symbol===p.symbol&&Number(x.positionIdx)===0&&String(x.side)==='Buy'),'OWNER_DEMO_FOREIGN_EXPOSURE_DETECTED');
  const position=positions[0];check(positions.length<=1&&near(position?Number(position.size):0,remainder),'OWNER_DEMO_NATIVE_POSITION_FILL_MISMATCH');
  if(!remainder){
   // An unacknowledged conditional may still arrive. Its absence on one read
   // cannot certify cleanup; wait for its final native state before completion.
   if(Object.keys(j.commands).some(key=>!ownOrders[key])){j.state='RECONCILING_CLEANUP';await save();return j;}
   for(const [key,order] of Object.entries(ownOrders))if(working(order)){await cancel(key,order);j.state='CLEANING_UP';await save();return j;}
   const final=await venue.observe(true);
   check(final.positions.every(x=>Number(x.size)===0)&&final.orders.length===0,'OWNER_DEMO_FINAL_FLAT_PROOF_REQUIRED');
   j.state=entry.filledQuantity>0?'COMPLETE':'ABORTED';
   j.final={flat:true,allProducts:true,ownOrdersRemaining:0,fillsReconciled:true,entryTerminalUnfilled:entry.filledQuantity===0,
    observedAt:final.observedAt,entryQuantity:entry.filledQuantity,exitQuantity,walletBalance:final.walletBalance,
    entryFills:j.commands.entry.fills,exitFills:exits.flatMap(([key])=>j.commands[key].fills??[]),
    tp1Observed:!!ownOrders.tp1&&near(ownOrders.tp1.filledQuantity,p.legQuantity),
    tp2Observed:!!ownOrders.tp2&&near(ownOrders.tp2.filledQuantity,p.legQuantity),
    stopObserved:!!ownOrders.stop&&ownOrders.stop.filledQuantity>0,
    breakEvenPlaced:!!ownOrders.be,breakEvenFilled:!!ownOrders.be&&ownOrders.be.filledQuantity>0,
    closeReason:j.closeReason??(entry.filledQuantity?'NATIVE_PROTECTION_EXIT':'IOC_UNFILLED'),
    productionAiAdmissionCovered:false,productionManagerOrchestrationCovered:false,publicTelegramSent:false};
   await save();return j;
  }
  check(positive(entry.averagePrice)&&entry.averagePrice<=p.limitPrice+1e-9,'OWNER_DEMO_ENTRY_PRICE_CAP_BREACHED');
  j.deadline??=new Date(Math.min(...j.commands.entry.fills!.map(f=>Date.parse(f.at)))+p.maxHoldSeconds*1000).toISOString();
  if(!j.protection){
   j.protection={entryPrice:entry.averagePrice,quantity:entry.filledQuantity,stop:round(entry.averagePrice*.995,p.tick),
    tp1:round(entry.averagePrice*1.0025,p.tick,true),tp2:round(entry.averagePrice*1.005,p.tick,true)};
   check(j.protection.stop<entry.averagePrice&&j.protection.tp1>entry.averagePrice&&j.protection.tp2>j.protection.tp1,'OWNER_DEMO_PROTECTION_GEOMETRY_INVALID');
   await save();
  }
  if(input.forceClose)j.closeReason??='OPERATOR_REQUESTED_CLOSE';
  if(!near(entry.filledQuantity,p.quantity))j.closeReason??='PARTIAL_ENTRY_SAFETY_CLOSE';
  if(clock()>=Date.parse(j.deadline))j.closeReason??='MAX_HOLD_TIME';
  if(!j.closeReason){
   for(const [key,quantity,trigger,kind] of [
    ['stop',entry.filledQuantity,j.protection.stop,'STOP'],['tp1',p.legQuantity,j.protection.tp1,'TARGET'],['tp2',p.legQuantity,j.protection.tp2,'TARGET'],
   ] as const){
    if(j.commands[key])continue;
    const o=await issue(key,{clientId:demoClientId(run.id,key),symbol:p.symbol,side:'SELL',kind,quantity,triggerPrice:trigger,triggerReference:'MARK_PRICE'});
    j.state='PROTECTING';if(!o||!working(o))j.closeReason??='PROTECTION_NOT_CONFIRMED';await save();return j;
   }
   const tp1=ownOrders.tp1,be=ownOrders.be,stop=ownOrders.stop;
   if(tp1&&near(tp1.filledQuantity,p.legQuantity)&&remainder>0){
    if(!j.commands.be){
     await issue('be',{clientId:demoClientId(run.id,'be'),symbol:p.symbol,side:'SELL',kind:'STOP',quantity:remainder,
      triggerPrice:round(entry.averagePrice,p.tick),triggerReference:'MARK_PRICE'});
     j.state='VERIFYING_BREAK_EVEN';await save();return j;
    }
    if(be&&working(be)&&be.quantity>=remainder-1e-9&&stop&&working(stop)){await cancel('stop',stop);j.state='VERIFYING_BREAK_EVEN';await save();return j;}
   }
   const currentStop=be&&working(be)?be:stop;
   const actualProof=bybitNativeProtectionProof(position,observation.orders);
   j.protectionProof={...actualProof,observedAt:observation.observedAt,ownedOrderIds:Object.values(ownOrders).map(o=>o.id)};
   if(!currentStop||!working(currentStop)||currentStop.quantity-currentStop.filledQuantity<remainder-1e-9||actualProof.state!=='protected')j.closeReason??='PROTECTION_NOT_CONFIRMED';
   if(!j.closeReason){j.state='PROTECTED_HOLD';await save();return j;}
  }
  // Every close is reduce-only and sized from both owned native fills and the
  // current exact one-way position. Existing stop/targets remain until flat.
  const closing=Object.keys(j.commands).filter(k=>/^close[0-9]+$/.test(k));
  if(closing.some(key=>!ownOrders[key]||working(ownOrders[key]))){j.state='RECONCILING_CLOSE';await save();return j;}
  check(closing.length<3,'OWNER_DEMO_CLOSE_RETRIES_EXHAUSTED');
  const key=`close${closing.length}`;
  await issue(key,{clientId:demoClientId(run.id,key),symbol:p.symbol,side:'SELL',kind:'CLOSE',quantity:remainder,triggerPrice:null});
  j.state='RECONCILING_CLOSE';await save();return j;
 }catch(error){
  j.lastError=cleanError(error);
  if(error instanceof OwnerDemoPreflightError)j.preflightDiagnostic=error.diagnostic;
  if(!j.commands.entry){j.state='ABORTED';j.final={flat:j.preflight?.flat??null,ownOrdersRemaining:0,noEntrySubmission:true};}
  else j.state=['OWNER_DEMO_NATIVE_FILLS_UNRECONCILED','OWNER_DEMO_NATIVE_POSITION_FILL_MISMATCH'].includes(j.lastError)
   ?'RECONCILING_NATIVE_OBSERVATION':'RECOVERY_REQUIRED';
  // Lease/persistence errors propagate. A worker with a lost fence must never
  // perform another provider action or overwrite a successor's journal.
  await save();return j;
 }
}

export function ownerDemoPublicReceipt(run:DemoRun&Fields){
 return {run_id:run.id,kind:'OPERATOR_DEMO_TEST',provider:'BYBIT',environment:'DEMO',provider_host:'api-demo.bybit.com',
  execution_account_id:run.scope.execution_account_id,state:run.journal.state,request:run.request,journal:run.journal,
  completed_at:run.completed_at??null,next_action:['COMPLETE','ABORTED'].includes(run.journal.state)?'REVIEW_NATIVE_PROOF_THEN_RESTORE_PRIOR_CONTROLS':'ADVANCE_SAME_RUN_OR_CLOSE',
  qualification:'PRIVATE_PROVIDER_INTEGRATION_TEST_ONLY',production_ai_signal:false,telegram_publication:false};
}
