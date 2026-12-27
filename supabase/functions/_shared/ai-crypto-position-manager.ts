import {immutableAiManagement} from './ai-opportunity-contract.ts';
import {canonicalExecutionAccountId} from './canonical-account-identity.ts';
import {stableFingerprint} from './strategy-plan.ts';

type Row = Record<string, any>;
export type AiCryptoOrderKind = 'ENTRY' | 'STOP' | 'TARGET' | 'CLOSE';
export interface AiCryptoOrder {
  id: string; clientId: string; symbol: string; side: 'BUY' | 'SELL';
  kind: AiCryptoOrderKind; status: 'OPEN' | 'PARTIAL' | 'FILLED' | 'CANCELED' | 'EXPIRED' | 'REJECTED';
  quantity: number; filledQuantity: number; averagePrice: number | null;
  triggerPrice: number | null; reduceOnly: boolean; updatedAt: string;
  triggerReference: 'MARK_PRICE' | 'LAST_PRICE' | null;
  fillOrderId: string | null;
}
export interface AiCryptoPosition {symbol: string; side: 'BUY' | 'SELL'; quantity: number; entryPrice: number; price: number}
export interface AiCryptoRequest {clientId: string; symbol: string; side: 'BUY' | 'SELL'; kind: 'STOP' | 'TARGET' | 'CLOSE'; quantity: number; triggerPrice: number | null;triggerReference?:'MARK_PRICE'|'LAST_PRICE'}
export interface AiCryptoVenue {
  externalExits?(entry:AiCryptoOrder,known:AiCryptoOrder[],remaining:number,now:number):Promise<import('./bybit-exit-history.ts').ExternalExit[]>;
  position(symbol: string,managedDemoFill?:import('./bybit-position-pages.ts').ManagedDemoFill): Promise<AiCryptoPosition | null>;
  priceTick(symbol: string): Promise<number>;
  lookup(symbol: string, clientId: string, kind: AiCryptoOrderKind, id?: string): Promise<AiCryptoOrder | null>;
  place(request: AiCryptoRequest): Promise<{id: string}>;
  cancel(order: AiCryptoOrder): Promise<void>;
}
export interface AiCryptoMonitorInput {
  plan: Row; row: Row; venue: AiCryptoVenue; now: string;
  demoClock?:()=>string;
  approvedBybitDemo?:boolean;
  /** The caller holds the existing account execution lease. Every write must be durable. */
  persist: (patch: Row) => Promise<void>;
  forceCloseReason?: 'EXECUTION_ACCESS_EXPIRED';
}

const positive = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0;
const near = (a: number, b: number) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a-b) <= Math.max(1e-10, Math.abs(b)*1e-8);
const working = (o: AiCryptoOrder | null) => !!o && (o.status === 'OPEN' || o.status === 'PARTIAL');
const terminal = (o: AiCryptoOrder | null) => !!o && !working(o);
const opposite = (s: 'BUY' | 'SELL') => s === 'BUY' ? 'SELL' as const : 'BUY' as const;
const reference = (o:Row):'MARK_PRICE'|'LAST_PRICE' => {
  const ref=o.provider_payload?.workingType??o.provider_payload?.triggerBy;
  if(ref==='MARK_PRICE'||ref==='MarkPrice')return 'MARK_PRICE';
  if(ref==='CONTRACT_PRICE'||ref==='LastPrice')return 'LAST_PRICE';
  throw Error('AI_NATIVE_TRIGGER_REFERENCE_REQUIRED');
};
const requireTruth = (ok: unknown, reason: string): void => {if (!ok) throw Error(reason);};
const receipt = (o: AiCryptoOrder) => ({order_id:o.id,fill_order_id:o.fillOrderId,client_id:o.clientId,quantity:o.filledQuantity,price:o.averagePrice,observed_at:o.updatedAt,status:o.status});

