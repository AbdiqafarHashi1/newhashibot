import {bybitBars, nativeMarket} from './bybit-opportunity-market.ts';
import type {CandleWindows,Windows} from './opportunity-transport.ts';
import {WIDTH} from './vip-engine/types.ts';

// Add the exchange's decimal strings exactly, including very small volumes.
function sum(rows:string[][],index:number) {
 const amounts=rows.map(row=>row[index].split('.'));
 const scale=Math.max(...amounts.map(([,part])=>part?.length??0));
 if(scale>24)throw Error('UNSUPPORTED_VOLUME_SCALE');
 const total=amounts.reduce((n,[whole,part=''])=>n+BigInt(whole+part.padEnd(scale,'0')),0n);
 const raw=String(total).padStart(scale+1,'0');
 return scale?raw.slice(0,-scale)+'.'+raw.slice(-scale):raw;
}

/** Only a single, fully closed interval on the same Bybit contract. On any
 * missing evidence the normal native reader must load the frame itself. */
export async function rollBybitDiscoveryWindow(cache:Windows|undefined,windows:CandleWindows,symbol:string,frame:'15m'|'1h',now:number) {
 const width=WIDTH[frame],n=width/WIDTH['5m'],open=Math.floor(now/width)*width;
 const key='BYBIT:'+symbol+':'+frame,prior=cache?.[key],base=cache?.['BYBIT:'+symbol+':5m'];
 if(nativeMarket(symbol)!=='crypto'||!base||!prior||base.open!==open||prior.open!==open-width||
    base.rows?.length!==61||prior.rows?.length!==61||now-open>=WIDTH['5m'])return false;
 try{
  bybitBars(base.rows,'5m',now);
  bybitBars(prior.rows,frame,open-1);
  const closed=base.rows.slice(1,n+1);
  // Validate the last closed interval against its earlier observed open.
  // Row zero is still forming and supplies only the new live interval.
  if(Number(closed[n-1][1])!==Number(prior.rows[0][1]))return false;
  const high=closed.reduce((a,b)=>Number(b[2])>Number(a[2])?b:a);
  const low=closed.reduce((a,b)=>Number(b[3])<Number(a[3])?b:a);
  const latest=[String(open-width),closed[n-1][1],high[2],low[3],closed[0][4],sum(closed,5),sum(closed,6)];
  await windows.read(key,width,now,async count=>{
   if(count!==2)throw Error('FULL_NATIVE_WINDOW_REQUIRED');
   return [base.rows[0].slice(),latest];
  },rows=>bybitBars(rows,frame,now));
  return true;
 }catch{return false;}
}
