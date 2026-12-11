/**
 * Independent implementation of the published Freqtrade strategy formulas.
 * Source locations and inspected blob identities: docs/research/external-strategies/SOURCES.md.
 * This module evaluates closed Binance SPOT bars only. It does not confer release eligibility.
 * ROI values are original source settings, not recommended leverage or customer risk settings.
 */
import type { Bar } from './types.ts';

export const externalSpotRules = {
  UniversalMACD: { frame:'5m', stopFraction:.318, roi:[[0,.213],[27,.099],[60,.03],[164,0]], minBars:30 },
  PowerTower: { frame:'5m', stopFraction:.288, roi:[[0,.213],[39,.048],[56,.029],[159,0]], minBars:30 },
  ADXMomentum: { frame:'1h', stopFraction:.25, roi:[[0,.01]], minBars:28 },
  Supertrend: { frame:'1h', stopFraction:.265, roi:[[0,.087],[372,.058],[861,.029],[2221,0]], minBars:199,
    trailing:{ positive:.05, offset:.144, onlyAfterOffset:false } },
  MultiMa: { frame:'4h', stopFraction:.345, roi:[[0,.523],[1553,.123],[2332,.076],[3169,0]], minBars:2242 },
  ReinforcedAverageStrategy: { frame:'4h', stopFraction:.2, roi:[[0,.5]], minBars:612 },
} as const;
export type ExternalSpotId = keyof typeof externalSpotRules;
export type NativeDecision = { at:number; enter:boolean; exit:boolean };
const frameMs = {'5m':300000,'1h':3600000,'4h':14400000} as const;
const nan = Number.NaN;
const avg = (v:readonly number[]) => v.reduce((s,n)=>s+n,0)/v.length;
const valid=(b:Bar)=>[b.at,b.open,b.high,b.low,b.close,b.volume].every(Number.isFinite)
  && b.low>0 && b.volume>=0 && b.low<=Math.min(b.open,b.close) && b.high>=Math.max(b.open,b.close);

/** SMA-seeded EMA, matching the usual TA-Lib warmup rather than first-close seeding. */
export function seededEMA(values:readonly number[], n:number):number[] {
  const out=values.map(()=>nan);
  let start=0;
  while(start<values.length && !Number.isFinite(values[start]))start++;
  if(start+n>values.length)return out;
  const seed=values.slice(start,start+n);
  if(!seed.every(Number.isFinite))return out;
  let x=avg(seed);
  out[start+n-1]=x;
  for(let i=start+n;i<values.length;i++){
    if(!Number.isFinite(values[i]))break;
    x+=(values[i]-x)*2/(n+1);out[i]=x;
  }
  return out;
}
function tema(v:readonly number[],n:number){
  const e=seededEMA(v,n),e2=seededEMA(e,n),e3=seededEMA(e2,n);
  return e.map((x,i)=>3*x-3*e2[i]+e3[i]);
}
function directional(rows:readonly Bar[],n:number){
  const plus=rows.map(()=>nan),minus=rows.map(()=>nan),dx=rows.map(()=>nan);
  let p=0,m=0,t=0;
  for(let i=1;i<rows.length;i++){
    const b=rows[i],a=rows[i-1],u=b.high-a.high,d=a.low-b.low;
    const tr=Math.max(b.high-b.low,Math.abs(b.high-a.close),Math.abs(b.low-a.close));
    const retain=i<n?1:1-1/n;
    p=p*retain+(u>d&&u>0?u:0);m=m*retain+(d>u&&d>0?d:0);t=t*retain+tr;
    if(i<n)continue;
    plus[i]=t?100*p/t:0;minus[i]=t?100*m/t:0;
    dx[i]=p+m?100*Math.abs(p-m)/(p+m):0;
  }
  const adx=rows.map(()=>nan);
  if(rows.length>=2*n){
    let a=avg(dx.slice(n,2*n));adx[2*n-1]=a;
    for(let i=2*n;i<rows.length;i++){a+=(dx[i]-a)/n;adx[i]=a;}
  }
  return {plus,minus,adx};
}
function supertrendDirection(rows:readonly Bar[],period:number,multiple:number){
  const up=rows.map(()=>false),down=rows.map(()=>false),tr=rows.map((b,i)=>i?
    Math.max(b.high-b.low,Math.abs(b.high-rows[i-1].close),Math.abs(b.low-rows[i-1].close)):nan);
  let previousUpper=0,previousLower=0,previousTrend=0;
  for(let i=period;i<rows.length;i++){
    const b=rows[i],a=rows[i-1],radius=multiple*avg(tr.slice(i-period+1,i+1)),mid=(b.high+b.low)/2;
    const hi=mid+radius,lo=mid-radius;
    const upper=hi<previousUpper||a.close>previousUpper?hi:previousUpper;
    const lower=lo>previousLower||a.close<previousLower?lo:previousLower;
    const trend=previousTrend===previousUpper?(b.close<=upper?upper:lower):
      previousTrend===previousLower?(b.close>=lower?lower:upper):0;
    up[i]=trend>0&&b.close>=trend;down[i]=trend>0&&b.close<trend;
    previousUpper=upper;previousLower=lower;previousTrend=trend;
  }
  return {up,down};
}
function slow48h(rows:readonly Bar[]){
  // Use only fully closed 12 x H4 buckets, aligned to the UTC epoch.
  const width=172800000,step=14400000,closes:number[]=[];
  const values=rows.map(()=>nan);
  let count=0,bucket=-1;
  for(let i=0;i<rows.length;i++){
    const b=rows[i],next=Math.floor((b.at-step)/width);
    if(next!==bucket){bucket=next;count=0;}
    count++;
    if(b.at%width===0&&count===12)closes.push(b.close);
    if(closes.length>=50)values[i]=avg(closes.slice(-50));
  }
  return values;
}

