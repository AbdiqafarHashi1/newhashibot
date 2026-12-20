import type {StrategyCandidate} from './strategy-gpt-candidates.ts';
import type {StrategyContextInput, StrategyContextResponse, StrategyContextReview, StrategyContextObservation} from './strategy-gpt-context.ts';
import type {Bar} from './vip-engine/types.ts';

export interface PriorView {
  observationId:string; asOf:number; closedAt:number; close:number;
  regime:StrategyContextReview['regime']; study:string;
}
type Chart=StrategyContextObservation;
const studyFrame=(study:string)=>study.startsWith('SCALP:')?'5m':study.startsWith('SWING:')?'1h':'15m';

// The caller verifies the previous receipt before projecting it. Only an
// observation from the same source and frame can carry one previous view.
export function recentViews(previous:StrategyContextInput,response:StrategyContextResponse,
 charts:readonly Chart[]):PriorView[]{
 const views:PriorView[]=[];
 for(const row of response.reviews){
  const study=row.market==='crypto'?row.study??'NONE':'NONE';
  const prior=previous.observations.filter(o=>o.symbol===row.symbol&&o.identity===row.sourceIdentity
   &&row.evidenceIds.includes(o.id));
  const anchor=prior.find(o=>o.frame===studyFrame(study))??(study==='NONE'?prior[0]:undefined);
  if(!anchor)continue;
  const o=charts.find(o=>o.symbol===anchor.symbol&&o.frame===anchor.frame&&o.channel===anchor.channel&&
   o.source===anchor.source&&o.sourceSymbol===anchor.sourceSymbol&&o.provider===anchor.provider&&
   o.identity===anchor.identity&&o.priceBasis===anchor.priceBasis&&o.closedAt>=anchor.closedAt);
  if(o)views.push({observationId:o.id,asOf:Date.parse(previous.asOf),closedAt:anchor.closedAt,
   close:anchor.facts.lastClose,regime:row.regime,study});
 }
 return views;
}

export function reviewFocus(c:Pick<StrategyCandidate,'market'|'track'|'strategyId'|'side'|'evidence'|'stop'>,
 bars:readonly Bar[],cost:number|null,entry?:number|null){
 if(c.market!=='crypto'||c.strategyId!=='TREND_PULLBACK')return;
 if(c.track==='SWING'&&c.evidence.trigger==='FOUR_HOUR_PULLBACK')return 'FOUR_HOUR_PULLBACK';
 // For expensive 5m continuations check whether the last four closes
 // still oppose the claimed hourly trend. One quarter of the modeled loss
 // including friction corresponds to cost > one third of stop distance.
 if(c.track==='SCALP'&&entry&&cost&&bars.length>=5&&3*cost>Math.abs(entry-c.stop)&&
    (c.side==='buy'?1:-1)*(bars.at(-1)!.close-bars.at(-5)!.close)<=0)return 'OPPOSED_SCALP';
 if(c.track!=='INTRADAY'||!cost||cost<=0||bars.length<2)return;
 const last=bars.at(-1)!,prior=bars.at(-2)!,d=c.side==='buy'?1:-1;
 if(d*(last.close-prior.close)<cost&&d*(last.close-(d===1?prior.high:prior.low))<=0)
  return 'INSIDE_PULLBACK';
}

