import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {CELL47_ENGINES, CELL47_SYMBOLS, type Cell47Symbol} from '../../../supabase/functions/_shared/cell47-profile.ts';
import type {Cell47Bar} from '../../../supabase/functions/_shared/cell47-signals.ts';
import {confirmedShock, previewShock, SHOCK_ID} from '../../execution/crypto-prop-shock-preview.ts';

type Fixture = {symbol:Cell47Symbol;at:number;reference:number;bars:Record<Cell47Symbol,Cell47Bar[]>;
  checks:{at:number;expected:{symbol:Cell47Symbol;side:number;width:number}[]}[]};
const path = new URL('../../../docs/research/commercial-A-20261209/preview-fixture.json.gz',import.meta.url);
const cases:Fixture[] = JSON.parse(gunzipSync(readFileSync(path)).toString()).cases;
const prefix = (f:Fixture,t:number) => Object.fromEntries(CELL47_SYMBOLS.map(s=>[s,f.bars[s].filter(b=>b.t<t)])) as Fixture['bars'];

function input(f=cases[0]):Parameters<typeof previewShock>[0] {
  return {enabled:true,accountId:'demo-a',stage:'PHASE_1',symbol:f.symbol,boundary:f.at,
    market:prefix(f,f.at),reference:f.reference,liquidatableEquity:25_000,seen:[],
    snapshot:{equity:25000,balance:25000,startingBalance:25000,dayOpenBalance:25000,openSymbols:[],grossNotional:0,
      pendingEntries:0,fundedReduced:false,recentClosed:[],bookedMonthProfit:0,monthEnd:false,monthLocked:false,now:f.at*1000},
    venue:{contractSize:1,lotStep:.001,minimumLots:.001,maximumLots:1e9}};
}

test('reproduces frozen Python entry and no-entry decisions at 140 symbol-boundaries',()=>{
  for(const f of cases) for(const c of f.checks) for(const symbol of CELL47_SYMBOLS){
    const expected=c.expected.find(e=>e.symbol===symbol);
    const signal=confirmedShock(prefix(f,c.at),c.at,symbol);
    if(!expected){assert.equal(signal,null);continue;}
    assert.equal(signal?.side,expected.side);
    assert.equal(signal?.confirmedAt,c.at);
    assert.ok(Math.abs(signal!.stop-expected.width)<1e-8*Math.max(1,expected.width));
  }
});

test('requires a complete confirmed hourly clock on every peer',()=>{
  const x=input();
  assert.throws(()=>confirmedShock(x.market,x.boundary+1,x.symbol));
  assert.throws(()=>confirmedShock({...x.market,BTCUSDT:x.market.BTCUSDT.slice(1,200)},x.boundary,x.symbol));
  assert.throws(()=>confirmedShock(cases[0].bars,x.boundary,x.symbol));
});

test('preview is opt-in and absent from the native registered engine list',()=>{
  assert.equal(previewShock({...input(),enabled:undefined}).action,'HOLD');
  assert.equal(CELL47_ENGINES.includes(SHOCK_ID as never),false);
  assert.equal(previewShock({...input(),stage:'FUNDED'}).action,'HOLD');
});

test('returns deterministic brackets, account-specific duplicate IDs and rounded risk',()=>{
  for(const f of cases){
    const x=input(f),r=previewShock(x);
    assert.equal(r.action,'ENTRY_PREVIEW');
    if(r.action!=='ENTRY_PREVIEW')throw Error('missing fixture entry');
    const s=r.signal.side;
    assert.ok(s*(r.fill-r.stop)>0);
    assert.ok(Math.abs((r.takeProfit-r.fill)/(r.fill-r.stop)-3)<1e-8);
    assert.equal(r.expiry,x.boundary+72*3600);
    assert.ok(r.effectiveRisk<=r.risk+1e-10&&r.effectiveRisk>0);
    assert.equal(previewShock({...x,seen:[r.id]}).action,'HOLD');
    assert.equal(previewShock({...x,seen:[r.id],accountId:'demo-b'}).action,'ENTRY_PREVIEW');
    const phase2=previewShock({...x,stage:'PHASE_2',seen:[r.id]});
    assert.equal(phase2.action,'ENTRY_PREVIEW');
    if(phase2.action==='ENTRY_PREVIEW')assert.equal(phase2.risk,.0145);
  }
});

test('holds occupied slots, reconciliation, exhausted margin, subminimum lots and stale snapshots',()=>{
  const x=input();
  for(const delta of [{openSymbols:[x.symbol]},{pendingEntries:1},{grossNotional:250000},{now:1}]){
    assert.equal(previewShock({...x,snapshot:{...x.snapshot,...delta}}).action,'HOLD');
  }
  assert.equal(previewShock({...x,venue:{...x.venue,minimumLots:1e9}}).action,'HOLD');
});

test('observes static and floating daily protection and liquidatable phase targets first',()=>{
  const x=input();
  for(const equity of [22000,24000,24100]){
    assert.equal(previewShock({...x,snapshot:{...x.snapshot,equity}}).action,'FLATTEN');
  }
  assert.equal(previewShock({...x,liquidatableEquity:27001}).action,'FLATTEN');
});

