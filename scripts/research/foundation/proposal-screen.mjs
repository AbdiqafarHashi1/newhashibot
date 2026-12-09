// Research-only adapter using HashiBot's existing subscriber lifecycle on the retained development tape.
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { gunzipSync } from 'node:zlib';
import { runVipPaperSubscriber } from '../../../supabase/functions/_shared/vip-paper-subscriber.ts';

const iso = value => new Date(value).toISOString();
const day = value => iso(value + 3 * 3600_000).slice(0, 10); // Nairobi, no DST
const read = path => JSON.parse(gunzipSync(readFileSync(path)));
const width = 900_000;
let tape;

function load(inputs, start, end) {
  const proposals = read(inputs.proposals).signals;
  const bars = {};
  for (const [symbol, path] of Object.entries(inputs.prices)) {
    const rows = read(path);
    if (rows.length !== (end - start) / width) throw Error('Wrong price coverage');
    bars[symbol] = rows.map((row, i) => {
      if (row[0] !== start + i * width || row[6] + 1 !== row[0] + width) throw Error('Noncontiguous input');
      return {open_time: iso(row[0]), open: +row[1], high: +row[2], low: +row[3], close: +row[4],
        close_time: iso(row[6] + 1)};
    });
  }
  if (proposals.some(s => !bars[s.symbol] || s.at < start || s.at >= end || (s.at - start) % width))
    throw Error('Proposal outside verified market tape');
  return {proposals, bars};
}

function measure({candidate, start, end, inputs}) {
  tape ??= load(inputs, start, end);
  const {strategy, target_r, fee_bps_per_side: fee} = candidate;
  if (strategy !== 'crypto.launch-trend-pullback-48-1.5-5' || !Number.isFinite(fee) || fee < 0 ||
      !(target_r === 'source' || (Number.isFinite(target_r) && target_r > 0)) ||
      Object.keys(candidate).sort().join(',') !== 'fee_bps_per_side,strategy,target_r') throw Error('Unknown proposal configuration');
  let gross = 0, gains = 0, losses = 0, wins = 0, flat = 0, negative = 0, open = 0, unfilled = 0, minutes = 0;
  const counts = {}, proposals = tape.proposals.filter(s => s.strategy_id === strategy);
  if (!proposals.length) throw Error('Missing frozen proposals');
  const days = {};
  for (let t = start; t < end; t += width) days[day(t)] = 0;
  for (const s of proposals) {
    days[day(s.at)]++;
    const expiry = s.at + s.maximum_hold_ms;
    const target = target_r === 'source' ? s.target : s.reference + s.side * Math.abs(s.reference - s.stop) * target_r;
    const plan = {signal_id: [strategy, s.symbol, s.at].join('/'), strategy_id: strategy, strategy_version: 'retained-b',
      market: 'crypto', provider: 'binance_usdm', symbol: s.symbol, timeframe: '15m', side: s.side === 1 ? 'buy' : 'sell',
      entry_low: s.reference, entry_high: s.reference, stop_loss: s.stop, tp1: target_r === 'source' ? s.tp1 : target,
      tp2: target, risk_reward: Math.abs((target - s.reference) / (s.reference - s.stop)), expires_at: iso(expiry)};
    const candles = tape.bars[s.symbol].slice((s.at - start) / width, (Math.min(expiry, end) - start) / width);
    const {trade} = runVipPaperSubscriber(plan, {mode: 'offline_paper', admitted_at: iso(s.at), fee_bps_per_side: fee},
      {provider: plan.provider, symbol: s.symbol, timeframe: plan.timeframe, candles}, iso(end));
    counts[trade.status] = (counts[trade.status] ?? 0) + 1;
    if (trade.effective_entry === null) { unfilled++; continue; }
    if (trade.status !== 'CLOSED') { open++; continue; }
    const r = trade.realized_r;
    if (!Number.isFinite(r)) throw Error('Closed trade has no realized outcome');
    gross += trade.gross_r;
    if (r > 0) { gains += r; wins++; } else if (r < 0) { losses -= r; negative++; } else { flat++; }
    const held = (Date.parse(trade.closed_at) - Date.parse(trade.opened_at)) / 60000;
    if (!Number.isFinite(held) || held < 0) throw Error('Invalid completed position times');
    minutes += held;
  }
  const completed = wins + negative + flat;
  return {proposals: proposals.length, completed, wins, losses: negative, breakeven: flat, open, unfilled, counts,
    gross_r: gross, net_r: gains - losses, expectancy_r: completed ? (gains - losses) / completed : null,
    win_rate: completed ? wins / completed : null, profit_factor: losses ? gains / losses : null,
    mean_hold_minutes: completed ? minutes / completed : null, proposals_by_nairobi_date: days,
    zero_proposal_dates: Object.values(days).filter(n => n === 0).length};
}

for await (const line of createInterface({input: process.stdin})) {
  console.log(JSON.stringify(measure(JSON.parse(line))));
}
