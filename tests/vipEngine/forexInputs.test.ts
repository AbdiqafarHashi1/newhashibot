import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calendarAt, captureForexCalendar, readForexCalendar } from '../../supabase/functions/_shared/vip-engine/forex-calendar.ts';
import { intrabarFxQuote } from '../../supabase/functions/_shared/vip-engine/runtime.ts';
import { forexChartCost, forexChartCostVersion } from '../../supabase/functions/_shared/vip-engine/forex-reference-cost.ts';
import { advance, observePending, initialState } from '../../supabase/functions/_shared/vip-engine/state_manager.ts';
import { renderVipLifecycle } from '../../supabase/functions/_shared/vip-engine/narration.ts';
import { forexSessionContext } from '../../supabase/functions/_shared/forex-domain.ts';
import { normalizeMT5Timeframe } from '../../supabase/functions/_shared/mt5-market-data-provider.ts';

const at = Date.parse('2026-03-30T12:00:00Z');
const iso = (ms: number) => new Date(ms).toISOString();
const event = { at: iso(at + 60000), currency: 'JPY', impact: 'HIGH', source_url: 'https://example.org/schedule' };

test('only the latest complete calendar known at decision time can clear a batch', () => {
  const row = { received: iso(at - 1000), sourceTime: iso(at - 2000), available: true, events: [event] };
  assert.deepEqual(calendarAt([row], at), { observedAt: at - 2000, events: [{ at: at + 60000, currency: 'JPY' }] });
  for (const override of [{ available: false }, { events: [event, {}] }, { sourceTime: iso(at + 1) },
    { sourceTime: iso(at - 1800001) }, { sourceTime: 'invalid' }]) {
    assert.equal(calendarAt([row, { ...row, ...override, received: iso(at) }], at), undefined);
  }
  assert.deepEqual(calendarAt([row, { ...row, events: [], received: iso(at + 1) }], at)?.events.length, 1);
  assert.deepEqual(calendarAt([{ ...row, events: [] }], at)?.events, []);
});

test('scanner writes a subsequent calendar input and records a failed refresh', async () => {
  const written: Record<string, any>[] = [];
  const db = { from(name: string) {
    assert.equal(name, 'vip_fx_calendar_snapshots');
    return { upsert(row: any, opt: any) { assert.equal(opt.ignoreDuplicates, true); written.push(row); return {}; } };
  } };
  const fetcher = async () => Response.json({ as_of: iso(at), calendar_available: true, high_impact_events: [event] });
  assert.equal(await captureForexCalendar(db, 'https://example.org/calendar', at, fetcher), true);
  assert.equal(await captureForexCalendar(db, 'https://example.org/calendar', at, async () => { throw Error(); }), false);
  assert.deepEqual(written.map(r => [r.available, r.source_as_of, r.received_at]), [[true, iso(at), undefined], [false, null, undefined]]);
  const query = { select: () => query, lt: (col: string, t: string) => {
    assert.equal(col, 'batch_at'); assert.equal(t, iso(at + 900000)); return query;
  }, gte: () => query, lte: () => query, order: () => query, limit: () => ({ data: [{
    received_at: iso(at + 1000), source_as_of: iso(at), available: true, events: [event],
  }] }) };
  assert.equal((await readForexCalendar({ from: () => query }, at + 900000, true))?.observedAt, at);
});

test('short intrabar front-run requires a fresh executable ask at or below the target', () => {
  const source = { status: 'HEALTHY', stale: false, market_open: true, last_update_at: iso(at), bid: 99, ask: 101 };
  const q = intrabarFxQuote('USDJPY', source, at, at)!;
  const state = initialState();
  state.at = at;
  state.pending.x = { id: 'x', public: true, channel: 'vip_forex_gold', symbol: 'USDJPY', direction: 'SHORT',
    strategy: 'FX-1', armedAt: at, projected: { tp1: 100 } } as typeof state.pending[string];
  assert.equal(observePending(state, [q], true).changed, false);
  assert.equal(observePending(state, [{ ...q, askLow: 100 }], true).changed, true);
  for (const bad of [{ stale: true }, { status: 'STALE' }, { market_open: false }, { ask: 98 }, { bid: null },
    { last_update_at: iso(at + 1) }, { last_update_at: 'invalid' }]) {
    assert.equal(intrabarFxQuote('USDJPY', { ...source, ...bad }, at, at), undefined);
  }
});