/** Each input must be a single symbol's contiguous, chronological closed Spot history.
 * Return no decisions across a data gap; callers must warm up a new contiguous segment.
 * Outputs are native entry/exit conditions, NOT customer trade confirmations.
 */
export function publishedSpotDecisions(id:ExternalSpotId, rows:readonly Bar[]):NativeDecision[]{
  const cfg=externalSpotRules[id],step=frameMs[cfg.frame];
  if(!rows.every((b,i)=>valid(b)&&b.at%step===0&&(!i||b.at-rows[i-1].at===step)))return [];
  const c=rows.map(b=>b.close),enter=rows.map(()=>false),exit=rows.map(()=>false);
  if(id==='UniversalMACD'){
    const f=seededEMA(c,12),s=seededEMA(c,26);
    for(let i=0;i<c.length;i++){
      const x=f[i]/s[i]-1;
      enter[i]=x>=-.01416&&x<=-.01176;
      // Preserve original inverted sell interval; it is empty with the inspected defaults.
      exit[i]=x>=-.00707&&x<=-.02323;
    }
  }else if(id==='PowerTower'){
    for(let i=4;i<c.length;i++){
      enter[i]=[0,1,2].every(j=>c[i-j]>Math.pow(c[i-j-2],3.849));
      exit[i]=[0,1,2].some(j=>c[i-j]<Math.pow(c[i-j-2],3.798));
    }
  }else if(id==='ADXMomentum'){
    const a=directional(rows,14),d=directional(rows,25);
    for(let i=14;i<c.length;i++){
      const momentum=c[i]-c[i-14];
      enter[i]=a.adx[i]>25&&momentum>0&&d.plus[i]>25&&d.plus[i]>d.minus[i];
      exit[i]=a.adx[i]>25&&momentum<0&&d.minus[i]>25&&d.minus[i]>d.plus[i];
    }
  }else if(id==='Supertrend'){
    const buys=[[8,4],[9,7],[8,1]].map(([n,m])=>supertrendDirection(rows,n,m));
    const sells=[[16,1],[18,3],[18,6]].map(([n,m])=>supertrendDirection(rows,n,m));
    for(let i=0;i<c.length;i++){
      enter[i]=rows[i].volume>0&&buys.every(x=>x.up[i]);
      exit[i]=rows[i].volume>0&&sells.every(x=>x.down[i]);
    }
  }else if(id==='MultiMa'){
    // Explicit source buy_params/sell_params take precedence over parameter fallback defaults.
    const buys=[15,30,45].map(n=>tema(c,n));
    const sells=Array.from({length:11},(_,i)=>tema(c,(i+1)*68));
    for(let i=0;i<c.length;i++){
      enter[i]=buys.slice(1).every((v,j)=>v[i]<buys[j][i]);
      exit[i]=sells.slice(1).some((v,j)=>v[i]>sells[j][i]);
    }
  }else{
    const f=seededEMA(c,8),s=seededEMA(c,21),long=slow48h(rows);
    for(let i=1;i<c.length;i++){
      enter[i]=f[i-1]<=s[i-1]&&f[i]>s[i]&&c[i]>long[i]&&rows[i].volume>0;
      exit[i]=s[i-1]<=f[i-1]&&s[i]>f[i]&&rows[i].volume>0;
    }
  }
  return rows.map((b,i)=>({at:b.at,enter:i+1>=cfg.minBars&&enter[i]&&!exit[i],exit:i+1>=cfg.minBars&&exit[i]}));
}
export function originalSpotROI(id:ExternalSpotId, elapsedMinutes:number):number{
  const steps=externalSpotRules[id].roi;
  let target:number=steps[0][1];
  for(const [minute,value] of steps)if(elapsedMinutes>=minute)target=value;
  return target;
}
