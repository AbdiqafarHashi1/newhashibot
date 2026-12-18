import assert from 'node:assert/strict';
import test from 'node:test';
import { createSignalForexReader, signalForexConfiguration, assertSignalForexStateSource } from '../../supabase/functions/_shared/signal-forex-feed.ts';

const now = Date.parse('2026-12-11T12:00:00Z'), width = 900_000;
const settings: Record<string, string> = { SIGNAL_FOREX_PROVIDER: 'oanda', OANDA_SIGNAL_ENVIRONMENT: 'practice',
  OANDA_SIGNAL_TOKEN: 'secret-never-return', OANDA_SIGNAL_ACCOUNT_ID: 'test-account', OANDA_SIGNAL_FEED_ID: 'owner-fx' };
function fixture(adjust: (path: string, body: any) => void = () => {}) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
    const path = String(url); calls.push({ url: path, init });
    let body: any;
    if (path.endsWith('/instruments')) body = { instruments: [{ name: 'EUR_USD' }] };
    else if (path.includes('/pricing?')) body = { prices: [{ instrument: 'EUR_USD', status: 'tradeable', time: new Date(now - 1000).toISOString(),
      bids: [{ price: '1.1000' }], asks: [{ price: '1.1002' }] }] };
    else body = { instrument: 'EUR_USD', granularity: 'M15', candles: Array.from({ length: 57 }, (_, i) => ({
      time: new Date(now - (56 - i) * width).toISOString(), complete: i < 56, volume: 100,
      bid: { o: '1.1', h: '1.101', l: '1.099', c: '1.1005' }, ask: { o: '1.1002', h: '1.1012', l: '1.0992', c: '1.1007' },
    })) };
    adjust(path, body);
    return new Response(JSON.stringify(body), { status: 200 });
  }) as typeof fetch;
  const db = { from() { throw Error('OANDA must not read MT5 customer data'); } };
  const reader = createSignalForexReader(db, { env: key => settings[key], now, fetcher, sleep: async () => {} });
  return { reader, calls, fetcher, db };
}

test('OANDA signal reader validates actual account coverage and returns closed UTC bid bars plus observed ask', async () => {
  const { reader, calls } = fixture();
  const result = await reader.load('EURUSD', '15m', 55);
  assert.equal(result.error, null); assert.equal(result.candles.length, 55);
  assert.equal(result.candles.at(-1)?.open_time, new Date(now - width).toISOString());
  assert.equal(result.currentOpen?.open_time, new Date(now).toISOString());
  assert.equal(result.candles[0].ask_low, 1.0992);
  assert.equal(result.lineage?.bid, 1.1); assert.equal(result.lineage?.ask, 1.1002);
  assert.equal(result.source, 'oanda_practice_bid:owner-fx');
  assert.equal(calls.length, 3);
  const url = new URL(calls[2].url);
  assert.equal(url.searchParams.get('price'), 'BA'); assert.equal(url.searchParams.get('alignmentTimezone'), 'UTC');
  assert.equal(url.searchParams.get('dailyAlignment'), '0');
  assert.ok(calls.every(call => call.init?.method === 'GET' && call.url.startsWith('https://api-fxpractice.oanda.com/v3/accounts/test-account/')));
  assert.doesNotMatch(JSON.stringify(result), /secret-never-return|test-account/);
});

test('one pass shares read promises across lanes and never exposes a trading endpoint', async () => {
  const { reader, calls } = fixture();
  const [first, second] = await Promise.all([reader.load('EURUSD', '15m', 55), reader.load('EURUSD', '15m', 55)]);
  assert.equal(first.error, null); assert.equal(second.error, null); assert.equal(calls.length, 3);
  assert.ok(calls.every(c => !/orders|trades|positions/.test(c.url)));
});

test('fresh admission quote bypasses the OANDA price cache and preserves the provider event time', async () => {
  let pricing=0;
  const {reader,calls}=fixture((path,body)=>{
    if(path.includes('/pricing?')&&++pricing===2){body.prices[0].time=new Date(now-500).toISOString();
      body.prices[0].bids[0].price='1.1001';body.prices[0].asks[0].price='1.1003';}
  });
  const history=await reader.load('EURUSD','15m',55);
  const fresh=await reader.freshQuote!('EURUSD','15m');
  assert.equal(pricing,2);assert.equal(calls.length,4);assert(calls[3].url.includes('/pricing?'));
  assert.equal(fresh.bid,1.1001);assert.equal(fresh.ask,1.1003);assert.equal(fresh.observedAt,new Date(now-500).toISOString());
  assert.equal(history.lineage?.bid,1.1);assert.equal(history.lineage?.last_update_at,new Date(now-1000).toISOString());
  assert.equal((await reader.load('EURUSD','15m',55)).lineage?.bid,1.1);
  assert(calls.every(call=>call.init?.method==='GET'&&!/orders|trades|positions/.test(call.url)));
});

