/** Purpose-built Crypto strategy candidates. Closed-bar rules only.
 * Unmeasured; never grant order authority. Each mode has a distinct identity.
 */
import type {StrategyDefinition,StrategyEvaluationContext,StrategyCandle,LegacyStrategyResult} from './professional-strategies.ts';
import {EXPANDED_GROWTH_20_SYMBOLS} from './crypto-expanded-growth.ts';
export type CustomCryptoMode='PERSONAL'|'PROP_EVALUATION'|'PROP_FUNDED'|'PROP_INSTANT';
type Pattern='SWEEP'|'IMPULSE'|'COMPRESSION'|'RETEST'|'VALUE'|'EXHAUSTION'|'RANGE_RECLAIM'|'TREND_RETEST';
type Frame='5m'|'15m'|'1h'|'4h';
type Rule={id:string;label:string;mode:CustomCryptoMode;pattern:Pattern;tf:Frame;higher:Frame;symbols:readonly string[];rr:number;hold:number;stopMax:number;riskCeilingPct:number;family:'TREND'|'REVERSAL'|'BREAKOUT'};
const core=['BTCUSDT','ETHUSDT','SOLUSDT'] as const;
const liquid=['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT','LINKUSDT','AVAXUSDT','ADAUSDT','DOGEUSDT','LTCUSDT'] as const;
export const CUSTOM_CRYPTO_RULES:readonly Rule[]=[
 {id:'crypto.custom-personal-sr-sweep-v1',label:'Personal · support/resistance sweep',mode:'PERSONAL',pattern:'SWEEP',tf:'5m',higher:'15m',symbols:liquid,rr:2.2,hold:18,stopMax:2.4,riskCeilingPct:2,family:'REVERSAL'},
 {id:'crypto.custom-personal-impulse-v1',label:'Personal · momentum continuation',mode:'PERSONAL',pattern:'IMPULSE',tf:'15m',higher:'1h',symbols:EXPANDED_GROWTH_20_SYMBOLS,rr:3,hold:24,stopMax:3,riskCeilingPct:2,family:'TREND'},
 {id:'crypto.custom-evaluation-compression-v1',label:'Two-Step · volatility expansion',mode:'PROP_EVALUATION',pattern:'COMPRESSION',tf:'1h',higher:'4h',symbols:liquid,rr:2.5,hold:36,stopMax:2.8,riskCeilingPct:1.25,family:'BREAKOUT'},
 {id:'crypto.custom-evaluation-break-retest-v1',label:'Two-Step · confirmed breakout retest',mode:'PROP_EVALUATION',pattern:'RETEST',tf:'1h',higher:'4h',symbols:liquid,rr:2.2,hold:30,stopMax:2.5,riskCeilingPct:1.25,family:'TREND'},
 {id:'crypto.custom-funded-value-pullback-v1',label:'Funded · selective trend value pullback',mode:'PROP_FUNDED',pattern:'VALUE',tf:'1h',higher:'4h',symbols:core,rr:2,hold:24,stopMax:2.2,riskCeilingPct:.5,family:'TREND'},
 {id:'crypto.custom-funded-exhaustion-v1',label:'Funded · range exhaustion reclaim',mode:'PROP_FUNDED',pattern:'EXHAUSTION',tf:'1h',higher:'4h',symbols:core,rr:1.8,hold:18,stopMax:2,riskCeilingPct:.5,family:'REVERSAL'},
 {id:'crypto.custom-instant-range-reclaim-v1',label:'Instant · short range reclaim',mode:'PROP_INSTANT',pattern:'RANGE_RECLAIM',tf:'15m',higher:'1h',symbols:core,rr:1.6,hold:8,stopMax:1.8,riskCeilingPct:.35,family:'REVERSAL'},
 {id:'crypto.custom-instant-trend-retest-v1',label:'Instant · low-excursion trend retest',mode:'PROP_INSTANT',pattern:'TREND_RETEST',tf:'15m',higher:'1h',symbols:core,rr:1.8,hold:12,stopMax:2,riskCeilingPct:.35,family:'TREND'},
];
export const customCryptoRule=(id:string)=>CUSTOM_CRYPTO_RULES.find(r=>r.id===id);
export const customCryptoModeAllowed=(id:string,mode:string)=>customCryptoRule(id)?.mode===mode;
const width=(tf:Frame)=>({'5m':300000,'15m':900000,'1h':3600000,'4h':14400000})[tf];
const avg=(x:readonly number[])=>x.reduce((a,b)=>a+b,0)/x.length;
const ema=(x:readonly number[],n:number)=>x.reduce((v,p)=>v+2*(p-v)/(n+1),x[0]);
const hi=(x:readonly StrategyCandle[])=>Math.max(...x.map(b=>b.high));
const lo=(x:readonly StrategyCandle[])=>Math.min(...x.map(b=>b.low));
const atr=(x:readonly StrategyCandle[])=>avg(x.slice(-15,-1).map((b,i)=>Math.max(b.high-b.low,Math.abs(b.high-x[x.length-16+i].close),Math.abs(b.low-x[x.length-16+i].close))));
const reject=(reason:string):LegacyStrategyResult=>({status:'rejected',direction:'none',entry_low:0,entry_high:0,stop_loss:0,tp1:0,tp2:0,risk_reward:0,confidence_score:0,grade:'reject',reason,rejection_reason:reason,score_breakdown:{unmeasured:true}});
const acceptedSources=['BINANCE_USDM_PUBLIC_API','BINANCE_USDM_KLINES'];
function valid(rows:readonly StrategyCandle[],symbol:string,tf:Frame,now:number,minimum:number,fresh:number){
 const w=width(tf);if(rows.length<minimum||rows.length>1000)return false;
 const last=Date.parse(rows.at(-1)!.open_time)+w;
 return Number.isFinite(last)&&now>=last&&now-last<fresh&&rows.every((b,i)=>{
 const t=Date.parse(b.open_time);return Number.isFinite(t)&&t%w===0&&t+w<=now&&b.symbol===symbol&&b.market_type==='crypto'&&b.timeframe===tf&&b.instrument_type==='USDT_PERPETUAL'&&acceptedSources.includes(b.source)&&b.source===rows[0].source&&[b.open,b.high,b.low,b.close,b.volume].every(Number.isFinite)&&b.low>0&&b.low<=Math.min(b.open,b.close)&&b.high>=Math.max(b.open,b.close)&&b.volume>=0&&(!i||t-Date.parse(rows[i-1].open_time)===w);
 });
}
function signed(rows:readonly StrategyCandle[],side:1|-1):StrategyCandle[]{return side===1?[...rows]:rows.map(b=>({...b,open:-b.open,close:-b.close,high:-b.low,low:-b.high}));}
export function evaluateCustomCrypto(id:string,ctx:StrategyEvaluationContext):LegacyStrategyResult{
 const r=customCryptoRule(id),now=Date.parse(ctx.evaluated_at);
 if(!r||ctx.market!=='crypto'||ctx.timeframe!==r.tf||!r.symbols.includes(ctx.symbol)||!Number.isFinite(now)||Object.keys(ctx.strategy_parameters??{}).length)return reject('CUSTOM_SCOPE_OR_PARAMETERS');
 const raw=ctx.candles.slice(-240),higher=ctx.higher_timeframe_candles?.slice(-240)??[];
 if(!valid(raw,ctx.symbol,r.tf,now,100,Math.min(width(r.tf),90000))||!valid(higher,ctx.symbol,r.higher,now,80,width(r.higher)))return reject('CUSTOM_FRESH_NATIVE_CLOSED_HISTORY_REQUIRED');
 if(raw[0].source!==higher[0].source)return reject('CUSTOM_SOURCE_MISMATCH');
 const a=atr(raw),b=raw.at(-1)!;
 if(!(a>0&&b.close>0))return reject('CUSTOM_ATR_INVALID');
 const vr=b.volume/avg(raw.slice(-21,-1).map(x=>x.volume));
 if(!Number.isFinite(vr)||vr<.8||b.high-b.low>3.5*a||a/b.close<.001)return reject('CUSTOM_LIQUIDITY_OR_SHOCK_FILTER');
 const setups:{side:1|-1;stop:number;level:number}[]=[];
 for(const side of [1,-1] as const){
  const x=signed(raw,side),h=signed(higher,side),c=x.at(-1)!,p=x.at(-2)!;
  const strength=(c.close-c.low)/Math.max(c.high-c.low,1e-12);
  const f=ema(h.map(y=>y.close),20),slow=ema(h.map(y=>y.close),50);
  const trend=f>slow&&h.at(-1)!.close>f,rangeRegime=Math.abs(f-slow)<1.3*atr(higher);
  const band=x.slice(-23,-3),top=hi(band),bottom=lo(band),fast=ema(x.slice(0,-1).map(y=>y.close),20);
  let stop=NaN,level=NaN;
  if(r.pattern==='SWEEP'&&strength>.72&&c.close>c.open&&c.low<bottom-.1*a&&c.close>bottom+.08*a&&c.close>p.close&&vr>=1.1){
    level=bottom;stop=c.low-.2*a;
  }
  if(r.pattern==='IMPULSE'&&trend&&p.close>p.open&&p.close-p.open>.8*a&&p.close>top&&c.low>=top-.3*a&&c.close>p.high&&c.close-p.close<1.2*a&&vr>=1.1){
    level=top;stop=Math.min(c.low,p.low)-.2*a;
  }
  if(r.pattern==='COMPRESSION'&&trend&&top-bottom<3.2*a&&c.close>top+.2*a&&strength>.7&&vr>=1.5&&c.close-top<1.2*a){
    level=top;stop=Math.max(bottom,c.close-2.1*a)-.1*a;
  }
  if(r.pattern==='RETEST'&&trend&&p.close>top+.15*a&&c.low<top+.2*a&&c.low>top-.5*a&&c.close>top+.1*a&&strength>.65){
    level=top;stop=Math.min(c.low,top)-.25*a;
  }
  if(r.pattern==='VALUE'&&trend&&p.close>fast&&c.low<fast&&c.close>fast&&c.close>p.high&&strength>.7&&vr>=1&&c.close-fast<.7*a){
    level=fast;stop=Math.min(c.low,p.low)-.25*a;
  }
  if(r.pattern==='EXHAUSTION'&&rangeRegime&&p.low<bottom-.25*a&&p.close<bottom&&c.close>bottom+.1*a&&strength>.75&&vr>=1.25){
    level=bottom;stop=Math.min(p.low,c.low)-.2*a;
  }
  const narrow=x.slice(-15,-1),edge=lo(narrow);
  if(r.pattern==='RANGE_RECLAIM'&&rangeRegime&&hi(narrow)-edge<3.5*a&&c.low<edge-.12*a&&c.close>edge+.12*a&&strength>.8&&vr>=1.2){
    level=edge;stop=c.low-.15*a;
  }
  if(r.pattern==='TREND_RETEST'&&trend&&p.close>top+.1*a&&c.low<=top+.1*a&&c.low>=top-.2*a&&c.close>top+.15*a&&c.close>c.open&&strength>.75&&vr>=1.1){
    level=top;stop=c.low-.15*a;
  }
  const risk=c.close-stop;
  if(Number.isFinite(stop)&&risk>=Math.max(.45*a,.0025*b.close)&&risk<=r.stopMax*a) setups.push({side,stop:side*stop,level:side*level});
 }
 if(setups.length!==1)return reject(setups.length?'CUSTOM_AMBIGUOUS_DIRECTION':'CUSTOM_ENTRY_ABSENT');
 const {side,stop,level}=setups[0],entry=b.close,risk=side*(entry-stop),target=entry+side*r.rr*risk;
 if(!(stop>0&&target>0&&risk>0))return reject('CUSTOM_INVALID_GEOMETRY');
 // Fixed full-position target for the execution candidate. Partial/basket
 // variants need explicit venue support and separate execution identities.
 return {status:'candidate',direction:side===1?'buy':'sell',entry_low:entry,entry_high:entry,stop_loss:stop,tp1:target,tp2:target,risk_reward:r.rr,confidence_score:80,grade:'A',reason:r.label,rejection_reason:'',score_breakdown:{unmeasured:true,score_is_probability:false,mode:r.mode,pattern:r.pattern,level,volume_ratio:vr,atr14:a,max_bars_in_trade:r.hold}};
}
export function customCryptoDefinitions():StrategyDefinition[]{return CUSTOM_CRYPTO_RULES.map(r=>({id:r.id,legacyName:r.id,version:'1.0.0',market:'crypto',lifecycle:'RESEARCH',publicationMode:'SHADOW',certification:'RESEARCH',config:{strategy_name:r.id,enabled:false,min_score:75,min_rr:r.rr-.2,max_bars_in_trade:r.hold,allowed_symbols:[...r.symbols],allowed_timeframes:[r.tf],params:{}},evaluate:ctx=>evaluateCustomCrypto(r.id,ctx)}));}
/** These versions may never obtain a live release through the generic route. */
export function customCryptoReleaseScope(release:any):boolean{
 const r=customCryptoRule(release?.strategy_id);if(!r||release?.state!=='PROMOTED'||release.release_kind!=='FORWARD_DEMO')return false;
 const config=release.immutable_configuration,s=config?.strategies?.find((x:any)=>x.id===r.id&&x.enabled===true);
 return config?.minSignalGrade==='A'&&s?.version==='1.0.0'&&s.maxBarsInTrade===r.hold&&s.minScore===75&&s.minRiskReward===r.rr-.2&&Array.isArray(s.symbols)&&s.symbols.length>0&&new Set(s.symbols).size===s.symbols.length&&s.symbols.every((x:string)=>r.symbols.includes(x))&&Array.isArray(s.timeframes)&&s.timeframes.length===1&&s.timeframes[0]===r.tf&&s.parameters?.entry_engine_version===1&&Object.keys(s.parameters).length===1;
}
