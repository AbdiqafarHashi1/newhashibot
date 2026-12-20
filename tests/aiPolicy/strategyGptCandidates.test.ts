import test from 'node:test';
import assert from 'node:assert/strict';
import {
  discoverStrategyCandidates, admitStrategyCandidate, strategyCandidateHash, validateStrategyCandidate,
  type StrategyCandidate, type StrategyFamily, type StrategyFrame, type StrategyTrack,
  type StrategyQuote, type StrategyAdmissionPolicy,
} from '../../supabase/functions/_shared/strategy-gpt-candidates.ts';
import { scannerObservation, type ScannerObservation } from '../../supabase/functions/_shared/scanner-observation.ts';
import type { Bar } from '../../supabase/functions/_shared/vip-engine/types.ts';

const AT = Date.parse('2026-12-18T12:00:00Z');
const NOW = AT + 10_000;
const WIDTH: Record<StrategyFrame, number> = { '5m': 300_000, '15m': 900_000, '1h': 3_600_000 };
const TRACK: Record<StrategyFrame, StrategyTrack> = { '5m': 'SCALP', '15m': 'INTRADAY', '1h': 'SWING' };
const source = { source: 'BYBIT_LINEAR_KLINES' as const, provider: 'BYBIT', identity: 'fixture:bybit:linear',
  url: null, priceBasis: 'LAST_TRADE' };

function pattern(family: StrategyFamily, frame: StrategyFrame = '5m', mirror = false): ScannerObservation {
  const rows: Bar[] = Array.from({ length: 60 }, (_, i) => ({ at: AT - (59 - i) * WIDTH[frame],
    open: 100, high: 101, low: 99, close: 100, volume: 100 }));
  const put = (i: number, open: number, high: number, low: number, close: number) => Object.assign(rows[i], { open, high, low, close });
  if (family === 'BREAKOUT_RETEST') {
    put(56, 100.7, 101.6, 100.6, 101.4);
    put(57, 101.4, 101.7, 101.1, 101.6);
    put(58, 101.6, 101.7, 101.2, 101.5);
    put(59, 101.1, 101.6, 100.95, 101.4);
  } else if (family === 'FAILED_BREAKOUT') {
    rows.forEach(b => Object.assign(b, { open: 100.8, high: 104, low: 98, close: 101 }));
    put(59, 98.1, 99.3, 97.5, 99);
  } else {
    for (let i = 0; i < 56; i++) {
      const close = 100 + 0.5 * i;
      put(i, close - 0.2, close + 0.3, close - 0.4, close);
    }
    put(56, 127.5, 128, 125, 126.5);
    put(57, 126.5, 127, 125.5, 126.2);
    put(58, 126.2, 126.5, 125.8, 126.1);
    put(59, 126.1, 127.2, 126, 127);
  }
  if (mirror) rows.forEach(b => {
    const { open, high, low, close } = b;
    Object.assign(b, { open: 300 - open, high: 300 - low, low: 300 - high, close: 300 - close });
  });
  const o = scannerObservation('BTCUSDT', 'vip_crypto', frame, rows, source, [], NOW);
  assert.ok(o);
  return o;
}

function candidate(family: StrategyFamily = 'BREAKOUT_RETEST', frame: StrategyFrame = '5m', mirror = false): StrategyCandidate {
  const found = discoverStrategyCandidates(pattern(family, frame, mirror), { now: NOW, tracks: [TRACK[frame]] });
  const c = found.candidates.find(c => c.strategyId === family);
  assert.ok(c, JSON.stringify(found.diagnostics));
  return c;
}

function quote(c: StrategyCandidate, entry = c.referenceEntry): StrategyQuote {
  const spread = 0.01;
  return { sourceSymbol: c.sourceSymbol, provider: c.source.provider, identity: c.source.identity, priceBasis: c.source.priceBasis,
    observedAt: NOW - 1000, bid: c.side === 'buy' ? entry - spread : entry, ask: c.side === 'buy' ? entry : entry + spread, tickSize: 0.001 };
}

function policy(overrides: Partial<StrategyAdmissionPolicy> = {}): StrategyAdmissionPolicy {
  return { roundTripFeeBps: 11, slippageBps: 5, fundingBps: 0, spreadReserveFraction: 1,
    costEvidenceId: 'fixture:explicit-reserve:v1', minimumNetRewardR: 1, maximumSpreadBps: 10,
    maximumAdverseAtr: 0.5, quoteMaxAgeMs: 15_000, ...overrides };
}

