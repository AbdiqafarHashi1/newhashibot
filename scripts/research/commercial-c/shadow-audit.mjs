/** Reconcile sanitized private evidence locally. This module has no transport or database client. */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { runForexVipSubscriber } from '../../../supabase/functions/_shared/vip-forex-subscriber.ts';

const scenarios=[['0',0,'base'],['5',5,'base'],['15',15,'base'],['5_stress',5,'stress'],['15_stress',15,'stress']];
const day=ms=>new Date(ms+3*3600000).toISOString().slice(0,10);
const clock=Number.isSafeInteger;
const fail=message=>{throw new Error(message)};
function timestamp(date){
  if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date))fail('INVALID_NAIROBI_DATE');
  const ms=Date.parse(date+'T00:00:00+03:00');
  if(!Number.isFinite(ms)||day(ms)!==date)fail('INVALID_NAIROBI_DATE');
  return ms;
}
function percentile(values,p){
  if(!values.length)return null;
  const sorted=values.toSorted((a,b)=>a-b);
  return sorted[Math.ceil(p*sorted.length)-1];
}
export function shadowPayoff(trades) {
  const closed = trades.filter(t => Number.isFinite(t.net_r)).toSorted((a, b) =>
    a.exit_ms - b.exit_ms || a.signal_id.localeCompare(b.signal_id, 'en'));
  const winners = closed.filter(t => t.net_r > 0);
  const losers = closed.filter(t => t.net_r < 0);
  const profit = winners.reduce((total, t) => total + t.net_r, 0);
  const loss = losers.reduce((total, t) => total - t.net_r, 0);
  const meanWin = winners.length ? profit / winners.length : null;
  const meanLoss = losers.length ? -loss / losers.length : null;
  let run = 0, longest = 0, equity = 0, peak = 0, drawdown = 0;
  const settled = {};
  for (const t of closed) {
    run = t.net_r < 0 ? run + 1 : 0;
    longest = Math.max(longest, run);
    equity += t.net_r;
    peak = Math.max(peak, equity);
    drawdown = Math.max(drawdown, peak - equity);
    const month = day(t.exit_ms).slice(0, 7);
    settled[month] = (settled[month] ?? 0) + t.net_r;
  }
  return { entered: trades.filter(t => t.entry_ms !== null).length, completed: closed.length, wins: winners.length,
    net_r: profit - loss, gross_gain_r: profit, gross_loss_r: loss, win_rate: closed.length ? winners.length / closed.length : null,
    profit_factor: loss ? profit / loss : null, expectancy_r: closed.length ? (profit-loss) / closed.length : null,
    mean_win_r: meanWin, mean_loss_r: meanLoss, realized_payoff_ratio: meanWin !== null && meanLoss !== null ? -meanWin / meanLoss : null,
    longest_losing_run: closed.length ? longest : null, max_closed_drawdown_r: closed.length ? drawdown : null,
    settled_net_r_by_month: settled,
    states: Object.fromEntries([...new Set(trades.map(t => t.state))].sort().map(s => [s, trades.filter(t => t.state === s).length])) };
}

function declaredWindow(manifest){
  const start=timestamp(manifest.from_day),end=timestamp(manifest.to_day);
  if(end<=start||end-start>366*86400000||!clock(manifest.as_of_ms)||manifest.as_of_ms<end)fail('INVALID_SHADOW_INTERVAL');
  const policy=JSON.parse(readFileSync(new URL('../../../docs/research/mission1-20261202/qualification-b-protocol.json',import.meta.url),'utf8'));
  if(policy.holdouts.some(h=>start<Date.parse(h.end_exclusive)&&Date.parse(h.start)<=manifest.as_of_ms))fail('RESERVED_SHADOW_INTERVAL');
  return {start,end};
}