/** Validate the exact already-approved native order geometry; never resize in a monitor. */
export function aiCryptoOrderPlan(plan: Row) {
  const management = immutableAiManagement(plan);
  requireTruth(management && ['BINANCE','BYBIT'].includes(plan.provider) && plan.routing, 'AI_CRYPTO_PLAN_REQUIRED');
  const m = management!;
  const entry = plan.orders?.filter((o: Row) => o.role === 'ENTRY');
  const stops = plan.orders?.filter((o: Row) => o.role === 'STOP_LOSS');
  const first = plan.orders?.filter((o: Row) => o.role === 'TAKE_PROFIT_1');
  const second = plan.orders?.filter((o: Row) => o.role === 'TAKE_PROFIT_2');
  requireTruth(entry?.length === 1 && stops?.length === 1 && second?.length === 1 && first?.length === (m.kind === 'FULL_TARGET' ? 0 : 1), 'AI_CRYPTO_ORDER_SHAPE_MISMATCH');
  const e = entry[0], sl = stops[0], tp1 = first[0] ?? null, tp2 = second[0];
  const side = plan.strategy_plan.decision.action;
  requireTruth(['BUY','SELL'].includes(side) && e.side === side && positive(e.quantity) && near(e.quantity,plan.capital_allocation_plan.allocation?.quantity), 'AI_CRYPTO_ENTRY_MISMATCH');
  for (const o of [e,sl,...(tp1?[tp1]:[]),tp2]) requireTruth(o.provider === plan.provider && o.provider_payload?.symbol === plan.routing.provider_symbol && typeof o.client_order_id === 'string' && o.client_order_id.length > 0, 'AI_CRYPTO_ORDER_SCOPE_MISMATCH');
  requireTruth(sl.side === opposite(side) && sl.reduce_only === true && near(sl.quantity,e.quantity) && sl.trigger === plan.strategy_plan.risk_proposal.initial_stop, 'AI_CRYPTO_STOP_MISMATCH');
  requireTruth(tp2.side === opposite(side) && tp2.reduce_only === true && tp2.trigger === plan.strategy_plan.risk_proposal.tp2 && near(tp2.quantity,e.quantity*(m.kind==='FULL_TARGET'?1:1-m.tp1Fraction)), 'AI_CRYPTO_TARGET_MISMATCH');
  if (tp1) requireTruth(tp1.side === opposite(side) && tp1.reduce_only === true && tp1.trigger === plan.strategy_plan.risk_proposal.tp1 && near(tp1.quantity,e.quantity*m.tp1Fraction), 'AI_CRYPTO_PARTIAL_MISMATCH');
  return {management:m,entry:e,stop:sl,tp1,tp2,side:side as 'BUY'|'SELL',symbol:plan.routing.provider_symbol as string};
}

/**
 * An AI position is managed only from its persisted immutable plan and native
 * orders. No current AI policy, model result, mark-price TP inference or legacy
 * profit lock participates. Uncertain requests are reconciled, never replayed.
 */
