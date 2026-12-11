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
/** The inspected source class defaults to M15; the current live profile is M5 wide-window, USDJPY only.
 * No artificial TP is added. Caller enforces one entry per UTC day.
 */
export function yenLondonSource(symbol:string,rows:readonly Bar[],lastSignalAt?:number,variant:'M15'|'M5_WIDE'='M15'):FxSourceSetup|undefined{
  // Current upstream live config uses M5, 07–12 UTC, and at least 36 Asian bars.
  const width=variant==='M5_WIDE'?300000:m15,minAsia=variant==='M5_WIDE'?36:12,endHour=variant==='M5_WIDE'?12:10;
  if(symbol!=='USDJPY'||rows.length<minAsia+1||!closed(rows,width))return;
  const b=rows[rows.length-1],open=b.at-width,date=new Date(open),hour=date.getUTCHours();
  const start=Date.UTC(date.getUTCFullYear(),date.getUTCMonth(),date.getUTCDate());
  if(hour<7||hour>=endHour||lastSignalAt!==undefined&&Math.floor((lastSignalAt-width)/86400000)===Math.floor(open/86400000))return;
  const asia=rows.filter(x=>x.at-width>=start&&x.at<=start+7*3600000);
  if(asia.length<minAsia)return;
  const h=high(asia),l=low(asia),rangeWidth=h-l;
  if(!(rangeWidth>0))return;
  const direction=b.close>h?'LONG':b.close<l?'SHORT':null;
  if(!direction)return;
  const stop=b.close+(direction==='LONG'?-1:1)*rangeWidth*.5;
  if(!(stop>0))return;
  return {at:b.at,symbol,direction,entry:b.close,stop,target:null,timeStopMinutes:360,rule:'First UTC London break of the Asian range'};
}

/** Archived MIT source revision 34839c0f, removed upstream in e9779cab.
 * Closed-bar, fixed-risk adaptations of the decision rules, without the upstream
 * ML/account/confluence overlays. These are not reproduced historical performance.
 */
