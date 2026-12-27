import type {ScannerObservation} from './scanner-observation.ts';
import type {Bar} from './vip-engine/types.ts';
import {consecutiveMarketBars} from './conditional-market.ts';
import {BYBIT_SOURCE,BYBIT_IDENTITY} from './bybit-opportunity-market.ts';

// Use the extra completed bars already in the same feed for the prior swing.
// Keep GPT's compact, signed observation unchanged. Ignore a mismatched,
// shifted or incomplete older prefix and keep the normal 32-bar discovery.
export function forexDiscoveryWindow(o:ScannerObservation,feed:{
 provider:string;identity:string;sourceSymbol:string;bars:readonly Bar[]
}):ScannerObservation{
 if(o.channel!=='vip_forex_gold'||o.source!==BYBIT_SOURCE||o.provider!=='BYBIT'||o.identity!==BYBIT_IDENTITY||
   o.sourceSymbol!==o.symbol||feed.provider!==o.provider||feed.identity!==o.identity||feed.sourceSymbol!==o.sourceSymbol||
   !['5m','15m','1h'].includes(o.frame)||o.bars.length!==32)return o;
 const width=o.frame==='5m'?300000:o.frame==='15m'?900000:3600000;
 const bars=feed.bars.filter(b=>b.at<=o.closedAt).slice(-60);
 if(bars.length!==60||bars.some((b,i)=>![b.at,b.open,b.high,b.low,b.close,b.volume].every(Number.isFinite)||
   b.at%width!==0||b.low<=0||b.volume<0||b.high<Math.max(b.open,b.close)||b.low>Math.min(b.open,b.close)||
   i>0&&!consecutiveMarketBars(o.symbol,bars[i-1].at-width,b.at-width,width,o.source)))return o;
 if(o.bars.some((b,i)=>{const r=bars[i+28];return r.at!==b.at||r.open!==b.open||r.high!==b.high||
   r.low!==b.low||r.close!==b.close||r.volume!==b.volume;}))return o;
 return {...o,windowStart:bars[0].at,bars:bars.map(({at,open,high,low,close,volume})=>({at,open,high,low,close,volume}))};
}

// Quote and rank competing setups for a symbol together. Dispatch before
// unrelated symbols, background reviews or second-chance reads age the quote.
// One queue per scan retains duplicate and ambiguous acknowledgement guards.
type Item={candidate:{market:'crypto'|'forex';sourceSymbol:string};review:{decision:string}};
export function quoteGroups<T extends Item>(items:T[]):T[][]{
 const groups=new Map<string,T[]>();
 for(const item of items){
  const key=item.candidate.market+':'+item.candidate.sourceSymbol;
  const existing=groups.get(key);
  if(existing)existing.push(item);else groups.set(key,[item]);
 }
 const byMarket=(market:string)=>[...groups.values()].filter(g=>g[0].candidate.market===market);
 const batches:T[][]=[];
 const crypto=byMarket('crypto'),forex=byMarket('forex');
 for(let i=0;i<Math.max(crypto.length,forex.length);i++){
  if(crypto[i])batches.push(crypto[i]);
  if(forex[i])batches.push(forex[i]);
 }
 const ready=(g:T[])=>Number(g.some(x=>x.review.decision==='APPROVE'));
 return batches.sort((a,b)=>ready(b)-ready(a));
}
