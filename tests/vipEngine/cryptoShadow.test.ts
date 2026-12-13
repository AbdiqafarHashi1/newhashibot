import assert from 'node:assert/strict';
import test from 'node:test';
import { runVipBatch, settledFunding } from '../../supabase/functions/_shared/vip-engine/runtime.ts';
import { initialState } from '../../supabase/functions/_shared/vip-engine/state_manager.ts';
import { WIDTH, type Timeframe } from '../../supabase/functions/_shared/vip-engine/types.ts';

const at = Date.parse('2025-06-03T12:00:00Z');
const hour = WIDTH['1h'];
const quarter = WIDTH['15m'];

test('USD-M settlement cadence preserves as-of time, rejects stale and alternate cadence, accepts millisecond jitter', () => {
  const symbol = 'BTCUSDT';
  const midnight = at-12*hour;
  const row = (fundingTime:number) => ({symbol, fundingTime, fundingRate:'-0.0004'});
  const settled = [row(midnight+3),row(midnight+8*hour+11)];
  assert.equal(settledFunding(settled,symbol,midnight+8*hour),undefined);
  assert.equal(settledFunding(settled,symbol,at)?.at,midnight+8*hour+11);
  assert.equal(settledFunding(settled,symbol,midnight+16*hour),undefined);
  assert.equal(settledFunding([row(midnight+4*hour),settled[1]],symbol,at),undefined);
  assert.equal(settledFunding([row(midnight-8*hour),settled[1]],symbol,at),undefined);
  assert.equal(settledFunding([row(midnight+5000),settled[1]],symbol,at),undefined);
});

function fixtureFeed(): typeof fetch {
  return async request => {
    const url = new URL(String(request));
    const response = (body:unknown) => Response.json(body);
    if (url.pathname.endsWith('exchangeInfo')) return response({symbols:[
      {symbol:'BTCUSDT',status:'TRADING',contractType:'PERPETUAL',quoteAsset:'USDT'},
    ]});
    if (url.pathname.endsWith('ticker/24hr')) return response([{symbol:'BTCUSDT',quoteVolume:'300000000',closeTime:at}]);
    if (url.pathname.endsWith('fundingRate')) return response([]);
    assert.ok(url.pathname.endsWith('klines'));
    const width = WIDTH[url.searchParams.get('interval') as Timeframe];
    const last = Math.floor(at/width)*width;
    return response(Array.from({length:241},(_,i)=>{
      const t=last-(240-i)*width, c=76+i/10;
      const volume=i===239?350:100;
      return [t,c-.09,c+.04,c-.1,c,volume,t+width-1,volume*c,100,volume/2,volume*c/2,0];
    }));
  };
}

