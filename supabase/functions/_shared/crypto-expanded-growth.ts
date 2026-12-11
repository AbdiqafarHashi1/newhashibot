/** Frozen native H4 pullback research identities. Never authorize live execution.
 * The twenty-asset candidate is nominated on the hourly proxy and requires
 * its own exact measured FORWARD_DEMO release before it is selectable. */
import {evaluateLaunchFamily,LAUNCH_SYMBOLS} from './launch-strategy-families.ts';
import type {StrategyDefinition,StrategyEvaluationContext,LegacyStrategyResult} from './professional-strategies.ts';
export const EXPANDED_GROWTH_ID='crypto.execution-growth-pullback-10-v1';
export const EXPANDED_GROWTH_20_ID='crypto.execution-growth-pullback-20-v1';
export const EXPANDED_GROWTH_20_SYMBOLS=['BTCUSDT','ETHUSDT','SOLUSDT','XRPUSDT','BNBUSDT','DOGEUSDT','AVAXUSDT','LINKUSDT','SUIUSDT','ADAUSDT','1000PEPEUSDT','APTUSDT','1000SHIBUSDT','SEIUSDT','NEARUSDT','UNIUSDT','BCHUSDT','AAVEUSDT','INJUSDT','LTCUSDT'] as const;
export function isExpandedGrowthId(id:string){return id===EXPANDED_GROWTH_ID||id===EXPANDED_GROWTH_20_ID;}
const scope=(id:string):readonly string[]=>id===EXPANDED_GROWTH_20_ID?EXPANDED_GROWTH_20_SYMBOLS:LAUNCH_SYMBOLS;
const rejected=(reason:string):LegacyStrategyResult=>({status:'rejected',direction:'none',entry_low:0,entry_high:0,stop_loss:0,tp1:0,tp2:0,risk_reward:0,confidence_score:0,grade:'reject',reason,rejection_reason:reason,score_breakdown:{}});
function evaluateScopedGrowth(ctx:StrategyEvaluationContext,id:string):LegacyStrategyResult{
 const allowed=scope(id);
 if(ctx.market!=='crypto'||ctx.timeframe!=='4h'||!allowed.includes(ctx.symbol)||Object.keys(ctx.strategy_parameters??{}).length)return rejected('EXPANDED_GROWTH_SCOPE_OR_PARAMETERS');
 if(ctx.candles.some(b=>b.market_type!=='crypto'||b.instrument_type!=='USDT_PERPETUAL'||!['BINANCE_USDM_PUBLIC_API','BINANCE_USDM_KLINES'].includes(b.source)||b.source!==ctx.candles[0].source))return rejected('EXPANDED_GROWTH_NATIVE_PERPETUAL_REQUIRED');
 return evaluateLaunchFamily(ctx,'trend_pullback',48,1.5,5,192,allowed);
}
export function evaluateExpandedGrowth(ctx:StrategyEvaluationContext):LegacyStrategyResult{return evaluateScopedGrowth(ctx,EXPANDED_GROWTH_ID);}
export function expandedGrowthDefinitions():StrategyDefinition[]{return [EXPANDED_GROWTH_ID,EXPANDED_GROWTH_20_ID].map(id=>({id,legacyName:id,version:'1.0.0',market:'crypto',lifecycle:'RESEARCH',publicationMode:'SHADOW',certification:'RESEARCH',config:{strategy_name:id,enabled:false,min_score:75,min_rr:4.4,max_bars_in_trade:192,allowed_symbols:[...scope(id)],allowed_timeframes:['4h'],params:{}},evaluate:ctx=>evaluateScopedGrowth(ctx,id)}));}
export function expandedGrowthReleaseScope(release:any):boolean{
 const id=release?.strategy_id;
 if(!isExpandedGrowthId(id))return false;
 const allowed=scope(id),s=release?.immutable_configuration?.strategies?.find((x:any)=>x.id===id&&x.enabled===true);
 return release?.state==='PROMOTED'&&release.release_kind==='FORWARD_DEMO'&&release.immutable_configuration.minSignalGrade==='A'&&s?.version==='1.0.0'&&s.maxBarsInTrade===192&&s.minScore===75&&s.minRiskReward===4.4&&Array.isArray(s.symbols)&&s.symbols.length>0&&new Set(s.symbols).size===s.symbols.length&&s.symbols.every((x:string)=>allowed.includes(x))&&(id!==EXPANDED_GROWTH_20_ID||s.symbols.length===allowed.length)&&Array.isArray(s.timeframes)&&s.timeframes.length===1&&s.timeframes[0]==='4h'&&s.parameters?.entry_engine_version===1&&Object.keys(s.parameters).length===1;
}