for (const family of ['TREND_PULLBACK', 'BREAKOUT_RETEST', 'FAILED_BREAKOUT'] as const) {
  test(`${family} uses completed structure and mirrors its buy/sell conditions`, () => {
    const buy = candidate(family), sell = candidate(family, '5m', true);
    assert.equal(buy.side, 'buy'); assert.equal(sell.side, 'sell');
    assert.equal(buy.confirmedAt, AT); assert.equal(buy.tp1, buy.tp2);
    assert.equal(buy.management.kind, 'FULL_TARGET');
    assert.ok(buy.stop < buy.referenceEntry && buy.referenceEntry < buy.tp1);
    assert.ok(sell.stop > sell.referenceEntry && sell.referenceEntry > sell.tp1);
    assert.ok(Math.abs(sell.stop - (300 - buy.stop)) < 1e-10);
    assert.ok(Math.abs(sell.tp1 - (300 - buy.tp1)) < 1e-10);
    assert.equal(buy.evidence.levelsChangedForEligibility, false);
    validateStrategyCandidate(buy); validateStrategyCandidate(sell);
  });
}

test('all three tracks keep their own frame and bounded holding contract; Swing is explicit', () => {
  const scalp = candidate(), intraday = candidate('BREAKOUT_RETEST', '15m');
  assert.equal(scalp.maxHoldBars, 12); assert.equal(intraday.maxHoldBars, 16);
  const swingObservation = pattern('BREAKOUT_RETEST', '1h');
  assert.equal(discoverStrategyCandidates(swingObservation, { now: NOW, tracks: ['SCALP', 'INTRADAY'] }).candidates.length, 0);
  for (const swingHoldBars of [48, 72] as const) {
    const result = discoverStrategyCandidates(swingObservation, { now: NOW, tracks: ['SWING'], swingHoldBars });
    const c = result.candidates.find(c => c.strategyId === 'BREAKOUT_RETEST')!;
    assert.equal(c.maxHoldBars, swingHoldBars); assert.equal(c.timeframe, '1h');
    validateStrategyCandidate(c);
  }
});

test('flat, missing, stale, and forming evidence cannot produce a setup', () => {
  const flat = pattern('BREAKOUT_RETEST');
  flat.bars.forEach(b => Object.assign(b, { open: 100, high: 100, low: 100, close: 100 }));
  assert.equal(discoverStrategyCandidates(flat, { now: NOW, tracks: ['SCALP'] }).diagnostics[0].reason, 'STRATEGY_OBSERVED_RANGE_REQUIRED');
  const forming = pattern('BREAKOUT_RETEST');
  forming.bars.push({ at: AT + WIDTH['5m'], open: 102, high: 110, low: 101, close: 109, volume: 500 });
  assert.equal(discoverStrategyCandidates(forming, { now: NOW, tracks: ['SCALP'] }).candidates.length, 0);
  const gap = pattern('BREAKOUT_RETEST'); gap.bars[8].at -= WIDTH['5m'];
  assert.equal(discoverStrategyCandidates(gap, { now: NOW, tracks: ['SCALP'] }).diagnostics[0].reason, 'STRATEGY_CLOSED_HISTORY_INVALID');
  assert.equal(discoverStrategyCandidates(pattern('BREAKOUT_RETEST'), { now: AT + WIDTH['5m'], tracks: ['SCALP'] }).candidates.length, 0);
});

test('the source-candle key, full fingerprint, and deadline are stable across repeated scans', async () => {
  const o = pattern('BREAKOUT_RETEST', '15m');
  const a = discoverStrategyCandidates(o, { now: NOW, tracks: ['INTRADAY'] }).candidates;
  const b = discoverStrategyCandidates(o, { now: AT + 240_000, tracks: ['INTRADAY'] }).candidates;
  assert.deepEqual(a, b);
  assert.equal(await strategyCandidateHash(a[0]), await strategyCandidateHash(b[0]));
  assert.equal(a[0].entryExpiresAt, AT + 300_000);
  const stale = discoverStrategyCandidates(o, { now: AT + 300_000, tracks: ['INTRADAY'] });
  assert.equal(stale.diagnostics[0].reason, 'STRATEGY_ENTRY_EXPIRED');
  assert.notEqual(await strategyCandidateHash(a[0]), await strategyCandidateHash({ ...a[0], stop: a[0].stop - 0.1 }));
});

