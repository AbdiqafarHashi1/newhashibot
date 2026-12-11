/**
 * Source-based decisions, independent of the current fixed-duration VIP publisher.
 * Quant_Trading source: Varad Bandekar, MIT, revision 53e5c9a0f21274d150b1ffd4c01d4dc610e471c8.
 * License notice retained in docs/research/external-strategies/Quant_Trading-LICENSE.txt.
 * No trade, release or account authorization is performed here.
 */
import type { Bar, Direction } from './types.ts';
export type FxSourceSetup = { at:number; symbol:string; direction:Direction; entry:number; stop:number; target:number|null;
  timeStopMinutes:number|null; rule:string };
const mean=(a:readonly number[])=>a.reduce((s,n)=>s+n,0)/a.length;
const high=(r:readonly Bar[])=>Math.max(...r.map(b=>b.high));
const low=(r:readonly Bar[])=>Math.min(...r.map(b=>b.low));
const valid=(b:Bar)=>[b.at,b.open,b.high,b.low,b.close,b.volume].every(Number.isFinite)&&b.low>0
  &&b.high>=Math.max(b.open,b.close)&&b.low<=Math.min(b.open,b.close)&&b.volume>=0;
const closed=(r:readonly Bar[],step:number)=>r.every((b,i)=>valid(b)&&b.at%step===0&&(!i||b.at-r[i-1].at===step));
const m15=900000;
function emaFirst(v:readonly number[],n:number){
  let x=v[0];return v.map((p,i)=>{if(i)x+=(p-x)*2/(n+1);return x;});
}
/** Source defaults: EMA50; stochastic 14,3; ATR14 SMA; 10-bar pullback memory,
 * five-bar range; $0.10 buffer; $2 minimum stop; 2R fixed target.
 * lastSignalAt is supplied by the caller's persistent strategy state.
 */
export function goldStochasticSource(symbol:string,rows:readonly Bar[],lastSignalAt?:number):FxSourceSetup|undefined{
  if(symbol!=='XAUUSD'||rows.length<75||!closed(rows,m15))return;
  const i=rows.length-1,b=rows[i],hour=new Date(b.at-m15).getUTCHours();
  if(hour<7||hour>=21||lastSignalAt!==undefined&&b.at-lastSignalAt<75*60000)return;
  const c=rows.map(x=>x.close),e=emaFirst(c,50);
  const k=rows.map((x,j)=>{if(j<13)return NaN;const w=rows.slice(j-13,j+1),h=high(w),l=low(w);return h>l?100*(x.close-l)/(h-l):NaN;});
  const tr=rows.map((x,j)=>j?Math.max(x.high-x.low,Math.abs(x.high-c[j-1]),Math.abs(x.low-c[j-1])):x.high-x.low);
  const a=mean(tr.slice(-14)),d=mean(k.slice(-3)),prior=k.slice(-11,-1),range=rows.slice(-6,-1);
  if(!(a>0)||!Number.isFinite(d))return;
  let side:Direction,stop:number;
  if(b.close>e[i]+a&&e[i]>e[i-5]&&prior.some(v=>v<=30)&&k[i]>d&&b.close>high(range)&&k[i]>20){
    side='LONG';stop=low(range)-.1;
  }else if(b.close<e[i]-a&&e[i]<e[i-5]&&prior.some(v=>v>=70)&&k[i]<d&&b.close<low(range)&&k[i]<80){
    side='SHORT';stop=high(range)+.1;
  }else return;
  const risk=side==='LONG'?b.close-stop:stop-b.close;
  if(risk<2||stop<=0)return;
  const target=b.close+(side==='LONG'?2:-2)*risk;
  if(target<=0)return;
  return {at:b.at,symbol,direction:side,entry:b.close,stop,target,timeStopMinutes:null,rule:'Stochastic reset and trend continuation'};
}
/** The inspected upstream London strategy is M15, USDJPY only, not M5.
 * No artificial TP is added. Caller enforces one entry per UTC day.
 */
export function yenLondonSource(symbol:string,rows:readonly Bar[],lastSignalAt?:number):FxSourceSetup|undefined{
  if(symbol!=='USDJPY'||rows.length<13||!closed(rows,m15))return;
  const b=rows[rows.length-1],open=b.at-m15,date=new Date(open),hour=date.getUTCHours();
  const start=Date.UTC(date.getUTCFullYear(),date.getUTCMonth(),date.getUTCDate());
  if(hour<7||hour>=10||lastSignalAt!==undefined&&Math.floor((lastSignalAt-m15)/86400000)===Math.floor(open/86400000))return;
  const asia=rows.filter(x=>x.at-m15>=start&&x.at<=start+7*3600000);
  if(asia.length<12)return;
  const h=high(asia),l=low(asia),width=h-l;
  if(!(width>0))return;
  const direction=b.close>h?'LONG':b.close<l?'SHORT':null;
  if(!direction)return;
  const stop=b.close+(direction==='LONG'?-1:1)*width*.5;
  if(!(stop>0))return;
  return {at:b.at,symbol,direction,entry:b.close,stop,target:null,timeStopMinutes:360,rule:'First UTC London break of the Asian range'};
}
