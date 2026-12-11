import test from 'node:test';
import assert from 'node:assert/strict';
import { externalSpotRules,publishedSpotDecisions,originalSpotROI,seededEMA } from '../../supabase/functions/_shared/vip-engine/published-spot-rules.ts';
import { yenLondonSource,goldStochasticSource } from '../../supabase/functions/_shared/vip-engine/published-fx-rules.ts';
import type { Bar } from '../../supabase/functions/_shared/vip-engine/types.ts';

const bar=(at:number,c:number,spread=.01):Bar=>({at,open:c,close:c,high:c+spread,low:c-spread,volume:10});
test('six source profiles retain native stops and ROI schedules',()=>{
  assert.equal(Object.keys(externalSpotRules).length,6);
  assert.equal(externalSpotRules.UniversalMACD.stopFraction,.318);
  assert.equal(originalSpotROI('UniversalMACD',26),.213);
  assert.equal(originalSpotROI('UniversalMACD',27),.099);
  assert.equal(originalSpotROI('UniversalMACD',164),0);
  assert.equal(externalSpotRules.MultiMa.minBars,2242);
  assert.equal(externalSpotRules.Supertrend.trailing.positive,.05);
});
test('EMA warmup uses an SMA seed',()=>{
  const x=seededEMA([1,2,3,4],3);
  assert.ok(Number.isNaN(x[1]));assert.equal(x[2],2);assert.equal(x[3],3);
});
test('PowerTower original price-scale behavior and causal gap guard',()=>{
  const tape=Array.from({length:40},(_,i)=>bar((i+1)*300000,.1));
  const d=publishedSpotDecisions('PowerTower',tape);
  assert.equal(d.length,40);assert.equal(d[28].enter,false);assert.equal(d[29].enter,true);
  assert.equal(publishedSpotDecisions('PowerTower',tape.filter((_,i)=>i!==20)).length,0);
  assert.equal(publishedSpotDecisions('PowerTower',tape.map(b=>bar(b.at,100))).at(-1)?.enter,false);
});
test('source rules never inspect a future candle',()=>{
  const cases=Object.entries(externalSpotRules);
  for(const [id,cfg] of cases){
    const step=cfg.frame==='5m'?300000:cfg.frame==='1h'?3600000:14400000;
    const n=cfg.minBars+10;
    const rows=Array.from({length:n},(_,i)=>bar((i+1)*step,100+i*.01+Math.sin(i/5)));
    const key=id as keyof typeof externalSpotRules;
    assert.deepEqual(publishedSpotDecisions(key,rows).slice(0,-1),publishedSpotDecisions(key,rows.slice(0,-1)));
  }
});
test('USDJPY London source uses original range stop, no fixed target, one trade per UTC day',()=>{
  const start=Date.UTC(2026,1,3),w=900000;
  const rows=Array.from({length:28},(_,i)=>bar(start+(i+1)*w,150,.1));
  rows.push(bar(start+29*w,150.3,.05));
  const s=yenLondonSource('USDJPY',rows);
  assert.ok(s);assert.equal(s.direction,'LONG');assert.equal(s.target,null);assert.equal(s.timeStopMinutes,360);
  assert.ok(Math.abs(s.stop-150.2)<1e-8);
  assert.equal(yenLondonSource('GBPUSD',rows),undefined);
  assert.equal(yenLondonSource('USDJPY',rows,s.at),undefined);
  assert.equal(goldStochasticSource('GBPUSD',rows),undefined);
});
