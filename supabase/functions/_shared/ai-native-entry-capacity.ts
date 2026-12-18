import {classifyAiCryptoOrders} from './crypto-ai-objective-evidence.ts';
import type {AiNativeRequest} from './ai-crypto-native-venue.ts';
import {readBybitPositionPages} from './bybit-position-pages.ts';

type Row = Record<string, any>;
const number = (v: unknown) => typeof v === 'number' || typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
const close = (a: unknown, b: unknown) => Number.isFinite(number(a)) && Number.isFinite(number(b)) && Math.abs(number(a)-number(b)) <= Math.max(1, Math.abs(number(a)), Math.abs(number(b))) * 1e-9;
const requireValue = (v: unknown, reason: string) => {if (!v) throw Error(reason);};
const yes = (v: unknown) => v === true || v === 'true';

export function assertAiNativeCapacityFresh(receipt: Row, now = Date.now()) {
  const issued = Date.parse(receipt?.issuedAt), expires = Date.parse(receipt?.expiresAt);
  requireValue(Number.isFinite(issued) && issued <= now && now-issued <= 30_000 && Number.isFinite(expires) && expires > now, 'AI_NATIVE_CAPACITY_RECEIPT_EXPIRED');
}

/** Read-only final check immediately before the existing exact native submission. */
export async function assertAiCryptoNativeEntryCapacity(input: {
  provider: 'BINANCE'|'BYBIT'; accountId: string; customerId: string; planId: string; symbol: string;
  receipt: Row; tracked: Row[]; request: AiNativeRequest; clock?: () => number;
}) {
  const {provider, receipt: r, request} = input, clock = input.clock ?? Date.now;
  assertAiNativeCapacityFresh(r, clock());
  requireValue(r.schema === 'ai-native-entry-capacity/v1' && r.provider === provider && r.accountId === input.accountId && r.customerId === input.customerId && r.executionPlanId === input.planId && r.providerSymbol === input.symbol && r.physicalPositionsRequired === 1 && Array.isArray(r.expectedPositions), 'AI_NATIVE_CAPACITY_SCOPE_REQUIRED');
  let positions: Row[], orders: Row[];
  if (provider === 'BINANCE') {
    const [p, regular, algo] = await Promise.all([
      request('GET','/fapi/v2/positionRisk',{}), request('GET','/fapi/v1/openOrders',{}), request('GET','/fapi/v1/openAlgoOrders',{algoType:'CONDITIONAL'}),
    ]);
    const conditional = Array.isArray(algo) ? algo : algo?.orders;
    requireValue(Array.isArray(p) && Array.isArray(regular) && Array.isArray(conditional) && !algo?.nextPageCursor, 'AI_NATIVE_CAPACITY_INVENTORY_INCOMPLETE');
    positions=p;orders=[...regular,...conditional];
  } else {
    const readPage = async(path:string, limit:number, cursor?:string) => {
      assertAiNativeCapacityFresh(r,clock());
      const data=await request('GET',path,{category:'linear',settleCoin:'USDT',limit,...(path.includes('/order/')?{openOnly:0}:{}),...(cursor?{cursor}:{})});
      requireValue(Array.isArray(data?.list) && data.list.length<=limit && (data.nextPageCursor===undefined || data.nextPageCursor===null || typeof data.nextPageCursor==='string'),'AI_NATIVE_CAPACITY_INVENTORY_INCOMPLETE');
      return data;
    };
    const pages = async(path:string, limit:number) => {
      const rows: Row[] = [], seen = new Set<string>();let cursor='';
      for(let page=0;page<4;page++) {
        const data=await readPage(path,limit,cursor);
        rows.push(...data.list);const next=data.nextPageCursor??'';if(!next)return rows;
        requireValue(!seen.has(next),'AI_NATIVE_CAPACITY_PAGINATION_REPEATED');seen.add(next);cursor=next;
      }
      throw Error('AI_NATIVE_CAPACITY_INVENTORY_INCOMPLETE');
    };
    const positionPages=readBybitPositionPages(cursor=>readPage('/v5/position/list',200,cursor),{now:clock,maxPages:4})
      .catch(error=>{
        if(error instanceof Error&&error.message==='PROVIDER_CURSOR_REPEATED')throw Error('AI_NATIVE_CAPACITY_PAGINATION_REPEATED');
        if(error instanceof Error&&error.message==='PROVIDER_SNAPSHOT_PAGE_LIMIT')throw Error('AI_NATIVE_CAPACITY_INVENTORY_INCOMPLETE');
        throw error;
      });
    const [snapshot,orderRows]=await Promise.all([positionPages,pages('/v5/order/realtime',50)]);
    const observedNow=clock();
    requireValue(snapshot._bybit_response_time>=observedNow-15000&&snapshot._bybit_response_time<=observedNow+1000,'BYBIT_POSITION_RESPONSE_STALE');
    positions=snapshot.list;orders=orderRows;
  }
  assertAiNativeCapacityFresh(r,clock());
  requireValue(positions.length<=1000,'AI_NATIVE_CAPACITY_INVENTORY_INCOMPLETE');
  const active=positions.filter(p=>{
    const quantity=number(provider==='BINANCE'?p.positionAmt:p.size);
    requireValue(Number.isFinite(quantity) && typeof p.symbol==='string' && p.symbol.length>0,'AI_NATIVE_CAPACITY_POSITION_REQUIRED');
    return quantity!==0;
  });
  const summary=classifyAiCryptoOrders(orders,input.tracked,provider);
  requireValue(summary.pendingEntryOrders===0 && summary.unrecognizedOrders===0,'AI_NATIVE_PENDING_ENTRY_CAPACITY_REQUIRED');
  requireValue(Number.isSafeInteger(r.maximumPositions) && r.maximumPositions>0 && Number.isSafeInteger(r.reservedPhysicalPositions) && r.reservedPhysicalPositions>=0 && active.length+r.reservedPhysicalPositions+1<=r.maximumPositions,'AI_PHYSICAL_POSITION_CAPACITY_REACHED');
  requireValue(active.length===r.expectedPositions.length && new Set(active.map(p=>p.symbol)).size===active.length,'AI_NATIVE_CAPACITY_CHANGED');
  requireValue(active.every(p=>p.symbol!==input.symbol),'AI_SYMBOL_POSITION_CAPACITY_REACHED');
  for(const actual of active) {
    requireValue(provider==='BINANCE'?actual.positionSide==='BOTH':number(actual.positionIdx)===0,'AI_NATIVE_ONE_WAY_POSITION_REQUIRED');
    const side=provider==='BINANCE'?(number(actual.positionAmt)>0?'BUY':'SELL'):String(actual.side).toUpperCase();
    const expected=r.expectedPositions.filter((p:Row)=>p.symbol===actual.symbol&&p.side===side);
    requireValue(expected.length===1 && close(Math.abs(number(provider==='BINANCE'?actual.positionAmt:actual.size)),expected[0].quantity) && close(provider==='BINANCE'?actual.entryPrice:actual.avgPrice,expected[0].entry_price),'AI_NATIVE_CAPACITY_CHANGED');
    const stopIds=new Set<string>();
    for(const tracked of input.tracked.filter(t=>t.symbol===actual.symbol)) {
      for(const k of ['sl_order_id','replacement_sl_order_id','native_sl_order_id'])if(tracked[k])stopIds.add(String(tracked[k]));
      for(const command of Object.values(tracked.raw?.ai_monitor?.commands??{}) as Row[])if(command?.request?.kind==='STOP'&&command.state==='VERIFIED'&&command.order_id)stopIds.add(String(command.order_id));
    }
    const quantity=number(expected[0].quantity),opposite=side==='BUY'?'SELL':'BUY';
    requireValue(orders.some(o=>o.symbol===actual.symbol&&stopIds.has(String(o.orderId??o.algoId))
      && !['FILLED','CANCELED','CANCELLED','REJECTED','EXPIRED','DEACTIVATED'].includes(String(o.orderStatus??o.status??o.algoStatus??'').toUpperCase())
      && String(o.side).toUpperCase()===opposite && /STOP/i.test(String(o.stopOrderType??o.type??o.orderType))
      && (yes(o.reduceOnly)||yes(o.closePosition)||yes(o.closeOnTrigger))
      && (yes(o.closePosition)||number(o.qty??o.origQty??o.quantity)+1e-8>=quantity)
      && close(o.triggerPrice??o.stopPrice,expected[0].stop_loss)),'AI_NATIVE_CAPACITY_PROTECTION_CHANGED');
  }
  return {physicalPositions:active.length,verifiedProtectionOrders:summary.protection};
}