test('missing metals, stale or closed quotes, malformed and incomplete bars fail without fallback', async () => {
  const cases: [string, (path: string, body: any) => void, string][] = [
    ['missing metals', () => {}, 'OANDA_SIGNAL_INSTRUMENT_NOT_AVAILABLE'],
    ['stale quote', (p, b) => { if (p.includes('/pricing?')) b.prices[0].time = new Date(now - 121000).toISOString(); }, 'OANDA_SIGNAL_QUOTE_STALE'],
    ['closed', (p, b) => { if (p.includes('/pricing?')) b.prices[0].status = 'non-tradeable'; }, 'OANDA_SIGNAL_MARKET_CLOSED'],
    ['wrong candles', (p, b) => { if (p.includes('/candles?')) b.instrument = 'GBP_USD'; }, 'OANDA_SIGNAL_CANDLES_IDENTITY_INVALID'],
    ['duplicate candle', (p, b) => { if (p.includes('/candles?')) b.candles[1].time = b.candles[0].time; }, 'OANDA_SIGNAL_CANDLE_INVALID'],
    ['missing ask', (p, b) => { if (p.includes('/candles?')) delete b.candles[0].ask; }, 'OANDA_SIGNAL_CANDLE_INVALID'],
    ['unclosed historical candle', (p, b) => { if (p.includes('/candles?')) b.candles[0].complete = false; }, 'OANDA_SIGNAL_CANDLE_CLOCK_INVALID'],
    ['negative candle', (p, b) => { if (p.includes('/candles?')) b.candles[0].bid.o = '-1'; }, 'OANDA_SIGNAL_CANDLE_INVALID'],
  ];
  for (const [name, adjust, expected] of cases) {
    const { reader } = fixture(adjust);
    const result = await reader.load(name === 'missing metals' ? 'XAUUSD' : 'EURUSD', '15m', 55);
    assert.equal(result.error, expected, name); assert.equal(result.candles.length, 0, name);
  }
});

test('unsupported provider, missing token, DXY or timeframe cannot silently select MT5 or another public source', async () => {
  const { db, fetcher, calls } = fixture();
  for (const changes of [{ SIGNAL_FOREX_PROVIDER: 'twelvedata' }, { OANDA_SIGNAL_TOKEN: '' }, { OANDA_SIGNAL_ENVIRONMENT: 'sandbox' }]) {
    const env: Record<string, string | undefined> = { ...settings, ...changes };
    const reader = createSignalForexReader(db, { env: key => env[key], now, fetcher, sleep: async () => {} });
    assert.ok((await reader.load('EURUSD', '15m')).error);
  }
  const { reader } = fixture();
  assert.equal((await reader.load('DXY', '1h')).error, 'OANDA_SIGNAL_SYMBOL_UNSUPPORTED');
  assert.equal((await reader.load('EURUSD', '7m')).error, 'OANDA_SIGNAL_REQUEST_INVALID');
  assert.equal(calls.length, 0);
});

test('a provider failure is bounded, redacted and not retried across native and legacy passes', async () => {
  let calls = 0;
  const reader = createSignalForexReader({}, { env: key => settings[key], now, sleep: async () => {},
    fetcher: (async () => { calls++; return new Response('sensitive provider detail', { status: 429 }); }) as typeof fetch });
  for (let i = 0; i < 2; i++) assert.equal((await reader.load('EURUSD', '15m')).error, 'OANDA_SIGNAL_HTTP_429');
  assert.equal(calls, 1);
});

test('open signals bind their source and require reconciliation before a source change', () => {
  const { reader } = fixture();
  assert.throws(() => assertSignalForexStateSource({}, reader, true), /RECONCILIATION/);
  assert.throws(() => assertSignalForexStateSource({ forexFeedIdentity: 'mt5:old' }, reader, true), /FEED_CHANGE/);
  assert.doesNotThrow(() => assertSignalForexStateSource({ forexFeedIdentity: reader.identity }, reader, true));
  assert.doesNotThrow(() => assertSignalForexStateSource({}, reader, false));
  assert.equal(signalForexConfiguration(() => undefined).provider, 'mt5');
});

