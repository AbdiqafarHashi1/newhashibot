import {bybitBars, nativeMarket} from './bybit-opportunity-market.ts';
import type {CandleWindows,Windows} from './opportunity-transport.ts';
import {WIDTH} from './vip-engine/types.ts';

// Only large discovery passes use this absolute target. Vary the phase
// across seven quarters instead of hitting the same second on every close.
// A scheduled recovery already past this target has no initial wait.
export function bybitDiscoveryStart(now:number){
 const quarter=Math.floor(now/WIDTH['15m']);
 return quarter*WIDTH['15m']+12000+(quarter%7)*125;
}

// A fully warm symbol should not spend a request slot in a recovery pass.
// The reader still validates again with its own live clock before use.
export function bybitDiscoveryCached(cache:Windows|undefined,symbol:string,frames:readonly ('5m'|'15m'|'1h')[],now:number){
 return frames.every(frame=>{
  const entry=cache?.['BYBIT:'+symbol+':'+frame];
  if(!entry||entry.open!==now-now%WIDTH[frame]||entry.rows?.length!==61)return false;
  try{bybitBars(entry.rows,frame,now);return true;}catch{return false;}
 });
}

// Add the exchange's decimal strings exactly, including very small volumes.
function sum(rows:string[][],index:number) {
 const amounts=rows.map(row=>row[index].split('.'));
 const scale=Math.max(...amounts.map(([,part])=>part?.length??0));
 if(scale>24)throw Error('UNSUPPORTED_VOLUME_SCALE');
 const total=amounts.reduce((n,[whole,part=''])=>n+BigInt(whole+part.padEnd(scale,'0')),0n);
 const raw=String(total).padStart(scale+1,'0');
 return scale?raw.slice(0,-scale)+'.'+raw.slice(-scale):raw;
}

// Bybit order is newest first. Keep the exact opening price and decimal
// volumes even when several 5m intervals now belong to the forming frame.
function merge(rows:string[][]){
 const first=rows[rows.length-1];
 const high=rows.reduce((a,b)=>Number(b[2])>Number(a[2])?b:a);
 const low=rows.reduce((a,b)=>Number(b[3])<Number(a[3])?b:a);
 return [first[0],first[1],high[2],low[3],rows[0][4],sum(rows,5),sum(rows,6)];
}

/** Only a single, fully closed interval on the same Bybit contract. On any
 * missing evidence the normal native reader must load the frame itself. */
export async function rollBybitDiscoveryWindow(cache:Windows|undefined,windows:CandleWindows,symbol:string,frame:'15m'|'1h',now:number) {
 const width=WIDTH[frame],n=width/WIDTH['5m'],open=Math.floor(now/width)*width;
 const baseOpen=Math.floor(now/WIDTH['5m'])*WIDTH['5m'],offset=(baseOpen-open)/WIDTH['5m'];
 const key='BYBIT:'+symbol+':'+frame,prior=cache?.[key],base=cache?.['BYBIT:'+symbol+':5m'];
 const market=nativeMarket(symbol);
 if(!market||!base||!prior||base.open!==baseOpen||prior.open!==open-width||
    base.rows?.length!==61||prior.rows?.length!==61)return false;
 try{
  bybitBars(base.rows,'5m',now);
  bybitBars(prior.rows,frame,open-1);
  // A throttle may have skipped the rollover. Discard every 5m row of the
  // new period when reconstructing the previous closed candle on a later scan.
  const closed=base.rows.slice(offset+1,offset+n+1);
  // Validate the last closed interval against its earlier observed open.
  if(Number(closed[n-1][1])!==Number(prior.rows[0][1]))return false;
  if(market==='forex'){
   // Native Bybit TradFi only. At a session change, require a complete
   // overlapping interval matching the saved candle, down to turnover.
   const overlap=merge(base.rows.slice(offset+n+1,offset+2*n+1));
   const decimal=(x:string)=>x.includes('.')?x.replace(/0+$/,'').replace(/\.$/,''):x;
   if(!overlap.every((x,i)=>decimal(x)===decimal(prior.rows[1][i])))return false;
  }
  await windows.read(key,width,now,async count=>{
   if(count!==2)throw Error('FULL_NATIVE_WINDOW_REQUIRED');
   return [merge(base.rows.slice(0,offset+1)),merge(closed)];
  },rows=>bybitBars(rows,frame,now));
  return true;
 }catch{return false;}
}
