import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { advanceNative,emptyNativeState,type NativeSeries } from '../../../supabase/functions/_shared/vip-engine/native-reference.ts';
import { consecutiveMarketBars } from '../../../supabase/functions/_shared/conditional-market.ts';
import type { Bar } from '../../../supabase/functions/_shared/vip-engine/types.ts';
const five=300000,quarter=900000;
const symbols=['GBPUSD','USDJPY'];
const sources:Record<string,number>={};
const data=symbols.map(symbol=>{
 const bars:Bar[]=['02','03'].flatMap(month=>{
  const path=`docs/research/mission1-forex-20261203/data/${symbol}-5m-2026-${month}.json.gz`;
  const rows=JSON.parse(gunzipSync(readFileSync(path)).toString()) as Array<Bar&{open_time:string;source:string}>;
  sources[path]=rows.length;
  return rows.map(b=>({at:Date.parse(b.open_time)+five,open:b.open,high:b.high,low:b.low,close:b.close,volume:b.volume}));
 }).sort((a,b)=>a.at-b.at);
 const buckets=new Map<number,Bar[]>();
 for(const b of bars){const end=Math.ceil(b.at/quarter)*quarter;const bucket=buckets.get(end)??[];bucket.push(b);buckets.set(end,bucket);}
 const m15:Bar[]=[];
 for(const [end,b] of buckets){if(b.length!==3||b.some((v,i)=>v.at!==end-(2-i)*five))continue;m15.push({at:end,open:b[0].open,high:Math.max(...b.map(x=>x.high)),low:Math.min(...b.map(x=>x.low)),close:b[2].close,volume:b.reduce((n,x)=>n+x.volume,0)});}
 return {symbol,bars,m15,i:0,j:0};
});
const clocks=[...new Set(data.flatMap(d=>d.bars.map(b=>b.at)))].sort((a,b)=>a-b);
let state=emptyNativeState();let confirmations=0,closed=0,unscored=0,cancelled=0,gapBatches=0;
const counts:Record<string,number>={},days:Record<string,number>={},gapReasons:Record<string,number>={};
const allow=(id:string,symbol:string)=>symbols.includes(symbol)&&['FX-EXT-LONDON','FX-EXT-LONDON-M5','FX-EXT-SR-RETEST'].includes(id);
for(const at of clocks){
 const series:NativeSeries[]=[];
 for(const d of data){while(d.i<d.bars.length&&d.bars[d.i].at<=at)d.i++;while(d.j<d.m15.length&&d.m15[d.j].at<=at)d.j++;
  if(d.i)series.push({symbol:d.symbol,venue:'FX_BID',frame:'5m',bars:d.bars.slice(Math.max(0,d.i-240),d.i)});
  if(d.j)series.push({symbol:d.symbol,venue:'FX_BID',frame:'15m',bars:d.m15.slice(Math.max(0,d.j-240),d.j)});
 }
 const r=advanceNative(state,{at,series,allows:allow,fxCalendarClear:()=>true,fxAdjacent:(s,p,n)=>consecutiveMarketBars(s,p-five,n-five,five,'EXNESS_BROKER_BID_ASK')});state=r.state;
 if(r.gaps.length)gapBatches++;
 for(const gap of r.gaps)gapReasons[gap]=(gapReasons[gap]??0)+1;
 closed+=r.results.filter(x=>x.outcome!=='TRAIL_UPDATE'&&x.outcome!=='UNRESOLVED').length;
 unscored+=r.results.filter(x=>x.outcome==='UNRESOLVED').length;
 for(const e of r.events){if(e.signal_status==='CANCELLED')cancelled++;if(e.signal_status!=='CONFIRMED')continue;
  confirmations++;const key=e.strategy_id+':'+e.symbol;counts[key]=(counts[key]??0)+1;const day=new Date(at+3*3600000).toISOString().slice(0,10);days[day]=(days[day]??0)+1;
 }
}
let weekdays=0;for(let t=Date.UTC(2026,1,1);t<Date.UTC(2026,3,1);t+=86400000){const d=new Date(t).getUTCDay();if(d!==0&&d!==6)weekdays++;}
console.log(JSON.stringify({scope:'AVAILABLE_ARCHIVE_NATIVE_LANE_ONLY',period:'2026-02-01 through 2026-03-31 UTC',sources,calendarAssumption:'Clear for all archived bars; historical calendar unavailable',symbols,watchlistCoverage:{forex:2,forexTotal:13,spot:0,spotTotal:15},weekdays,confirmations,confirmationsPerWeekday:confirmations/weekdays,closed,unscored,cancelled,stillOpen:Object.keys(state.positions).length,unresolvedWatches:Object.keys(state.watches).length,gapBatches,gapReasons,counts,days,unresolvedPositions:Object.values(state.positions).map(p=>({strategy:p.strategy,symbol:p.symbol,openedAt:new Date(p.openedAt).toISOString(),lastObserved:new Date(p.lastAt).toISOString()})),limitations:'Reference lifecycle frequency only; no P&L optimization, broker fills, release approval or combined legacy+native inference.'},null,2));
