/** Frozen development challengers. Shared production contracts, no activation grant. */
import type {LegacyStrategyResult, StrategyCandle, StrategyDefinition, StrategyEvaluationContext} from './professional-strategies.ts';
import {LAUNCH_SYMBOLS} from './launch-strategy-families.ts';

export const MISSION_CRYPTO_CONFIGS = Object.freeze([
  {id:'crypto.m1-volume-ignition-15m-v1', timeframe:'15m', hold:24, stop:1.5, rr:3},
  {id:'crypto.m1-relative-momentum-4h-v1', timeframe:'4h', hold:36, stop:2, rr:4},
  {id:'crypto.m1-swing-continuation-4h-v1', timeframe:'4h', hold:36, stop:2, rr:3},
] as const);
export type MissionCryptoId = typeof MISSION_CRYPTO_CONFIGS[number]['id'];
type Peers = Readonly<Record<string, readonly StrategyCandle[]>>;
const reject = (reason:string):LegacyStrategyResult => ({status:'rejected',direction:'none',entry_low:0,entry_high:0,stop_loss:0,tp1:0,tp2:0,risk_reward:0,confidence_score:0,grade:'reject',reason,rejection_reason:reason,score_breakdown:{research_only:true}});
const median = (xs:number[]) => {const s=[...xs].sort((a,b)=>a-b);return s.length%2?s[(s.length-1)/2]:(s[s.length/2-1]+s[s.length/2])/2;};
function closed(rows:readonly StrategyCandle[], symbol:string, tf:string, at:number) {
  const width=tf==='4h'?14400000:900000;
  if(rows.length<200||!Number.isFinite(at))return false;
  return rows.every((b,i)=>b.symbol===symbol&&b.market_type==='crypto'&&b.timeframe===tf&&b.instrument_type==='USDT_PERPETUAL'
    &&['BINANCE_USDM_PUBLIC_API','BINANCE_USDM_KLINES'].includes(b.source)
    &&[b.open,b.high,b.low,b.close,b.volume,b.quote_volume].every(v=>typeof v==='number'&&Number.isFinite(v)&&v>=0)
    &&b.low>0&&b.low<=Math.min(b.open,b.close)&&b.high>=Math.max(b.open,b.close)
    &&Number.isFinite(Date.parse(b.open_time))&&Date.parse(b.open_time)%width===0
    &&Date.parse(b.open_time)+width<=at&&(i===0||Date.parse(b.open_time)-Date.parse(rows[i-1].open_time)===width))
    &&Date.parse(rows.at(-1)!.open_time)+width===at;
}
function features(rows:readonly StrategyCandle[]) {
  // Explicit fixed 200-bar seed keeps batch/live prefix behavior identical.
  const r=rows.slice(-200);let fast=r[0].close,slow=fast,atr=r[0].high-r[0].low;
  for(let i=1;i<r.length;i++) {
    fast+=2/49*(r[i].close-fast);slow+=2/145*(r[i].close-slow);
    const tr=Math.max(r[i].high-r[i].low,Math.abs(r[i].high-r[i-1].close),Math.abs(r[i].low-r[i-1].close));atr+=(tr-atr)/14;
  }
  return {r,fast,slow,atr};
}
export function evaluateMissionCrypto(ctx:StrategyEvaluationContext, id:MissionCryptoId, peers:Peers={}):LegacyStrategyResult {
  const config=MISSION_CRYPTO_CONFIGS.find(c=>c.id===id),at=Date.parse(ctx.evaluated_at);
  if(!config||ctx.market!=='crypto'||ctx.timeframe!==config.timeframe||!LAUNCH_SYMBOLS.includes(ctx.symbol))return reject('NATIVE_SCOPE_REQUIRED');
  if(Object.keys(ctx.strategy_parameters??{}).length)return reject('FROZEN_MISSION_PARAMETERS_REQUIRED');
  if(!closed(ctx.candles,ctx.symbol,ctx.timeframe,at))return reject('CONTIGUOUS_CLOSED_NATIVE_HISTORY_REQUIRED');
  const {r,fast,slow,atr}=features(ctx.candles),b=r.at(-1)!;
  if(!(atr>0))return reject('INVALID_ATR');
  let side=0,rank=0,score=0;
  if(id==='crypto.m1-volume-ignition-15m-v1') {
    const prior=r.slice(-21,-1),span=b.high-b.low,volume=median(prior.map(c=>c.quote_volume!));
    if(!(volume>0&&b.quote_volume!>=2*volume&&span>0&&Math.abs(b.close-b.open)/span>=.6&&span<=2.5*atr))return reject('NO_VOLUME_IGNITION');
    if(b.close>Math.max(...prior.map(c=>c.high))&&b.close>b.open)side=1;
    if(b.close<Math.min(...prior.map(c=>c.low))&&b.close<b.open)side=-1;
  } else if(id==='crypto.m1-swing-continuation-4h-v1') {
    const prior=r.slice(-25,-1),volume=median(prior.map(c=>c.quote_volume!));
    if(!(volume>0&&b.quote_volume!>=1.2*volume))return reject('NO_SWING_VOLUME');
    if(fast>slow&&b.close>Math.max(...prior.map(c=>c.high)))side=1;
    if(fast<slow&&b.close<Math.min(...prior.map(c=>c.low)))side=-1;
  } else {
    const ranks:{symbol:string;score:number}[]=[];
    for(const symbol of LAUNCH_SYMBOLS) {
      const rows=peers[symbol];
      if(!rows||!closed(rows,symbol,'4h',at))return reject('ALIGNED_TEN_SYMBOL_UNIVERSE_REQUIRED');
      const f=features(rows),last=f.r.at(-1)!;
      if(!(f.atr>0))return reject('INVALID_PEER_ATR');
      ranks.push({symbol,score:(last.close/f.r.at(-19)!.close-1)/(f.atr/last.close)});
    }
    ranks.sort((a,b)=>b.score-a.score||a.symbol.localeCompare(b.symbol));
    rank=ranks.findIndex(v=>v.symbol===ctx.symbol);score=ranks[rank].score;
    const prior=r.slice(-13,-1);
    if(rank<2&&score>0&&b.close>fast&&b.close>Math.max(...prior.map(c=>c.high)))side=1;
    if(rank>=8&&score<0&&b.close<fast&&b.close<Math.min(...prior.map(c=>c.low)))side=-1;
  }
  if(!side)return reject('FROZEN_SETUP_ABSENT');
  const distance=config.stop*atr,stop=b.close-side*distance,target=b.close+side*distance*config.rr;
  if(!(stop>0&&target>0&&distance/b.close>=.001&&Math.abs(target-b.close)/b.close>=.004))return reject('COST_OR_GEOMETRY_REQUIRED');
  return {status:'candidate',direction:side===1?'buy':'sell',entry_low:b.close,entry_high:b.close,stop_loss:stop,tp1:target,tp2:target,risk_reward:config.rr,confidence_score:80,grade:'A',reason:`Frozen ${id}; closed native candles; full-position exit.`,rejection_reason:'',score_breakdown:{research_only:true,score_is_probability:false,atr14:atr,relative_rank:rank,relative_score:score,seed_bars:200,maximum_hold_bars:config.hold,channel_high:Math.max(...r.slice(-25,-1).map(c=>c.high)),channel_low:Math.min(...r.slice(-25,-1).map(c=>c.low))}};
}
/** A caller must supply aligned peer context for the relative-strength model. */
export function missionCryptoDefinitions(peers:Peers={}):StrategyDefinition[] {
  return MISSION_CRYPTO_CONFIGS.map(c=>({id:c.id,version:'1.0.0',legacyName:c.id,market:'crypto',lifecycle:'DISABLED',publicationMode:'SHADOW',certification:'RESEARCH',config:{strategy_name:c.id,enabled:false,min_score:75,min_rr:1.2,max_bars_in_trade:c.hold,allowed_symbols:[...LAUNCH_SYMBOLS],allowed_timeframes:[c.timeframe],params:{}},evaluate:ctx=>evaluateMissionCrypto(ctx,c.id,peers)}));
}

/** Named continuation semantics; other failed/deferred challengers gain no runtime route. */
export function missionContinuationProfile(id:string){return id==='crypto.m1-swing-continuation-4h-v1'?{family:'BREAKOUT' as const}:null;}
