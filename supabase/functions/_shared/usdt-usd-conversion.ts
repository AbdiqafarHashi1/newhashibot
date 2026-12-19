/** Actual USD-quoted trade evidence; stablecoin parity is never a fallback. */
export const USDT_USD_TRADE_URL = 'https://api.kraken.com/0/public/Trades?pair=USDTUSD&count=1';
export interface UsdtUsdConversion {
  schema: 'observed-usdt-usd-conversion/v1';
  receiptId: string; sourceReference: string; tradeId: string;
  fromCurrency: 'USDT'; toCurrency: 'USD'; rate: number;
  observedAt: string; expiresAt: string;
}
export function parseUsdtUsdTrade(value: unknown, now = Date.now()): UsdtUsdConversion {
  const body = value as any;
  if (!Number.isFinite(now) || !body || !Array.isArray(body.error) || body.error.length || !body.result || typeof body.result !== 'object') throw Error('USD_USDT_OBSERVED_CONVERSION_REQUIRED');
  const keys = Object.keys(body.result).filter(key => key !== 'last');
  if (keys.length !== 1 || !['USDTZUSD', 'USDT/USD'].includes(keys[0])) throw Error('USD_USDT_EXACT_MARKET_REQUIRED');
  const rows = body.result[keys[0]];
  if (!Array.isArray(rows) || rows.length !== 1 || !Array.isArray(rows[0])) throw Error('USD_USDT_UNIQUE_TRADE_REQUIRED');
  const trade = rows[0], price = typeof trade[0] === 'string' && trade[0].trim() ? Number(trade[0]) : NaN;
  const at = typeof trade[2] === 'number' ? Math.floor(trade[2] * 1000) : NaN;
  const id = (typeof trade[6] === 'number' && Number.isSafeInteger(trade[6]) && trade[6] >= 0) || (typeof trade[6] === 'string' && /^\d+$/.test(trade[6])) ? String(trade[6]) : '';
  if (!Number.isFinite(price) || price <= 0 || price > 100 || !Number.isFinite(at) || at > now || now - at > 30_000 || !id) throw Error('USD_USDT_FRESH_ACTUAL_TRADE_REQUIRED');
  return { schema: 'observed-usdt-usd-conversion/v1', receiptId: `kraken:USDT/USD:${id}`, sourceReference: `${USDT_USD_TRADE_URL}#trade=${id}`,
    tradeId: id, fromCurrency: 'USDT', toCurrency: 'USD', rate: price, observedAt: new Date(at).toISOString(), expiresAt: new Date(at + 30_000).toISOString() };
}
/** Pass one instance through a drain; independent accounts share only the public quote. */
export function createUsdtUsdConversionReader(request: typeof fetch = fetch) {
  let cached: UsdtUsdConversion | null = null, inFlight: Promise<UsdtUsdConversion> | null = null;
  return async (at?: number, retryStale=false): Promise<UsdtUsdConversion> => {
    const now=at??Date.now();
    if (cached && Date.parse(cached.observedAt) <= now && Date.parse(cached.expiresAt) > now) return structuredClone(cached);
    if (!inFlight) inFlight = (async () => {
      const response = await request(USDT_USD_TRADE_URL, { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(5000), headers: { accept: 'application/json' } });
      if (!response.ok) throw Error('USD_USDT_CONVERSION_READ_UNAVAILABLE');
      const body=await response.json();
      try {cached=parseUsdtUsdTrade(body,at??Date.now());}
      catch(error){
        if(!retryStale||!(error instanceof Error)||error.message!=='USD_USDT_FRESH_ACTUAL_TRADE_REQUIRED')throw error;
        // Request an uncached, bounded trade interval. Keep the same market,
        // age and receipt checks even when Kraken has no recent trades.
        const url=USDT_USD_TRADE_URL+'&since='+((at??Date.now())-15000)+'000000';
        const next=await request(url,{method:'GET',redirect:'error',signal:AbortSignal.timeout(3000),headers:{accept:'application/json'}});
        if(!next.ok)throw Error('USD_USDT_CONVERSION_READ_UNAVAILABLE');
        const value=parseUsdtUsdTrade(await next.json(),at??Date.now());
        cached={...value,sourceReference:url+'#trade='+value.tradeId};
      }
      return cached;
    })();
    try {
      const value = await inFlight;
      const readAt=at??Date.now();
      if (Date.parse(value.observedAt) > readAt || Date.parse(value.expiresAt) <= readAt) throw Error('USD_USDT_CONVERSION_STALE');
      return structuredClone(value);
    } finally { inFlight = null; }
  };
}
export function observedUsdUsdtRate(evidence: UsdtUsdConversion, from: 'USD' | 'USDT', to: 'USD' | 'USDT', now = Date.now()): number {
  if (evidence?.schema !== 'observed-usdt-usd-conversion/v1' || evidence.fromCurrency !== 'USDT' || evidence.toCurrency !== 'USD' || !Number.isFinite(evidence.rate) || evidence.rate <= 0 || Date.parse(evidence.observedAt) > now || Date.parse(evidence.expiresAt) <= now || !Number.isFinite(Date.parse(evidence.observedAt)) || !Number.isFinite(Date.parse(evidence.expiresAt))) throw Error('USD_USDT_CONVERSION_STALE');
  if (!['USD', 'USDT'].includes(from) || !['USD', 'USDT'].includes(to)) throw Error('USD_USDT_CONVERSION_UNIT_MISMATCH');
  return from === to ? 1 : from === 'USDT' ? evidence.rate : 1 / evidence.rate;
}
export const readUsdtUsdConversion = createUsdtUsdConversionReader();
