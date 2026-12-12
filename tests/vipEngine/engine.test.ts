import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cryptoUniverse, exposureAllowed, metrics, priceTargets, shadowMode } from '../../supabase/functions/_shared/vip-engine/arbitration_engine.ts';
import { advance, initialState, observePending, strategies } from '../../supabase/functions/_shared/vip-engine/state_manager.ts';
import { boundedParams, optimize } from '../../supabase/functions/_shared/vip-engine/optimizer.ts';
import { WIDTH, type Bar, type Market, type Strategy } from '../../supabase/functions/_shared/vip-engine/types.ts';

const at = Date.parse('2026-06-16T12:00:00Z'), quarter = WIDTH['15m'];
const fake: Strategy = {
  id: 'CR-test', channel: 'vip_crypto', tf: '15m', regime: 'fixture',
  setup: c => c.direction === 'LONG' && c.at === at ? { level: 100, entry: 100, invalidation: 95, rule: 'Close above 100' } : undefined,
  confirm: (c, s, age) => age > 0 && c.b.close > s.level ? s.invalidation : undefined,
};
const bar = (at: number, close = 100, high = close + 1, low = close - 1, volume = 100): Bar =>
  ({ at, close, open: Math.min(close, 100), high, low, volume });
function trend(tf: '4h' | '1d') {
  return Array.from({ length: 52 }, (_, i) => {
    const close = 49 + i;
    return { at: at - (51 - i) * WIDTH[tf], open: close, high: close + .5, low: close - .5, close, volume: 100 };
  });
}
function market(symbol = 'BTCUSDT', after: Bar[] = [], lastVolume = 250): Market {
  const rows = Array.from({ length: 24 }, (_, i) => bar(at - (23 - i) * quarter));
  rows[23] = { at, open: 99, high: 100, low: 99, close: 100, volume: lastVolume };
  return { symbol, bars: { '15m': [...rows, ...after], '1h': [bar(at - WIDTH['1h']), bar(at)],
    '4h': trend('4h'), '1d': trend('1d') } };
}
const seed = (...symbols: string[]) => {
  const state = initialState();
  for (const symbol of symbols) state.edge[`${symbol}:${fake.id}`] = Array.from({ length: 60 }, () => ({ win: true, r: 0.85 }));
  return state;
};
const step = (state: ReturnType<typeof initialState>, at: number, markets: Market[], selectedStrategies = [fake]) =>
  advance(state, { at, markets, selectedStrategies, publication: true });

test('a primary target may realize a net reference loss and old target flags cannot inflate crypto quality', () => {
  const state = initialState();
  state.at = at;
  state.active.tight = { channel: 'vip_crypto', symbol: 'BTCUSDT', direction: 'LONG', strategy: fake.id,
    entry: 100, targets: { sl: 99.9, tp1: 100.085, tp2: 100.16 }, openedAt: at, lastAt: at,
    published: true, primaryDone: false };
  const after = { at: at + quarter, open: 100, high: 100.10, low: 99.99, close: 100.09, volume: 100 };
  const result = advance(state, { at: at + quarter, markets: [market('BTCUSDT', [after])], publication: true,
    selectedStrategies: [], cost: (_symbol, entry) => entry * .0016 });
  assert.equal(result.results[0].outcome, 'TP1');
  const trade = result.state.edge['BTCUSDT:' + fake.id][0];
  assert.ok(trade.r < 0);
  assert.equal(trade.win, false);
  const legacy = [...Array(20).fill({ win: true, r: -.1 }), ...Array(20).fill({ win: true, r: .85 })];
  assert.equal(metrics(legacy, true).winRate, .5);
  assert.equal(shadowMode(false, legacy, true), true);
});

test('the registry has twelve distinct IDs and long/short symmetric stop and target geometry', () => {
  assert.equal(new Set(strategies.map(s => s.id)).size, 12);
  assert.deepEqual(priceTargets(100, 90, 'LONG', .85), { sl: 90, tp1: 108.5, tp2: 116 });
  assert.deepEqual(priceTargets(100, 110, 'SHORT', .85), { sl: 110, tp1: 91.5, tp2: 84 });
  assert.equal(priceTargets(100, 110, 'LONG', .85), undefined);
});

