import {holds,intervals,verified} from './rules.mjs';

// Every study freezes its structural target before seeing the next open.
// Real bid/ask series use executable sides. Price-only series use an
// explicit all-in reserve and have no claim to exchange execution quality.
export function replay(idea,future,{mode='full',stress=false}={}) {
  const {d,frame,market,at,atr,target,stop}=idea;
  const width=intervals[frame],limit=holds[frame];
  const first=future[0],twoSided=!!first?.ask;
  if(!first||first.at!==at+width||!verified(first))return {state:'missing'};
  const entry=d>0&&twoSided?first.ask.open:first.open;
  const risk=d*(entry-stop),reward=d*(target-entry);
  const bps=twoSided ? (stress?3:1) : market==='crypto' ? (frame==='1h'?24:19) : market==='gold'?6:4;
  const carry=twoSided?(stress?2:1)*(frame==='1h'?2:0):0;
  const commission=twoSided?(stress?10:7)/100000*(entry>10?entry:1):0;
  const cost=commission+entry*(bps*(stress&&!twoSided?1.5:1)+carry)/10000;
  if (!(risk>0&&reward>0))return {state:'gap'};
  if(cost>risk*.5||reward<risk+2*cost)return {state:'cost'};
  if (future.length<limit||future.slice(0,limit).some((b,i)=>b.at!==at+(i+1)*width||!verified(b)||!!b.ask!==twoSided))
    return {state:'incomplete'};
  const total=risk+cost;
  const close=(p,k,exit)=>({state:'scored',at,end:future[k].at,net:(locked+qty*d*(p-entry)-cost)/total,exit,partial:qty<1});
  let qty=1,locked=0,protect=stop;
  const tp1=entry+d*reward*.5;
  for(let k=0;k<limit;k++){
    const b=d<0&&twoSided?future[k].ask:future[k];
    const adverse=d>0?b.low:b.high,favorable=d>0?b.high:b.low;
    if(d*(adverse-protect)<=0)
      return close(d*(b.open-protect)<0?b.open:protect,k,'stop');
    if(mode!=='full'&&qty===1&&d*(favorable-tp1)>=0){
      locked=d*(tp1-entry)*.5;qty=.5;protect=entry;
    }
    if(d*(favorable-target)>=0)return close(target,k,'target');
    if(k===limit-1)return close(b.close,k,'time');
    // The runner stop becomes active on the following bar. Never use
    // the same high to tighten a stop and retrospectively claim a fill.
    if(mode==='trail'&&qty<1){
      const next=b.close-d*1.5*atr;
      if(d*(next-protect)>0)protect=next;
    }
  }
}
export function summarize(records){
  const scored=records.filter(x=>x.state==='scored').sort((a,b)=>a.at-b.at||a.symbol.localeCompare(b.symbol));
  const free=new Map(),kept=[];
  for(const r of scored){
    if(r.at<(free.get(r.symbol)??0))continue;
    kept.push(r);free.set(r.symbol,r.end);
  }
  const net=kept.map(r=>r.net),g=net.reduce((s,r)=>s+Math.max(0,r),0),l=net.reduce((s,r)=>s-Math.min(0,r),0);
  const count=state=>records.filter(x=>x.state===state).length;
  return {seen:records.length,missing:count('missing'),gap:count('gap'),cost:count('cost'),
    incomplete:count('incomplete'),overlap:scored.length-kept.length,n:kept.length,
    symbols:new Set(kept.map(r=>r.symbol)).size,positive:net.filter(r=>r>0).length,
    meanR:net.length?+((g-l)/net.length).toFixed(4):null,pf:l?+(g/l).toFixed(3):null};
}