test('MT5 analysis never auto-selects an unbound owner feed and an explicit identity is honored', async () => {
  let reads = 0;
  const db = { from() { reads++; throw Error('Unbound feed must never be selected'); } };
  const reader = createSignalForexReader(db, { env: () => undefined, now });
  assert.equal(reader.configurationError, 'SIGNAL_FOREX_FEED_ID_REQUIRED');
  assert.equal((await reader.load('EURUSD', '15m')).error, 'SIGNAL_FOREX_FEED_ID_REQUIRED');
  assert.equal(reads, 0);
  const bound = createSignalForexReader(db, { env: () => undefined, now, feedIdentity: ' owner-source ' });
  assert.equal(bound.configurationError, null);
  assert.equal(bound.identity, 'mt5:owner-source');
  const changed = createSignalForexReader(db, { env: () => undefined, now, feedIdentity: 'new-source' });
  assert.throws(() => assertSignalForexStateSource({ forexFeedIdentity: bound.identity }, changed, true), /FEED_CHANGE/);
});

test('MT5 quote receipt can cross a candle boundary without admitting that newly closed candle', async () => {
  const started = now + width - 500;
  async function read(quoteTime: number) {
    let received = started;
    const db = {from(name: string) {
      const query: any = {
        select() {return query;}, eq() {return query;}, is() {return query;}, order() {return query;}, limit() {return query;},
        async maybeSingle() {
          if (name === 'mt5_scanner_feeds') {
            received = started + 400;
            return {data: {bridge_id: 'owner-bridge', feed_identity: 'owner-source', status: 'HEALTHY', last_heartbeat_at: new Date(started + 250).toISOString(), validation_evidence: {vip_analysis: true, frames: {EURUSD: ['15m']}}}};
          }
          assert.equal(name, 'mt5_market_data_latest');received = started + 2000;
          return {data: {bridge_id: 'owner-bridge', broker_symbol: 'EURUSD.a', bid: 1.1, ask: 1.1002, stale: false, market_open: true, last_update_at: new Date(quoteTime).toISOString()}};
        },
        then(resolve: (value: unknown) => unknown) {
          assert.equal(name, 'mt5_market_candles');
          const rows = Array.from({length: 57}, (_, i) => ({open_time: new Date(now - i * width).toISOString(), open: 1.1, high: 1.101, low: 1.099, close: 1.1005, tick_volume: 100}));
          return Promise.resolve({data: rows}).then(resolve);
        },
      };
      return query;
    }};
    return createSignalForexReader(db, {env: () => undefined, feedIdentity: 'owner-source', now: started, clock: () => received}).load('EURUSD', '15m');
  }
  const result = await read(started + 1500);
  assert.equal(result.error, null);
  assert.equal(result.lineage?.last_update_at, new Date(started + 1500).toISOString());
  assert.equal(result.candles.at(-1)?.open_time, new Date(now - width).toISOString());
  assert.equal(result.currentOpen?.open_time, new Date(now).toISOString());
  assert.equal((await read(started + 2001)).error, 'MT5_CANDLES_STALE');
});

test('fresh MT5 quote rereads only the configured dedicated-feed authority and retains the source timestamp',async()=>{
 let received=now+1500,quoteReads=0,authorityReads=0;
 const db={from(table:string){
  const q:any={};for(const key of ['select','eq','is','order','limit'])q[key]=()=>q;
  q.maybeSingle=async()=>{
   if(table==='mt5_scanner_feeds'){authorityReads++;return {data:{bridge_id:'owner-bridge',feed_identity:'owner-source',status:'HEALTHY',
    last_heartbeat_at:new Date(received-100).toISOString(),validation_evidence:{vip_analysis:true,frames:{EURUSD:['15m']}}}};}
   assert.equal(table,'mt5_market_data_latest');quoteReads++;return {data:{bid:1.1+quoteReads/10000,ask:1.1002+quoteReads/10000,
    last_update_at:new Date(received-500).toISOString(),stale:false,market_open:true}};
  };
  q.then=(resolve:any)=>{assert.equal(table,'mt5_market_candles');return Promise.resolve({data:Array.from({length:56},(_,i)=>({
   open_time:new Date(now-(i+1)*width).toISOString(),open:1.1,high:1.101,low:1.099,close:1.1005,tick_volume:100}))}).then(resolve);};
  return q;
 }};
 const reader=createSignalForexReader(db,{env:()=>undefined,feedIdentity:'owner-source',now,clock:()=>received});
 const first=await reader.freshQuote!('EURUSD','15m');received+=1000;
 const second=await reader.freshQuote!('EURUSD','15m');
 assert.equal(quoteReads,2);assert.equal(authorityReads,2);assert.equal(first.observedAt,new Date(now+1000).toISOString());
 assert.equal(second.observedAt,new Date(now+2000).toISOString());assert.equal(second.identity,'mt5:owner-source');assert(second.bid>first.bid);
});
