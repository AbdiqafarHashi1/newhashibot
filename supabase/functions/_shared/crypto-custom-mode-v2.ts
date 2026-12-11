/** Product-specific Crypto V2 candidates. Closed candles only; no VIP output,
 * account authority, or claimed profitability. Keep old strategy identities intact.
 */
import type {StrategyCandle,StrategyDefinition,StrategyEvaluationContext,LegacyStrategyResult} from './professional-strategies.ts';
import {atr,adx,ema,mean,high,low,directional} from './vip-engine/indicators.ts';
import type {Bar} from './vip-engine/types.ts';
export type CustomCryptoMode='PERSONAL'|'PROP_EVALUATION'|'PROP_FUNDED'|'PROP_INSTANT';
type Pattern='SR_REJECTION'|'IMPULSE_RETEST'|'VOLATILITY_BREAKOUT'|'TREND_RETEST'|'SELECTIVE_PULLBACK'|'RANGE_RECLAIM'|'QUICK_REVERSAL'|'QUICK_CONTINUATION';
type Frame='5m'|'15m'|'1h'|'4h';
type Profile={id:string;label:string;mode:CustomCryptoMode;pattern:Pattern;tf:Frame;higher:Frame;symbols:readonly string[];hold:number;reward:number;firstReward:number;maxAtr:number;family:'TREND'|'BREAKOUT'|'REVERSAL'};
const core=['BTCUSDT','ETHUSDT','SOLUSDT'] as const;
const liquid=[...core,'BNBUSDT','XRPUSDT','DOGEUSDT','AVAXUSDT','LINKUSDT','SUIUSDT','ADAUSDT'];
const row=(name:string,label:string,mode:CustomCryptoMode,pattern:Pattern,tf:Frame,higher:Frame,symbols:readonly string[],hold:number,reward:number,firstReward:number,maxAtr:number,family:Profile['family']):Profile=>({id:'crypto.custom-'+name+'-v2',label,mode,pattern,tf,higher,symbols,hold,reward,firstReward,maxAtr,family});
export const CUSTOM_CRYPTO_PROFILES:readonly Profile[]=Object.freeze([
 row('personal-sr','Personal · support/resistance rejection','PERSONAL','SR_REJECTION','5m','15m',liquid,18,2.5,1,2.4,'REVERSAL'),
 row('personal-impulse','Personal · momentum impulse retest','PERSONAL','IMPULSE_RETEST','15m','1h',liquid,16,3,1.25,2.5,'TREND'),
 row('evaluation-breakout','Evaluation · volatility expansion','PROP_EVALUATION','VOLATILITY_BREAKOUT','1h','4h',liquid,24,2.5,1.25,2.8,'BREAKOUT'),
 row('evaluation-retest','Evaluation · trend breakout retest','PROP_EVALUATION','TREND_RETEST','1h','4h',liquid,24,2.5,1.25,2.5,'TREND'),
 row('funded-pullback','Funded · selective trend pullback','PROP_FUNDED','SELECTIVE_PULLBACK','1h','4h',core,18,2,1,2,'TREND'),
 row('funded-reclaim','Funded · range rejection','PROP_FUNDED','RANGE_RECLAIM','15m','1h',core,16,2,1,2,'REVERSAL'),
 row('instant-reversal','Instant · confirmed liquidity reversal','PROP_INSTANT','QUICK_REVERSAL','15m','1h',core,8,1.8,.9,1.8,'REVERSAL'),
 row('instant-retest','Instant · controlled trend continuation','PROP_INSTANT','QUICK_CONTINUATION','15m','1h',core,8,1.8,.9,1.8,'TREND'),
]);
export const customCryptoProfile=(id:string)=>CUSTOM_CRYPTO_PROFILES.find(p=>p.id===id);
const widths:Record<Frame,number>={'5m':300000,'15m':900000,'1h':3600000,'4h':14400000};
const reject=(reason:string):LegacyStrategyResult=>({status:'rejected',direction:'none',entry_low:0,entry_high:0,stop_loss:0,tp1:0,tp2:0,risk_reward:0,confidence_score:0,grade:'reject',reason,rejection_reason:reason,score_breakdown:{}});
function checked(rows:readonly StrategyCandle[],symbol:string,tf:Frame,now:number):Bar[]{
 const w=widths[tf],bars=rows.slice(-240);
 if(bars.length<100||bars.some((b,i)=>b.symbol!==symbol||b.market_type!=='crypto'||b.timeframe!==tf||b.instrument_type!=='USDT_PERPETUAL'||!['BINANCE_USDM_PUBLIC_API','BINANCE_USDM_KLINES'].includes(b.source)||b.source!==bars[0].source||![b.open,b.high,b.low,b.close,b.volume].every(Number.isFinite)||b.low<=0||b.low>Math.min(b.open,b.close)||b.high<Math.max(b.open,b.close)||b.volume<0||Date.parse(b.open_time)%w!==0||Date.parse(b.open_time)+w>now||i>0&&Date.parse(b.open_time)-Date.parse(bars[i-1].open_time)!==w))return [];
 return bars.map(b=>({at:Date.parse(b.open_time)+w,open:b.open,high:b.high,low:b.low,close:b.close,volume:b.volume}));
}
function setup(p:Profile,b:readonly Bar[],h:readonly Bar[],a:number):number|null{
 const x=b.at(-1)!,prev=b.at(-2)!,prior=b.slice(0,-1),old=b.slice(0,-2);
 const higherTrend=ema(h,20)>ema(h,50)&&ema(h,50)>ema(h.slice(0,-4),50)&&h.at(-1)!.close>ema(h,20);
 const strength=adx(h),finish=(x.close-x.low)/(x.high-x.low),body=x.close-x.open;
 const volume=mean(prior.slice(-20).map(y=>y.volume)),rvol=x.volume/volume;
 if(!(volume>0&&body>0&&finish>=.65&&rvol>=.85))return null;
 const levelLow=low(old.slice(-24)),levelHigh=high(old.slice(-24)),edge=ema(prior,20);
 const rejectLow=prev.low<levelLow-.1*a&&x.close>levelLow+.1*a&&x.close>prev.high;
 const retest=prev.close>levelHigh+.15*a&&x.low<=levelHigh+.15*a&&x.low>=levelHigh-.45*a&&x.close>levelHigh+.1*a;
 switch(p.pattern){
 case 'SR_REJECTION':return rejectLow&&strength<35&&rvol>=1.05?Math.min(prev.low,x.low)-.18*a:null;
 case 'IMPULSE_RETEST':return higherTrend&&retest&&prev.close-prev.open>.6*a&&rvol>=1?Math.min(x.low,levelHigh)-.2*a:null;
 case 'VOLATILITY_BREAKOUT':{
  const band=prior.slice(-20),top=high(band);
  return higherTrend&&strength>=20&&high(band)-low(band)<=6*a&&x.close>top+.15*a&&x.close-top<=1.2*a&&body>.65*a&&rvol>=1.4?Math.min(x.low,top)-.25*a:null;
 }
 case 'TREND_RETEST':return higherTrend&&strength>=20&&retest&&rvol>=1.1?Math.min(x.low,levelHigh)-.25*a:null;
 case 'SELECTIVE_PULLBACK':return higherTrend&&strength>=25&&prev.close>=edge&&x.low<=edge+.1*a&&x.low>=edge-.5*a&&x.close>prev.high&&x.close-edge<=.9*a&&rvol>=1.1?Math.min(x.low,prev.low)-.25*a:null;
 case 'RANGE_RECLAIM':return strength<=22&&rejectLow&&rvol>=1.2&&body>=.4*a?Math.min(prev.low,x.low)-.2*a:null;
 case 'QUICK_REVERSAL':return strength<=24&&rejectLow&&rvol>=1.3&&finish>=.8&&body>=.5*a?Math.min(prev.low,x.low)-.15*a:null;
 case 'QUICK_CONTINUATION':return higherTrend&&strength>=23&&x.low<=edge+.1*a&&x.low>=edge-.35*a&&prev.close>=edge&&x.close>prev.high&&x.close-edge<=.65*a&&rvol>=1.2?Math.min(x.low,prev.low)-.15*a:null;
 }
}
export function evaluateCustomCrypto(id:string,ctx:StrategyEvaluationContext):LegacyStrategyResult{
 const p=customCryptoProfile(id),now=Date.parse(ctx.evaluated_at);
 if(!p||ctx.market!=='crypto'||ctx.timeframe!==p.tf||!p.symbols.includes(ctx.symbol)||!Number.isFinite(now)||Object.keys(ctx.strategy_parameters??{}).length)return reject('CUSTOM_CRYPTO_SCOPE');
 const b=checked(ctx.candles,ctx.symbol,p.tf,now),h=checked(ctx.higher_timeframe_candles??[],ctx.symbol,p.higher,now);
 if(!b.length||!h.length||ctx.candles[0]?.source!==ctx.higher_timeframe_candles?.[0]?.source||now-b.at(-1)!.at>90000||now-h.at(-1)!.at>=widths[p.higher])return reject('CUSTOM_CRYPTO_FRESH_NATIVE_CONTEXT_REQUIRED');
 const a=atr(b.slice(0,-1));if(!(a>0))return reject('CUSTOM_CRYPTO_ATR');
 const entry=b.at(-1)!.close,matches:{side:1|-1;stop:number}[]=[];
 for(const side of [1,-1] as const){
  const d=side===1?'LONG':'SHORT',stop=setup(p,directional(b,d),directional(h,d),a);
  if(stop!==null)matches.push({side,stop:stop*side});
 }
 if(matches.length!==1)return reject(matches.length?'CUSTOM_CRYPTO_AMBIGUOUS':'CUSTOM_CRYPTO_TRIGGER_ABSENT');
 const {side,stop}=matches[0],risk=side*(entry-stop),tp1=entry+side*risk*p.firstReward,tp2=entry+side*risk*p.reward;
 // Friction buffer and maximum stop distance are fixed, not a leverage knob.
 if(![entry,stop,tp1,tp2].every(n=>Number.isFinite(n)&&n>0)||risk<Math.max(.45*a,.003*entry)||risk>p.maxAtr*a)return reject('CUSTOM_CRYPTO_COST_OR_STOP_GEOMETRY');
 return {status:'candidate',direction:side===1?'buy':'sell',entry_low:entry,entry_high:entry,stop_loss:stop,tp1,tp2,risk_reward:p.reward,confidence_score:80,grade:'A',reason:p.label,rejection_reason:'',score_breakdown:{custom_demo_candidate:true,score_is_probability:false,mode:p.mode,pattern:p.pattern,max_bars_in_trade:p.hold,atr14:a}};
}
export function customCryptoDefinitions():StrategyDefinition[]{
 return CUSTOM_CRYPTO_PROFILES.map(p=>({id:p.id,legacyName:p.id,version:'1.0.0',market:'crypto',lifecycle:'RESEARCH',publicationMode:'SHADOW',certification:'RESEARCH',config:{strategy_name:p.id,enabled:false,min_score:75,min_rr:p.reward-.2,max_bars_in_trade:p.hold,allowed_symbols:[...p.symbols],allowed_timeframes:[p.tf],params:{}},evaluate:ctx=>evaluateCustomCrypto(p.id,ctx)}));
}
export function customCryptoReleaseScope(release:any):boolean{
 const p=customCryptoProfile(release?.strategy_id),f=release?.immutable_configuration;
 const s=Array.isArray(f?.strategies)?f.strategies.find((x:any)=>x.id===p?.id&&x.enabled===true):undefined;
 return !!p&&release?.state==='PROMOTED'&&release.release_kind==='FORWARD_DEMO'&&f?.minSignalGrade==='A'&&s?.version==='1.0.0'&&s.maxBarsInTrade===p.hold&&s.minScore===75&&s.minRiskReward===p.reward-.2&&Array.isArray(s.symbols)&&s.symbols.length===p.symbols.length&&new Set(s.symbols).size===s.symbols.length&&s.symbols.every((x:string)=>p.symbols.includes(x))&&Array.isArray(s.timeframes)&&s.timeframes.length===1&&s.timeframes[0]===p.tf&&s.parameters?.entry_engine_version===1&&Object.keys(s.parameters).length===1;
}