// Project only the signed market evidence for the model. The entire original
// input, including the account-independent catalog, is bound to the receipt.
export function compactReview(input:StrategyContextInput){
 const {consumerCatalog,observations,learning,setupPolicy,...rest}=input;
 const fields=Object.keys(learning?.rows[0]??{}).sort();
 const ohlc=(b:Pick<Bar,'at'|'open'|'high'|'low'|'close'>)=>[b.at,b.open,b.high,b.low,b.close];
 const ratio=(x:number)=>+x.toFixed(3);
 return {...rest,observations:observations.map(({bars,...o})=>({...o,bars:bars.map(b=>[...ohlc(b),b.volume])})),
  ...(learning?{learning:{...learning,fields,rows:learning.rows.map(row=>fields.map(k=>row[k as keyof typeof row]))}}:{}),
  setupPolicy:{...setupPolicy,structure:setupPolicy!.structure.map(({tape,...s})=>tape?
   {...s,tape:{...tape,blocks:tape.blocks.map(ohlc)}}:s),
   current:setupPolicy!.current!.map(row=>{
    const {bars}=observations.find(o=>o.id===row.observationId)!;
    const last=bars.at(-1)!,prior=bars.at(-2)!,d=row.entry>row.stop?1:-1;
    const risk=Math.abs(row.entry-row.stop);
    return {...row,costR:ratio(row.cost/risk),moveCosts:ratio(d*(last.close-prior.close)/row.cost),
     clearsWick:d*(last.close-(d===1?prior.high:prior.low))>0,
     afterCostRR:ratio((Math.abs(row.entry-row.target)-row.cost)/(risk+row.cost))};
   })}};
}

export const TRACK_GUIDE=`Review each symbol and source independently as HashiBot's context critic. Use only the supplied closed bars in time,open,high,low,close,volume order. tape.blocks omit volume and contain completed UTC aggregates only. Return one concise review per source-symbol. Cite actual observation IDs. No invented news, prices, changes to levels, execution, performance claims or quotas.
Decide SCALP, INTRADAY and SWING separately in setups. Each named array contains only supported TRACK:FAMILY:side combinations for that horizon, empty on failure or disabled. Use APPROVE if any qualify and give the unions of tracks, families and sides. Otherwise HOLD with empty arrays and a specific conflict. Rank relatively with 1 strongest. An approval grants bounded permission only for a later deterministic trigger. Review viable future triggers even if current is empty. For every supported track cite its matching chart when available. A short-term failure alone cannot veto another horizon. Independently compare both directions and each market, including forex and gold. Do not assume missing data is evidence. Context expires in 45 minutes. Always reassess previous regime and paper study against the new close and structure. Prior views are neither permissions nor evidence of profit.
TREND_PULLBACK resumes toward an observed extreme. BREAKOUT_RETEST holds a prior break. FAILED_BREAKOUT sweeps and reclaims a range edge. Structure is aligned by observation. Change, room to prior 20-bar boundaries and wicks are in asset ATR units. Negative room means a break. Signed efficiency12 near zero indicates churn. reserveBps is a modeled cost floor where available. Learning rows follow fields. Compare current published, held, local and reward groups after costs for this market and track. Deltas are paper alternatives. Small or overlapping samples and prior versions are weak evidence. Never authorize on history alone.
SCALP uses 5m with completed hour and value. Seek the first resumption, a defended retest or a clear sweep with room. For quoted crypto require stop distance >= twice cost and gross reward >= stop distance plus twice cost. Avoid fee-dominated chases. OPPOSED_SCALP is an expensive continuation still facing contrary four-bar movement. Require fresh evidence that the correction ended. INTRADAY uses 15m with 1h direction and completed 4h levels. Compare a continuing rebound with a shallow rejection. pressure.run is the preceding signed streak. Require independent current rejection evidence against four or more closes after a shallow sweep under 0.2 ATR without a closing break. moveCosts is directional close-to-close movement in units of round-trip cost, costR is cost divided by risk. For INSIDE_PULLBACK require independent structural support for resumption. Hold that setup if only the prior trend supports it. Give the decisive level or conflict.
SWING is enabled independently for 48 hourly bars where listed. Check 1h structure and completed 4h progression for pullbacks, later first retests and failed breaks. FOUR_HOUR_PULLBACK requires rising highs, lows and closes, correction into the lower half holding the low and bullish hourly recovery into the top 40% of the trigger bar, mirrored for sell. Assess room to the observed extreme. Ignore unfinished blocks. Do not require a daily chart. No automatic preference for faster trades.`;
