import {AI_FRAME_MS,type AiOpportunityPlan} from './ai-opportunity-contract.ts';
import {providerEnvironmentContract} from './provider-environment.ts';

export interface BinanceTestnetFunding {
 schema:'binance-testnet-funding/v1';symbol:string;observedAt:string;nextFundingAt:string;rate:number;
}

/** Public contract data from the same testnet as the order, without credentials. */
export async function binanceTestnetFunding(symbol:string,request:typeof fetch=fetch,clock=Date.now):Promise<BinanceTestnetFunding>{
 if(!/^[A-Z0-9]{2,20}USDT$/.test(symbol))throw Error('AI_BINANCE_MIRROR_INSTRUMENT_REQUIRED');
 const url=providerEnvironmentContract('binance','testnet').baseUrl+'/fapi/v1/premiumIndex?symbol='+symbol;
 const response=await request(url,{method:'GET',redirect:'error',signal:AbortSignal.timeout(5000)});
 if(!response.ok)throw Error('AI_BINANCE_FUNDING_UNAVAILABLE');
 const r=await response.json(),now=clock();
 if(r?.symbol!==symbol||typeof r.lastFundingRate!=='string'||!r.lastFundingRate.trim()||!(Math.abs(Number(r.lastFundingRate))<1)||
  !Number.isSafeInteger(r.time)||r.time>now||now-r.time>30000||!Number.isSafeInteger(r.nextFundingTime)||
  r.nextFundingTime<=now||r.nextFundingTime-r.time>86400000)throw Error('AI_BINANCE_FUNDING_UNAVAILABLE');
 return {schema:'binance-testnet-funding/v1',symbol,observedAt:new Date(r.time).toISOString(),nextFundingAt:new Date(r.nextFundingTime).toISOString(),rate:Number(r.lastFundingRate)};
}

/** Bound the absolute observed rate at an hourly cadence through the
 * maximum holding period. For Strategy+GPT mirrors, charge this estimate
 * and enforce the published ceiling separately. Future payments can vary.
 * Other origins retain their full-cap reserve. Keep in sync with SQL. */
export function binanceDemoReserveBps(plan:AiOpportunityPlan,cost:{binanceFunding?:BinanceTestnetFunding},now:number){
 const f=cost.binanceFunding,at=Date.parse(f?.observedAt??''),next=Date.parse(f?.nextFundingAt??'');
 const end=now+AI_FRAME_MS[plan.timeframe]*plan.maxHoldBars,cap=plan.decision?.maxFundingBps;
 if(!plan.decision||plan.decision.schema!=='bybit-decision/v1'||plan.source.provider!=='BYBIT'||plan.source.source!=='BYBIT_LINEAR_KLINES'||
  plan.source.instrumentType!=='USDT_PERPETUAL'||plan.market!=='crypto'||!f||f.schema!=='binance-testnet-funding/v1'||f.symbol!==plan.sourceSymbol||
  !Number.isFinite(now)||!Number.isFinite(at)||at>now||now-at>30000||!Number.isFinite(next)||next<=now||next-at>86400000||
  !Number.isFinite(f.rate)||Math.abs(f.rate)>=1||!Number.isSafeInteger(end)||!(end>now)||end-now>259200000||
  typeof cap!=='number'||!Number.isFinite(cap)||cap<0||cap>30)throw Error('AI_BINANCE_FUNDING_UNAVAILABLE');
 if(end<next)return 0;
 const reserve=(1+Math.floor((end-next)/3600000))*Math.abs(f.rate)*10000;
 if(reserve>cap+1e-9)throw Error('AI_BINANCE_FUNDING_CEILING_EXCEEDED');
 return plan.origin==='STRATEGY_GPT'?reserve:cap;
}

// A valid, priced collaboration has its own enforceable entry interval.
// Keep the independent instrument identity ceiling even inside that window.
export function demoReferenceLimit(plan:AiOpportunityPlan) {
 return plan.origin==='STRATEGY_GPT'&&plan.market==='crypto'&&plan.collaboration?50:5;
}
export interface BinanceSampleReference {
 price:number;observedAt:string;expiresAt:string;maximumBasisBps:number;
}
/** The final executable side, after native capacity verification, must still
 * fit the published plan and the freshly admitted Bybit reference. */
export function assertSampleBook(p:AiOpportunityPlan,source:BinanceSampleReference,book:Record<string,unknown>,qty:number,now:number){
 const bid=Number(book.bidPrice),ask=Number(book.askPrice),buy=p.side==='buy';
 const price=buy?ask:bid,depth=Number(buy?book.askQty:book.bidQty),at=Date.parse(source.observedAt);
 if(!p.decision||p.decision.schema!=='bybit-decision/v1'||p.sourceSymbol!==book.symbol||
  typeof book.time!=='number'||!Number.isSafeInteger(book.time)||book.time>now||now-book.time>15000||
  !Number.isFinite(at)||at>now||now-at>15000||!(now<Math.min(Date.parse(source.expiresAt),Date.parse(p.expiresAt),Date.parse(p.decision.rankExpiresAt)))||
  ![bid,ask,qty,depth,source.price,source.maximumBasisBps,p.decision.maxSpreadBps].every(v=>Number.isFinite(v)&&v>0)||
  bid>ask||qty>depth||(ask-bid)/bid*10000>p.decision.maxSpreadBps)throw Error('AI_BINANCE_FRESH_BOOK_OR_DEPTH_REQUIRED');
 if(Math.abs(price-source.price)/source.price*10000>Math.min(demoReferenceLimit(p),source.maximumBasisBps)+1e-9||
  (p.collaboration&&!(price>=p.collaboration.entryLow&&price<=p.collaboration.entryHigh)))throw Error('AI_BINANCE_MIRROR_PRICE_RANGE');
}
