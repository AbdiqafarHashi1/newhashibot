import { readFileSync } from 'node:fs';
import { admitConditionalBatch, type ConditionalStore } from '../../../supabase/functions/_shared/conditional-signal-runtime.ts';
import type { ConditionalSetup } from '../../../supabase/functions/_shared/conditional-signal-service.ts';
import { conditionalCost } from '../../../supabase/functions/_shared/conditional-market.ts';

type Bar = {t:number;o:number;h:number;l:number;c:number};
type Frame = '5m'|'15m'|'4h';
type Candidate = {strategy_id:string;symbol:string;timeframe:Frame;at:number;side:1|-1;reference:number;
 stop:number;tp1:number;target:number;maximum_hold_ms:number;partial_fraction:number};
type Input = {start:number;end:number;prices:Record<string,{timeframe:'5m'|'15m';rows:Bar[]}>;
 quarters:Record<string,Bar[]>;saved:Candidate[]};

const minutes = {'5m':5,'15m':15,'4h':240};
const primary = 'crypto.launch-trend-pullback-48-1.5-5';
const continuation = 'crypto.m1-swing-continuation-4h-v1';
const exhaustion = 'crypto.research-personal-six-bar-exhaustion';
const shock = 'crypto.research-personal-shock-fade';
const definitions = {
 primary:[primary], continuation:[continuation], swings:[primary,continuation], aggressive:[primary,continuation,exhaustion],
 turbo:[primary,continuation,shock], exhaustion:[exhaustion], shock:[shock],
};

function mirror(rows: readonly Bar[], side: 1|-1): readonly Bar[] {
 return side===1 ? rows : rows.map(b=>({...b,o:-b.o,h:-b.l,l:-b.h,c:-b.c}));
}

function averageTrueRange(rows: readonly Bar[]): number {
 return rows.slice(1).reduce((sum,b,i)=>sum+Math.max(b.h-b.l,Math.abs(b.h-rows[i].c),Math.abs(b.l-rows[i].c)),0)/14;
}

function stopFor(rows: readonly Bar[], frame: '5m'|'15m', atr: number): number | undefined {
 const last=rows.at(-1)!, previous=rows.at(-2)!;
 if (frame==='15m') {
  const run=rows.slice(-7,-1), low=Math.min(...run.map(b=>b.l));
  if (run[0].o-previous.c<1.8*atr || run.filter(b=>b.c<b.o).length<4 || last.l>=low ||
      last.c<=last.o || last.c<=(previous.h+previous.l)/2) return;
  return last.l-.25*atr;
 }
 const drift=rows.slice(-11,-2);
 if (drift.at(-1)!.c-drift[0].o<.75*atr || previous.o-previous.c<atr ||
     last.c<=last.o || last.c<=(previous.o+previous.c)/2) return;
 return Math.min(previous.l,last.l)-.25*atr;
}

function newOffers(symbol:string, frame:'15m'|'5m', rows:readonly Bar[], start:number, end:number):Candidate[] {
 const width=minutes[frame]*60_000, isScalp=frame==='5m';
 const offers:Candidate[]=[];
 for(let i=16;i<rows.length;i++) {
  const at=rows[i].t+width, window=rows.slice(i-16,i+1);
  if(at<start||at>=end||window.some((b,j)=>b.t!==window[0].t+j*width)) continue;
  // Volatility is fixed before the trigger and before the shock on M5.
  const atr=averageTrueRange(window.slice(isScalp?0:1,isScalp?-2:-1));
  if(!(atr>0)) continue;
  for(const side of [1,-1] as const) {
   const directionalStop=stopFor(mirror(window,side),frame,atr);
   if(directionalStop===undefined) continue;
   const reference=rows[i].c, stop=side*directionalStop, risk=side*(reference-stop);
   const target=reference+side*risk*(isScalp?1.8:2.2);
   if(!(stop>0&&target>0&&risk>0)||conditionalCost(symbol,reference,'USDT_PERPETUAL').price/risk>.4) continue;
   offers.push({strategy_id:isScalp?shock:exhaustion,symbol,timeframe:frame,at,side,reference,stop,
    tp1:target,target,maximum_hold_ms:(isScalp?8:16)*width,partial_fraction:0});
  }
 }
 return offers;
}

function setup(s:Candidate):ConditionalSetup {
 const width=minutes[s.timeframe]*60_000;
 const close=new Date(s.at).toISOString();
 return {id:[s.strategy_id,s.symbol,s.at,s.side].join(':'),market:'crypto',symbol:s.symbol,timeframe:s.timeframe,
  track:s.timeframe==='4h'?'SWING':s.timeframe==='15m'?'INTRADAY':'SCALP',side:s.side===1?'buy':'sell',
  strategy:s.strategy_id,variant:s.strategy_id,policy:'research',sourceClose:close,source:'BINANCE_ARCHIVE',
  trigger:s.reference,stop:s.stop,tp1:s.tp1,tp2:s.target,expiresAt:new Date(s.at+width).toISOString(),
  holdBars:s.maximum_hold_ms/width,score:80,reason:'Replay with fixed score',status:'WAITING',version:1,
  lastBar:new Date(s.at-width).toISOString()};
}

async function select(all:readonly Candidate[], ids:readonly string[]) {
 const batches=new Map<number,ConditionalSetup[]>(), inputs=new Map<string,Candidate>(), selected:Candidate[]=[];
 const store:ConditionalStore={open:async()=>[],expire:async()=>0,rejected:async()=>{},save:async()=>false,
  admit:async s=>{selected.push(inputs.get(s.id)!);return true;}};
 for(const offer of all) {
  if(!ids.includes(offer.strategy_id)) continue;
  const s=setup(offer), batch=batches.get(offer.at)??[];
  if(inputs.has(s.id)) throw new Error(`Duplicate offer ${s.id}`);
  inputs.set(s.id,offer);
  batch.push(s);
  batches.set(offer.at,batch);
 }
 for(const [now,batch] of [...batches].sort(([a],[b])=>a-b)) await admitConditionalBatch(store,batch,now);
 return selected;
}

const input=JSON.parse(readFileSync(0,'utf8')) as Input;
const raw=[...input.saved];
for(const [symbol,bars] of Object.entries(input.quarters)) raw.push(...newOffers(symbol,'15m',bars,input.start,input.end));
for(const [symbol,series] of Object.entries(input.prices)) {
 if(series.timeframe==='5m') raw.push(...newOffers(symbol,'5m',series.rows,input.start,input.end));
}
const selected=await Promise.all(Object.entries(definitions).map(async ([name,ids])=>[name,await select(raw,ids)] as const));
console.log(JSON.stringify({rawCounts:Object.fromEntries([primary,continuation,exhaustion,shock].map(id=>
 [id,raw.filter(s=>s.strategy_id===id).length])),selected:Object.fromEntries(selected)}));