export async function manageAiCryptoPosition(input: AiCryptoMonitorInput): Promise<Row> {
  const {plan,row,venue,now} = input, p = aiCryptoOrderPlan(plan), m = p.management;
  const at = Date.parse(now);
  requireTruth(Number.isFinite(at), 'AI_MONITOR_CLOCK_INVALID');
  const raw = structuredClone(row.raw_exchange_response ?? {});
  requireTruth(raw.certified_execution_plan_id === plan.execution_plan_id && raw.certified_execution_account_id === plan.routing.account_id
    && row.customer_id === plan.risk_decision.account.customer_id && String(row.execution_provider).toUpperCase() === plan.provider
    && String(row.environment).toUpperCase() === plan.routing.environment && row.symbol === p.symbol
    && String(row.direction).toUpperCase().replace('LONG','BUY').replace('SHORT','SELL') === p.side
    && near(Number(row.volume),p.entry.quantity) && stableFingerprint(raw.ai_management) === stableFingerprint(m), 'AI_MONITOR_IMMUTABLE_BINDING_REQUIRED');
  const state: Row = raw.ai_monitor ?? {schema:'ai-crypto-monitor/v1',opportunity_id:m.opportunityId,plan_hash:m.planHash,commands:{},state:'RECONCILING'};
  requireTruth(state.schema === 'ai-crypto-monitor/v1' && state.opportunity_id === m.opportunityId && state.plan_hash === m.planHash && state.commands && typeof state.commands === 'object' && !Array.isArray(state.commands), 'AI_MONITOR_JOURNAL_MISMATCH');
  raw.ai_monitor = state;
  const save = async (patch: Row = {}) => {
    const previous=row.raw_exchange_response?.ai_monitor;
    if(previous&&at-Date.parse(previous.observed_at)<60000&&at>=Date.parse(previous.observed_at)
      &&stableFingerprint(previous)===stableFingerprint(state)
      &&Object.entries(patch).every(([key,value])=>row[key]===value))return;
    state.observed_at = now;
    await input.persist({...patch,last_monitor_checked_at:now,latest_sync_at:now,updated_at:now,raw_exchange_response:structuredClone(raw)});
  };
  const timestamp=()=>input.demoClock?.()??now;
  const keyId = (key: string) => `hbai_${stableFingerprint({scope:row.execution_scope_key,plan:plan.execution_plan_id,key}).split(':').pop()!.slice(0,24)}`;
  const validateOrder = (o: AiCryptoOrder, request: {clientId:string;side:string;quantity:number;kind:AiCryptoOrderKind;triggerPrice?:number|null;triggerReference?:string}, allowSmallerStop=false, terminalStop=false) => {
    requireTruth(o.id && o.clientId === request.clientId && o.symbol === p.symbol && o.side === request.side && o.kind === request.kind, 'AI_NATIVE_ORDER_IDENTITY_MISMATCH');
    requireTruth(Number.isFinite(o.filledQuantity) && o.filledQuantity >= 0 && o.filledQuantity <= o.quantity+1e-9
      && (near(o.quantity,request.quantity) || allowSmallerStop && o.quantity > 0 && o.quantity <= request.quantity+1e-9), 'AI_NATIVE_ORDER_QUANTITY_MISMATCH');
    if (request.kind !== 'ENTRY') requireTruth(o.reduceOnly, 'AI_NATIVE_REDUCE_ONLY_REQUIRED');
    if (request.triggerPrice != null && !terminalStop) requireTruth(near(Number(o.triggerPrice),request.triggerPrice), 'AI_NATIVE_TRIGGER_MISMATCH');
    if (request.triggerReference) requireTruth(o.triggerReference===request.triggerReference,'AI_NATIVE_TRIGGER_REFERENCE_MISMATCH');
    if (o.filledQuantity > 0) requireTruth(positive(o.averagePrice) && Number.isFinite(Date.parse(o.updatedAt)) && Date.parse(o.updatedAt) <= at+5000 && o.fillOrderId, 'AI_NATIVE_FILL_EVIDENCE_REQUIRED');
  };
  const lookup = async (order: Row, kind: AiCryptoOrderKind, id?: string) => {
    const o = await venue.lookup(p.symbol,order.client_order_id,kind,id);
    if (o) validateOrder(o,{clientId:order.client_order_id,side:order.side,quantity:order.quantity,kind,triggerPrice:order.trigger,...(kind==='STOP'||kind==='TARGET'?{triggerReference:reference(order)}:{})},kind==='STOP');
    return o;
  };
  let entry = await lookup(p.entry,'ENTRY',row.entry_order_id || undefined);
  if (!entry) {state.state='RECONCILING';await save({lifecycle_state:'RECONCILING'});return state;}
  state.entry_order_id = entry.id;
  // Provider updatedAt may move when the same completed order is read
  // again. Preserve the first verified full-fill clock for this exact trade.
  const priorFill=state.entry_fill;
  const pinned=priorFill?.status==='FILLED'&&entry.status==='FILLED'&&
    priorFill.order_id===entry.id&&priorFill.client_id===entry.clientId&&priorFill.fill_order_id===entry.fillOrderId&&
    near(priorFill.quantity,entry.filledQuantity)&&near(priorFill.price,entry.averagePrice!)&&
    Number.isFinite(Date.parse(priorFill.observed_at))&&Date.parse(priorFill.observed_at)<=at+5000&&
    Date.parse(state.deadline_at)===Date.parse(priorFill.observed_at)+m.maxHoldingSeconds*1000;
  if (entry.filledQuantity > 0&&!pinned) state.entry_fill = receipt(entry);
  await save({entry_order_id:entry.id});
  const readPosition=()=>venue.position(p.symbol,
    input.approvedBybitDemo && plan.provider==='BYBIT' && plan.routing.environment==='DEMO' &&
    entry && entry.filledQuantity>0 && positive(entry.averagePrice) && entry.fillOrderId
     ? {side:entry.side,quantity:entry.filledQuantity,price:entry.averagePrice!} : undefined);
  let pos = await readPosition();
  const positionOwned = () => {
    if (pos) requireTruth(pos.symbol === p.symbol && pos.side === p.side && positive(pos.quantity) && pos.quantity <= entry!.filledQuantity+1e-9 && positive(pos.entryPrice) && positive(pos.price), 'AI_NATIVE_POSITION_OWNERSHIP_UNCONFIRMED');
  };
  positionOwned();
  // Request identity is journaled before the external mutation. A network error
  // leaves it pending, even when a subsequent immediate lookup finds nothing.
  const ensure = async (key: string, request: AiCryptoRequest): Promise<AiCryptoOrder | null> => {
    let command: Row | undefined = state.commands[key];
    if (command) requireTruth(stableFingerprint(command.request) === stableFingerprint(request), 'AI_COMMAND_CONTENT_CHANGED');
    let order = await venue.lookup(p.symbol,request.clientId,request.kind,command?.order_id);
    if (order) {
      validateOrder(order,request,request.kind==='STOP');
      state.commands[key] = {...command,request,state:working(order)?'VERIFIED':'TERMINAL',order_id:order.id,receipt:receipt(order),verified_at:timestamp()};
      await save();return order;
    }
    if (command) return null;
    command = state.commands[key] = {request,state:'REQUESTED',requested_at:timestamp()};
    await save();
    try {const ack = await venue.place(request);requireTruth(ack.id,'AI_NATIVE_ACK_ID_REQUIRED');command.order_id=ack.id;command.state='ACKNOWLEDGED';await save();}
    catch (error) {command.state='UNCERTAIN';command.error=error instanceof Error?error.message:String(error);await save();return null;}
    order = await venue.lookup(p.symbol,request.clientId,request.kind,command.order_id);
    if (order) {validateOrder(order,request,request.kind==='STOP');command.state=working(order)?'VERIFIED':'TERMINAL';command.receipt=receipt(order);command.verified_at=timestamp();await save();}
    return order;
  };
  const cancel = async (key: string, order: AiCryptoOrder): Promise<boolean> => {
    const current = await venue.lookup(p.symbol,order.clientId,order.kind,order.id);
    if (!current) return false;
    if (terminal(current)) return true;
    const saved = state.commands[key];
    if (!saved || at-Date.parse(saved.requested_at)>=5000) {
      // A fresh read proved this exact native order still open. Repeating only
      // its idempotent cancel cannot create exposure or duplicate a close.
      state.commands[key]={state:'REQUESTED',action:'CANCEL',order_id:order.id,client_id:order.clientId,requested_at:now,attempts:(saved?.attempts??0)+1};await save();
      try {await venue.cancel(current);state.commands[key].state='ACKNOWLEDGED';} catch (error) {state.commands[key].state='UNCERTAIN';state.commands[key].error=String(error);}
      await save();
    }
    const observed = await venue.lookup(p.symbol,order.clientId,order.kind,order.id);
    if (observed && terminal(observed)) {state.commands[key].state='VERIFIED';state.commands[key].verified_at=now;await save();return true;}
    return false;
  };
  const protection = async (key: string, order: Row, quantity=order.quantity) => ensure(key,{clientId:order.client_order_id,symbol:p.symbol,side:opposite(p.side),kind:key.startsWith('sl')?'STOP':'TARGET',quantity,triggerPrice:order.trigger,triggerReference:reference(order)});
  // A previously verified stop can be amended at the venue. Never count a
  // changed trigger as live protection. Reconcile only a terminal order on a
  // flat, owner-authorized Bybit demo with the original native binding.
  let sl = await venue.lookup(p.symbol,p.stop.client_order_id,'STOP',row.sl_order_id || undefined);
  const changedStop = !!sl && !near(Number(sl.triggerPrice),p.stop.trigger);
  if (sl) {
    const original = {clientId:p.stop.client_order_id,side:p.stop.side,quantity:p.stop.quantity,
      kind:'STOP' as const,triggerPrice:p.stop.trigger,triggerReference:reference(p.stop)};
    validateOrder(sl,original,true,changedStop);
    if (changedStop) {
      const cmd = state.commands.sl;
      requireTruth(input.approvedBybitDemo===true && plan.provider==='BYBIT' && plan.routing.environment==='DEMO'
        && pos===null && entry.status==='FILLED' && near(entry.filledQuantity,p.entry.quantity)
        && !state.commands.be && ['FILLED','CANCELED','EXPIRED'].includes(sl.status)
        && positive(sl.triggerPrice) && sl.id===row.sl_order_id && cmd?.state==='VERIFIED'
        && cmd.order_id===sl.id && cmd.receipt?.order_id===sl.id && cmd.receipt.client_id===sl.clientId
        && cmd.receipt.status==='OPEN' && cmd.receipt.quantity===0
        && cmd.request?.clientId===sl.clientId && cmd.request.symbol===p.symbol && cmd.request.kind==='STOP'
        && cmd.request.side===sl.side && cmd.request.triggerReference===sl.triggerReference
        && near(cmd.request.quantity,sl.quantity) && near(cmd.request.triggerPrice,p.stop.trigger)
        && Date.parse(cmd.verified_at)<=Date.parse(sl.updatedAt) && Date.parse(sl.updatedAt)<=at+5000
        && (sl.filledQuantity===0 || sl.fillOrderId===sl.id)
        && (sl.status!=='FILLED'||near(sl.filledQuantity,sl.quantity)), 'AI_NATIVE_TRIGGER_MISMATCH');
    }
  }
  let tp1 = p.tp1 ? await lookup(p.tp1,'TARGET',row.tp1_order_id || undefined) : null;
  let tp2 = await lookup(p.tp2,'TARGET',row.tp2_order_id || undefined);
  // Acknowledgement can arrive before native visibility. Promote only a
  // later exact working match, without submitting another protection order.
  if(input.demoClock){
    for(const [key,order] of [['sl',sl],['tp1',tp1],['tp2',tp2]] as const){
      const cmd=state.commands[key];
      if(!order||!working(order)||!cmd||!['ACKNOWLEDGED','REQUESTED','UNCERTAIN'].includes(cmd.state)||
        !cmd.request||cmd.order_id&&cmd.order_id!==order.id||cmd.request.symbol!==order.symbol||
        cmd.request.clientId!==order.clientId||cmd.request.kind!==order.kind||!near(cmd.request.quantity,order.quantity)||
        cmd.request.side!==order.side||cmd.request.triggerPrice!==order.triggerPrice||
        cmd.request.triggerReference!==order.triggerReference||!order.reduceOnly)continue;
      state.commands[key]={...cmd,state:'VERIFIED',order_id:order.id,receipt:receipt(order),verified_at:timestamp()};
    }
  }
  let be: AiCryptoOrder | null = null;
  if (state.commands.be) {be = await venue.lookup(p.symbol,state.commands.be.request.clientId,'STOP',state.commands.be.order_id);if(be)validateOrder(be,state.commands.be.request,true);}
  const recordedCloses: AiCryptoOrder[] = [], openCloses: AiCryptoOrder[] = [];
  const sandbox = plan.provider==='BYBIT'&&plan.routing.environment==='DEMO'||
    plan.provider==='BINANCE'&&plan.routing.environment==='TESTNET';
  let missingClose=false;
  for (const command of Object.values(state.commands) as Row[]) if (command.request?.kind === 'CLOSE') {
    const o = await venue.lookup(p.symbol,command.request.clientId,'CLOSE',command.order_id);
    if(!o&&command.state!=='TERMINAL')missingClose=true;
    if (o) {validateOrder(o,command.request);if(working(o))openCloses.push(o);if(o.filledQuantity>0)recordedCloses.push(o);command.order_id=o.id;command.receipt=receipt(o);command.state=terminal(o)?'TERMINAL':'VERIFIED';}
  }
  const exits = [sl,tp1,tp2,be,...recordedCloses].filter((o): o is AiCryptoOrder => !!o && o.filledQuantity>0);
  const unaccounted=entry.filledQuantity-exits.reduce((sum,o)=>sum+o.filledQuantity,0)-(pos?.quantity??0);
  if(plan.provider==='BYBIT'&&venue.externalExits&&entry.status==='FILLED'&&unaccounted>1e-8){
    const external=await venue.externalExits(entry,exits,pos?.quantity??0,at);
    const verified=await readPosition();
    requireTruth(near(verified?.quantity??0,pos?.quantity??0)&&verified?.side===pos?.side&&
      external.length>0&&near(external.reduce((v,x)=>v+x.filledQuantity,0),unaccounted),'AI_BYBIT_EXTERNAL_POSITION_CHANGED');
    exits.push(...external);
    state.external_exits=external.map(o=>({...receipt(o),origin:o.origin,net_pnl:o.netPnl,exit_fee:o.fee,execution_ids:o.executionIds}));
    if(!pos && exits.length===external.length)state.close_reason??=external.every(x=>x.origin==='USER_INITIATED')?'USER_INITIATED_CLOSE':'EXTERNAL_CLOSE';
    else if(pos) await save({remaining_quantity:pos.quantity,remaining_qty:pos.quantity,status:'partially_closed'});
  }
  state.exit_fills=exits.map(receipt);
  const exited = exits.reduce((sum,o)=>sum+o.filledQuantity,0);
  requireTruth(exited <= entry.filledQuantity+1e-8, 'AI_NATIVE_EXIT_OVERFILL');
  if (changedStop && sl) {
    // A changed trigger alone cannot close a row or authorize cleanup, a new
    // order or a stop move. Require complete independent fill accounting.
    const fillIds=exits.map(x=>x.fillOrderId);
    requireTruth(near(exited,entry.filledQuantity) && exits.length>0 && new Set(fillIds).size===exits.length
      && exits.every(x=>x.fillOrderId && x.fillOrderId!==entry!.fillOrderId && Date.parse(x.updatedAt)>=Date.parse(entry!.updatedAt))
      && (!p.tp1 || !!tp1 && terminal(tp1)) && !!tp2 && terminal(tp2)
      && await readPosition()===null,'AI_DEMO_AMENDED_STOP_EXIT_UNCONFIRMED');
    state.terminal_stop_amendment={order_id:sl.id,planned_trigger:p.stop.trigger,observed_trigger:sl.triggerPrice,
      trigger_reference:sl.triggerReference,status:sl.status,updated_at:sl.updatedAt,reconciled_at:now};
  }
  // A smaller venue position alone never becomes a claimed TP or a fabricated fill.
  if (pos && !near(pos.quantity,entry.filledQuantity-exited)) {
    state.state='RECONCILING';state.protection_error='AI_NATIVE_POSITION_EXIT_RECEIPTS_INCOMPLETE';await save({lifecycle_state:'RECONCILING'});return state;
  }
  const fullTp1 = !!tp1 && tp1.status==='FILLED' && near(tp1.filledQuantity,p.tp1.quantity);
  if (fullTp1) state.tp1_fill=receipt(tp1!);
  const finish = async () => {
    if (pos || !terminal(entry) || !near(exited,entry!.filledQuantity)) return false;
    // Flatness alone cannot prove a journaled close was canceled. Keep the
    // position in cleanup until the native close is visible or terminal.
    if(sandbox&&missingClose){
      state.state='CLEANUP_PENDING';await save();return true;
    }
    for (const o of [sl,tp1,tp2,be,...openCloses]) if (o && working(o) && !await cancel(`cleanup:${o.id}`,o)) {state.state='CLEANUP_PENDING';await save();return true;}
    state.state='CLOSED';state.close_receipts=exits.map(receipt);state.close_receipt=exits.length?receipt(exits[exits.length-1]):null;
    // A server-side target or stop can win the race between the deadline
    // read and the reduce-only request. A timeout intent is not a fill.
    if(state.close_reason==='MAXIMUM_HOLD'&&!recordedCloses.length&&
       (tp2?.status==='FILLED'||be?.filledQuantity||sl?.filledQuantity))delete state.close_reason;
    state.close_reason=state.close_reason??(tp2?.status==='FILLED'?(m.kind==='FULL_TARGET'?'FULL_TARGET':'TP2'):(be?.filledQuantity?'BREAK_EVEN':sl?.filledQuantity?'STOP':'ENTRY_NOT_FILLED'));
    await save({status:entry!.filledQuantity===0?'failed':'synced_closed',lifecycle_state:'CLOSED',remaining_quantity:0,remaining_qty:0,runner_active:false,position_confirmed:entry!.filledQuantity>0,protection_status:'closed',close_reason:state.close_reason});
    return true;
  };
  if (await finish()) return state;
  const close = async (reason: string) => {
    state.close_reason=reason;state.state='SAFETY_CLOSING';await save({lifecycle_state:'SAFETY_CLOSING',status:'pending_protection'});
    if (working(entry)) {
      if (!await cancel('entry_cancel',entry!)) return;
      entry=await lookup(p.entry,'ENTRY',entry!.id);requireTruth(entry && terminal(entry),'AI_ENTRY_CANCELLATION_UNCONFIRMED');
    }
    const prior=pos;
    pos=await readPosition();positionOwned();
    if (!pos) return; // Next pass needs authoritative exit receipts before cleanup.
    // TP1 may fill between the position and timer reads. A larger or
    // repriced position can also belong to a different trade. Preserve
    // protection and collect the next complete fill set before sizing.
    if(sandbox&&reason==='MAXIMUM_HOLD'&&(!prior||!near(pos.quantity,entry!.filledQuantity-exited)||
        !near(pos.entryPrice,prior.entryPrice))){
      state.state='RECONCILING';await save({lifecycle_state:'RECONCILING'});return;
    }
    const pending = Object.values(state.commands).find((c: any)=>c.request?.kind==='CLOSE'&&!['TERMINAL'].includes(c.state)) as Row|undefined;
    if (pending) {await ensure(pending.key ?? Object.keys(state.commands).find(k=>state.commands[k]===pending)!,pending.request);return;}
    const number=Object.values(state.commands).filter((c:any)=>c.request?.kind==='CLOSE').length;
    const key=`close:${number}`, request:AiCryptoRequest={clientId:keyId(key),symbol:p.symbol,side:opposite(p.side),kind:'CLOSE',quantity:pos.quantity,triggerPrice:null};
    const observed=await ensure(key,request);
    if(observed?.filledQuantity) {state.close_receipt=receipt(observed);state.close_receipts=[...recordedCloses.map(receipt),receipt(observed)];await save();}
    // Keep SL/TP until a later complete native position AND fill reconciliation.
  };
  const entryExpiry=Date.parse(plan.strategy_plan.entry_plan?.expires_at??plan.strategy_plan.evidence.strategy_specific.ai_origin.plan.expiresAt);
  requireTruth(Number.isFinite(entryExpiry),'AI_ENTRY_EXPIRY_REQUIRED');
  if (entry.filledQuantity===0 && working(entry) && (input.forceCloseReason || at>=entryExpiry)) {
    await close(input.forceCloseReason??'ENTRY_EXPIRED');return state;
  }
  if (!near(entry.filledQuantity,p.entry.quantity) || working(entry)) {
    if (pos) {if(!working(sl)) sl=await protection('sl_partial',p.stop,entry.filledQuantity);await close('PARTIAL_ENTRY');}
    else {state.state='ENTRY_PENDING';await save({status:'entry_submitted',lifecycle_state:'RECONCILING'});}
    return state;
  }
  if (!pos) {state.state='RECONCILING';await save({lifecycle_state:'RECONCILING'});return state;}
  const deadline=Date.parse(state.entry_fill?.observed_at??entry.updatedAt)+m.maxHoldingSeconds*1000;
  state.deadline_at=new Date(deadline).toISOString();
  if (input.forceCloseReason || at>=deadline || state.close_reason) {await close(input.forceCloseReason??state.close_reason??'MAXIMUM_HOLD');return state;}
  const reduced=!!state.external_exits?.length;
  // A prior stop's client ID and journal are immutable. A manual exit
  // changes the quantity, so use the journaled reduce-only safety path.
  if (!reduced && !working(sl) && !working(be)) sl=await protection('sl',p.stop);
  if (!working(sl) && !working(be)) {state.protection_error='AI_NATIVE_STOP_UNCONFIRMED';await close('PROTECTION_FAILURE');return state;}
  // Do not re-create previously placed targets after a customer reduction.
  if (!reduced && p.tp1 && !fullTp1 && !working(tp1)) tp1=await protection('tp1',p.tp1);
  if (!reduced && !working(tp2)) tp2=await protection('tp2',p.tp2);
  if (fullTp1 && m.breakEvenAfterTp1) {
    const entryPrice=entry.averagePrice!;
    const tick=await venue.priceTick(p.symbol);requireTruth(positive(tick),'AI_NATIVE_PRICE_TICK_REQUIRED');
    const stopPrice=Number(((p.side==='BUY'?Math.ceil(entryPrice/tick-1e-10):Math.floor(entryPrice/tick+1e-10))*tick).toPrecision(14));
    if (p.side==='BUY'?pos.price<=stopPrice:pos.price>=stopPrice) {await close('BREAK_EVEN_GAP');return state;}
    const request:AiCryptoRequest=state.commands.be?.request??{clientId:keyId('be'),symbol:p.symbol,side:opposite(p.side),kind:'STOP',quantity:pos.quantity,triggerPrice:stopPrice,triggerReference:reference(p.stop)};
    requireTruth(request.triggerPrice===stopPrice&&request.quantity+1e-9>=pos.quantity,'AI_BREAK_EVEN_JOURNAL_MISMATCH');
    be=await ensure('be',request);
    if (working(be) && be!.quantity+1e-9>=pos.quantity) {
      state.breakeven={state:'VERIFIED',price:stopPrice,entry_price:entryPrice,order_id:be!.id,quantity:pos.quantity,observed_at:now};await save({replacement_sl_order_id:be!.id,replacement_sl_price:stopPrice,sl_moved_to_be:true});
      // The replacement's native readback and durable record precede cancel.
      if (sl && working(sl)) await cancel(`old_sl:${sl.id}`,sl);
    }
  }
  const stop=working(be)?be:sl;
  const protectedPosition=working(stop)&&stop!.quantity+1e-9>=pos.quantity&&(m.kind==='FULL_TARGET'||fullTp1||working(tp1))&&working(tp2);
  state.state=protectedPosition?(fullTp1?(state.breakeven?'BREAKEVEN':'TP1_PROTECTED'):'PROTECTED'):'PROTECTION_PENDING';
  if (!protectedPosition) {state.protection_pending_since??=now;if(at-Date.parse(state.protection_pending_since)>=30000){await close('PROTECTION_FAILURE');return state;}}
  else delete state.protection_pending_since;
  await save({status:protectedPosition?(fullTp1||reduced?'partially_closed':'protected_native'):'pending_protection',lifecycle_state:state.state,
    ...(protectedPosition&&input.approvedBybitDemo&&String(row.latest_monitor_error??'').endsWith('BYBIT_POSITION_BOUNDARY_CONFLICT')
      ?{latest_monitor_error:'',recovery_status:'reconciled'}:{}),
    sl_order_id:sl?.id??null,tp1_order_id:tp1?.id??null,tp2_order_id:tp2?.id??null,
    sl_confirmed:working(stop),tp1_confirmed:m.kind!=='FULL_TARGET'&&working(tp1),tp2_confirmed:working(tp2),tp1_status:m.kind==='FULL_TARGET'?'not_applicable':fullTp1?'filled':working(tp1)?'working':'pending',
    tp1_filled:fullTp1,position_confirmed:true,remaining_quantity:pos.quantity,remaining_qty:pos.quantity,runner_active:fullTp1,
    native_protection_verified:protectedPosition,protection_status:protectedPosition?'protected_native':'pending_protection',
    trailing_active:false,profit_lock_sl_active:false,entry_price:entry.averagePrice,expires_at:state.deadline_at});
  return state;
}

