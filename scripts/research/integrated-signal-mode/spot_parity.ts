/** Compare every native setup, initial stop and natural exit to the retained trade ledger. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { decodeNativeKline } from '../../../supabase/functions/_shared/native-kline.ts';
import { advanceSpotTrend, type SpotPositions } from '../../../supabase/functions/_shared/vip-engine/spot-trend.ts';

const day=86400000,root='docs/research/',evidence=root+'integrated-signal-mode/';
const manifest=JSON.parse(readFileSync(root+'daily-connected/summary.json','utf8')).sources;
const stages=JSON.parse(readFileSync('scripts/research/daily-specialists/watchlist-protocol.json','utf8')).stages;
const csv=readFileSync(root+'daily-specialists/watchlist-trades.csv','utf8').trim().split(/\r?\n/);
const headers=csv.shift()!.split(',');
const expected=csv.map(line=>Object.fromEntries(line.split(',').map((v,i)=>[headers[i],v])));
const results=[];
for(const symbol of ['BTCUSDT','ETHUSDT']){
  const raw=manifest.filter((s:any)=>s.symbol===symbol).flatMap((s:any)=>{
    const buf=readFileSync('.tmp/signal-spot-daily/'+s.file);
    assert.equal(createHash('sha256').update(buf).digest('hex'),s.rawSha256);
    return JSON.parse(buf.toString());
  }).filter((r:any[])=>r[0]>=1518134400000);
  const rows=raw.map((r:any[])=>decodeNativeKline(symbol,'1d',r,'SPOT'));
  for(const stage of stages){
    const start=Date.parse(stage.from),end=Date.parse(stage.until),p:SpotPositions={};
    const wanted=expected.filter(t=>t.symbol===symbol&&t.stage===stage.name);
    const seen=new Set<string>(), finished=new Set<string>();
    for(let i=201;i<=rows.length;i++){
      const at=Date.parse(rows[i-1].open_time)+day;
      if(at<=start||at>end)continue;
      const step=advanceSpotTrend(p,symbol,{at,candles:rows.slice(0,i),nextOpen:rows[i]?.open??rows[i-1].close},at,at<end);
      for(const e of step.events)if(e.signal_status==='CONFIRMED'){
        const w=wanted.find(t=>Date.parse(t.entryTimeUTC)===at);
        assert.ok(w,'unmatched entry '+symbol+' '+new Date(at).toISOString());
        assert.ok(Math.abs(+w.entry-e.entry_price)<1e-7 && Math.abs(+w.initialStop-e.sl)<1e-7);
        seen.add(w.entryTimeUTC);
      }
      for(const r of step.results)if(r.outcome!=='TRAIL_UPDATE'){
        const w=wanted.find(t=>Date.parse(t.entryTimeUTC)===Number(r.setupId.split(':').at(-1)));
        assert.ok(w);
        if(w.reason==='DECLARED_STAGE_END_LIQUIDATION' && at===end)continue;
        assert.equal(Date.parse(w.exitKnownAtUTC),r.closedAt);assert.ok(Math.abs(+w.exit-r.exitPrice)<1e-7);
        assert.equal(r.outcome,w.reason==='TREND_EXIT_NEXT_OPEN'?'REGIME_EXIT':'TRAIL_STOP');finished.add(w.entryTimeUTC);
      }
    }
    assert.equal(seen.size,wanted.length);
    assert.equal(finished.size,wanted.filter(w=>w.reason!=='DECLARED_STAGE_END_LIQUIDATION').length);
    results.push({symbol,stage:stage.name,matched_entries:seen.size,matched_natural_exits:finished.size,stage_end_censored:seen.size-finished.size});
  }
}
writeFileSync(evidence+'spot-parity.json',JSON.stringify({sources:manifest,results},null,2)+'\n');
