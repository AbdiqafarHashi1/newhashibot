/** Frozen, product-specific USD-M entry research. No order or promotion authority. */
import type {StrategyDefinition,StrategyEvaluationContext,LegacyStrategyResult} from './professional-strategies.ts';
export type CryptoMode='PERSONAL_SMART'|'PERSONAL_TURBO'|'EVALUATION'|'FUNDED'|'INSTANT';
type Pattern='COUNTERTREND_RECLAIM'|'BREAK_RETEST';
type Profile={mode:CryptoMode;pattern:Pattern;trend:number;lookback:number;rr:number;hold:number;maxAtr:number};
const patterns:readonly Profile[]=[
 {mode:'PERSONAL_SMART',pattern:'COUNTERTREND_RECLAIM',trend:48,lookback:12,rr:3,hold:48,maxAtr:3},
 {mode:'PERSONAL_SMART',pattern:'BREAK_RETEST',trend:96,lookback:24,rr:3,hold:48,maxAtr:3},
 {mode:'PERSONAL_TURBO',pattern:'COUNTERTREND_RECLAIM',trend:24,lookback:8,rr:1.5,hold:6,maxAtr:2.5},
 {mode:'PERSONAL_TURBO',pattern:'BREAK_RETEST',trend:24,lookback:8,rr:1.5,hold:6,maxAtr:2.5},
 {mode:'EVALUATION',pattern:'COUNTERTREND_RECLAIM',trend:48,lookback:8,rr:2.25,hold:24,maxAtr:3},
 {mode:'EVALUATION',pattern:'BREAK_RETEST',trend:48,lookback:12,rr:2.25,hold:24,maxAtr:3},
 {mode:'FUNDED',pattern:'COUNTERTREND_RECLAIM',trend:96,lookback:16,rr:2,hold:24,maxAtr:2.5},
 {mode:'FUNDED',pattern:'BREAK_RETEST',trend:96,lookback:16,rr:2,hold:24,maxAtr:2.5},
 {mode:'INSTANT',pattern:'COUNTERTREND_RECLAIM',trend:96,lookback:12,rr:1.75,hold:12,maxAtr:2},
 {mode:'INSTANT',pattern:'BREAK_RETEST',trend:96,lookback:12,rr:1.75,hold:12,maxAtr:2},
];
export const CRYPTO_MODE_PROFILES=Object.freeze(patterns.map(p=>Object.freeze({...p,id:'crypto.execution-'+p.mode.toLowerCase().replaceAll('_','-')+'-'+p.pattern.toLowerCase().replaceAll('_','-')+'-v1'})));
export const cryptoModeProfile=(id:string)=>CRYPTO_MODE_PROFILES.find(p=>p.id===id);
const symbols=['BTCUSDT','ETHUSDT','SOLUSDT'];
const step=900000,avg=(x:number[])=>x.reduce((a,b)=>a+b,0)/x.length;
const reject=(reason:string):LegacyStrategyResult=>({status:'rejected',direction:'none',entry_low:0,entry_high:0,stop_loss:0,tp1:0,tp2:0,risk_reward:0,confidence_score:0,grade:'reject',reason,rejection_reason:reason,score_breakdown:{}});
export function evaluateCryptoModeEntries(ctx:StrategyEvaluationContext, ids:readonly string[]=CRYPTO_MODE_PROFILES.map(p=>p.id)):Map<string,LegacyStrategyResult>{
 const out=new Map<string,LegacyStrategyResult>();
 const fail=(reason:string)=>new Map(ids.map(id=>[id,reject(reason)]));
 const now=Date.parse(ctx.evaluated_at),rows=ctx.candles.slice(-240);
 if(ctx.market!=='crypto'||!symbols.includes(ctx.symbol)||ctx.timeframe!=='15m'||!Number.isFinite(now)||rows.length<200||Object.keys(ctx.strategy_parameters??{}).length)return fail('MODE_ENTRY_SCOPE_OR_PARAMETERS');
 if(rows.some((b,i)=>b.symbol!==ctx.symbol||b.timeframe!=='15m'||b.instrument_type!=='USDT_PERPETUAL'||!['BINANCE_USDM_PUBLIC_API','BINANCE_USDM_KLINES'].includes(b.source)||b.source!==rows[0].source||![b.open,b.high,b.low,b.close,b.volume].every(Number.isFinite)||b.low<=0||b.low>Math.min(b.open,b.close)||b.high<Math.max(b.open,b.close)||b.volume<0||Date.parse(b.open_time)%step!==0||Date.parse(b.open_time)+step>now||i>0&&Date.parse(b.open_time)-Date.parse(rows[i-1].open_time)!==step))return fail('MODE_CONTIGUOUS_NATIVE_HISTORY_REQUIRED');
 const i=rows.length-1,b=rows[i],prev=rows[i-1],at=Date.parse(b.open_time)+step;
 if(now-at<0||now-at>90000)return fail('MODE_ENTRY_STALE');
 const atr=avg(rows.slice(i-14,i).map((x,j)=>Math.max(x.high-x.low,Math.abs(x.high-rows[i-15+j].close),Math.abs(x.low-rows[i-15+j].close))));
 if(!(atr>0))return fail('MODE_ATR_INVALID');
 const evaluate=(p:Profile):LegacyStrategyResult=>{
 const trend=prev.close/rows[i-1-p.trend].close-1,trendStrength=Math.abs(trend)/(atr/prev.close*Math.sqrt(p.trend));
 const range=rows.slice(i-2-p.lookback,i-2),high=Math.max(...range.map(x=>x.high)),low=Math.min(...range.map(x=>x.low));
 const vol=avg(rows.slice(i-21,i-1).map(x=>x.volume));
 const side=trend>0?1:-1,closeStrength=(b.high-b.low)>0?(side===1?b.close-b.low:b.high-b.close)/(b.high-b.low):0;
 if(!(trendStrength>=.8&&closeStrength>=.65&&side*(b.close-b.open)>0&&vol>0&&b.volume>=.8*vol))return reject('MODE_REGIME_CONFIRMATION_ABSENT');
 const boundary=p.pattern==='COUNTERTREND_RECLAIM'?(side===1?low:high):(side===1?high:low);
 const extreme=side===1?Math.min(b.low,prev.low):Math.max(b.high,prev.high);
 // A failed countertrend excursion and a continuation retest are distinct hypotheses.
 const priorExtreme=side===1?prev.low:prev.high;
 const setup=p.pattern==='COUNTERTREND_RECLAIM'
   ?side*(priorExtreme-boundary)<-.1*atr&&side*(prev.close-boundary)<.2*atr&&side*(b.close-boundary)>.1*atr
   :side*(prev.close-boundary)>.2*atr&&side*((side===1?b.low:b.high)-boundary)<=.2*atr&&side*(b.close-boundary)>.15*atr;
 if(!setup)return reject('MODE_PATTERN_ABSENT');
 const stop=extreme-side*.2*atr,risk=side*(b.close-stop),target=b.close+side*p.rr*risk;
 // A minimum price excursion avoids entries dominated by modeled fees and spread.
 if(!(stop>0&&target>0&&risk>=Math.max(.6*atr,.003*b.close)&&risk<=p.maxAtr*atr))return reject('MODE_COST_OR_STOP_GEOMETRY');
 return {status:'candidate',direction:side===1?'buy':'sell',entry_low:b.close,entry_high:b.close,stop_loss:stop,tp1:target,tp2:target,risk_reward:p.rr,confidence_score:80,grade:'A',reason:p.pattern+' confirmed in directional regime; '+p.mode,rejection_reason:'',score_breakdown:{research_only:true,score_is_probability:false,mode_profile:p.mode,pattern:p.pattern,trend_strength:trendStrength,max_bars_in_trade:p.hold,atr14:atr}};
 };
 for(const id of ids){const p=cryptoModeProfile(id);out.set(id,p?evaluate(p):reject('MODE_ENTRY_SCOPE_OR_PARAMETERS'));}
 return out;
}
export function evaluateCryptoModeEntry(id:string,ctx:StrategyEvaluationContext):LegacyStrategyResult{return evaluateCryptoModeEntries(ctx,[id]).get(id)!;}
export function cryptoModeEntryDefinitions():StrategyDefinition[]{return CRYPTO_MODE_PROFILES.map(p=>({id:p.id,legacyName:p.id,version:'1.0.0',market:'crypto',lifecycle:'RESEARCH',publicationMode:'SHADOW',certification:'RESEARCH',config:{strategy_name:p.id,enabled:false,min_score:75,min_rr:Math.max(1,p.rr-.25),max_bars_in_trade:p.hold,allowed_symbols:symbols.slice(),allowed_timeframes:['15m'],params:{}},evaluate:ctx=>evaluateCryptoModeEntry(p.id,ctx)}));}
