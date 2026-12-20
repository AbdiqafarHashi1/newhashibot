import { intradayExit } from '../../supabase/functions/_shared/strategy-intraday-exit.ts';
import { costHeadroomBps } from '../../supabase/functions/_shared/strategy-blocks.ts';
import { readFileSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { scannerObservation } from '../../supabase/functions/_shared/scanner-observation.ts';
import { discoverStrategyCandidates as before, admitStrategyCandidate } from '../../supabase/functions/_shared/strategy-gpt-candidates.ts';
import { alignStrategyStop, spaceCryptoSetup } from '../../supabase/functions/_shared/strategy-spacing.ts';
import { cryptoSignalConfirmation } from '../../supabase/functions/_shared/crypto-signal-confirmation.ts';
const hist = [], source = { source: 'BYBIT_LINEAR_KLINES', provider: 'BYBIT', identity: 'scenario', url: null, priceBasis: 'LAST_TRADE' };
const [archive, mode, december] = process.argv.slice(2);
if (!archive || !['base', 'stress'].includes(mode))
    throw Error('Use ARCHIVE base|stress [PRIVATE_DECEMBER_DIRECTORY]');
const ticks = { AVAXUSDT: .001, DOTUSDT: .0001, SOLUSDT: .01, LINKUSDT: .001, ADAUSDT: .0001, BTCUSDT: .1, XRPUSDT: .0001, DOGEUSDT: .00001, BNBUSDT: .01, ETHUSDT: .01 };
const universe = /^(BTC|ETH|ADA|AVAX|BNB|LINK|XRP|SOL|DOGE|DOT)USDT$/;
const series = [];
if (december)
    for (const file of readdirSync(december).filter(x => /^bbox369-\d+\.json$/.test(x))) {
        for (const { s, f, bars } of JSON.parse(readFileSync(december + '/' + file))) {
            if (f !== '15m' || !s.match(universe))
                continue;
            series.push({ s, f, bars: bars.map(([at, open, high, low, close]) => ({ at, open, high, low, close, volume: 0 })), group: 'Dec' });
        }
    }
function readBars(path) {
    return JSON.parse(gunzipSync(readFileSync(path))).map(r => ({ at: r[0] + 900000, open: +r[1], high: +r[2], low: +r[3], close: +r[4], volume: +r[5] }));
}
for (const file of readdirSync(archive).sort()) {
    const [, s, f] = file.split('-');
    if (f === '15m' && s.match(universe))
        series.push({ s, f, bars: readBars(archive + '/' + file), group: 'Nov' });
}
for (const s of ['BTCUSDT', 'ETHUSDT', 'SOLUSDT']) {
    const bars = readBars('docs/research/mission1-qualification-b-20261202/data/klines-' + s + '-15m-1746057600000-1754006400000.json.gz');
    series.push({ s, f: '15m', bars, group: 'May' });
}
// No quote, outcomes or subsequent candles are available to these six alternatives.
function rules(b, atr) {
    const l = b.at(-1), p = b.at(-2), ref = l.close;
    const d = Math.sign(ref - l.open), side = d > 0 ? 'buy' : 'sell';
    const hi = r => Math.max(...r.map(x => d > 0 ? x.high : -x.low)), lo = r => Math.min(...r.map(x => d > 0 ? x.low : -x.high)), result = [];
    const propose = (label, family, level, anchor, goal) => {
        if (d * ref <= level || d * ref >= goal || d * ref <= anchor)
            return;
        let stop = d * anchor - d * atr * .1, tp = d * goal;
        result.push({ label, family, side, stop, target: tp, boundary: d * level });
    };
    if (!d || d * (ref - (l.high + l.low) / 2) <= 0)
        return result;
    const close = i => d * b.at(-1 - i).close, open = i => d * b.at(-1 - i).open;
    const pri = b.slice(-22, -2), hour = close(0) - close(4);
    const old = hi(pri), floor = lo(pri), prev = hi([p]), bottom = lo([p]), last = lo([l]), top = hi([l]);
    const mean = n => b.slice(-n - 1, -1).reduce((s, x) => s + d * x.close, 0) / n;
    if (bottom < floor && close(1) > floor && close(1) > open(1) && close(0) > prev && last > bottom)
        propose('follow', 'FAILED_BREAKOUT', prev, bottom, old);
    if (hour <= 0)
        return result;
    if (prev > old && close(1) < old && close(1) < open(1) && close(0) > prev && last >= bottom - .1 * atr)
        propose('trap', 'BREAKOUT_RETEST', prev, Math.min(last, bottom), old + old - floor);
    if (close(0) > old && close(1) <= old && last <= old && close(0) - old < .5 * atr && mean(8) > mean(20) && close(0) > prev && close(1) - close(5) > .5 * atr)
        propose('press', 'BREAKOUT_RETEST', old, Math.min(last, bottom), old + old - floor);
    if (mean(8) > mean(20) && close(0) > prev && close(1) < open(1) && close(1) > mean(20) && last > lo(b.slice(-12, -2)) && close(1) > close(4))
        propose('flag', 'TREND_PULLBACK', prev, Math.min(last, bottom), hi(b.slice(-25, -2)));
    if (close(0) > prev && close(1) < close(2) && close(1) > close(4) && close(2) > hi(b.slice(-23, -3)) && bottom >= hi(b.slice(-23, -3)) - .3 * atr && last >= bottom - .1 * atr)
        propose('relaunch', 'BREAKOUT_RETEST', prev, Math.min(last, bottom), 2 * hi(b.slice(-23, -3)) - lo(b.slice(-23, -3)));
    if (mean(8) > mean(20) && close(0) > prev && close(0) > old && close(1) <= old && last <= old && close(0) - old <= .75 * atr && close(1) >= old - .75 * atr && close(2) > old - 1.2 * atr && lo(b.slice(-4, -1)) > lo(b.slice(-9, -4)))
        propose('stair', 'BREAKOUT_RETEST', old, Math.min(last, bottom), old + old - floor);
    return result;
}
// Run the unchanged detector first. An alternative must add a missing family.
const track = 'INTRADAY', w = 900000;
for (const { s, bars, group, f } of series) {
    if (f !== '15m')
        continue;
    for (let i = 59; i + 16 < bars.length; i++) {
        const b = bars.slice(i - 59, i + 1), last = b.at(-1), now = last.at + 100;
        if (group === 'Nov' && last.at < Date.parse('2026-11-01T00:00Z') || bars[i + 16].at - last.at !== 16 * w)
            continue;
        const o = scannerObservation(s, 'vip_crypto', '15m', b, source, [], now);
        if (!o)
            continue;
        const base = before(o, { now, tracks: [track] }).candidates;
        const atr = b.slice(-14).reduce((v, z, j) => v + Math.max(z.high, b[j + 45].close) - Math.min(z.low, b[j + 45].close), 0) / 14;
        const mk = r => ({ id: ['strategy-gpt', '1.0.0', r.family, o.id, r.side, track].join(':'), version: '1.0.0', label: r.label, strategyId: r.family, setupFamily: r.family, market: 'crypto', side: r.side, referenceEntry: last.close, stop: r.stop, tp1: r.target, tp2: r.target, confirmationBoundary: r.boundary, observationId: o.id, source, symbol: s, sourceSymbol: s, timeframe: '15m', track, confirmedAt: last.at, atr, maxHoldBars: 16, entryExpiresAt: last.at + 300000, management: { kind: 'FULL_TARGET', tp1Fraction: 1, breakEvenAfterTp1: false }, thesis: 'test', invalidationReason: 'test', evidence: { sourceClose: last.at, levelsChangedForEligibility: false } });
        const next = bars[i + 1], tickSize = ticks[s], spread = Math.max(next.open * .0002, tickSize);
        const q = { sourceSymbol: s, provider: source.provider, identity: source.identity, priceBasis: source.priceBasis, observedAt: now, bid: next.open - spread / 2, ask: next.open + spread / 2, tickSize };
        const p = { roundTripFeeBps: 11, slippageBps: mode === 'stress' ? 14 : 5, fundingBps: 1, spreadReserveFraction: 1, costEvidenceId: 'scenario', minimumNetRewardR: 1, maximumSpreadBps: 10, maximumAdverseAtr: .5, quoteMaxAgeMs: 15000 };
        const proposals = rules(b, atr).filter(r => !base.some(x => x.strategyId === r.family)).map(mk);
        for (const raw of [...base, ...proposals]) {
            const d = raw.side === 'buy' ? 1 : -1;
            const normal = spaceCryptoSetup(raw, b);
            for (const floor of (raw.label || raw.strategyId !== 'FAILED_BREAKOUT' ? [0] : [0, 1.5, 2])) {
                const c = alignStrategyStop({ ...normal, stop: d * Math.min(d * normal.stop, d * last.close - floor * atr) }, tickSize);
                const a = admitStrategyCandidate(c, q, p, now);
                if (a.reasons[0] === 'STRATEGY_CANDIDATE_INVALID')
                    throw Error('bad candidate ' + raw.label);
                if (!a.eligible || cryptoSignalConfirmation(c, b, a).length)
                    continue;
                const plan = intradayExit(c, a), partial = plan.management.kind === 'TP1_THEN_RUNNER';
                let qty = 1, partialGain = 0, entry = a.entryPrice, cost = a.modeledCostPerUnit;
                for (let j = i + 1; j <= i + 16; j++) {
                    const z = bars[j], neg = d > 0 ? z.low : -z.high, pos = d > 0 ? z.high : -z.low, stop = qty === 1 ? c.stop : entry;
                    let fill = null;
                    if (neg <= d * stop)
                        fill = d * Math.min(d * stop, d * z.open);
                    else if (qty === 1 && partial && pos >= d * plan.tp1) {
                        partialGain = .5 * d * (plan.tp1 - entry);
                        qty = .5;
                        if (neg <= d * entry)
                            fill = entry;
                    }
                    if (fill === null && pos >= d * c.tp2)
                        fill = c.tp2;
                    if (fill === null && j === i + 16)
                        fill = z.close;
                    if (fill !== null) {
                        const net = (qty * d * (fill - entry) + partialGain - cost) / (d * (entry - c.stop) + cost);
                        const sweep = raw.strategyId === 'FAILED_BREAKOUT' && !raw.label ? d * ((d > 0 ? raw.evidence.rangeLow : raw.evidence.rangeHigh) - raw.evidence.sweepPrice) / atr : null;
                        let run = 0;
                        for (let t = b.length - (raw.evidence.sweepAt ? 3 : 2); t > 0 && d * (b[t].close - b[t - 1].close) < 0; t--)
                            run++;
                        hist.push({ group, s, t: last.at, head: costHeadroomBps(c), label: raw.label ?? raw.strategyId, delayed: !!raw.evidence.sweepAt, net, end: z.at, floor, sweep, run, through: d * (last.close - (d > 0 ? b.at(-2).high : b.at(-2).low)) > 0 });
                        break;
                    }
                }
            }
        }
    }
}
function report(name, rows) {
    const result = {};
    for (const group of new Set(series.map(r => r.group))) {
        const busy = new Map(), events = [];
        for (const r of rows.filter(x => x.group === group).sort((a, b) => a.t - b.t || b.head - a.head)) {
            if (busy.get(r.s) > r.t)
                continue;
            busy.set(r.s, r.end);
            events.push(r.net);
        }
        result[group] = { n: events.length, positive: events.filter(x => x > 0).length, meanR: events.length ? Number((events.reduce((a, b) => a + b, 0) / events.length).toFixed(3)) : null };
    }
    console.log(JSON.stringify({ mode, name, ...result }));
}
for (const name of new Set(hist.map(r => r.label)))
    report(name, hist.filter(r => r.label === name && !r.floor));
for (const f of [1.5, 2])
    report('reversal minimum ' + f, hist.filter(r => r.floor === f));
const main = hist.filter(r => !r.floor && ['TREND_PULLBACK', 'FAILED_BREAKOUT', 'BREAKOUT_RETEST'].includes(r.label));
report('all', main);
for (const both of [true, false]) {
    const held = r => r.label === 'FAILED_BREAKOUT' && !r.delayed && !r.through && (both ? (r.sweep < .2 && r.run >= 4) : (r.sweep < .2 || r.run >= 4));
    report(both ? 'both signals for review' : 'either signal for review', main.filter(held));
    report(both ? 'both held' : 'either held', main.filter(r => !held(r)));
}