test('a returned structure with no remaining target room is held instead of stretching its target', () => {
  const o = pattern('TREND_PULLBACK');
  const last = o.bars.at(-1)!; last.close = 129; last.high = 130;
  const r = discoverStrategyCandidates(o, { now: NOW, tracks: ['SCALP'] });
  assert.ok(r.diagnostics.some(d => d.strategyId === 'TREND_PULLBACK' && d.reason === 'STRATEGY_ORIGINAL_LEVELS_NO_ROOM'));
  assert.equal(r.candidates.some(c => c.strategyId === 'TREND_PULLBACK'), false);
});

test('an intervening return inside the range invalidates the old breakout retest', () => {
  const o = pattern('BREAKOUT_RETEST');
  Object.assign(o.bars.at(-2)!, { open: 101.5, high: 101.7, low: 100.7, close: 100.8 });
  const r = discoverStrategyCandidates(o, { now: NOW, tracks: ['SCALP'] });
  assert.equal(r.candidates.some(c => c.strategyId === 'BREAKOUT_RETEST'), false);
});

test('entry limits come from payoff and observed volatility rather than a fixed tiny chase fraction', () => {
  const c = candidate(), originalRisk = c.referenceEntry - c.stop;
  const entry = c.referenceEntry + 0.2 * originalRisk;
  const admitted = admitStrategyCandidate(c, quote(c, entry), policy(), NOW);
  assert.equal(admitted.eligible, true, JSON.stringify(admitted));
  assert.ok(admitted.netRewardR! >= 1);
  assert.ok(admitted.entryLow! <= entry && entry <= admitted.entryHigh!);
  assert.equal(admitted.evidence?.observationId, c.observationId);
  assert.equal(admitted.evidence?.levelsChangedForEligibility, false);
});

test('buy and sell economic boundaries reject adverse prices without moving structural levels', () => {
  for (const mirror of [false, true]) {
    const c = candidate('BREAKOUT_RETEST', '5m', mirror), before = JSON.stringify(c);
    const p = policy({ maximumAdverseAtr: 4 });
    const base = admitStrategyCandidate(c, quote(c), p, NOW);
    assert.equal(base.eligible, true, JSON.stringify(base));
    const boundary = c.side === 'buy' ? base.entryHigh! : base.entryLow!;
    const outside = boundary + (c.side === 'buy' ? 0.02 : -0.02);
    const held = admitStrategyCandidate(c, quote(c, outside), p, NOW);
    assert.equal(held.eligible, false);
    assert.ok(held.reasons.includes('STRATEGY_NET_REWARD_LIMIT'));
    assert.equal(JSON.stringify(c), before);
  }
});

test('expensive or unknown costs hold the entry and retain the original prices', () => {
  const c = candidate(), snapshot = JSON.stringify(c);
  const held = admitStrategyCandidate(c, quote(c), policy({ roundTripFeeBps: 300 }), NOW);
  assert.equal(held.eligible, false); assert.ok(held.reasons.includes('STRATEGY_NET_REWARD_LIMIT'));
  assert.equal(JSON.stringify(c), snapshot);
  assert.equal(admitStrategyCandidate(c, quote(c), policy({ costEvidenceId: '' }), NOW).reasons[0], 'STRATEGY_COST_POLICY_REQUIRED');
  assert.equal(admitStrategyCandidate(c, quote(c), { ...policy(), fundingBps: undefined } as any, NOW).reasons[0], 'STRATEGY_COST_POLICY_REQUIRED');
});

test('entry bounds use executable ticks around a fractional structure boundary', () => {
  for (const mirror of [false, true]) {
    const original = candidate('BREAKOUT_RETEST', '5m', mirror), direction = original.side === 'buy' ? 1 : -1;
    const c = { ...original, confirmationBoundary: original.referenceEntry - direction * 0.015 };
    const entry = c.referenceEntry - direction * 0.01;
    const admitted = admitStrategyCandidate(c, { ...quote(c, entry), tickSize: 0.01 }, policy(), NOW);
    assert.equal(admitted.eligible, true, JSON.stringify(admitted));
    const bound = c.side === 'buy' ? admitted.entryLow : admitted.entryHigh;
    assert.ok(Math.abs(bound! - entry) < 1e-10);
  }
});