test('the scanner resolves an hourly basis watch through isolated shadow and only explicitly released publication', async () => {
  const watchAt = at + WIDTH['1d'];
  for (const scope of ['shadow', 'empty', 'released'] as const) {
    const mode = scope === 'shadow' ? 'SHADOW' : 'PUBLISH';
    let state = initialState();
    let now = watchAt;
    let packets: any[] = [];
    let reads = 0;
    const db = {
      from(table: string) {
        if (table==='vip_signal_strategy_controls') return {select:async()=>({data:scope==='empty'?[]:[{
          strategy_id:'basis_shock',version:'1.0.0',enabled_symbols:['AAVEUSDT'],publication_symbols:['AAVEUSDT'],
          shadow_enabled:true,publication_enabled:scope==='released',release_status:scope==='released'?'ELIGIBLE':'PRIVATE'}]})};
        if (table === 'vip_crypto_signal_releases') return {
          select: async () => ({ data: scope === 'released' ? [{ strategy_id: 'basis_shock' }] : [], error: null }),
        };
        assert.equal(table, mode === 'SHADOW' ? 'vip_engine_shadow_state' : 'vip_engine_state');
        return { select: () => ({ eq: () => ({ single: async () => ({ data: { version: packets.length, state } }) }) }) };
      },
      async rpc(name: string, body: any) {
        assert.equal(name, mode === 'SHADOW' ? 'commit_vip_shadow_batch' : 'commit_vip_engine_batch');
        state = body.p_state;
        packets.push(body);
        return { data: true };
      },
    };
    const feed: typeof fetch = async request => {
      ++reads;
      const url = new URL(String(request));
      if (url.pathname.endsWith('exchangeInfo')) return Response.json({ symbols: [
        { symbol: 'AAVEUSDT', status: 'TRADING', contractType: 'PERPETUAL', quoteAsset: 'USDT' },
      ] });
      if (url.pathname.endsWith('ticker/24hr')) return Response.json([{ symbol: 'AAVEUSDT', quoteVolume: 1e9, closeTime: now }]);
      const width = WIDTH[url.searchParams.get('interval') as Timeframe];
      const last = Math.floor(now / width) * width;
      return Response.json(Array.from({ length: 241 }, (_, i) => {
        const open = last - (240 - i) * width, close = open + width;
        const base = 100 + (close - watchAt) / hour * .02;
        const c = base - (url.hostname === 'fapi.binance.com' && close === watchAt ? .25 : 0);
        return [open, c-.05, c+.08, c-.16, c, 1000, close-1, c*1000, 100, 600, c*600, 0];
      }));
    };
    const scan = () => runVipBatch(db, { crypto: true, forex: false, mode, now: now + 500, fetcher: feed });
    const first = await scan();
    assert.deepEqual(first.errors, []);
    now += hour;
    const second = await scan();
    assert.deepEqual(second.errors, []);
    if (scope === 'empty') {
      assert.equal(reads, 0);
      assert.deepEqual(packets.flatMap(p => p.p_events), []);
      continue;
    }
    const watch = packets[0].p_events.find((e: any) => e.signal_status === 'CONDITIONAL');
    const confirmation = packets[1].p_events.find((e: any) => e.signal_status === 'CONFIRMED');
    assert.equal(confirmation.price_basis,'Binance USD-M perpetual reference');
    assert.equal(confirmation.signal_feed,'https://fapi.binance.com/fapi/v1/klines');
    assert.equal(confirmation.signal_data_provider,'BINANCE');
    assert.equal(watch.strategy_id, 'basis_shock');
    assert.equal(confirmation.parent_conditional_id, watch.conditional_id);
    assert.equal(confirmation.grade, undefined);
    assert.ok(confirmation.entry_low < confirmation.entry_price && confirmation.entry_high > confirmation.entry_price);
    assert.equal(confirmation.tp1, confirmation.tp2);
    assert.equal(state.active[watch.conditional_id].expiresAt, now + WIDTH['1d']);
  }
});

test('an old active reference recovers the first missing native close or stays unresolved when it is absent', async () => {
  const start = at - 300 * quarter;
  const id = 'vip-v1:CR-1:BTCUSDT:LONG:' + (start - hour);
  for (const missingFirst of [false, true]) {
    const state = initialState();
    state.at = at - quarter;
    state.active[id] = { strategy: 'CR-1', symbol: 'BTCUSDT', direction: 'LONG', channel: 'vip_crypto',
      entry: 100, targets: { sl: 90, tp1: 110, tp2: 120 }, openedAt: start, lastAt: start, published: true, primaryDone: false };
    let packet: any;
    let queries = 0;
    const db = {
      from: (table:string) => table==='vip_signal_strategy_controls' ? {select:()=>({data:[]})} : ({ select: () => ({ eq: () => ({ single: async () => ({ data: { version: 3, state } }) }) }) }),
      rpc: async (_name: string, body: any) => { packet = body; return { data: true }; },
    };
    const normal = fixtureFeed();
    const fetcher: typeof fetch = async (request, init) => {
      const url = new URL(String(request));
      if (!url.pathname.endsWith('/klines') || !url.searchParams.has('startTime')) return normal(request, init);
      ++queries;
      assert.equal(Number(url.searchParams.get('startTime')), start);
      const n = Number(url.searchParams.get('limit'));
      assert.ok(n >= 1 && n <= 240);
      const rows = Array.from({ length: n }, (_, i) => {
        const opened = start + i * quarter;
        return [opened,100,101,i === 0 ? 89 : 97,99,1,opened+quarter-1,100,3,.5,50,0];
      });
      return Response.json(missingFirst ? rows.slice(1) : rows);
    };
    const batch = await runVipBatch(db, { crypto: true, forex: false, mode: 'SHADOW', now: at+1000, fetcher });
    assert.equal(queries, 1);
    if (missingFirst) {
      assert.equal(packet.p_state.active[id].lastAt, start);
      assert.equal(packet.p_results.length, 0);
      assert.ok(batch.errors.includes('VIP_REFERENCE_HISTORY_UNAVAILABLE:BTCUSDT'));
    } else {
      assert.deepEqual(packet.p_results, [{ setupId: id, outcome: 'STOP', closedAt: start+quarter }]);
      assert.equal(packet.p_state.active[id], undefined);
    }
  }
});
