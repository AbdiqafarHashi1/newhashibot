/** Funding-event intraday hypothesis; no autonomous publication/account permission. */
import type {LegacyStrategyResult,StrategyEvaluationContext} from './professional-strategies.ts';
export const FUNDING_UNWIND_ID='crypto.m1-funding-unwind-15m-v1';
export interface ObservedFunding {fundingTime:number;fundingRate:string|number;}
const reject=(reason:string):LegacyStrategyResult=>({status:'rejected',direction:'none',entry_low:0,entry_high:0,stop_loss:0,tp1:0,tp2:0,risk_reward:0,confidence_score:0,grade:'reject',reason,rejection_reason:reason,score_breakdown:{research_only:true}});
export function evaluateFundingUnwind(ctx:StrategyEvaluationContext,events:readonly ObservedFunding[]):LegacyStrategyResult {
 const rows=ctx.candles,at=Date.parse(ctx.evaluated_at),w=900000;
 if(ctx.market!=='crypto'||ctx.timeframe!=='15m'||!['BTCUSDT','ETHUSDT','SOLUSDT'].includes(ctx.symbol)||rows.length<64||!Number.isFinite(at)||rows.some((b,i)=>b.symbol!==ctx.symbol||b.market_type!=='crypto'||b.timeframe!=='15m'||b.instrument_type!=='USDT_PERPETUAL'||![b.open,b.high,b.low,b.close,b.volume].every(Number.isFinite)||b.low<=0||b.low>Math.min(b.open,b.close)||b.high<Math.max(b.open,b.close)||!['BINANCE_USDM_PUBLIC_API','BINANCE_USDM_KLINES'].includes(b.source)||!Number.isFinite(Date.parse(b.open_time))||Date.parse(b.open_time)+w>at||i>0&&Date.parse(b.open_time)-Date.parse(rows[i-1].open_time)!==w)||Date.parse(rows.at(-1)!.open_time)+w!==at)return reject('CLOSED_NATIVE_HISTORY_REQUIRED');
 const known=events.filter(e=>Number.isFinite(e.fundingTime)&&e.fundingTime<=at&&Number.isFinite(Number(e.fundingRate))).sort((a,b)=>a.fundingTime-b.fundingTime),event=known.at(-1);
 if(!event||at-event.fundingTime<w||at-event.fundingTime>2*w)return reject('OBSERVED_FUNDING_WINDOW_REQUIRED');
 const rate=Number(event.fundingRate);
 if(Math.abs(rate)<.0001||Math.abs(rate)>.003)return reject('NO_EXTREME_SETTLED_FUNDING');
 const sign=rate>0?-1:1,last=rows.at(-1)!,prior=rows.filter(b=>Date.parse(b.open_time)+w<=event.fundingTime).slice(-9);
 if(prior.length<9)return reject('PRE_EVENT_HISTORY_REQUIRED');
 const tr=rows.slice(-22,-1).map((b,i,a)=>Math.max(b.high-b.low,i?Math.abs(b.high-a[i-1].close):0,i?Math.abs(b.low-a[i-1].close):0));
 const atr=tr.reduce((s,n)=>s+n,0)/tr.length,extension=-sign*(prior.at(-1)!.close-prior[0].close);
 if(!(atr>0&&extension>=atr&&sign*(last.close-last.open)>0))return reject('NO_POST_SETTLEMENT_REJECTION');
 const stop=last.close-sign*atr,target=last.close+sign*2*atr;
 if(stop<=0||target<=0||atr/last.close<.0025)return reject('INTRADAY_COST_HURDLE');
 return {status:'candidate',direction:sign===1?'buy':'sell',entry_low:last.close,entry_high:last.close,stop_loss:stop,tp1:target,tp2:target,risk_reward:2,confidence_score:80,grade:'A',reason:'Observed funding settlement, prior extension and closed-price rejection;90minute maximum.',rejection_reason:'',score_breakdown:{research_only:true,score_is_probability:false,funding_time:event.fundingTime,funding_rate:rate,atr,maximum_hold_bars:6}};
}
