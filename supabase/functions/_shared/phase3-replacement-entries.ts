/** Versioned native candidates derived from the frozen replacement screen.
 * These are NOT the Python screen: bounded indicator seed and scanner entry
 * geometry differ, so exact reference replay and forward demo are required.
 */
import {consecutiveMarketBars} from './conditional-market.ts';
import type {StrategyCandle,StrategyDefinition,StrategyEvaluationContext,LegacyStrategyResult} from './professional-strategies.ts';
const H=3600000,MODES=['PERSONAL','PROP_EVALUATION','PROP_FUNDED','PROP_INSTANT'];
type Replacement={id:string;label:string;market:'forex';tf:'1h';symbols:string[];hold:number;reward:number;family:'TREND'|'BREAKOUT';modes:string[];kind:'RSI'|'LONDON'|'COMPRESSION';n:number;stop:number};
export const REPLACEMENT_RULES:readonly Replacement[]=[
 {id:'forex.custom-replacement-gold-rsi-h1-v1',label:'Gold H1 · trend RSI pullback',market:'forex',tf:'1h',symbols:['XAUUSD'],hold:6,reward:1.5,family:'TREND',modes:MODES,kind:'RSI',n:24,stop:1.5},
 {id:'forex.custom-replacement-eurusd-london-h1-v1',label:'EURUSD H1 · London range break',market:'forex',tf:'1h',symbols:['EURUSD'],hold:6,reward:3,family:'BREAKOUT',modes:MODES,kind:'LONDON',n:12,stop:1.5},
 {id:'forex.custom-replacement-eurusd-compression-h1-v1',label:'EURUSD H1 · compression release',market:'forex',tf:'1h',symbols:['EURUSD'],hold:6,reward:3,family:'BREAKOUT',modes:MODES,kind:'COMPRESSION',n:12,stop:1.5},
];
const reject=(reason:string):LegacyStrategyResult=>({status:'rejected',direction:'none',entry_low:0,entry_high:0,stop_loss:0,tp1:0,tp2:0,risk_reward:0,confidence_score:0,grade:'NONE',reason,rejection_reason:reason,score_breakdown:{}});
const clock=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/London',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',hourCycle:'h23'});
const local=(at:number)=>{const p=Object.fromEntries(clock.formatToParts(at).map(x=>[x.type,x.value]));return {day:p.year+'-'+p.month+'-'+p.day,hour:Number(p.hour)}};
const time=(r:StrategyCandle)=>Date.parse(r.open_time);
const avg=(a:number[])=>a.reduce((n,x)=>n+x,0)/a.length;
const ema=(a:number[],alpha:number)=>a.slice(1).reduce((v,x)=>v+alpha*(x-v),a[0]);
function evaluate(rule:Replacement,ctx:StrategyEvaluationContext,reference=false):LegacyStrategyResult{
 const at=Date.parse(ctx.evaluated_at);if(!Number.isFinite(at)||ctx.market!=='forex'||ctx.timeframe!=='1h'||!rule.symbols.includes(ctx.symbol))return reject('REPLACEMENT_SCOPE');
 const all=ctx.candles.filter(b=>time(b)+H<=at);const rows=all.slice(-120),b=rows.at(-1);
 if(!b||rows.length<100||at-time(b)-H>=90000)return reject('REPLACEMENT_FRESH_CLOSED_HISTORY');
 for(let i=0;i<rows.length;i++){const x=rows[i];if(x.symbol!==ctx.symbol||x.timeframe!=='1h'||x.source!==b.source||(reference?x.source!=='EXNESS_BROKER_BID_ASK':!x.source?.toLowerCase().startsWith('mt5'))||!Number.isFinite(time(x))||![x.open,x.high,x.low,x.close,x.volume].every(Number.isFinite)||x.low<=0||x.high<Math.max(x.open,x.close)||x.low>Math.min(x.open,x.close)||x.volume<0||i>0&&!consecutiveMarketBars(ctx.symbol,time(rows[i-1]),time(x),H,x.source))return reject('REPLACEMENT_NATIVE_HISTORY_REQUIRED');}
 const closes=rows.map(x=>x.close),tr=rows.map((x,i)=>i===0?x.high-x.low:Math.max(x.high-x.low,Math.abs(x.high-rows[i-1].close),Math.abs(x.low-rows[i-1].close)));
 const atr=ema(tr,1/14),priorAtr=ema(tr.slice(0,-1),1/14),slow=ema(closes,2/(rule.n*3+1));if(!(atr>0&&priorAtr>0))return reject('REPLACEMENT_ATR');
 const prev=rows.at(-2)!;let side=0;
 if(rule.kind==='RSI'){const change=closes.slice(1).map((v,i)=>v-closes[i]),g=ema(change.map(x=>Math.max(0,x)),.5),l=ema(change.map(x=>Math.max(0,-x)),.5),rsi=g+l?100*g/(g+l):50;if(b.close>slow&&rsi<10)side=1;else if(b.close<slow&&rsi>90)side=-1;}
 else if(rule.kind==='LONDON'){const day=local(time(b));if(day.hour<8||day.hour>=12)return reject('REPLACEMENT_LONDON_WINDOW');const asia=rows.slice(0,-1).filter(x=>{const p=local(time(x));return p.day===day.day&&p.hour<8});if(asia.length<6)return reject('REPLACEMENT_ASIA_RANGE_REQUIRED');const hi=Math.max(...asia.map(x=>x.high)),lo=Math.min(...asia.map(x=>x.low));if(b.close>hi&&prev.close<=hi&&b.close>b.open)side=1;else if(b.close<lo&&prev.close>=lo&&b.close<b.open)side=-1;}
 else {const prior=rows.slice(-rule.n-1,-1),hi=Math.max(...prior.map(x=>x.high)),lo=Math.min(...prior.map(x=>x.low)),compressed=avg(rows.slice(-5,-1).map(x=>x.high-x.low))<.8*priorAtr,body=(b.close-b.open)/atr;if(compressed&&b.close>hi&&body>.45)side=1;else if(compressed&&b.close<lo&&body<-.45)side=-1;}
 if(!side)return reject('REPLACEMENT_TRIGGER_ABSENT');
 const distance=atr*rule.stop,entry=b.close,stop=entry-side*distance,target=entry+side*distance*rule.reward;if(Math.min(stop,target,entry)<=0)return reject('REPLACEMENT_GEOMETRY');
 return {status:'candidate',direction:side===1?'buy':'sell',entry_low:entry,entry_high:entry,stop_loss:stop,tp1:target,tp2:target,risk_reward:rule.reward,confidence_score:80,grade:'A',reason:rule.label,rejection_reason:'',score_breakdown:{research_only:true,entry_engine_version:1,max_bars_in_trade:rule.hold,atr14:atr}};
}
export function replacementEntryDefinitions():StrategyDefinition[]{return REPLACEMENT_RULES.map(r=>({id:r.id,version:'1.0.0',legacyName:r.id,market:'forex',lifecycle:'RESEARCH',publicationMode:'SHADOW',certification:'RESEARCH',config:{strategy_name:r.id,enabled:false,min_score:75,min_rr:r.reward>=2?1.3:1.05,max_bars_in_trade:r.hold,allowed_symbols:[...r.symbols],allowed_timeframes:[r.tf],params:{}},evaluate:ctx=>evaluate(r,ctx)}))}
export function evaluateReplacementReference(id:string,ctx:StrategyEvaluationContext):LegacyStrategyResult{const r=REPLACEMENT_RULES.find(x=>x.id===id);return r?evaluate(r,ctx,true):reject('REPLACEMENT_SCOPE')}
