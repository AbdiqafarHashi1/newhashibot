import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {candles} from './native.mjs';
import {goldPreviewEvents} from '../../../supabase/functions/_shared/commercial-c-gold-preview.ts';
import {watchedStrategyCatalog} from '../../../supabase/functions/_shared/watched-strategy-catalog.ts';
import {assertVipStrategy} from '../../../supabase/functions/_shared/vip-signal-policy.ts';
import {renderCanonicalTruth} from '../../../supabase/functions/_shared/canonical-publication-runtime.ts';

const fixtures=JSON.parse(readFileSync(new URL('./preview-fixtures.json',import.meta.url)));
const bars=f=>candles('XAUUSD',f.bars).map(b=>({...b,timeframe:f.tf+'m'}));
const ctx=(f,rows)=>({candles:rows,symbol:'XAUUSD',market:'forex',timeframe:f.tf+'m',
  evaluated_at:new Date(Date.parse(rows.at(-1).open_time)+f.tf*60000).toISOString()});

for (const f of fixtures) {
  test(`${f.id} ${f.side} reproduces the frozen watch, next close and full-target geometry`,()=>{
    const rows=bars(f), prefix=rows.slice(0,-1);
    const watch=goldPreviewEvents(f.id,ctx(f,prefix)).find(e=>e.state==='CONDITIONAL_WATCH'&&e.side===f.side);
    assert.equal(Date.parse(watch.at)/60000,f.raw);
    const check=ctx(f,rows);
    const event=goldPreviewEvents(f.id,check).find(e=>e.state==='CONFIRMED_SETUP');
    assert.equal(event.id,watch.id);
    assert.equal(Date.parse(event.at)/60000,f.confirmed);
    assert.equal(event.channel,'vip_forex_gold');
    assert.equal(event.entry,f.entry);
    assert.ok(Object.values(event.evidence).every(Number.isFinite));
    assert.ok(Math.abs(event.stop-(f.entry-f.side*f.risk))<1e-8);
    assert.ok(Math.abs(event.target-(f.entry+f.side*f.risk*(f.tf===5?1.5:.75)))<1e-8);
    assert.ok(Math.abs(event.zone[0]-(f.entry-.35*f.risk))<1e-8);
    assert.deepEqual(goldPreviewEvents(f.id,check),goldPreviewEvents(f.id,check));
    assert.deepEqual(goldPreviewEvents(f.id,{...check,evaluated_at:rows.at(-1).open_time}),[]);
    for(const changed of [{symbol:'BTCUSDT'},{market:'crypto'},{candles:rows.map(b=>({...b,ask_close:undefined}))},
        {candles:rows.filter((_,i)=>i!==12)},{candles:rows.map(b=>({...b,source:'OTHER_BROKER'}))}])
      assert.deepEqual(goldPreviewEvents(f.id,{...check,...changed}),[]);
  });
}

test('Sunday and the UK daylight-saving switch govern the actual London watch window',()=>{
  const f=fixtures[0], original=bars(f).slice(0,-1);
  function shifted(rawClose){
    const delta=Date.parse(rawClose)-f.raw*60000;
    const rows=original.map(b=>({...b,open_time:new Date(Date.parse(b.open_time)+delta).toISOString()}));
    return goldPreviewEvents(f.id,ctx(f,rows)).filter(e=>e.state==='CONDITIONAL_WATCH');
  }
  assert.ok(shifted('2026-06-08T06:00:00Z').length);
  assert.equal(shifted('2026-02-09T06:00:00Z').length,0);
  assert.equal(shifted('2026-06-07T06:00:00Z').length,0);
});

test('an adverse intrabar extreme invalidates the watch; an unconfirmed next bar expires',()=>{
  const f=fixtures.find(x=>x.side===1), rows=bars(f), prior=rows.at(-2);
  const b={...rows.at(-1),open:prior.close,high:prior.close,low:prior.close,close:prior.close,
    ask_open:prior.ask_close,ask_high:prior.ask_close,ask_low:prior.ask_close,ask_close:prior.ask_close};
  function outcome(bar){
    return goldPreviewEvents(f.id,ctx(f,[...rows.slice(0,-1),bar])).find(e=>e.side===1);
  }
  assert.equal(outcome(b).state,'EXPIRED_WATCH');
  assert.equal(outcome({...b,low:prior.low-f.risk,ask_low:prior.low-f.risk}).state,'INVALIDATED_WATCH');
});

test('opt-in historical definitions cannot enter the default catalogue or the paid publication whitelist',()=>{
  const live=watchedStrategyCatalog();
  const shadow=watchedStrategyCatalog([],[],'mission-c');
  for(const {id} of fixtures){
    assert.ok(!live.some(d=>d.id===id));
    const d=shadow.find(d=>d.id===id);
    assert.ok(!d.config.enabled && d.publicationMode==='SHADOW' && d.lifecycle==='DISABLED');
    assert.throws(()=>assertVipStrategy(id),/VIP_STRATEGY_NOT_ADMITTED/);
    const truth={entityType:'lifecycle_event',entityId:'fixture',eventType:'CONDITIONAL_SETUP',eventVersion:1,
      occurredAt:'2026-02-18T12:00:00Z',payload:{market_type:'forex',policy:'conditional-signals/v1',
        state:{strategy:id,symbol:'XAUUSD',status:'WAITING',side:'buy'},message:'fixture price 4321.23',free_sample:true}};
    assert.throws(()=>renderCanonicalTruth(truth,'vip_forex_gold'),/VIP_STRATEGY_NOT_ADMITTED/);
    assert.throws(()=>renderCanonicalTruth(truth,'vip_crypto'),/SCOPE/);
    const locked=renderCanonicalTruth(truth,'free')[0].text;
    assert.match(locked,/locked/i);
    assert.doesNotMatch(locked,/4321\.23/);
  }
});

