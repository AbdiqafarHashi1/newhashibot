import { collectBybitPages } from './bybit-managed-protection.ts';
import { admitProviderPositions } from './provider-snapshot-admission.ts';
import {readBybitPositionPages} from './bybit-position-pages.ts';

// Immediate post-order management and the scheduled monitor must pass the
// same exchange clock evidence through to every native position/history read.
export function freshBybitResult<T>(data:{result?:T;time?:number},now=Date.now()):T {
  const at=data.time;
  if(!Number.isSafeInteger(at)||!Number.isFinite(now)||Number(at)<now-15000||Number(at)>now+1000)
    throw Error('BYBIT_RESPONSE_STALE');
  if(!data.result||typeof data.result!=='object'||Array.isArray(data.result))throw Error('BYBIT_RESULT_INCOMPLETE');
  return {...data.result,_bybit_response_time:at};
}

type Fields = Record<string, unknown>;
type Read = (path: string, params: Record<string, string | number | boolean>) => Promise<Fields>;
export interface BybitAccountObservation {
  wallet: Fields;
  positions: Fields[];
  orders: Fields[];
  observedAt: string;
}

/** A complete provider read is required before publishing account freshness. */
export async function readBybitAccountObservation(read: Read, clock = () => new Date().toISOString()): Promise<BybitAccountObservation> {
  const [wallet, positionPages, orders] = await Promise.all([
    read('/v5/account/wallet-balance', { accountType: 'UNIFIED' }),
    readBybitPositionPages(cursor => read('/v5/position/list', { category: 'linear', settleCoin: 'USDT', limit: 200, ...(cursor ? { cursor } : {}) }),{now:()=>Date.parse(clock())}),
    collectBybitPages(cursor => read('/v5/order/realtime', { category: 'linear', settleCoin: 'USDT', openOnly: 0, limit: 50, ...(cursor ? { cursor } : {}) })),
  ]);
  if (!Array.isArray(wallet.list) || wallet.list.length !== 1 || !wallet.list[0] || typeof wallet.list[0] !== 'object' || !Array.isArray(wallet.list[0].coin))
    throw Error('BYBIT_WALLET_SNAPSHOT_MALFORMED');
  for (const order of orders) {
    if (!order || typeof order !== 'object' || typeof order.symbol !== 'string' || !order.symbol || !String(order.orderId ?? ''))
      throw Error('BYBIT_ORDER_SNAPSHOT_MALFORMED');
  }
  const observedAt = clock();
  if (!Number.isFinite(Date.parse(observedAt))) throw Error('BYBIT_SNAPSHOT_TIME_REQUIRED');
  return { wallet, positions: admitProviderPositions(positionPages.list, 'bybit'), orders, observedAt };
}

/** Management may fill/close a position or replace protection. Never report
 * the earlier wallet/orders as post-management evidence. Fully observed idle
 * accounts avoid an identical second provider read. A failed refresh propagates
 * as unknown/degraded and cannot renew the earlier observation's freshness. */
export async function refreshBybitAccountAfterManagement(
  before: BybitAccountObservation,
  managedRows: number,
  read: Read,
  clock?: () => string,
): Promise<BybitAccountObservation> {
  if (managedRows === 0 && before.positions.every(position => Number(position.size) === 0) && before.orders.length === 0) return before;
  return readBybitAccountObservation(read, clock);
}

/** Fulfilled promises may carry a failed monitor result. Fleet status must
 * reflect the actual account receipt, not only JavaScript promise settlement. */
export function bybitMonitorFleetStatus(results: PromiseSettledResult<Fields>[]) {
  const successful = results.filter(result => result.status === 'fulfilled' && result.value.success === true && result.value.monitor_health === 'healthy').length;
  const failed = results.length - successful;
  return {
    overall_status: failed || !results.length ? 'DEGRADED' : 'PASS',
    monitor_status: failed || !results.length ? 'DEGRADED' : 'MONITORING',
    accounts_fulfilled: successful,
    accounts_rejected: failed,
  };
}
