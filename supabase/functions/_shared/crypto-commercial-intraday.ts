/** Frozen complementary mechanisms. Pure shared contracts; no publication/release grant. */
import type {LegacyStrategyResult,StrategyCandle,StrategyDefinition,StrategyEvaluationContext} from './professional-strategies.ts';
export const COMMERCIAL_INTRADAY_CONFIGS=Object.freeze([
 {id:'crypto.m1-market-expansion-15m-v1',hold:16},
 {id:'crypto.m1-auction-reclaim-15m-v1',hold:8},
 {id:'crypto.m1-compression-acceptance-15m-v1',hold:12},
 {id:'crypto.m1-funding-continuation-15m-v1',hold:8},
] as const);
export type CommercialIntradayId=typeof COMMERCIAL_INTRADAY_CONFIGS[number]['id'];
export interface CommercialContext {peers?:Readonly<Record<string,readonly StrategyCandle[]>>;funding?:readonly {fundingTime:number;fundingRate:string|number}[];universe?:readonly string[];}
const symbols=['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT','ADAUSDT','DOGEUSDT','LINKUSDT','AVAXUSDT','LTCUSDT'];
const reject=(reason:string):LegacyStrategyResult=>({status:'rejected',direction:'none',entry_low:0,entry_high:0,stop_loss:0,tp1:0,tp2:0,risk_reward:0,confidence_score:0,grade:'reject',reason,rejection_reason:reason,score_breakdown:{research_only:true}});
const median=(a:number[])=>[...a].sort((a,b)=>a-b)[Math.floor(a.length/2)];
function valid(rows:readonly StrategyCandle[],symbol:string,at:number) {
 return rows.length>=96&&Number.isFinite(at)&&rows.every((b,i)=>b.symbol===symbol&&b.market_type==='crypto'&&b.timeframe==='15m'&&b.instrument_type==='USDT_PERPETUAL'&&['BINANCE_USDM_PUBLIC_API','BINANCE_USDM_KLINES'].includes(b.source)&&[b.open,b.high,b.low,b.close,b.volume,b.quote_volume].every(v=>typeof v==='number'&&Number.isFinite(v)&&v>=0)&&b.low>0&&b.low<=Math.min(b.open,b.close)&&b.high>=Math.max(b.open,b.close)&&Number.isFinite(Date.parse(b.open_time))&&Date.parse(b.open_time)%900000===0&&Date.parse(b.open_time)+900000<=at&&(i===0||Date.parse(b.open_time)-Date.parse(rows[i-1].open_time)===900000))&&Date.parse(rows.at(-1)!.open_time)+900000===at;
}
function atr(rows:readonly StrategyCandle[]) {const r=rows.slice(-15);return r.slice(1).reduce((s,b,i)=>s+Math.max(b.high-b.low,Math.abs(b.high-r[i].close),Math.abs(b.low-r[i].close)),0)/14;}
export function evaluateCommercialIntraday(ctx:StrategyEvaluationContext,id:CommercialIntradayId,external:CommercialContext={}):LegacyStrategyResult {
 const config=COMMERCIAL_INTRADAY_CONFIGS.find(c=>c.id===id),at=Date.parse(ctx.evaluated_at),r=ctx.candles;
 if(!config||ctx.market!=='crypto'||ctx.timeframe!=='15m'||!symbols.includes(ctx.symbol)||Object.keys(ctx.strategy_parameters??{}).length||!valid(r,ctx.symbol,at))return reject('FROZEN_CLOSED_NATIVE_SCOPE_REQUIRED');
 const last=r.at(-1)!,p=r.at(-2)!,a=atr(r),turnover=r.slice(-96).reduce((s,b)=>s+b.quote_volume!,0);
 if(!(a>0&&turnover>=20000000))return reject('VOLATILITY_OR_HISTORICAL_LIQUIDITY_REQUIRED');
 let sign=0,distance=0,target=0,event=0;
 if(id==='crypto.m1-market-expansion-15m-v1') {
  const universe=external.universe??symbols;
  if(![3,10].includes(universe.length)||new Set(universe).size!==universe.length||universe.some(s=>!symbols.includes(s))||!universe.includes(ctx.symbol))return reject('FROZEN_UNIVERSE_REQUIRED');
  const ranks:{symbol:string;score:number}[]=[];
  for(const symbol of universe){const rows=external.peers?.[symbol];if(!rows||!valid(rows,symbol,at))return reject('ALIGNED_FROZEN_ASSET_CONTEXT_REQUIRED');const av=atr(rows);if(!(av>0))return reject('PEER_ATR_REQUIRED');ranks.push({symbol,score:(rows.at(-1)!.close-rows.at(-17)!.close)/av});}
  const center=median(ranks.map(r=>r.score));sign=center>=1?1:center<=-1?-1:0;
  if(!sign||ranks.filter(r=>sign*r.score>0).length/universe.length<2/3)return reject('NO_BROAD_DIRECTIONAL_EXPANSION');
  ranks.sort((a,b)=>sign*(b.score-a.score)||a.symbol.localeCompare(b.symbol));
  const prior=r.slice(-5,-1),boundary=sign===1?Math.max(...prior.map(b=>b.high)):Math.min(...prior.map(b=>b.low));
  if(ranks[0].symbol!==ctx.symbol||sign*(last.close-boundary)<=0||sign*(last.close-last.open)<=0)return reject('ROTATION_LEADER_NOT_ACCEPTED');
  distance=1.5*a;target=last.close+sign*3*distance;
 } else if(id==='crypto.m1-auction-reclaim-15m-v1') {
  const box=r.slice(-14,-2),hi=Math.max(...box.map(b=>b.high)),lo=Math.min(...box.map(b=>b.low));
  const path=box.slice(1).reduce((s,b,i)=>s+Math.abs(b.close-box[i].close),0),eff=path>0?Math.abs(box.at(-1)!.close-box[0].close)/path:0;
  if(eff>.35||(hi-lo)/a<2||(hi-lo)/a>8)return reject('NO_BOUNDED_AUCTION');
  if(p.low<lo-.1*a&&p.close>lo&&last.close>p.high)sign=1;
  if(p.high>hi+.1*a&&p.close<hi&&last.close<p.low)sign=-1;
  if(!sign)return reject('NO_FAILED_ESCAPE_RECLAIM');
  distance=sign*(last.close-(sign===1?p.low-.1*a:p.high+.1*a));
  if(distance<.75*a||distance>2.5*a)return reject('RECLAIM_INVALIDATION_TOO_WIDE_OR_SMALL');
  target=sign===1?Math.min(hi,last.close+2*distance):Math.max(lo,last.close-2*distance);event=Date.parse(p.open_time);
 } else if(id==='crypto.m1-compression-acceptance-15m-v1') {
  const box=r.slice(-18,-2),hi=Math.max(...box.map(b=>b.high)),lo=Math.min(...box.map(b=>b.low));
  if(hi-lo>4*a)return reject('NO_PREBREAK_COMPRESSION');
  if(p.close>hi&&last.low>=hi-.1*a&&last.close>p.close)sign=1;
  if(p.close<lo&&last.high<=lo+.1*a&&last.close<p.close)sign=-1;
  if(!sign)return reject('BREAKOUT_NOT_ACCEPTED_BY_FOLLOWING_CLOSE');
  const stop=sign===1?Math.min(p.low,hi-.25*a):Math.max(p.high,lo+.25*a);
  distance=Math.max(.75*a,sign*(last.close-stop));if(distance>2.5*a)return reject('ACCEPTANCE_TOO_FAR_FROM_INVALIDATION');
  target=last.close+sign*2.5*distance;event=Date.parse(p.open_time);
 } else {
  const known=(external.funding??[]).filter(f=>Number.isFinite(f.fundingTime)&&f.fundingTime<=at&&Number.isFinite(Number(f.fundingRate))).sort((a,b)=>a.fundingTime-b.fundingTime),f=known.at(-1);
  if(!f||at-f.fundingTime<900000||at-f.fundingTime>3600000)return reject('POST_FUNDING_ACCEPTANCE_WINDOW_REQUIRED');
  const rate=Number(f.fundingRate);if(Math.abs(rate)<.00005||Math.abs(rate)>.003)return reject('FUNDING_ALIGNMENT_ABSENT');
  sign=rate>0?1:-1;
  if(sign*(last.close-r.at(-5)!.close)<.5*a||sign*(last.close-last.open)<=0||sign*(last.close-(sign===1?p.high:p.low))<=0)return reject('PRICE_DID_NOT_ACCEPT_FUNDING_DIRECTION');
  distance=1.25*a;target=last.close+sign*3*distance;event=f.fundingTime;
 }
 const stop=last.close-sign*distance,cost=last.close*.0016,netRR=(sign*(target-last.close)-cost)/(distance+cost);
 if(!(stop>0&&target>0&&distance>0&&netRR>=1.25))return reject('NET_REWARD_COST_HURDLE');
 return {status:'candidate',direction:sign===1?'buy':'sell',entry_low:last.close,entry_high:last.close,stop_loss:stop,tp1:target,tp2:target,risk_reward:Math.abs(target-last.close)/distance,confidence_score:80,grade:'A',reason:`Frozen complementary ${id}; native closed15m; no live permission.`,rejection_reason:'',score_breakdown:{research_only:true,score_is_probability:false,atr:a,prior24h_quote_turnover:turnover,estimated_net_rr:netRR,event_time:event,maximum_hold_bars:config.hold}};
}
export function commercialIntradayDefinitions(external:CommercialContext={}):StrategyDefinition[] {return COMMERCIAL_INTRADAY_CONFIGS.map(c=>({id:c.id,version:'1.0.0',legacyName:c.id,market:'crypto',lifecycle:'DISABLED',publicationMode:'SHADOW',certification:'RESEARCH',config:{strategy_name:c.id,enabled:false,min_score:75,min_rr:1.25,max_bars_in_trade:c.hold,allowed_symbols:[...symbols],allowed_timeframes:['15m'],params:{}},evaluate:ctx=>evaluateCommercialIntraday(ctx,c.id,external)}));}