/** Reads only the persisted account-bound artifact; current AI settings cannot disable exits. */
export async function monitorAiCryptoRow(input:{store:any;row:Row;ownership:Row;provider:'BINANCE'|'BYBIT';venue:AiCryptoVenue;now:string;forceCloseReason?:'EXECUTION_ACCESS_EXPIRED'}):Promise<boolean> {
  const {store,row,ownership:o}=input, raw=row.raw_exchange_response??{};
  if(!raw.certified_execution_plan_id) {if(raw.ai_management)throw Error('AI_MONITOR_ARTIFACT_MISSING');return false;}
  const accountId=await canonicalExecutionAccountId(store,o,input.provider,{allowPersistedLiveManagement:raw.ai_management!=null});
  const found=await store.from('certified_runtime_artifacts').select('execution_plan').eq('account_id',accountId).eq('execution_plan->>execution_plan_id',raw.certified_execution_plan_id).limit(2);
  requireTruth(!found.error&&Array.isArray(found.data)&&found.data.length===1,'AI_MONITOR_ARTIFACT_UNAVAILABLE');
  const plan=found.data[0].execution_plan, management=immutableAiManagement(plan);
  if(!management){requireTruth(raw.ai_management==null,'AI_MONITOR_SOURCE_BINDING_MISMATCH');return false;}
  requireTruth(row.customer_id===o.customer_id&&row.account_id===o.account_id&&row.execution_scope_key===o.execution_scope_key&&plan.routing?.account_id===accountId,'AI_MONITOR_ACCOUNT_SCOPE_MISMATCH');
  let demoClock:(()=>string)|undefined;
  if((input.provider==='BINANCE'&&plan.routing.environment==='TESTNET'||input.provider==='BYBIT'&&plan.routing.environment==='DEMO')
    &&(input.provider==='BYBIT'||!raw.ai_monitor||Object.values(raw.ai_monitor.commands??{}).some((c:any)=>['REQUESTED','UNCERTAIN','ACKNOWLEDGED'].includes(c?.state)))){
    // Missing optional audit metadata must never interrupt native management.
    try{
      const decision=await store.from('execution_account_policy_decisions').select('decision_evidence')
       .eq('id',plan.risk_decision.decision_id).eq('execution_account_id',accountId).eq('customer_id',o.customer_id)
       .eq('signal_id',management.opportunityId).maybeSingle();
      const grant=decision.data?.decision_evidence?.aiAdmission?.demoSignalSampling;
      if(!decision.error&&grant?.schema==='ai-demo-signal-mirror/v1'&&grant.mode==='SAMPLE_ALL_PUBLISHED'&&
        grant.provider===input.provider&&grant.environment===plan.routing.environment&&grant.approvedBy===o.customer_id&&
        grant.customerId===o.customer_id&&grant.accountId===accountId)demoClock=()=>new Date().toISOString();
    }catch{/* Keep the existing protection pass even without the optional audit clock. */}
  }
  const approvedBybitDemo=input.provider==='BYBIT'&&plan.routing.environment==='DEMO'&&!!demoClock;
  await manageAiCryptoPosition({...input,plan,demoClock,approvedBybitDemo,persist:async patch=>{
    const saved=await store.from('execution_orders').update(patch).eq('id',row.id).eq('customer_id',o.customer_id).eq('account_id',o.account_id).eq('execution_scope_key',o.execution_scope_key).select('id').maybeSingle();
    requireTruth(!saved.error&&saved.data?.id===row.id,'AI_MONITOR_JOURNAL_NOT_PERSISTED');
    Object.assign(row,structuredClone(patch));
  }});
  return true;
}
