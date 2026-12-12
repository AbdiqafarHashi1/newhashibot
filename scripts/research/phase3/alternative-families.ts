/** Fixed, research-only hypotheses. All features are closed broker-reference bars.
 * Separate from production: none is an approved execution identity. */
import {watchWidth} from '../../../supabase/functions/_shared/conditional-contract.ts';
import type {StrategyCandle,StrategyEvaluationContext} from '../../../supabase/functions/_shared/professional-strategies.ts';
type TF='5m'|'15m'|'1h';
type Family='CHANNEL'|'TREND_PULLBACK'|'RANGE_FADE'|'FAILED_RECLAIM'|'RSI_TREND'|'SESSION_BREAK';
type Rule={id:string;tf:TF;family:Family;n:number;stop:number;rr:number;hold:number;modes:string[];symbols:string[];minimumHistory:number;prior:false;alternative:true};
const symbols=['EURUSD','GBPUSD','USDJPY','XAUUSD'],all=['PERSONAL','PROP_EVALUATION','PROP_FUNDED','PROP_INSTANT'];
export const alternatives:Rule[]=[
 ...(['5m','15m','1h'] as const).flatMap(tf=>[
  {family:'CHANNEL' as const,n:20,stop:1.5,rr:2,hold:tf==='5m'?24:tf==='15m'?12:6},
  {family:'TREND_PULLBACK' as const,n:20,stop:1.5,rr:1.8,hold:tf==='5m'?24:tf==='15m'?12:6},
  {family:'RANGE_FADE' as const,n:20,stop:1.5,rr:1.2,hold:tf==='5m'?12:tf==='15m'?8:4},
  {family:'FAILED_RECLAIM' as const,n:20,stop:1.5,rr:1.5,hold:tf==='5m'?12:tf==='15m'?8:4},
  {family:'RSI_TREND' as const,n:14,stop:2,rr:2,hold:tf==='5m'?24:tf==='15m'?12:6},
 ].map(r=>({...r,tf,id:'research.phase3-'+r.family.toLowerCase().replaceAll('_','-')+'-'+tf+'-v2',modes:all,symbols,minimumHistory:80,prior:false as const,alternative:true as const}))),
 {id:'research.phase3-london-channel-15m-v2',tf:'15m',family:'SESSION_BREAK',n:12,stop:1.5,rr:2,hold:12,modes:all,symbols,minimumHistory:80,prior:false,alternative:true}
];
const mean=(x:number[])=>x.reduce((a,b)=>a+b,0)/x.length;
const ema=(x:number[],n:number)=>x.slice(1).reduce((a,b)=>a+2/(n+1)*(b-a),x[0]);
const max=(x:StrategyCandle[])=>Math.max(...x.map(r=>r.high)),min=(x:StrategyCandle[])=>Math.min(...x.map(r=>r.low));
const london=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/London',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
export function evaluateAlternative(rule:Rule,ctx:StrategyEvaluationContext){
 const reject=(reason:string)=>({status:'rejected',direction:'none',stop_loss:0,tp2:0,rejection_reason:reason});
 const a=[...ctx.candles],b=a.at(-1),at=Date.parse(ctx.evaluated_at),w=watchWidth(rule.tf);
 if(!b||a.length<65||a.some(r=>r.source!=='EXNESS_BROKER_BID_ASK'||r.symbol!==ctx.symbol||r.timeframe!==rule.tf||Date.parse(r.open_time)+w>at)||Date.parse(b.open_time)+w!==at)return reject('ALT_CLOSED_REFERENCE_REQUIRED');
 const prev=a.at(-2)!,box=a.slice(-rule.n-1,-1),closes=a.map(r=>r.close),prior=closes.slice(0,-1),fast=ema(prior,20),slow=ema(prior,50);
 const atr=mean(a.slice(-15,-1).map((r,i)=>Math.max(r.high-r.low,Math.abs(r.high-a[a.length-16+i].close),Math.abs(r.low-a[a.length-16+i].close))));
 if(!(atr>0))return reject('ALT_ATR_REQUIRED');
 const hi=max(box),lo=min(box),trend=(fast-slow)/atr,body=(b.close-b.open)/atr;let side=0;
 if(rule.family==='CHANNEL'){if(b.close>hi&&trend>.15&&body>.2)side=1;else if(b.close<lo&&trend<-.15&&body<-.2)side=-1;}
 else if(rule.family==='TREND_PULLBACK'){if(trend>.4&&b.low<=fast&&b.close>fast&&body>.15)side=1;else if(trend<-.4&&b.high>=fast&&b.close<fast&&body<-.15)side=-1;}
 else if(rule.family==='RANGE_FADE'){const center=mean(box.map(r=>r.close)),sd=Math.sqrt(mean(box.map(r=>(r.close-center)**2)));if(Math.abs(trend)<.65&&sd>0){if(b.low<center-2*sd&&b.close>center-2*sd&&body>0)side=1;else if(b.high>center+2*sd&&b.close<center+2*sd&&body<0)side=-1;}}
 else if(rule.family==='FAILED_RECLAIM'){const old=a.slice(-rule.n-2,-2),l=min(old),h=max(old);if(prev.low<l&&prev.close>l&&b.close<prev.low)side=-1;else if(prev.high>h&&prev.close<h&&b.close>prev.high)side=1;}
 else if(rule.family==='RSI_TREND'){const d=closes.slice(-4).slice(1).map((x,i)=>x-closes.slice(-4)[i]),gain=d.reduce((n,x)=>n+Math.max(x,0),0),loss=d.reduce((n,x)=>n+Math.max(-x,0),0),rsi=gain+loss?100*gain/(gain+loss):50;if(trend>.35&&rsi<15&&b.close>slow)side=1;else if(trend<-.35&&rsi>85&&b.close<slow)side=-1;}
 else if(rule.family==='SESSION_BREAK'){const parts=london.formatToParts(at),hour=Number(parts.find(x=>x.type==='hour')?.value);if(hour>=8&&hour<11){if(b.close>hi&&body>.35)side=1;else if(b.close<lo&&body<-.35)side=-1;}}
 if(!side)return reject('ALT_NO_TRIGGER');
 const risk=rule.stop*atr,stop=b.close-side*risk,target=b.close+side*risk*rule.rr;
 if(Math.min(stop,target)<=0)return reject('ALT_GEOMETRY');
 return {status:'candidate',direction:side===1?'buy':'sell',stop_loss:stop,tp2:target,rejection_reason:''};
}
