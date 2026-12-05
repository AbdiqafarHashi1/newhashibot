import { createHash } from 'node:crypto';
import { BybitExchangeProvider } from '../adapters/bybit/provider.js';
import type { Evidence, Intent, NativeVenue, Position } from './reconciliation.js';

type Row = Record<string, unknown>;
type Rows = {list: Row[]};
const terminal = new Set(['Filled', 'Cancelled', 'Rejected', 'Deactivated', 'PartiallyFilledCanceled']);
const active = new Set(['New', 'Untriggered']);
const yes = (v: unknown) => v === true || v === 'true';
const number = (v: unknown) => typeof v === 'string' && v.length === 0 ? NaN : Number(v);
const equal = (a: unknown, b: number) => Number.isFinite(number(a)) && Math.abs(number(a)-b) <= 1e-9*Math.max(1,Math.abs(b));
const closeId = (intent: Intent, qty: number) => 'hb-close-'+createHash('sha256')
  .update(intent.clientOrderId+':'+qty).digest('hex').slice(0,24);

export class BybitNativeVenue implements NativeVenue {
  constructor(private provider: BybitExchangeProvider) {}

  private list(path: string, query: Row, signal: AbortSignal) {
    return this.provider.request<Rows>('GET',path,{category:'linear',...query},signal)
      .then(value => {
        if (!Array.isArray(value.list)) throw new Error('Bybit did not return an authoritative list');
        return value.list;
      });
  }

  private async lookup(symbol: string, id: string, signal: AbortSignal): Promise<Row | undefined> {
    const query = {symbol,orderLinkId:id};
    const current = await this.list('/v5/order/realtime',query,signal);
    const exact = (row: Row) => row.symbol===symbol && row.orderLinkId===id;
    return current.find(exact) ?? (await this.list('/v5/order/history',query,signal)).find(exact);
  }

  async assertFlat(symbol: string, signal: AbortSignal) {
    const [positions, orders, stops] = await Promise.all([
      this.list('/v5/position/list',{symbol},signal),
      this.list('/v5/order/realtime',{symbol,openOnly:0},signal),
      this.list('/v5/order/realtime',{symbol,openOnly:0,orderFilter:'StopOrder'},signal),
    ]);
    if (positions.some(p => number(p.size)!==0 || number(p.positionIdx)!==0) ||
        orders.length || stops.length) {
      throw new Error('Reserve a flat one-way symbol with no open orders before placing a prop entry');
    }
  }

  async submit(intent: Intent, signal: AbortSignal) {
    await this.provider.placeMarketWithNativeBracket(intent,false,signal);
  }

  async inspect(intent: Intent, signal: AbortSignal): Promise<Evidence> {
    const [order, rows, stops] = await Promise.all([
      this.lookup(intent.symbol,intent.clientOrderId,signal),
      this.list('/v5/position/list',{symbol:intent.symbol},signal),
      this.list('/v5/order/realtime',{symbol:intent.symbol,openOnly:0,orderFilter:'StopOrder'},signal),
    ]);
    const open = rows.filter(p => number(p.size)!==0);
    if (open.some(p => p.symbol!==intent.symbol || number(p.positionIdx)!==0) || open.length>1) {
      throw new Error('Unexpected portfolio or hedge position in native reconciliation');
    }
    const raw = open[0];
    let position: Position | null = null;
    if (raw) {
      if (raw.side!=='Buy' && raw.side!=='Sell') throw new Error('Unrecognized position side');
      position = {side:raw.side==='Buy'?'long':'short', quantity:number(raw.size), mark:number(raw.markPrice),
                  stop:number(raw.stopLoss), target:number(raw.takeProfit), entry:number(raw.avgPrice)};
      if (!Number.isFinite(position.quantity) || position.quantity<=0 || !Number.isFinite(position.mark) ||
          position.mark<=0) throw new Error('Invalid authoritative position quantities or mark');
    }
    const opposite = intent.side==='long'?'Sell':'Buy';
    function nativeProtection(type: string, price: number) {
      return position !== null && stops.some(s =>
        s.symbol===intent.symbol && number(s.positionIdx)===0 && s.side===opposite &&
        s.stopOrderType===type && active.has(String(s.orderStatus)) &&
        (s.parentOrderLinkId===intent.clientOrderId || (!s.parentOrderLinkId && s.tpslMode==='Full')) &&
        s.orderType==='Market' && s.triggerBy==='MarkPrice' && equal(s.triggerPrice,price) &&
        (equal(s.qty,position!.quantity) || (equal(s.qty,0) && yes(s.closeOnTrigger))));
    }
    const filled = order ? number(order.cumExecQty) : 0;
    if (order && (!Number.isFinite(filled) || filled<0)) throw new Error('Invalid cumulative fill quantity');
    return {
      order: order ? {terminal:terminal.has(String(order.orderStatus)), filled} : null,
      position,
      stopActive:nativeProtection('StopLoss',intent.stopLoss),
      targetActive:nativeProtection('TakeProfit',intent.takeProfit),
      workingConditions:stops.length,
    };
  }

  async protect(intent: Intent, signal: AbortSignal) {
    // Both levels travel together to preserve paired Full-position protection.
    await this.provider.request('POST','/v5/position/trading-stop',{
      category:'linear',symbol:intent.symbol,positionIdx:0,tpslMode:'Full',
      stopLoss:String(intent.stopLoss),takeProfit:String(intent.takeProfit),
      slTriggerBy:'MarkPrice',tpTriggerBy:'MarkPrice',slOrderType:'Market',tpOrderType:'Market',
    },signal);
  }

  async cancel(intent: Intent, signal: AbortSignal) {
    await this.provider.request('POST','/v5/order/cancel',{
      category:'linear',symbol:intent.symbol,orderLinkId:intent.clientOrderId,
    },signal);
  }

  async reduceOnly(intent: Intent, position: Position, signal: AbortSignal) {
    const orderLinkId = closeId(intent,position.quantity);
    if (await this.lookup(intent.symbol,orderLinkId,signal)) return;
    await this.provider.request('POST','/v5/order/create',{
      category:'linear',symbol:intent.symbol,positionIdx:0,
      side:position.side==='long'?'Sell':'Buy',orderType:'Market',timeInForce:'IOC',
      qty:String(position.quantity),reduceOnly:true,orderLinkId,
    },signal);
  }
}
