import assert from 'node:assert/strict';
import {readFileSync, writeFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {candles, observed, unpack} from './native.mjs';
import {goldPreviewEvents, commercialCGoldDefinitions} from '../../../supabase/functions/_shared/commercial-c-gold-preview.ts';
import {watchedStrategyCatalog} from '../../../supabase/functions/_shared/watched-strategy-catalog.ts';
import {discoverWatchedStrategies} from '../../../supabase/functions/_shared/watched-strategy-discovery.ts';
import {authorizeHistoricalResearch} from '../../../supabase/functions/_shared/historical-research-authorization.ts';

const out = 'docs/research/commercial-C-20261209';
const keys = {'gold.vip-band-reversal-5m':'6518606e0b9a','gold.vip-dislocation-reversal-15m':'cdc9c35a87f8'};
const releaseIds = new Set(watchedStrategyCatalog().map(d=>d.id));
const definitions = watchedStrategyCatalog([], [], 'mission-c').filter(d=>keys[d.id]);
assert.equal(definitions.length,2);
assert.ok(definitions.every(d=>!releaseIds.has(d.id) && !d.config.enabled && d.publicationMode==='SHADOW'));
const authorized = await authorizeHistoricalResearch(definitions,'mission-c-local-gold-shadow');
const output = {};
for (const period of ['discovery','selection','review','transfer','july']) {
  const input = unpack(`.tmp/commercial-c/bridge-${period}.json.gz`);
  const expected = JSON.parse(gunzipSync(readFileSync(`${out}/events-${period}.json.gz`))).events;
  const five = candles('XAUUSD',input.series.XAUUSD);
  const opens = new Set(five.map(r=>Date.parse(r.open_time)));
  const higher = observed(five,60);
  for (const d of authorized) {
    const id = d.id, key = keys[id], tf = d.config.allowed_timeframes[0], width = tf==='5m'?300000:900000;
    const bars = tf==='5m'?five:observed(five,15).filter(r=>{
      const at=Date.parse(r.open_time);
      return [0,300000,600000].every(delta=>opens.has(at+delta));
    });
    const wanted = expected.filter(e=>e.key===key);
    const byTime = new Map(wanted.map(e=>[e.at+':'+e.side,e]));
    const counts={}, admission={}, states={}, holds={}, ids=new Set();
    let grossMatches=0;
    for (let i=24;i<bars.length;i++) {
      const b=bars[i], now=Date.parse(b.open_time)+width;
      if(now <input.start*60000 || now>=input.end*60000)continue;
      const rows=bars.slice(Math.max(0,i-239),i+1);
      const ctx={symbol:'XAUUSD',market:'forex',timeframe:tf,evaluated_at:new Date(now).toISOString(),candles:rows};
      for(const e of goldPreviewEvents(id,ctx)){
        if(Date.parse(e.watchAt)<input.start*60000)continue;
        counts[e.state]=(counts[e.state]??0)+1;
        if(e.state!=='CONFIRMED_SETUP')continue;
        assert.ok(!ids.has(e.id)); ids.add(e.id);
        const x=byTime.get(now/60000+':'+e.side);
        assert.ok(x,`Unexpected ${id} ${e.at}`);
        assert.ok(Math.abs(x.entry-e.entry)<1e-7 && Math.abs(x.entry-x.side*x.risk-e.stop)<1e-7 &&
          Math.abs(x.entry+x.side*x.risk*d.config.params.primary_target_r-e.target)<1e-7,`Geometry mismatch ${e.id}`);
        grossMatches++;
        const check=discoverWatchedStrategies({definitions:[d],symbol:'XAUUSD',tf,rows,now,
          higher:higher.filter(h=>Date.parse(h.open_time)+3600000<=now).slice(-100),
          spreadPrice:b.ask_close-b.close,spreadObservedAt:new Date(now).toISOString()});
        for(const o of check.observations) {
          admission[o.reason]=(admission[o.reason]??0)+1;
          for (const reason of o.evidence.setup_admission_rejections??[]) holds[reason]=(holds[reason]??0)+1;
        }
        for(const plan of check.setups)states[plan.status]=(states[plan.status]??0)+1;
      }
    }
    assert.equal(grossMatches,wanted.length);
    output[period+':'+id]={counts,independent_price_matches:grossMatches,canonical_watcher_observations:admission,
      admission_rejections:holds,canonical_states:states,customer_publication_authorizations:0,connected_deliveries:null};
  }
}
writeFileSync(out+'/preview-replay.json',JSON.stringify(output,null,2)+'\n');

