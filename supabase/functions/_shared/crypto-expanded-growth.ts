/** Wider-universe Personal Growth candidate. Same frozen H4 pullback geometry,
 * separate versioned execution identity; historical three-asset preset unchanged.
 * An enabled watcher is not account/order authority. */
import {evaluateLaunchFamily,LAUNCH_SYMBOLS} from './launch-strategy-families.ts';
import type {StrategyDefinition,StrategyEvaluationContext,LegacyStrategyResult} from './professional-strategies.ts';
export const EXPANDED_GROWTH_ID='crypto.execution-growth-pullback-10-v1';
const rejected=(reason:string):LegacyStrategyResult=>({status:'rejected',direction:'none',entry_low:0,entry_high:0,stop_loss:0,tp1:0,tp2:0,risk_reward:0,confidence_score:0,grade:'reject',reason,rejection_reason:reason,score_breakdown:{}});
export function evaluateExpandedGrowth(ctx:StrategyEvaluationContext):LegacyStrategyResult{
 if(ctx.market!=='crypto'||ctx.timeframe!=='4h'||!LAUNCH_SYMBOLS.includes(ctx.symbol)||Object.keys(ctx.strategy_parameters??{}).length)return rejected('EXPANDED_GROWTH_SCOPE_OR_PARAMETERS');
 if(ctx.candles.some(b=>b.market_type!=='crypto'||b.instrument_type!=='USDT_PERPETUAL'||!['BINANCE_USDM_PUBLIC_API','BINANCE_USDM_KLINES'].includes(b.source)||b.source!==ctx.candles[0].source))return rejected('EXPANDED_GROWTH_NATIVE_PERPETUAL_REQUIRED');
 return evaluateLaunchFamily(ctx,'trend_pullback',48,1.5,5,192);
}
export function expandedGrowthDefinitions():StrategyDefinition[]{return [{id:EXPANDED_GROWTH_ID,legacyName:EXPANDED_GROWTH_ID,version:'1.0.0',market:'crypto',lifecycle:'RESEARCH',publicationMode:'SHADOW',certification:'RESEARCH',config:{strategy_name:EXPANDED_GROWTH_ID,enabled:false,min_score:75,min_rr:4.4,max_bars_in_trade:192,allowed_symbols:[...LAUNCH_SYMBOLS],allowed_timeframes:['4h'],params:{}},evaluate:evaluateExpandedGrowth}];}
/** Only the canonical measured-release path can enable this demo comparison.
 * Do not accept a promoted configuration that silently changes its frozen horizon or scope. */
export function expandedGrowthReleaseScope(release:any):boolean{
 const s=release?.immutable_configuration?.strategies?.find((x:any)=>x.id===EXPANDED_GROWTH_ID&&x.enabled===true);
 return release?.state==='PROMOTED'&&release.release_kind==='FORWARD_DEMO'&&release.strategy_id===EXPANDED_GROWTH_ID&&release.immutable_configuration.minSignalGrade==='A'&&s?.version==='1.0.0'&&s.maxBarsInTrade===192&&s.minScore===75&&s.minRiskReward===4.4&&Array.isArray(s.symbols)&&s.symbols.length>0&&new Set(s.symbols).size===s.symbols.length&&s.symbols.every((x:string)=>LAUNCH_SYMBOLS.includes(x))&&Array.isArray(s.timeframes)&&s.timeframes.length===1&&s.timeframes[0]==='4h'&&s.parameters?.entry_engine_version===1&&Object.keys(s.parameters).length===1;
}