test('closed candles only, exact payload fields, idempotent close and primary/runner outcomes', () => {
  const setup = step(seed('BTCUSDT'), at, [market('BTCUSDT', [bar(at + quarter, 101, 102, 100)])]);
  const armed = setup.events[0];
  assert.equal(armed.signal_status, 'CONDITIONAL');
  if (armed.signal_status !== 'CONDITIONAL') throw Error('wrong fixture');
  assert.deepEqual(Object.keys(armed).sort(), 'signal_status conditional_id channel strategy_id symbol direction trigger_condition projected_entry sl tp1 tp2 quality_score expiry_candles expires_at timestamp_utc'.split(' ').sort());
  assert.equal(armed.expiry_candles, 12);
  assert.equal(armed.expires_at, new Date(at + 12 * quarter).toISOString());
  assert.deepEqual(step(setup.state, at, [market()]).events, []);
  const trigger = bar(at + quarter, 102, 103, 100, 300);
  const confirmed = step(setup.state, at + quarter, [market('BTCUSDT', [trigger])]);
  const signal = confirmed.events[0];
  assert.equal(signal.signal_status, 'CONFIRMED');
  if (signal.signal_status !== 'CONFIRMED') throw Error('wrong fixture');
  assert.equal(signal.parent_conditional_id, armed.conditional_id);
  assert.equal(signal.entry_price, 102);
  assert.equal(confirmed.state.cooldown['BTCUSDT:CR-test'], at + quarter + 4 * WIDTH['1h']);
  const hit = { at: at + 2 * quarter, open: 103, high: signal.tp1 + 0.1, low: 103, close: signal.tp1, volume: 100 };
  const reached = step(confirmed.state, at + 2 * quarter, [market('BTCUSDT', [trigger, hit])]);
  assert.equal(reached.state.active[armed.conditional_id].primaryDone, true);
  assert.deepEqual(reached.results, [{ setupId: armed.conditional_id, outcome: 'TP1', closedAt: at + 2 * quarter }]);
  assert.ok(Math.abs(reached.state.edge['BTCUSDT:CR-test'].at(-1)!.r - .85) < 1e-10);
  const stop = { at: at + 3 * quarter, open: 104, high: 105, low: 101, close: 102, volume: 100 };
  const runner = step(reached.state, at + 3 * quarter, [market('BTCUSDT', [trigger, hit, stop])]);
  assert.equal(runner.state.active[armed.conditional_id], undefined);
  assert.deepEqual(runner.results, [{setupId:armed.conditional_id,outcome:'RUNNER_STOP',closedAt:stop.at,exitPrice:signal.entry_price,observedBar:{at:stop.at,open:stop.open,high:stop.high,low:stop.low,close:stop.close}}]);
  assert.deepEqual(runner.state.edge,reached.state.edge,'runner price observations do not rescore the primary result');
  assert.equal(runner.state.edge['BTCUSDT:CR-test'].length, 60);
});

test('observed front-run TP1 preempts the trigger intrabar or on its eventual close', () => {
  const setup = step(seed('BTCUSDT'), at, [market()]);
  const conditional = setup.events[0];
  if (conditional.signal_status !== 'CONDITIONAL') throw Error('wrong fixture');
  const q = { symbol: 'BTCUSDT', from: at, at: at + 60_000, low: 99, high: conditional.tp1 };
  assert.equal(observePending(setup.state, [{ ...q, from: at - quarter }], true).changed, false);
  const intrabar = observePending(setup.state, [q], true);
  assert.equal(intrabar.events.find(e => e.signal_status === 'CANCELLED')?.cancel_reason, 'FRONT_RUN_TP1');
  assert.deepEqual(intrabar.state.pending, {});
  const crossed = bar(at + quarter, 102, conditional.tp1, 100);
  const closed = step(setup.state, at + quarter, [market('BTCUSDT', [crossed])]);
  assert.equal(closed.events.find(e => e.signal_status === 'CANCELLED')?.cancel_reason, 'FRONT_RUN_TP1');
});

test('a one-bar Crypto watch advertises its real expiry and cannot confirm across a missing observation', () => {
  const fast = {...fake,triggerBars:1};
  const s = step(seed('BTCUSDT'),at,[market()],[fast]);
  const event=s.events[0];
  assert.ok(event.signal_status==='CONDITIONAL' && event.expiry_candles===1);
  const missing=step(s.state,at+2*quarter,[market('BTCUSDT',[bar(at+2*quarter,102,103,100)])],[fast]);
  assert.ok(missing.events.some(e=>e.signal_status==='CANCELLED' && e.cancel_reason==='EXPIRED'));
  assert.ok(!missing.events.some(e=>e.signal_status==='CONFIRMED'));
});

test('expiry counts entry candles and batch ranking limits confirmations to two', () => {
  const noTrigger = { ...fake, confirm: () => undefined };
  let state = seed('BTCUSDT');
  const candles: Bar[] = [];
  for (let i = 0; i <= 12; i++) {
    if (i) candles.push(bar(at + i * quarter));
    const result = step(state, at + i * quarter, [market('BTCUSDT', candles)], [noTrigger]);
    state = result.state;
    if (i === 12) assert.equal(result.events.find(e => e.signal_status === 'CANCELLED')?.cancel_reason, 'EXPIRED');
    else assert.equal(Object.keys(state.pending).length, 1);
  }
  const symbols = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'];
  const a = step(seed(...symbols), at, symbols.map(s => market(s)));
  const b = step(a.state, at + quarter, symbols.map((s, i) => market(s, [bar(at + quarter, 102, 103, 100, 250 + 100 * i)])));
  const chosen = b.events.filter(e => e.signal_status === 'CONFIRMED');
  assert.equal(chosen.length, 2);
  assert.equal(chosen[0].symbol, 'ETHUSDT');
  assert.equal(chosen[1].symbol, 'SOLUSDT');
  assert.equal(b.events.find(e => e.signal_status === 'CANCELLED')?.cancel_reason, 'CORRELATION_BLOCK');
});

