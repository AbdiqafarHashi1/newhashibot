import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { auditShadow, shadowPayoff } from './shadow-audit.mjs';

const base='docs/research/commercial-C-20261210/shadow-fixture';
const manifest=JSON.parse(readFileSync(base+'-manifest.json','utf8'));
const bytes=readFileSync(base+'.ndjson');
const rows=bytes.toString().trim().split('\n').map(line=>JSON.parse(line));
test('fixture isolates actual delivery from simulated fills and counts missing observer receipts',()=>{
  assert.equal(createHash('sha256').update(bytes).digest('hex'),manifest.ledger_sha256);
  const report=auditShadow(manifest,[...rows,rows.at(-1)].reverse());
  assert.equal(report.private_transport,null);
  assert.deepEqual(report.fixture_transport.channels.vip_forex_gold,{expected:2,queued:2,accepted:2,observer_received:1});
  assert.equal(report.fixture_transport.channels.free.observer_received,1);
  assert.equal(report.fixture_transport.latency_ms.median,2000);
  assert.equal(report.fixture_transport.observer_receipts_per_weekday,.5);
  assert.equal(report.modeled_actionable_per_weekday,.5);
  assert.equal(report.simulated_subscriber['5'].wins,1);
  assert.equal(report.simulated_subscriber['5'].states.NO_RECEIPT,1);
  assert.equal(report.days['2026-02-11'].coverage,'partial');
  assert.equal(report.paper_qualification_inputs.five_minute_entries_per_weekday,.5);
  assert.equal(report.simulated_by_confirmation_month['2026-02']['5'].states.NO_RECEIPT,1);
  assert.equal(report.results['fixture-gold-0'].scenarios['5'].entry_ms,rows[2].plan.confirmed_ms+6*60000+1);
});
test('counts settled loss runs and monthly payoff with a profitable 50 percent win rate',()=>{
  const t = Date.parse('2026-02-28T20:58:00Z');
  const trade = (i, net) => ({signal_id:String(i),entry_ms:t-1,exit_ms:t+i*60000,net_r:net,state:'TIME'});
  const r = shadowPayoff([trade(4,2),trade(2,-1),trade(3,-1),trade(1,2),{signal_id:'miss',entry_ms:null,exit_ms:null,net_r:null,state:'NO_RECEIPT'}]);
  assert.equal(r.win_rate,.5);
  assert.equal(r.profit_factor,2);
  assert.equal(r.realized_payoff_ratio,2);
  assert.equal(r.longest_losing_run,2);
  assert.equal(r.max_closed_drawdown_r,2);
  assert.deepEqual(r.settled_net_r_by_month,{'2026-02':2,'2026-03':0});
  assert.equal(shadowPayoff([]).longest_losing_run,null);
});
test('refuses mismatched private lineage, conflicting duplicate acks, missing parents and reserved windows',()=>{
  const ack=rows.find(r=>r.type==='accepted'),obs=rows.find(r=>r.type==='observed');
  for(const changed of [{...ack,at_ms:ack.at_ms+1},{...obs,message_id:999},{...obs,room:'paid-room'}]){
    assert.throws(()=>auditShadow(manifest,[...rows,changed]),/PRIVATE/);
  }
  assert.throws(()=>auditShadow(manifest,rows.filter(r=>r!==ack)),/LINEAGE/);
  assert.throws(()=>auditShadow({...manifest,from_day:'2026-12-10',to_day:'2026-12-11',as_of_ms:Date.parse('2026-12-11T00:00Z')},[]),/RESERVED/);
});
