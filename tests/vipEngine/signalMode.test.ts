import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { advance, initialState } from '../../supabase/functions/_shared/vip-engine/state_manager.ts';
import { subscriberDisplayTime } from '../../supabase/functions/_shared/subscriber-copy.ts';
import { renderVipLifecycle } from '../../supabase/functions/_shared/vip-engine/narration.ts';
import { selectSignalEntries, SIGNAL_FAMILIES, SIGNAL_SYMBOLS, confirmSignalWatch, signalWatches,
  signalReferenceExit, type SignalFamily } from '../../supabase/functions/_shared/vip-engine/signal_mode.ts';
import { scanFamilies } from '../../supabase/functions/_shared/vip-engine/signal_mode_channel.ts';
import { WIDTH, type Bar, type Market } from '../../supabase/functions/_shared/vip-engine/types.ts';

type Example = { symbol: string; at: number; id: string; side: number; zone: number[]; stop: number; target: number;
  frames: Record<'15m'|'1h'|'4h', number[][]>; confirmation: number[] };
// First regime-matched confirmation for each family, in chronological order, from the June–August discovery tape.
const fixtures = JSON.parse(gunzipSync(readFileSync('tests/vipEngine/fixtures/signal-mode-entries.json.gz')).toString()) as Record<SignalFamily, Example>;
const quarter = WIDTH['15m'];
const bar = ([at, open, high, low, close, volume, quoteVolume]: number[]): Bar => ({ at, open, high, low, close, volume, quoteVolume });
const market = (f: Example): Market => ({ symbol: f.symbol,
  bars: { '15m': f.frames['15m'].map(bar), '1h': f.frames['1h'].map(bar), '4h': f.frames['4h'].map(bar) } });

for (const family of SIGNAL_FAMILIES) {
  test(family + ' uses the historical watch, zone, closed-bar confirmation and one full exit', () => {
    const f = fixtures[family], m = market(f), next = bar(f.confirmation);
    const input = { markets: [m], publication: true, selectedStrategies: [], signalMode: { mode: 'SHADOW' as const, researchFamilies: [family] } };
    const batch = advance(initialState(), { at: f.at, ...input });
    const w = batch.events.find(e => e.signal_status === 'CONDITIONAL' && e.conditional_id === f.id);
    assert.ok(w && w.signal_status === 'CONDITIONAL');
    assert.deepEqual([w.entry_low, w.entry_high, w.sl, w.tp1], [...f.zone, f.stop, f.target]);
    assert.match(renderVipLifecycle(w), /WATCH[\s\S]*WAIT · no entry[\s\S]*Cancel level:/);
    const withNext = { ...m, bars: { ...m.bars, '15m': [...m.bars['15m']!, next] } };
    // Future observations in an input frame cannot change the earlier decision.
    assert.deepEqual(advance(initialState(), { ...input, at: f.at, markets: [withNext] }).events, batch.events);
    const entry = advance(batch.state, { ...input, at: next.at, markets: [withNext] });
    const c = entry.events.find(e => e.signal_status === 'CONFIRMED' && e.parent_conditional_id === f.id);
    assert.ok(c && c.signal_status === 'CONFIRMED');
    assert.deepEqual([c.entry_low, c.entry_high, c.sl, c.tp1, c.tp2], [...f.zone, f.stop, f.target, f.target]);
    const entryDeadline=c.entry_expires_at?Date.parse(c.entry_expires_at):next.at+quarter;
    assert.equal(entryDeadline-next.at,15*60_000,'the confirmed entry window stays exactly fifteen minutes');
    assert.ok(renderVipLifecycle(c).includes('Entry until '+subscriberDisplayTime(next.at+quarter,true)));assert.match(renderVipLifecycle(c),/Target: <b>[\s\S]*full target/);
    assert.doesNotMatch(renderVipLifecycle(c), /runner|A\+\+/);
    assert.deepEqual(advance(entry.state, { ...input, at: next.at }).events, []);
    const both = { ...next, at: next.at + quarter, low: Math.min(f.stop, f.target), high: Math.max(f.stop, f.target) };
    const close = advance(entry.state, { ...input, at: both.at, markets: [{ ...m, bars: { '15m': [both] } }] });
    assert.deepEqual(close.results.find(r => r.setupId === f.id), { setupId: f.id, outcome: 'STOP', closedAt: both.at, exitPrice: f.stop });
    assert.equal(close.state.active[f.id], undefined);
  });
}

test('the ten-asset scope, continuity, turnover, untouched brackets and explicit release constrain discovery', () => {
  assert.equal(new Set(SIGNAL_SYMBOLS).size, 10);
  assert.deepEqual(scanFamilies({ mode: 'PUBLISH', researchFamilies: SIGNAL_FAMILIES }), []);
  const f = fixtures['SM-trend-pullback'], m = market(f), family: SignalFamily = 'SM-trend-pullback';
  const [w] = signalWatches(m, f.at, [family]).filter(w => w.id === f.id);
  assert.ok(w);
  assert.deepEqual(signalWatches({ ...m, symbol: 'UNKNOWNUSDT' }, f.at, [family]), []);
  assert.deepEqual(signalWatches({ ...m, bars: { ...m.bars, '15m': m.bars['15m']!.slice(1) } }, f.at, [family]), []);
  assert.deepEqual(signalWatches({ ...m, bars: { ...m.bars, '15m': m.bars['15m']!.map(b => ({ ...b, quoteVolume: 100 })) } }, f.at, [family]), []);
  const b = bar(f.confirmation);
  assert.equal(confirmSignalWatch(w, undefined, b.at), 'EXPIRED');
  assert.equal(confirmSignalWatch(w, { ...b, at: b.at + quarter }, b.at + quarter), 'EXPIRED');
  assert.equal(confirmSignalWatch(w, w.direction === 'LONG' ? { ...b, high: w.target } : { ...b, low: w.target }, b.at), 'FRONT_RUN_TP1');
  assert.equal(signalReferenceExit('LONG', 90, 120, b.at, { ...b, open: 98, high: 103, low: 97, close: 100 })?.outcome, 'TIME_EXIT');
  assert.equal(signalReferenceExit('SHORT', 110, 80, b.at, { ...b, open: 115, high: 116, low: 79 })?.price, 115);
});

test('portfolio admissions are invariant to input order, block occupied assets and abstain on opposing directions', () => {
  const a = { id: 'a', symbol: 'BTCUSDT', direction: 'LONG' as const }, b = { ...a, id: 'b' };
  const short = { ...a, direction: 'SHORT' as const };
  assert.deepEqual(selectSignalEntries([b,a],new Set()), [a]);
  assert.deepEqual(selectSignalEntries([a,b],new Set(['BTCUSDT'])), []);
  assert.deepEqual(selectSignalEntries([short,b,a],new Set()), []);
});
