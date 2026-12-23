// Closed-candle research stream. A detector can propose a reference only.
// No signal families, permissions, ranking or transport are imported here.
import {labContext,type LabSetup} from './strategy-lab.ts';
import {completedBlocks} from './strategy-blocks.ts';
import type {ScannerObservation} from './scanner-observation.ts';
export const SHADOW_METHODS={
 '5m':['INSIDE_RANGE_BREAK','FX_OPEN_RECLAIM','GOLD_SESSION_REJECTION'],
 '15m':['SWEEP_CONFIRM_20','FX_SESSION_RETEST','GOLD_SESSION_RETEST','TREND_RESET'],
 '1h':['SWING_4H_RETEST','FX_DAY_BREAK','GOLD_4H_RECLAIM','CRYPTO_TREND_PAUSE']
} as const;
export type ShadowMethod=typeof SHADOW_METHODS[keyof typeof SHADOW_METHODS][number];
export type ShadowSetup=Omit<LabSetup,'method'>&{method:ShadowMethod;adverse:number;recovery:number;fade:boolean};
export const shadowMethod=(id:string)=>Object.values(SHADOW_METHODS).flat().some(name=>name===id);
type Range={high:number;low:number};
const hour=3600000;
export function shadowSetups(o:ScannerObservation):ShadowSetup[]{
 const context=labContext(o);
 if(!context)return [];
 const {width,b,p,prior,atr,regime,pad,variant,session,minDistance}=context;
 const d=Math.sign(b.close-b.open),close=d*b.close;
 const hi=(x:Range)=>d>0?x.high:-x.low,lo=(x:Range)=>d>0?x.low:-x.high;
 const top=(xs:Range[])=>Math.max(...xs.map(hi)),bottom=(xs:Range[])=>Math.min(...xs.map(lo));
 const avg=(xs:typeof prior)=>d*xs.reduce((s,x)=>s+x.close,0)/xs.length;
 if(!d||close<=d*p.close||(close-lo(b))/(b.high-b.low)<.65)return [];
 const adverse=d*(prior.at(-5)!.close-p.close)/atr,recovery=(close-d*p.close)/atr;
 const fade=adverse>=1&&recovery<.25,results:ShadowSetup[]=[];
 const active=['LONDON','NEW_YORK'].includes(session.name);
 function add(method:ShadowMethod,anchor:number,target:number,measured=false){
  const stop=Math.min(anchor-pad*atr,close-minDistance);
  if(!(target>hi(b)&&close>anchor&&d*stop>0&&d*target>0&&Number.isFinite(target)))return;
  results.push({method,side:d>0?'buy':'sell',entry:b.close,stop:d*stop,target:d*target,
   targetSource:measured?'MEASURED_RANGE':'OBSERVED_EXTREME',variant,session:session.name,
   regime,adverse,recovery,fade,atr});
 }
 if(width===300000){
  const mother=prior.at(-2)!,box=prior.slice(-14,-2);
  if(hi(p)<hi(mother)&&lo(p)>lo(mother)&&close>hi(mother)&&lo(b)>lo(mother)&&
     d*(mother.close-mother.open)>0&&avg(prior.slice(-6))>avg(prior.slice(-24)))
   add('INSIDE_RANGE_BREAK',lo(p),top(box));
  if(!active)return results;
  if(variant==='forex'&&session.age<=60){
   const age=session.age/5,rows=o.bars.slice(-(24+age));
   if(Number.isInteger(age)&&age>=2&&rows.length===24+age&&rows[0].at===b.at-(rows.length-1)*width){
    const range=rows.slice(0,24),edge=bottom(range);
    if(d*p.close<edge&&close>edge&&close>hi(p)&&rows.slice(24,-2).every(x=>d*x.close>=edge))
     add('FX_OPEN_RECLAIM',Math.min(lo(p),lo(b)),top(range));
   }
  }
  if(variant==='gold'&&lo(b)<bottom(prior.slice(-24))&&close>hi(p)&&d*b.open-lo(b)>=.5*atr)
   add('GOLD_SESSION_REJECTION',lo(b),top(prior.slice(-24)));
 }else if(width===900000){
  const pre=prior.slice(-21,-1),floor=bottom(pre);
  if(lo(p)<floor&&d*p.close>Math.max(floor,d*p.open)&&lo(b)>lo(p)&&close>hi(p))
   add('SWEEP_CONFIRM_20',lo(p),top(pre));
  const base=prior.slice(-24,-3),pause=prior.slice(-3),fast=avg(prior.slice(-8));
  if(fast>avg(prior.slice(-24))&&d*p.close<=fast&&close>Math.max(fast,top(pause))&&
    bottom(pause)>bottom(base)&&d*(prior.at(-4)!.close-p.close)>0)
   add('TREND_RESET',Math.min(lo(b),bottom(pause)),top(base));
  const age=session.age/15;
  if(variant!=='crypto'&&active&&Number.isInteger(age)&&age>=2&&age<=8){
   const rows=o.bars.slice(-(24+age)),range=rows.slice(0,24),leg=rows.slice(24,-1);
   const edge=top(range),objective=2*edge-bottom(range),first=leg.findIndex(x=>d*x.close>edge);
   if(rows.length===24+age&&rows[0].at===b.at-(rows.length-1)*width&&first>=0&&
     leg.slice(first+1).every(x=>lo(x)>edge)&&top(leg)<objective&&lo(b)<=edge&&close>edge)
    add(variant==='gold'?'GOLD_SESSION_RETEST':'FX_SESSION_RETEST',lo(b),objective,true);
  }
 }else if(width===hour){
  const blocks=completedBlocks(prior,'1h'),br=blocks.at(-1);
  if(!br||blocks.length<4||b.at-br.at>4*hour)return [];
  const box=blocks.slice(-4,-1),edge=top(box),objective=2*edge-bottom(box);
  const since=prior.filter(x=>x.at>br.at);
  if(d*br.close>Math.max(edge,d*br.open)&&hi(br)<objective&&lo(b)<=edge&&close>edge&&
     since.every(x=>lo(x)>edge&&hi(x)<objective))
   add('SWING_4H_RETEST',lo(b),objective,true);
  const day=prior.slice(-24),ceiling=top(day);
  if(variant==='forex'&&day[0].at===b.at-24*hour&&close>ceiling&&
     d*br.close>d*br.open&&d*(br.close-box.at(-1)!.close)>0)
   add('FX_DAY_BREAK',Math.min(ceiling,lo(b)),2*ceiling-bottom(day),true);
  const floor=bottom(box);
  if(variant==='gold'&&lo(br)<floor&&d*br.close>floor&&close>hi(br)&&lo(b)>lo(br)&&
     since.every(x=>d*x.close<=hi(br)&&lo(x)>lo(br)))
   add('GOLD_4H_RECLAIM',lo(br),edge);
  const prev=box.at(-1)!;
  if(variant==='crypto'&&d*prev.close>d*prev.open&&hi(br)<hi(prev)&&lo(br)>lo(prev)&&
     close>hi(br)&&lo(b)>lo(br)&&since.every(x=>hi(x)<=hi(br)&&lo(x)>lo(br)))
   add('CRYPTO_TREND_PAUSE',lo(br),hi(prev));
 }
 return results;
}
