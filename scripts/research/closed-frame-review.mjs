// Development only. Fixed public November sample and explicit hypothetical
// Bybit-style cost and tick assumptions over Binance bars. No market requests,
// GPT, account selection or execution. See docs/releases/CLOSED-FRAME-REVIEW.md.
import { costHeadroomBps } from '../../supabase/functions/_shared/strategy-blocks.ts';
import { readFileSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { scannerObservation } from '../../supabase/functions/_shared/scanner-observation.ts';
import { discoverStrategyCandidates, admitStrategyCandidate } from '../../supabase/functions/_shared/strategy-gpt-candidates.ts';
import { alignStrategyStop, spaceCryptoSetup } from '../../supabase/functions/_shared/strategy-spacing.ts';
import { cryptoSignalConfirmation } from '../../supabase/functions/_shared/crypto-signal-confirmation.ts';
const hist = [], source = { source: 'BYBIT_LINEAR_KLINES', provider: 'BYBIT', identity: 'scenario', url: null, priceBasis: 'LAST_TRADE' };
const ticks = { AVAXUSDT: .001, DOTUSDT: .0001, SOLUSDT: .01, LINKUSDT: .001, ADAUSDT: .0001, BTCUSDT: .1, XRPUSDT: .0001, DOGEUSDT: .00001, BNBUSDT: .01, ETHUSDT: .01 };
const step = { '5m': 300000, '15m': 900000, '1h': 3600000 }, universe = /^(BTC|ETH|ADA|AVAX|BNB|LINK|XRP|SOL|DOGE|DOT)USDT$/;
const series = [];
for (const file of readdirSync(process.argv[2]).sort()) {
    const [, s, f] = file.split('-');
    if (!/^klines-[A-Z]+-(5m-1793404800000|15m-1793318400000|15m-1793491200000)-1795737600000\.json\.gz$/.test(file) || !s.match(universe))
        continue;
    const bars = JSON.parse(gunzipSync(readFileSync(process.argv[2] + '/' + file))).map(r => ({ at: r[0] + step[f], open: +r[1], high: +r[2], low: +r[3], close: +r[4], volume: +r[5] }));
    series.push({ s, f, bars, group: 'Nov' });
    if (f === '15m') {
        const h = [];
        for (let i = 3; i < bars.length; i++)
            if (bars[i].at % 3600000 === 0) {
                const b = bars.slice(i - 3, i + 1);
                if (b.some((c, k) => c.at !== b[0].at + k * step[f]))
                    continue;
                h.push({ at: b[3].at, open: b[0].open, high: Math.max(...b.map(c => c.high)), low: Math.min(...b.map(c => c.low)), close: b[3].close, volume: b.reduce((v, c) => v + c.volume, 0) });
            }
        series.push({ s, f: '1h', bars: h, group: 'Nov' });
    }
}
const counts = {};
for (const { group, s, f, bars } of series) {
    const first = 59;
    for (let i = first; i < bars.length; i++) {
        const range = bars.slice(i - first, i + 1), now = bars[i].at + 100, start = Date.parse('2026-11-01T00:00Z');
        if (now < start || now >= (Date.parse('2026-11-27T00:00Z')))
            continue;
        const o = scannerObservation(s, 'vip_crypto', f, range, source, [], now);
        if (!o)
            continue;
        const b = discoverStrategyCandidates(o, { now, tracks: ['SCALP', 'INTRADAY', 'SWING'] }).candidates;
        const countsRow = counts[group + f] ??= { windows: 0, candidates: 0 };
        countsRow.windows++;
        countsRow.candidates += b.length;
        for (const raw of b) {
            const tickSize = ticks[s];
            if (!tickSize)
                throw Error(s);
            const c = alignStrategyStop(spaceCryptoSetup(raw, o.bars), tickSize), d = c.side === 'buy' ? 1 : -1;
            const next = bars[i + 1];
            if (!next || next.at !== bars[i].at + step[f])
                continue;
            const spread = Math.max(next.open * .0002, tickSize);
            const q = { sourceSymbol: s, provider: source.provider, identity: source.identity, priceBasis: source.priceBasis, observedAt: now, bid: next.open - spread / 2, ask: next.open + spread / 2, tickSize };
            const p = { roundTripFeeBps: 11, slippageBps: 5, fundingBps: f === '1h' ? 6 : 1, spreadReserveFraction: 1, costEvidenceId: 'scenario', minimumNetRewardR: 1, maximumSpreadBps: 10, maximumAdverseAtr: .5, quoteMaxAgeMs: 15000 };
            const admission = admitStrategyCandidate(c, q, p, now), why = cryptoSignalConfirmation(c, o.bars, admission), pass = admission.eligible && !why.length;
            const entry = admission.entryPrice, cost = admission.modeledCostPerUnit, risk = d * (entry - c.stop);
            let score = null, end = null;
            if (pass && bars[i + c.maxHoldBars]?.at === bars[i].at + step[f] * c.maxHoldBars) {
                for (let j = 1; j <= c.maxHoldBars; j++) {
                    const row = bars[i + j];
                    const stopped = d === 1 ? row.low <= c.stop : row.high >= c.stop;
                    const reached = d === 1 ? row.high >= c.tp1 : row.low <= c.tp1;
                    const stopFill = d * (row.open - c.stop) < 0 ? row.open : c.stop;
                    const exit = stopped ? stopFill : reached ? c.tp1 : j === c.maxHoldBars ? row.close : null;
                    if (exit !== null) {
                        score = (d * (exit - entry) - cost) / (risk + cost);
                        end = row.at;
                        break;
                    }
                }
            }
            hist.push({ id: c.id, head: costHeadroomBps(c), s, f, at: c.confirmedAt, end, score });
        }
    }
}
if (counts.Nov15m?.windows !== 19668 || counts.Nov5m?.windows !== 7488 || counts.Nov1h?.windows !== 4656)
    throw Error('Restore the fixed November archive first');
console.log(counts);
for (const frame of ['5m', '15m', '1h']) {
    const mature = hist.filter(c => c.f === frame && c.score !== null);
    function select(order) {
        const free = new Map();
        const rows = mature.slice().sort((a, b) => a.at - b.at || (order ? b.head - a.head : 0) || a.id.localeCompare(b.id));
        return rows.filter(c => {
            if (free.get(c.s) > c.at)
                return false;
            free.set(c.s, c.end);
            return true;
        });
    }
    const baseline = select(false), next = select(true);
    console.log({ frame, mature: mature.length, nonoverlap: next.length, wins: next.filter(c => c.score > 0).length,
        meanR: next.reduce((v, c) => v + c.score, 0) / next.length, changed: next.filter(x => !baseline.includes(x)).length });
}