test('native M15 round-trips and weekly boundaries follow New York daylight time', () => {
  for (const frame of ['1m', '5m', '15m', '30m', '1h', '4h', '1d']) {
    assert.equal(normalizeMT5Timeframe(frame.at(-1)!.toUpperCase() + frame.slice(0,-1)), frame);
    assert.equal(normalizeMT5Timeframe(frame), frame);
  }
  assert.equal(normalizeMT5Timeframe('M150'), null);
  for (const [time, open] of [['2026-03-06T21:30:00Z', true], ['2026-03-08T20:59:59Z', false],
    ['2026-03-08T21:00:00Z', true], ['2026-03-13T21:00:00Z', false], ['2026-11-01T21:30:00Z', false],
    ['2026-11-01T22:00:00Z', true]] as const) assert.equal(forexSessionContext(time).marketOpen, open, time);
});

test('historical chart evidence keeps its cost basis, conversion clock and measurement identity', () => {
  const width=900000, closed=at+width;
  const bar={at:closed,open:100,high:102,low:100,close:101,volume:5};
  assert.equal(forexChartCost('EURJPY',100,101,at,closed,[bar]),undefined);
  assert.ok(forexChartCost('EURJPY',100,101,at,closed,[{...bar,at},bar])!>0);
  assert.ok(forexChartCost('XAUUSD',100,101,at,closed,[])!>.11);
  const before=initialState();
  before.at=at;
  before.active.x={symbol:'EURUSD',channel:'vip_forex_gold',strategy:'FX-1',entry:100,targets:{sl:99,tp1:101,tp2:103},
    direction:'LONG',openedAt:at,lastAt:at,primaryDone:false,published:true};
  before.edge['EURUSD:FX-1']=[{r:1,win:true}];
  const next=(cost:number|undefined)=>advance(before,{at:closed,markets:[{symbol:'EURUSD',bars:{'15m':[bar]}}],
    selectedStrategies:[],publication:true,forexCostVersion:forexChartCostVersion,cost:()=>cost});
  const key='EURUSD:FX-1:'+forexChartCostVersion;
  assert.deepEqual(next(2).state.edge[key],[{r:-1,win:false}]);
  assert.deepEqual(next(2).state.edge['EURUSD:FX-1'],before.edge['EURUSD:FX-1']);
  assert.equal(next(undefined).state.edge[key],undefined);
  assert.equal(next(undefined).results[0].outcome,'TP1');
});

test('a short watch distinguishes a known ask extreme from an unobserved executable touch',()=>{
  const before=initialState(),closed=at+900000;
  before.at=at;
  before.pending.x={id:'x',public:true,channel:'vip_forex_gold',symbol:'USDJPY',direction:'SHORT',
    strategy:'FX-1',armedAt:at,observationAt:at,age:0,projected:{tp1:100}} as typeof before.pending[string];
  const bar={at:closed,open:101,close:101,high:102,low:99,volume:5};
  const run=(askLow?:number)=>advance(before,{at:closed,publication:true,
    markets:[{symbol:'USDJPY',bars:{'15m':[{...bar,askLow}]}}]});
  const uncertain=run().events[0];
  assert.ok(uncertain.signal_status==='CANCELLED' && uncertain.observation==='ASK_UNAVAILABLE');
  assert.match(renderVipLifecycle(uncertain),/executable ask was unavailable/);
  const proven=run(100).events[0];
  assert.ok(proven.signal_status==='CANCELLED' && proven.cancel_reason==='FRONT_RUN_TP1');
  assert.ok(!run(101).events.some(e=>e.signal_status==='CANCELLED' && e.cancel_reason==='FRONT_RUN_TP1'));
});