test('BID-source long spread already paid in ASK entry is not implicitly charged a second time', () => {
  const bars = pattern('BREAKOUT_RETEST').bars.map(b => ({ ...b, open: b.open / 100,
    high: b.high / 100, low: b.low / 100, close: b.close / 100 }));
  const fx = scannerObservation('EURUSD', 'vip_forex_gold', '5m', bars,
    { source: 'SIGNAL_FOREX_READER', provider: 'OANDA', identity: 'fixture:fx:bid', priceBasis: 'BID', url: null }, [], NOW)!;
  const c = discoverStrategyCandidates(fx, { now: NOW, tracks: ['SCALP'] }).candidates.find(c => c.strategyId === 'BREAKOUT_RETEST')!;
  assert.ok(c); assert.equal(c.market, 'forex');
  const q: StrategyQuote = { sourceSymbol: 'EURUSD', provider: 'OANDA', identity: 'fixture:fx:bid', priceBasis: 'BID',
    observedAt: NOW - 1000, bid: c.referenceEntry, ask: c.referenceEntry + 0.0001, tickSize: 0.00001 };
  const single = admitStrategyCandidate(c, q, policy({ roundTripFeeBps: 0, slippageBps: 0, spreadReserveFraction: 0 }), NOW);
  const reserve = admitStrategyCandidate(c, q, policy({ roundTripFeeBps: 0, slippageBps: 0, spreadReserveFraction: 1 }), NOW);
  assert.equal(single.eligible, true, JSON.stringify(single));
  assert.equal(single.modeledCostPerUnit, 0);
  assert.equal(single.netRewardR, (c.tp1 - q.ask) / (q.ask - c.stop));
  assert.ok(Math.abs(reserve.modeledCostPerUnit! - (q.ask - q.bid)) < 1e-10);
  assert.ok(single.netRewardR! > reserve.netRewardR!);
  assert.equal(single.evidence?.policy.spreadReserveFraction, 0);
});

test('source mismatch, stale/future quotes, and expired entry windows never become eligible', () => {
  const c = candidate(), q = quote(c), p = policy();
  assert.equal(admitStrategyCandidate(c, { ...q, identity: 'another-market' }, p, NOW).reasons[0], 'STRATEGY_QUOTE_SOURCE_MISMATCH');
  assert.equal(admitStrategyCandidate(c, { ...q, observedAt: NOW + 1 }, p, NOW).reasons[0], 'STRATEGY_FRESH_QUOTE_REQUIRED');
  assert.equal(admitStrategyCandidate(c, { ...q, observedAt: AT - 1 }, p, NOW).reasons[0], 'STRATEGY_FRESH_QUOTE_REQUIRED');
  assert.equal(admitStrategyCandidate(c, { ...q, observedAt: AT }, p, AT + 16_000).reasons[0], 'STRATEGY_FRESH_QUOTE_REQUIRED');
  assert.equal(admitStrategyCandidate(c, { ...q, observedAt: AT + 300_000 }, p, AT + 300_000).reasons[0], 'STRATEGY_ENTRY_EXPIRED');
});

test('lost structure and malformed candidate identity cannot pass a superficially favorable cost test', () => {
  const c = candidate();
  const lost = admitStrategyCandidate(c, quote(c, c.confirmationBoundary - 0.01), policy(), NOW);
  assert.equal(lost.eligible, false); assert.ok(lost.reasons.includes('STRATEGY_CONFIRMATION_LOST'));
  const wrong = { ...c, id: c.id + ':altered' };
  assert.throws(() => validateStrategyCandidate(wrong), /STRATEGY_CANDIDATE_INVALID/);
  assert.equal(admitStrategyCandidate(wrong, quote(c), policy(), NOW).reasons[0], 'STRATEGY_CANDIDATE_INVALID');
});

test('the first return through the EMA can recover a trend only with the prior extreme intact',()=>{
 // Synthetic rising path, then two bars back through the slow mean.
 const o=pattern('TREND_PULLBACK','1h');
 const closes=[69,60,71,64,58,56,70,95,93,93,102,100,101,115,106,112,128,143,140,149,147,155,155,150,155,158,155,153,149,141,134,143];
 const build=()=>closes.map((close,i)=>{
  const open=closes[i-1]??72;
  return {at:AT-(31-i)*3600000,open,high:Math.max(open,close)+2,low:Math.min(open,close)-2,close,volume:100};
 });
 const rows=build();
 Object.assign(rows[24],{high:162});
 Object.assign(rows[30],{high:142,low:133});
 Object.assign(rows[31],{high:145,low:131});
 const detect=()=>discoverStrategyCandidates({...o,bars:rows},{now:NOW,tracks:['SWING']}).candidates.find(c=>c.evidence.trigger==='FIRST_MEAN_RECLAIM');
 assert.equal(detect()?.tp1,162);
 rows[31].close=141;
 assert.equal(detect(),undefined);
});

