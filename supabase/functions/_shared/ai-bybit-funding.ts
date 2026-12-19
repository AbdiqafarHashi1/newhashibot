import {AI_FRAME_MS,type AiOpportunityPlan} from './ai-opportunity-contract.ts';

/** Native account-environment funding terms, bound to the same fresh ticker as fees/spread. */
export interface AiBybitFundingEvidence {
 schema:'bybit-native-funding/v1';symbol:string;observedAt:string;
 rate:number;nextFundingAt:string;intervalMinutes:number;
}
const number=(v:unknown)=>typeof v==='number'&&Number.isFinite(v);
const observedNumber=(v:unknown)=>typeof v==='number'||typeof v==='string'&&v.trim()?Number(v):NaN;

export function observedAiBybitFunding(symbol:string,ticker:any,instrument:any,observedAt:string,now:number):AiBybitFundingEvidence {
 const rate=observedNumber(ticker?.fundingRate),next=observedNumber(ticker?.nextFundingTime),interval=instrument?.fundingInterval;
 if(ticker?.symbol!==symbol||instrument?.symbol!==symbol||instrument?.contractType!=='LinearPerpetual'
  ||instrument?.status!=='Trading'||instrument?.quoteCoin!=='USDT'||instrument?.settleCoin!=='USDT'
  ||!Number.isSafeInteger(next))throw Error('AI_BYBIT_NATIVE_FUNDING_REQUIRED');
 const receipt:AiBybitFundingEvidence={schema:'bybit-native-funding/v1',symbol,observedAt,rate,nextFundingAt:new Date(next).toISOString(),intervalMinutes:interval};
 assertFunding(receipt,symbol,observedAt,now);
 return receipt;
}
function assertFunding(f:any,symbol:string,observedAt:string,now:number):asserts f is AiBybitFundingEvidence {
 const at=Date.parse(f?.observedAt),next=Date.parse(f?.nextFundingAt);
 if(!f||f.schema!=='bybit-native-funding/v1'||f.symbol!==symbol||typeof f.observedAt!=='string'||typeof f.nextFundingAt!=='string'||f.observedAt!==observedAt
  ||!number(now)||!Number.isFinite(at)||at>now||now-at>30000
  ||!number(f.rate)||Math.abs(f.rate)>=1||!Number.isSafeInteger(f.intervalMinutes)||f.intervalMinutes<60||f.intervalMinutes>1440
  ||!Number.isFinite(next)||next<=now||next-at>f.intervalMinutes*60000)
  throw Error('AI_BYBIT_NATIVE_FUNDING_REQUIRED');
}

/** The Strategy+GPT ceiling is a limit, not a fee charged on every scalp.
 * Recompute possible settlements over the immutable maximum holding period.
 * Positive and negative rates both reserve an adverse payment; do not assume a credit.
 * Original AI plans keep their existing declared-reserve semantics.
 */
export function aiExecutionFundingReserveBps(plan:AiOpportunityPlan,cost:any,now:number):number {
 if(!plan.decision)return 0;
 if(plan.origin!=='STRATEGY_GPT'||plan.decision.schema!=='bybit-decision/v1')return plan.decision.maxFundingBps;
 if(plan.source.provider!=='BYBIT'||plan.source.source!=='BYBIT_LINEAR_KLINES'||plan.source.instrumentType!=='USDT_PERPETUAL')throw Error('AI_BYBIT_NATIVE_FUNDING_REQUIRED');
 const f=cost?.funding;assertFunding(f,plan.sourceSymbol,cost?.observedAt,now);
 const horizon=AI_FRAME_MS[plan.timeframe]*plan.maxHoldBars;
 if(!Number.isSafeInteger(horizon)||horizon<=0||horizon>259200000||!number(plan.decision.maxFundingBps)||plan.decision.maxFundingBps<0||plan.decision.maxFundingBps>30)throw Error('AI_BYBIT_NATIVE_FUNDING_REQUIRED');
 const next=Date.parse(f.nextFundingAt),settlements=now+horizon<next?0:1+Math.floor((now+horizon-next)/(f.intervalMinutes*60000));
 const reserve=settlements*Math.abs(f.rate)*10000;
 if(reserve>plan.decision.maxFundingBps+1e-9)throw Error('AI_BYBIT_FUNDING_CEILING_EXCEEDED');
 return reserve;
}