export function auditShadow(manifest,lines){
  const {kind,from_day,to_day,as_of_ms,rooms,feed_id,policy_revision}=manifest;
  if(!['offline_fixture','supplied_private_observer_export'].includes(kind)||!clock(as_of_ms)||
      !rooms?.vip_forex_gold||!rooms.free||rooms.free===rooms.vip_forex_gold||!feed_id||!policy_revision)
    fail('INVALID_SHADOW_MANIFEST');
  const {start,end}=declaredWindow(manifest);
  const days={};
  for(let ms=start;ms<end;ms+=86400000){
    if(![0,6].includes(new Date(ms+3*3600000).getUTCDay()))days[day(ms)]={coverage:'missing',plans:0,observer_receipts:0,modeled_actionable:0};
  }
  const plans=new Map(),coverage=new Set(),receipts=new Map(),messageOwners=new Map();
  for(const row of lines){
    if(row.type==='coverage'){
      if(!days[row.day]||coverage.has(row.day)||!['complete','partial','missing'].includes(row.status))fail('INVALID_SHADOW_COVERAGE');
      coverage.add(row.day);days[row.day].coverage=row.status;continue;
    }
    if(row.type==='plan'){
      const p=row.plan;
      if(typeof p?.id!=='string'||!p.id||plans.has(p.id)||p.source!=='mt5_hashibridge'||p.feed_id!==feed_id||
          !clock(p.confirmed_ms)||p.confirmed_ms<start||p.confirmed_ms>=end||!days[day(p.confirmed_ms)]||
          typeof row.free_sample!=='boolean'||row.policy_revision!==policy_revision)fail('INVALID_SHADOW_PLAN');
      plans.set(p.id,row);continue;
    }
    if(!['queued','accepted','observed'].includes(row.type)||!['vip_forex_gold','free'].includes(row.audience)||
        row.room!==rooms[row.audience]||typeof row.id!=='string'||!clock(row.at_ms)||row.at_ms>as_of_ms||row.at_ms<start)
      fail('INVALID_PRIVATE_DELIVERY_EVENT');
    const key=JSON.stringify([row.id,row.audience]);
    const chain=receipts.get(key)??{};
    const id=row.type==='queued'?null:row.message_id;
    if(row.type!=='queued'){
      if(!Number.isSafeInteger(id)||id<=0)fail('INVALID_PRIVATE_MESSAGE_ID');
      const external=JSON.stringify([row.room,id]);
      if(messageOwners.has(external)&&messageOwners.get(external)!==row.id)fail('MESSAGE_REUSED_ACROSS_PLANS');
      messageOwners.set(external,row.id);
    }
    const event={at:row.at_ms,id};
    if(chain[row.type]&&(chain[row.type].at!==event.at||chain[row.type].id!==event.id))fail('CONFLICTING_PRIVATE_RECEIPT');
    chain[row.type]=event;receipts.set(key,chain);
  }
  for(const [key,chain] of receipts){
    const [id,audience]=JSON.parse(key);
    const row=plans.get(id);
    if(!row||(audience==='free'&&!row.free_sample)||!chain.queued||chain.queued.at<row.plan.confirmed_ms||
        (chain.accepted&&chain.accepted.at<chain.queued.at)||
        (chain.observed&&(!chain.accepted||chain.observed.id!==chain.accepted.id||chain.observed.at<chain.accepted.at)))
      fail('PRIVATE_LINEAGE_MISMATCH');
  }
  const totals={},lags=[],results=Object.create(null);
  for(const role of ['vip_forex_gold','free'])totals[role]={expected:0,queued:0,accepted:0,observer_received:0};
  for(const [id,row] of plans){
    const {plan,feed}=row;
    const daily=days[day(plan.confirmed_ms)];
    daily.plans++;
    let received=null;
    for(const role of ['vip_forex_gold',...(row.free_sample?['free']:[])]){
      const c=receipts.get(JSON.stringify([id,role]))??{},n=totals[role];
      n.expected++;n.queued+=Number(!!c.queued);n.accepted+=Number(!!c.accepted);n.observer_received+=Number(!!c.observed);
      if(role==='vip_forex_gold'&&c.observed){
        received=c.observed.at;daily.observer_receipts++;lags.push(received-plan.confirmed_ms);
      }
    }
    if(!feed||feed.source!=='mt5_hashibridge'||feed.feed_id!==feed_id||feed.from_ms<start||
        !Array.isArray(feed.ticks)||feed.ticks.some(q=>q.at<start||q.at>as_of_ms))fail('PRIVATE_FEED_MISMATCH');
    const priced=Object.fromEntries(scenarios.map(([key,delay,costs])=>[key,runForexVipSubscriber(
      plan,{receipt_ms:received,delay_minutes:delay,costs},feed,as_of_ms)]));
    if(priced['0'].entry_ms!==null)daily.modeled_actionable++;
    results[id]={confirmed_ms:plan.confirmed_ms,received_ms:received,scenarios:priced};
  }
  const all=Object.values(results),n=Object.keys(days).length;
  const transport={channels:totals,latency_ms:{median:percentile(lags,.5),p95:percentile(lags,.95)},
    observer_receipts_per_weekday:n?lags.length/n:null};
  const summarize = records => Object.fromEntries(scenarios.map(([k]) => [k, shadowPayoff(records.map(r => r.scenarios[k]))]));
  const simulated = summarize(all);
  const months = [...new Set(Object.keys(days).map(d => d.slice(0, 7)))];
  const monthly = Object.fromEntries(months.map(m => [m, summarize(all.filter(r => day(r.confirmed_ms).startsWith(m)))]));
  const base = simulated['5'];
  return {evidence:kind,policy_revision,feed_id,from_day,to_day,as_of_ms,days,
    private_transport:kind==='supplied_private_observer_export'?transport:null,
    fixture_transport:kind==='offline_fixture'?transport:null,
    modeled_actionable_per_weekday:n?Object.values(days).reduce((v,d)=>v+d.modeled_actionable,0)/n:null,
    simulated_subscriber:simulated, simulated_by_confirmation_month:monthly,
    paper_qualification_inputs: {
      five_minute_entries_per_weekday: n ? base.entered / n : null,
      five_minute_completions_per_weekday: n ? base.completed / n : null,
      pf_at_least_1_5: base.completed ? base.gross_gain_r > 0 && base.gross_gain_r >= 1.5 * base.gross_loss_r : null,
      preferred_win_rate_reached: base.completed ? base.win_rate >= .65 : null,
      positive_stressed_expectancy: Object.fromEntries(['5_stress','15_stress'].map(k =>
        [k, simulated[k].completed ? simulated[k].expectancy_r > 0 : null])),
      monthly_base_profitability: Object.fromEntries(months.map(m => [m, monthly[m]['5'].completed ? monthly[m]['5'].net_r > 0 : null])),
    }, results};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [manifestFile,ledgerFile]=process.argv.slice(2);
  if(!manifestFile||!ledgerFile)fail('Usage: shadow-audit.mjs manifest.json ledger.ndjson');
  const manifest=JSON.parse(readFileSync(manifestFile,'utf8'));
  declaredWindow(manifest);
  const bytes=readFileSync(ledgerFile);
  if(createHash('sha256').update(bytes).digest('hex')!==manifest.ledger_sha256)fail('SHADOW_LEDGER_DIGEST_MISMATCH');
  const rows=bytes.toString('utf8').split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line));
  process.stdout.write(JSON.stringify(auditShadow(manifest,rows))+'\n');
}