function swingImpulse(peak=106.1,mirror=false){
  // The 05:00–08:00 UTC closes form the last complete four-hour block.
  // The 09:00 trigger cannot supply either of that block's extremes.
  const at=AT-3*WIDTH['1h'];
  const rows=Array.from({length:32},(_,i)=>{
    const close=100+i*.15;
    return {at:at-(31-i)*WIDTH['1h'],open:close-.15,high:close+.3,low:close-.4,close,volume:50};
  });
  const put=(i:number,open:number,high:number,low:number,close:number)=>Object.assign(rows[i],{open,high,low,close});
  put(26,103.75,peak,103.2,104);
  put(27,104,105.1,103.8,104.7);
  put(28,104.7,113,104.6,106.5);
  put(29,106.5,107,104.2,106.1);
  put(30,105.8,106,105.1,105.6);
  put(31,105.6,106.3,104.7,106);
  if(mirror)for(const b of rows)Object.assign(b,{open:300-b.open,high:300-b.low,low:300-b.high,close:300-b.close});
  return scannerObservation('BTCUSDT','vip_crypto','1h',rows,source,[],at+100)!;
}

const swingPullbacks=(o:ScannerObservation)=>discoverStrategyCandidates(o,{now:o.closedAt+100,tracks:['SWING']})
  .candidates.filter(c=>c.strategyId==='TREND_PULLBACK');
test('a structurally impossible hourly target cannot mask a separate confirmed four-hour impulse',async()=>{
  for(const mirror of [false,true]){
    const o=swingImpulse(106.1,mirror);
    // The original target at 106.1 is only 0.3 above its best entry at
    // 105.8 while the structural low is 104.2, before any spread or fees.
    const found=swingPullbacks(o);
    assert.equal(found.length,1);
    const c=found[0];
    assert.equal(c.evidence.trigger,'FOUR_HOUR_PULLBACK');
    assert.equal(c.evidence.trendWindowEnd,o.closedAt-WIDTH['1h']);
    assert.equal(c.evidence.trendWindowStart,o.closedAt-8*WIDTH['1h']);
    assert.equal(c.side,mirror?'sell':'buy');
    assert.equal(c.tp1,mirror?187:113);
    assert.equal(c.confirmationBoundary,mirror?300-105.6:105.6);
    assert(mirror?c.stop>300-103.8:c.stop<103.8);
    assert.equal(c.maxHoldBars,48);
    assert.equal(c.entryExpiresAt,o.closedAt+300000);
    assert.equal(c.evidence.levelsChangedForEligibility,false);
    validateStrategyCandidate(c);
    assert.equal(await strategyCandidateHash(swingPullbacks(o)[0]),await strategyCandidateHash(c));
    const fresh={...quote(c),observedAt:o.closedAt+100};
    assert(admitStrategyCandidate(c,fresh,policy(),o.closedAt+200).eligible);
    assert(!admitStrategyCandidate(c,fresh,policy({roundTripFeeBps:400}),o.closedAt+200).eligible);
    assert(!admitStrategyCandidate(c,fresh,policy(),c.entryExpiresAt).eligible);
    assert.equal(swingPullbacks(swingImpulse(106,mirror))[0]?.evidence.trigger,'FOUR_HOUR_PULLBACK');
    const viable=swingPullbacks(swingImpulse(109,mirror))[0];
    assert.equal(viable.evidence.trigger,undefined);
    assert.equal(viable.tp1,mirror?191:109);
  }
});

test('swing pullback requires an intact impulse, clean closed history and native crypto scope',()=>{
  const o=swingImpulse();
  const none=(x:ScannerObservation)=>assert(!swingPullbacks(x).some(c=>c.evidence.trigger==='FOUR_HOUR_PULLBACK'));
  none({...o,channel:'vip_forex_gold'});
  none({...o,source:'BINANCE_USDM_KLINES'});
  none({...o,provider:'BINANCE'});
  for(const [i,change] of [[31,{high:113}],[31,{low:103.7}],[30,{close:106.2,high:106.3}],
      [31,{high:107}],[27,{low:103}],[27,{at:o.bars[27].at+10}]] as const){
    const data=structuredClone(o);
    Object.assign(data.bars[i],change);
    none(data);
  }
  // If the prior swing target was already revisited two hours before
  // this trigger, a new candle cannot reuse it as an untouched objective.
  const later=structuredClone(o);
  later.bars.splice(0,2);
  later.bars[29].high=113;
  later.bars.push({...later.bars[28],at:o.closedAt+WIDTH['1h']},{...o.bars[31],at:o.closedAt+2*WIDTH['1h']});
  none({...later,closedAt:o.closedAt+2*WIDTH['1h']});
});