test('currency and altcoin exposure, liquidity threshold and shadow hysteresis', () => {
  const fx = (symbol: string) => ({ channel: 'vip_forex_gold' as const, symbol, direction: 'LONG' as const });
  const alt = (symbol: string) => ({ channel: 'vip_crypto' as const, symbol, direction: 'LONG' as const });
  assert.equal(exposureAllowed(fx('USDJPY'), [fx('EURUSD'), fx('GBPUSD')], 0), false);
  assert.equal(exposureAllowed(fx('EURJPY'), [fx('EURUSD'), fx('GBPUSD')], 0), true);
  assert.equal(exposureAllowed(alt('SOLUSDT'), [], -.016), false);
  assert.equal(exposureAllowed(alt('SOLUSDT'), [], undefined), false);
  assert.equal(exposureAllowed(alt('ADAUSDT'), [alt('ETHUSDT'), alt('SOLUSDT'), alt('BNBUSDT')], 0), false);
  assert.equal(shadowMode(false, Array(40).fill({ win: false, r: -1 })), true);
  assert.equal(shadowMode(true, Array(40).fill({ win: true, r: .85 })), false);
  const tickers = Array.from({ length: 35 }, (_, i) => ({ symbol: `PAIR${i}USDT`, quoteVolume: 100_000_000 + i }));
  const eligible = new Set(tickers.map(t => t.symbol));
  assert.equal(cryptoUniverse(tickers, eligible).length, 10);
  assert.equal(cryptoUniverse(tickers, eligible, 100).length, 10);
  const u = cryptoUniverse(tickers, eligible, 35);
  assert.equal(u.length, 35);
  assert.equal(u[5], 'PAIR34USDT');
  assert.ok(!u.includes('PAIR0USDT'));
});

test('optimizer clamps both bounds, reports the chronological split and rejects empty evidence', () => {
  const rule = strategies.find(s => s.id === 'CR-1')!;
  const params = { buffer: .5, tp1: .85, adx: 25, volume: 2.5 };
  assert.ok(boundedParams({ ...params, volume: 3, tp1: .75 }, params, rule));
  assert.ok(!boundedParams({ ...params, volume: 1.3 }, params, rule));
  assert.ok(!boundedParams({ ...params, buffer: .39 }, params, rule));
  const windows = Array.from({ length: 10 }, (_, i) => ({ at: at + i * quarter, markets: [market()] }));
  const result = optimize(windows, rule, 'crypto');
  assert.equal(result.splitAt, at + 7 * quarter);
  assert.equal(result.accepted, false);
  assert.equal(result.holdout.count, 0);
});

test('FX confirmation pauses for global releases, either currency leg and missing calendar evidence', () => {
  const fx: Strategy = { ...fake, channel: 'vip_forex_gold' };
  const marketName = 'XAUUSD';
  const open = market(marketName);
  const triggered = market(marketName, [bar(at + quarter, 102, 103, 100, 250)]);
  const s = seed(marketName);
  const armed = advance(s, { at, markets: [open], selectedStrategies: [fx], publication: true,
    calendar: { observedAt: at, events: [] } });
  assert.equal(armed.events[0].signal_status, 'CONDITIONAL');
  assert.ok(armed.events[0].signal_status === 'CONDITIONAL' && armed.events[0].sl < 94);
  for (const currency of ['USD', 'EUR', 'GBP']) {
    const result = advance(armed.state, { at: at + quarter, markets: [triggered], selectedStrategies: [fx],
      publication: true, calendar: { observedAt: at, events: [{ currency, at: at + 3 * quarter }] } });
    assert.ok(!result.events.some(e => e.signal_status === 'CONFIRMED'));
  }
  const missing = advance(armed.state, { at: at + quarter, markets: [triggered], selectedStrategies: [fx], publication: true });
  assert.ok(!missing.events.some(e => e.signal_status === 'CONFIRMED'));
  const clear = advance(armed.state, { at: at + quarter, markets: [triggered], selectedStrategies: [fx],
    publication: true, calendar: { observedAt: at, events: [] } });
  assert.equal(clear.events[0].signal_status, 'CONFIRMED');
  const jpy=advance(seed('EURJPY'),{at,markets:[market('EURJPY')],selectedStrategies:[fx],publication:true,
    calendar:{observedAt:at,events:[]}});
  const jpyClose=market('EURJPY',[bar(at+quarter,102,103,100,250)]);
  for(const [currency,expected] of [['JPY',false],['CHF',true]] as const){
    const tick=advance(jpy.state,{at:at+quarter,markets:[jpyClose],selectedStrategies:[fx],publication:true,
      calendar:{observedAt:at,events:[{currency,at:at+quarter}]}});
    assert.equal(tick.events.some(e=>e.signal_status==='CONFIRMED'),expected);
  }
});
