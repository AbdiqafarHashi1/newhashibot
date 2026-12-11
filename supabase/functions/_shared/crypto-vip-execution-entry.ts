/** Closed-bar adapter to the existing VIP EMA scalp. Independent measured-release
 * identity; no Telegram dependency, no order or promotion authority. */
import {trendRetestRule} from './vip-engine/trend-retest.ts';
import {atr,directional,sign} from './vip-engine/indicators.ts';
import type {Bar,Context} from './vip-engine/types.ts';
import type {StrategyDefinition,StrategyEvaluationContext,LegacyStrategyResult} from './professional-strategies.ts';
export const VIP_EXECUTION_SCALP_ID='crypto.execution-vip-ema-scalp-v1';
const width=900000,rule=trendRetestRule('vip_crypto',false);
const rejected=(reason:string):LegacyStrategyResult=>({status:'rejected',direction:'none',entry_low:0,entry_high:0,stop_loss:0,tp1:0,tp2:0,risk_reward:0,confidence_score:0,grade:'NONE',reason,rejection_reason:reason,score_breakdown:{score_is_probability:false}});
export function evaluateVipExecutionScalp(ctx:StrategyEvaluationContext):LegacyStrategyResult {
 const now=Date.parse(ctx.evaluated_at),rows=ctx.candles;
 if(ctx.market!=='crypto'||ctx.symbol!=='SOLUSDT'||ctx.timeframe!=='15m')return rejected('VIP_EXECUTION_SCOPE_MISMATCH');
 if(Object.keys(ctx.strategy_parameters??{}).length)return rejected('FROZEN_VIP_PARAMETERS_REQUIRED');
 if(!Number.isFinite(now)||rows.length<100||rows.some((b,i)=>b.symbol!==ctx.symbol||b.market_type!=='crypto'||b.timeframe!=='15m'||b.instrument_type!=='USDT_PERPETUAL'||!['BINANCE_USDM_PUBLIC_API','BINANCE_USDM_KLINES'].includes(b.source)||b.source!==rows[0].source||![b.open,b.high,b.low,b.close,b.volume].every(Number.isFinite)||b.low<=0||b.low>Math.min(b.open,b.close)||b.high<Math.max(b.open,b.close)||b.volume<0||Date.parse(b.open_time)%width!==0||Date.parse(b.open_time)+width>now||i>0&&Date.parse(b.open_time)-Date.parse(rows[i-1].open_time)!==width))return rejected('CONTIGUOUS_CLOSED_PERPETUAL_REQUIRED');
 const raw:Bar[]=rows.slice(-240).map(b=>({at:Date.parse(b.open_time)+width,open:b.open,high:b.high,low:b.low,close:b.close,volume:b.volume}));
 if(now-raw.at(-1)!.at>90000)return rejected('FRESH_NATIVE_EXECUTION_HISTORY_REQUIRED');
 const matches=[];
 for(const direction of ['LONG','SHORT'] as const){
  const oriented=directional(raw,direction),s=sign(direction);
  const context=(bars:readonly Bar[]):Context=>({bars:tf=>tf==='15m'?bars:[],dxy:[],rows:bars,p:bars.slice(0,-1),b:bars.at(-1)!,at:bars.at(-1)!.at,atr:atr(bars.slice(-21)),params:{buffer:.5,volume:1.5,adx:25,tp1:.85},direction});
  const prior=context(oriented.slice(0,-1)),current=context(oriented),setup=rule.setup(prior);
  if(!setup||!(prior.atr>0&&current.atr>0))continue;
  const projected=setup.entry+rule.signalMode!.targetR*(setup.entry-setup.invalidation);
  // VIP watch would cancel if the projected target had already traded before confirmation.
  if(current.b.high>=projected)continue;
  const stop=rule.confirm(current,setup,1);
  if(stop===undefined||stop>=current.b.close)continue;
  const entry=current.b.close*s,sl=stop*s,target=(current.b.close+rule.signalMode!.targetR*(current.b.close-stop))*s;
  if(![entry,sl,target].every(x=>Number.isFinite(x)&&x>0))continue;
  matches.push({entry,sl,target,direction});
 }
 if(matches.length!==1)return rejected(matches.length?'VIP_EXECUTION_DIRECTION_AMBIGUOUS':'VIP_EMA_CONFIRMATION_ABSENT');
 const m=matches[0];return {status:'candidate',direction:m.direction==='LONG'?'buy':'sell',entry_low:m.entry,entry_high:m.entry,stop_loss:m.sl,tp1:m.target,tp2:m.target,risk_reward:rule.signalMode!.targetR,confidence_score:80,grade:'A',reason:'SOL M15 EMA pullback and closed-candle reclaim; independent execution candidate.',rejection_reason:'',score_breakdown:{max_bars_in_trade:4,score_is_probability:false,source_strategy:'CR-EMA-SCALP',source_version:'1.0.0'}};
}
export function vipExecutionEntryDefinitions():StrategyDefinition[]{return [{id:VIP_EXECUTION_SCALP_ID,legacyName:VIP_EXECUTION_SCALP_ID,version:'1.0.0',market:'crypto',lifecycle:'RESEARCH',publicationMode:'SHADOW',certification:'RESEARCH',config:{strategy_name:VIP_EXECUTION_SCALP_ID,enabled:false,min_score:75,min_rr:1,max_bars_in_trade:4,allowed_symbols:['SOLUSDT'],allowed_timeframes:['15m'],params:{}},evaluate:evaluateVipExecutionScalp}];}
