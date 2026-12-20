// Historical development replay only. No provider or account access.
// See docs/releases/SETUP-DISCOVERY.md for file formats and caveats.
import { intradayExit } from "../../supabase/functions/_shared/strategy-intraday-exit.ts";
const extra = Number(process.argv[3]);
if (![0, 0.25, 0.5, 0.75, 1].includes(extra))
    throw Error("Expected folder and 0, .25, .5, .75 or 1 ATR");
function wider(raw, b) { const c = spaceCryptoSetup(raw, b); return { ...c, stop: c.stop + (c.side === "buy" ? -1 : 1) * extra * c.atr }; }
import { costHeadroomBps } from "../../supabase/functions/_shared/strategy-blocks.ts";
import { readFileSync, readdirSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { scannerObservation } from "../../supabase/functions/_shared/scanner-observation.ts";
import { discoverStrategyCandidates, admitStrategyCandidate } from "../../supabase/functions/_shared/strategy-gpt-candidates.ts";
import { alignStrategyStop, spaceCryptoSetup } from "../../supabase/functions/_shared/strategy-spacing.ts";
import { cryptoSignalConfirmation } from "../../supabase/functions/_shared/crypto-signal-confirmation.ts";
const hist = [], source = { source: "BYBIT_LINEAR_KLINES", provider: "BYBIT", identity: "scenario", url: null, priceBasis: "LAST_TRADE" };
const ticks = { AVAXUSDT: 0.001, DOTUSDT: 0.0001, SOLUSDT: 0.01, LINKUSDT: 0.001, ADAUSDT: 0.0001, BTCUSDT: 0.1, XRPUSDT: 0.0001, DOGEUSDT: 0.00001, BNBUSDT: 0.01, ETHUSDT: 0.01 };
const step = { "5m": 300000, "15m": 900000, "1h": 3600000 }, universe = /^(BTC|ETH|ADA|AVAX|BNB|LINK|XRP|SOL|DOGE|DOT)USDT$/;
function score(c, admission, bars, i, group, s, f) {
    const d = c.side === "buy" ? 1 : -1;
    const entry = admission.entryPrice, cost = admission.modeledCostPerUnit, risk = d * (entry - c.stop);
    const exit = intradayExit(c, admission);
    function path() {
        const first = exit.management.kind === "TP1_THEN_RUNNER" ? exit.tp1 : null;
        const target = c.tp2;
        let pnl = 0, qty = 1, how = "time";
        for (let j = 1; j <= c.maxHoldBars; j++) {
            const row = bars[i + j], stop = qty === 1 ? c.stop : entry;
            const stopHit = d === 1 ? row.low <= stop : row.high >= stop;
            const take = x => d === 1 ? row.high >= x : row.low <= x;
            let fill = null;
            if (stopHit) {
                fill = d * (row.open - stop) < 0 ? row.open : stop;
                how = qty === 1 ? "sl" : "be";
            }
            else {
                if (qty === 1 && first !== null && take(first)) {
                    pnl += 0.5 * d * (first - entry);
                    qty = 0.5;
                }
                if (take(target)) {
                    fill = target;
                    how = "tp";
                }
                else if (j === c.maxHoldBars)
                    fill = row.close;
            }
            if (fill !== null) {
                pnl += qty * d * (fill - entry);
                return { net: (pnl - cost) / (risk + cost), gross: pnl / (risk + cost), end: row.at, how };
            }
        }
    }
    hist.push({ group, s, f, id: c.id, head: costHeadroomBps(c), at: c.confirmedAt, ...path() });
}
if (process.argv[4] === "quotes") {
    const read = f => JSON.parse(readFileSync(process.argv[2] + "/" + f + ".json"));
    const rows = Array.from({ length: 10 }, (_, i) => read("d362-" + 85 * i)).flat();
    const seriesMap = new Map();
    for (let i = 0; i < 18; i += 2)
        for (const { s, f, bars: series } of read("bar362-" + i)) {
            seriesMap.set(s + f, new Map(series.map(([at, open, high, low, close]) => [at, { at, open, high, low, close, volume: 0 }])));
        }
    for (const [symbol, track, strategyId, side, confirmedAt, q, p, now, eligible, gpt, pub, atr, referenceEntry, stop, tp1, confirmationBoundary, rr, observationId, reason, ctx, maxHoldBars, tp2, management, key] of rows) {
        const timeframe = track === "SCALP" ? "5m" : track === "INTRADAY" ? "15m" : "1h", width = { "5m": 300000, "15m": 900000, "1h": 3600000 }[timeframe];
        if (!q || track === "SWING")
            continue;
        const series = seriesMap.get(symbol + timeframe), len = track === "SCALP" ? 13 : track === "INTRADAY" ? 16 : 24;
        const history = Array.from({ length: len }, (_, i) => series.get(confirmedAt - (len - i - 1) * width));
        if (history.some(h => !h) || history.at(-1).close !== referenceEntry)
            continue;
        const c = { market: "crypto", track, strategyId, side, confirmedAt, atr, referenceEntry, stop, tp1, tp2: tp1, confirmationBoundary, observationId, symbol, sourceSymbol: symbol, timeframe, source: { source: "BYBIT_LINEAR_KLINES", identity: q.identity, provider: q.provider, priceBasis: q.priceBasis }, version: "1.0.0", id: ["strategy-gpt", "1.0.0", strategyId, observationId, side, track].join(":"), evidence: { sourceClose: confirmedAt, levelsChangedForEligibility: false }, thesis: "frozen", setupFamily: strategyId, invalidationReason: "frozen", entryExpiresAt: confirmedAt + 300000, maxHoldBars, management: { kind: "FULL_TARGET", tp1Fraction: 1, breakEvenAfterTp1: false } };
        const re = alignStrategyStop(wider(c, history), q.tickSize), a = admitStrategyCandidate(re, q, p, now);
        if (!a.evidence)
            throw Error(a.reasons);
        const why = cryptoSignalConfirmation(re, history, a), local = a.eligible && !why.length;
        const d = side === "buy" ? 1 : -1, entry = a.entryPrice, cost = a.modeledCostPerUnit, risk = d * (entry - re.stop);
        if (!a.eligible || why.length || confirmedAt + c.maxHoldBars * width > Date.parse("2026-12-20T03:10Z"))
            continue;
        const f = timeframe, s = symbol, group = "Dec", i = -1;
        const bars = Array.from({ length: c.maxHoldBars }, (_, j) => series.get(confirmedAt + width * (j + 1)));
        if (bars.some(b => !b))
            continue;
        bars[0] = { ...bars[0], open: entry, low: bars[0].close, high: bars[0].close };
        score(re, a, bars, i, group, s, f);
    }
}
else {
    const series = [];
    for (const file of readdirSync(process.argv[2]).sort()) {
        const [, s, f] = file.split("-");
        if (!/^klines-[A-Z]+-(5m-1793404800000|15m-1793318400000|15m-1793491200000)-1795737600000\.json\.gz$/.test(file) || !s.match(universe))
            continue;
        const bars = JSON.parse(gunzipSync(readFileSync(process.argv[2] + "/" + file))).map(r => ({ at: r[0] + step[f], open: +r[1], high: +r[2], low: +r[3], close: +r[4], volume: +r[5] }));
        series.push({ s, f, bars, group: "Nov" });
        if (f === "15m") {
            const h = [];
            for (let i = 3; i < bars.length; i++)
                if (bars[i].at % 3600000 === 0) {
                    const b = bars.slice(i - 3, i + 1);
                    if (b.some((c, k) => c.at !== b[0].at + k * step[f]))
                        continue;
                    h.push({ at: b[3].at, open: b[0].open, high: Math.max(...b.map(c => c.high)), low: Math.min(...b.map(c => c.low)), close: b[3].close, volume: b.reduce((v, c) => v + c.volume, 0) });
                }
            series.push({ s, f: "1h", bars: h, group: "Nov" });
        }
    }
    const counts = {};
    for (const { group, s, f, bars } of series) {
        const first = 59;
        for (let i = first; i < bars.length; i++) {
            const range = bars.slice(i - first, i + 1), now = bars[i].at + 100, start = Date.parse("2026-11-01T00:00Z");
            if (now < start || now >= (Date.parse("2026-11-27T00:00Z")))
                continue;
            const o = scannerObservation(s, "vip_crypto", f, range, source, [], now);
            if (!o)
                continue;
            const b = discoverStrategyCandidates(o, { now, tracks: ["SCALP", "INTRADAY", "SWING"] }).candidates;
            const countsRow = counts[group + f] ??= { windows: 0, candidates: 0 };
            countsRow.windows++;
            countsRow.candidates += b.length;
            for (const raw of b) {
                if (f === "1h")
                    continue;
                const tickSize = ticks[s];
                if (!tickSize)
                    throw Error(s);
                const c = alignStrategyStop(wider(raw, o.bars), tickSize), d = c.side === "buy" ? 1 : -1;
                const next = bars[i + 1];
                if (!next || next.at !== bars[i].at + step[f])
                    continue;
                const spread = Math.max(next.open * 0.0002, tickSize);
                const q = { sourceSymbol: s, provider: source.provider, identity: source.identity, priceBasis: source.priceBasis, observedAt: now, bid: next.open - spread / 2, ask: next.open + spread / 2, tickSize };
                const p = { roundTripFeeBps: 11, slippageBps: 5, fundingBps: f === "1h" ? 6 : 1, spreadReserveFraction: 1, costEvidenceId: "scenario", minimumNetRewardR: 1, maximumSpreadBps: 10, maximumAdverseAtr: 0.5, quoteMaxAgeMs: 15000 };
                const admission = admitStrategyCandidate(c, q, p, now), why = cryptoSignalConfirmation(c, o.bars, admission), pass = admission.eligible && !why.length;
                if (pass && bars[i + c.maxHoldBars]?.at === bars[i].at + step[f] * c.maxHoldBars)
                    score(c, admission, bars, i, group, s, f);
            }
        }
    }
}
for (const f of ["5m", "15m"]) {
    const free = {};
    const sample = hist.filter(x => x.f === f).sort((a, b) => a.at - b.at || b.head - a.head || a.id.localeCompare(b.id)).filter(x => (!free[x.s] || free[x.s] <= x.at) && (free[x.s] = x.end));
    console.log({ extra, f, n: sample.length, positive: sample.filter(x => x.net > 0).length, meanR: sample.length ? +(sample.reduce((a, x) => a + x.net, 0) / sample.length).toFixed(3) : null });
}