export type ArchivedGoldRule='FX-EXT-GOLD-MOMENTUM'|'FX-EXT-GOLD-VWAP'|'FX-EXT-GOLD-SBR';
function indicators(rows:readonly Bar[]){
 const c=rows.map(b=>b.close),tr=rows.map((b,i)=>i?Math.max(b.high-b.low,Math.abs(b.high-c[i-1]),Math.abs(b.low-c[i-1])):b.high-b.low);
 const atr=tr.map((_,i)=>i>=13?mean(tr.slice(i-13,i+1)):NaN);
 const plus=rows.map((b,i)=>i&&b.high-rows[i-1].high>Math.max(0,rows[i-1].low-b.low)?b.high-rows[i-1].high:0);
 const minus=rows.map((b,i)=>i&&rows[i-1].low-b.low>Math.max(0,b.high-rows[i-1].high)?rows[i-1].low-b.low:0);
 const dx=rows.map((_,i)=>{if(i<13)return NaN;const p=mean(plus.slice(i-13,i+1)),m=mean(minus.slice(i-13,i+1));return p+m>0?100*Math.abs(p-m)/(p+m):NaN;});
 const adx=dx.map((_,i)=>i>=26?mean(dx.slice(i-13,i+1)):NaN);
 const rsi=c.map((_,i)=>{if(i<13)return NaN;let p=0,m=0;for(let j=Math.max(1,i-13);j<=i;j++){const v=c[j]-c[j-1];p+=Math.max(0,v);m+=Math.max(0,-v);}return p+m?100*p/(p+m):NaN;});
 const f=emaFirst(c,12),s=emaFirst(c,26),macd=f.map((v,i)=>v-s[i]),sig=emaFirst(macd,9),hist=macd.map((v,i)=>v-sig[i]);
 return {c,atr,adx,rsi,hist};
}
export function archivedGoldSource(id:ArchivedGoldRule,symbol:string,rows:readonly Bar[],lastSignalAt?:number,higher?:readonly Bar[]):FxSourceSetup|undefined{
 const step=id==='FX-EXT-GOLD-MOMENTUM'?300000:m15;
 if(symbol!=='XAUUSD'||rows.length<(id==='FX-EXT-GOLD-VWAP'?200:55)||!closed(rows,step))return;
 const i=rows.length-1,b=rows[i],q=indicators(rows),a=q.atr[i],r=q.rsi[i],d=q.adx[i];
 if(!(a>0)||!Number.isFinite(r)||!Number.isFinite(d))return;
 let direction:Direction|undefined,stop=0,reward=2,timeStopMinutes:number|null=null;
 if(id==='FX-EXT-GOLD-MOMENTUM'){
   const e9=emaFirst(q.c,9),e21=emaFirst(q.c,21),e50=emaFirst(q.c,50),e20=emaFirst(q.c,20);
   const slope=r-q.rsi[i-3],h=q.hist[i],prev=q.hist[i-1],avgVol=mean(rows.slice(-21,-1).map(x=>x.volume));
   if(d<25||a>1.5*mean(q.atr.slice(-20))||avgVol>0&&b.volume<avgVol)return;
   let h1:number|undefined;
   if(higher&&higher.length>=23&&higher.at(-1)!.at<=b.at&&b.at-higher.at(-1)!.at<3600000){
     const e=emaFirst(higher.map(x=>x.close),21);h1=Math.sign(e.at(-1)!-e.at(-2)!);
   }
   const strength=(s:number)=>Math.min((s*(r-50))/30,1)*.4+Math.min((d-25)/50,1)*.35+Math.min(Math.abs(slope)/5,1)*.25+(h1===s?.05:0);
   if(e9[i]>e21[i]&&e21[i]>e50[i]&&r>52&&r<75&&slope>0&&h>0&&prev>0&&h>prev&&b.close>e20[i]&&e20[i]>e20[i-1]&&b.close-e20[i]<2*a&&h1!==-1&&strength(1)>=.65)direction='LONG';
   else if(e9[i]<e21[i]&&r<48&&r>25&&slope<0&&h<0&&prev<0&&h<prev&&e20[i]-b.close<2*a&&strength(-1)>=.70)direction='SHORT';
   if(direction)stop=b.close+(direction==='LONG'?-2:2)*a;
 }else if(id==='FX-EXT-GOLD-VWAP'){
   const ema=emaFirst(q.c,200);
   let arm:Direction|undefined,age=0;
   // Reconstruct the short-lived gate from only already closed observations.
   for(let j=Math.max(199,i-3);j<=i;j++){
     const x=rows[j],hour=new Date(x.at-m15).getUTCHours();
     if(hour>=7&&hour<10||hour>=12&&hour<15){arm=undefined;continue;}
     let anchor=0;
     for(const h of [12,7,1]){const ix=rows.slice(0,j+1).findLastIndex(v=>new Date(v.at-m15).getUTCHours()===h);if(ix>=0){anchor=ix;break;}}
     const session=rows.slice(anchor,j+1),p=session.map(v=>(v.high+v.low+v.close)/3),v=session.reduce((n,x)=>n+x.volume,0);
     const vw=v?session.reduce((n,x,k)=>n+p[k]*x.volume,0)/v:mean(p);
     const sample=p.slice(-20),m=mean(sample),sd=sample.length>1?Math.sqrt(sample.reduce((n,x)=>n+(x-m)**2,0)/(sample.length-1)):NaN;
     if(!Number.isFinite(sd)||sd<=0)continue;
     const l=vw-2*sd,u=vw+2*sd;
     const touch=x.close<=l?'LONG':x.close>=u?'SHORT':undefined;
     if(touch&&touch!==arm){arm=touch;age=0;}
     if(x.close>l+.2*(u-l)&&x.close<u-.2*(u-l)||arm==='LONG'&&x.close<ema[j]||arm==='SHORT'&&x.close>ema[j]){arm=undefined;continue;}
     if(!arm||++age>=3){arm=undefined;continue;}
     const cross=q.hist[j]>0&&q.hist[j-1]<=0?'LONG':q.hist[j]<0&&q.hist[j-1]>=0?'SHORT':undefined;
     if(cross){if(j===i&&cross===arm)direction=arm;arm=undefined;}
   }
   if(direction)stop=b.close+(direction==='LONG'?-1.5:1.5)*a;
   timeStopMinutes=60;
 }else{
   if(lastSignalAt!==undefined&&b.at-lastSignalAt<10*m15)return;
   const ema=emaFirst(q.c,50);
   let broken=0,dir:Direction|undefined,breakIndex=0;
   for(let j=Math.max(20,i-29);j<=i;j++){
     const prior=rows.slice(j-20,j),hi=high(prior),lo=low(prior);
     if(rows[j].close>hi){broken=hi;dir='LONG';breakIndex=j;}
     else if(rows[j].close<lo){broken=lo;dir='SHORT';breakIndex=j;}
   }
   if(!dir||breakIndex===i||d<20||d>60||b.high<=b.low)return;
   const wick=dir==='LONG'?Math.min(b.open,b.close)-b.low:b.high-Math.max(b.open,b.close);
   if(wick/(b.high-b.low)<.6||Math.abs((dir==='LONG'?b.low:b.high)-broken)>.5*a)return;
   if(dir==='LONG'&&(r>75||b.close<ema[i])||dir==='SHORT'&&(r<25||b.close>ema[i]))return;
   direction=dir;stop=broken+(dir==='LONG'?-1.5:1.5)*a;reward=2.5;
 }
 if(!direction)return;
 const side=direction==='LONG'?1:-1,risk=side*(b.close-stop),target=b.close+side*risk*reward;
 if(!(stop>0&&target>0&&risk>0))return;
 return {at:b.at,symbol,direction,entry:b.close,stop,target,timeStopMinutes,rule:'Archived source-based '+id.replace('FX-EXT-GOLD-','')};
}
