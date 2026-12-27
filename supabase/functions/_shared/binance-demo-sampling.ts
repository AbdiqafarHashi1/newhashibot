import {isSignalTradFi} from './demo-tradfi.ts';
import {AI_FRAME_MS,type AiOpportunityPlan} from './ai-opportunity-contract.ts';
import {providerEnvironmentContract} from './provider-environment.ts';

const HOUR=3_600_000;
const ROOT=providerEnvironmentContract('binance','testnet').baseUrl+'/fapi/v1/';
const HISTORY=ROOT+'fundingRate';
interface TestnetSettlements {
 schema:'binance-testnet-settlements/v1';source:string;symbol:string;readAtMs:number;
 previousTimeMs:number;lastTimeMs:number;
}

export interface BinanceTestnetFunding {
 schema:'binance-testnet-funding/v1';symbol:string;observedAt:string;nextFundingAt:string;rate:number;
 settlements?:TestnetSettlements;
}

// fundingInfo only lists adjusted contracts. Use two actual regular settlements
// from this same venue and the next payment, never a hard-coded BTC default.
// Keep the timestamps so commit and claim can verify the spacing independently.
async function readSettlements(symbol:string,request:typeof fetch,clock:()=>number):Promise<TestnetSettlements|undefined>{
 try{
  const response=await request(HISTORY+'?symbol='+symbol+'&limit=2',
   {method:'GET',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(1800)});
  if(!response.ok)return;
  const rows=await response.json(),readAtMs=clock();
  if(!Array.isArray(rows)||rows.length!==2||rows.some(row=>row?.symbol!==symbol||
   (row.rateType!==undefined&&row.rateType!=='Regular')||!Number.isSafeInteger(row.fundingTime)||
   row.fundingTime<=0||row.fundingTime>readAtMs||typeof row.fundingRate!=='string'||
   !row.fundingRate.trim()||!(Math.abs(Number(row.fundingRate))<1)))return;
  const [previousTimeMs,lastTimeMs]=rows.map(row=>row.fundingTime).sort((a,b)=>a-b);
  return {schema:'binance-testnet-settlements/v1',source:HISTORY,symbol,readAtMs,previousTimeMs,lastTimeMs};
 }catch{
  // Supplemental evidence only. Its absence must never lower the reserve.
  return;
 }
}

/** Public contract data from the same testnet as the order, without credentials. */
export async function binanceTestnetFunding(symbol:string,request:typeof fetch=fetch,clock=Date.now,plan?:AiOpportunityPlan):Promise<BinanceTestnetFunding>{
 if(!/^[A-Z0-9]{2,20}USDT$/.test(symbol))throw Error('AI_BINANCE_MIRROR_INSTRUMENT_REQUIRED');
 const multiHour=plan?.origin==='STRATEGY_GPT'&&plan.sourceSymbol===symbol&&AI_FRAME_MS[plan.timeframe]*plan.maxHoldBars>HOUR;
 const [response,settlements]=await Promise.all([
  request(ROOT+'premiumIndex?symbol='+symbol,{method:'GET',redirect:'error',signal:AbortSignal.timeout(5000)}),
  multiHour?readSettlements(symbol,request,clock):undefined
 ]);
 if(!response.ok)throw Error('AI_BINANCE_FUNDING_UNAVAILABLE');
 const r=await response.json(),now=clock();
 if(r?.symbol!==symbol||typeof r.lastFundingRate!=='string'||!r.lastFundingRate.trim()||!(Math.abs(Number(r.lastFundingRate))<1)||
  !Number.isSafeInteger(r.time)||r.time>now||now-r.time>30000||!Number.isSafeInteger(r.nextFundingTime)||
  r.nextFundingTime<=now||r.nextFundingTime-r.time>86400000)throw Error('AI_BINANCE_FUNDING_UNAVAILABLE');
 return {schema:'binance-testnet-funding/v1',symbol,observedAt:new Date(r.time).toISOString(),nextFundingAt:new Date(r.nextFundingTime).toISOString(),
  rate:Number(r.lastFundingRate),...(settlements?{settlements}:{})};
}

function paymentInterval(f:BinanceTestnetFunding,at:number,next:number,now:number){
 const s=f.settlements;
 if(!s||s.schema!=='binance-testnet-settlements/v1'||s.source!==HISTORY||s.symbol!==f.symbol||
  ![s.readAtMs,s.previousTimeMs,s.lastTimeMs].every(Number.isSafeInteger)||
  s.readAtMs>now||now-s.readAtMs>30000||s.previousTimeMs<=0||s.lastTimeMs>s.readAtMs||s.lastTimeMs>at)return HOUR;
 // Settlement records may be stamped just after the UTC boundary. Require
 // consecutive windows on the same grid, never infer an interval from a gap.
 for(const interval of [8*HOUR,4*HOUR,2*HOUR]){
  if(next%interval===0&&Math.abs(next-s.lastTimeMs-interval)<=1000&&Math.abs(next-s.previousTimeMs-2*interval)<=1000)
   return interval;
 }
 return HOUR;
}

/** Estimate at the observed absolute rate through the inclusive holding
 * deadline. Missing or conflicting schedule evidence uses the old hourly
 * ceiling check. Other origins retain hourly assessment and full-cap reserve.
 * Keep in sync with hashibot_private.ai_binance_testnet_reserve. */
export function binanceDemoReserveBps(plan:AiOpportunityPlan,cost:{binanceFunding?:BinanceTestnetFunding},now:number){
 const f=cost.binanceFunding,at=Date.parse(f?.observedAt??''),next=Date.parse(f?.nextFundingAt??'');
 const end=now+AI_FRAME_MS[plan.timeframe]*plan.maxHoldBars,cap=plan.decision?.maxFundingBps;
 if(!plan.decision||plan.decision.schema!=='bybit-decision/v1'||plan.source.provider!=='BYBIT'||plan.source.source!=='BYBIT_LINEAR_KLINES'||
  plan.source.instrumentType!=='USDT_PERPETUAL'||(plan.market!=='crypto'&&!isSignalTradFi(plan))||!f||!/^[A-Z0-9]{2,20}USDT$/.test(f.symbol)||f.schema!=='binance-testnet-funding/v1'||f.symbol!==plan.sourceSymbol||
  !Number.isFinite(now)||!Number.isFinite(at)||at>now||now-at>30000||!Number.isFinite(next)||next<=now||next-at>86400000||
  !Number.isFinite(f.rate)||Math.abs(f.rate)>=1||!Number.isSafeInteger(plan.maxHoldBars)||!Number.isSafeInteger(end)||!(end>now)||end-now>259200000||
  typeof cap!=='number'||!Number.isFinite(cap)||cap<0||cap>30)throw Error('AI_BINANCE_FUNDING_UNAVAILABLE');
 if(end<next)return 0;
 const interval=plan.origin==='STRATEGY_GPT'?paymentInterval(f,at,next,now):HOUR;
 const reserve=(1+Math.floor((end-next)/interval))*Math.abs(f.rate)*10000;
 if(reserve>cap+1e-9)throw Error('AI_BINANCE_FUNDING_CEILING_EXCEEDED');
 return plan.origin==='STRATEGY_GPT'?reserve:cap;
}

// The source entry interval still applies to the Bybit confirmation. On the
// approved testnet mirror evaluate its own book against the actual bracket.
// Spread still enters native cost, margin, size and the authorized risk cap.
export function testnetStrategyBook(p:AiOpportunityPlan,bid:number,ask:number){
 if((p.market!=='crypto'&&!isSignalTradFi(p))||p.origin!=='STRATEGY_GPT'||!p.collaboration||
    !['owner-rule/v1','strategy-gpt-collaboration/v1'].includes(p.collaboration.schema)||
    ![bid,ask,p.stop,p.tp1].every(n=>Number.isFinite(n)&&n>0)||bid>ask)return false;
 return p.side==='buy'?p.stop<bid&&ask<p.tp1:p.side==='sell'&&p.tp1<bid&&ask<p.stop;
}
// Keep the independent instrument identity ceiling.
export function demoReferenceLimit(plan:AiOpportunityPlan) {
 return plan.origin==='STRATEGY_GPT'&&plan.market==='crypto'&&plan.collaboration?50:5;
}
export interface BinanceSampleReference {
 price:number;observedAt:string;expiresAt:string;maximumBasisBps:number;
}
/** The final executable side, after native capacity verification, must still
 * fit the published plan and the freshly admitted Bybit reference. */
export function assertSampleBook(p:AiOpportunityPlan,source:BinanceSampleReference,book:Record<string,unknown>,qty:number,now:number){
 // FX and gold require the tighter source limits at dispatch as well as
 // during account admission. A book may have moved since that first read.
 const strict=isSignalTradFi(p);
 const bid=Number(book.bidPrice),ask=Number(book.askPrice),buy=p.side==='buy';
 const price=buy?ask:bid,depth=Number(buy?book.askQty:book.bidQty),at=Date.parse(source.observedAt);
 if(!p.decision||p.decision.schema!=='bybit-decision/v1'||p.sourceSymbol!==book.symbol||
  typeof book.time!=='number'||!Number.isSafeInteger(book.time)||book.time>now||now-book.time>15000||
  !Number.isFinite(at)||at>now||now-at>15000||!(now<Math.min(Date.parse(source.expiresAt),Date.parse(p.expiresAt),Date.parse(p.decision.rankExpiresAt)))||
  ![bid,ask,qty,depth,source.price,source.maximumBasisBps,p.decision.maxSpreadBps].every(v=>Number.isFinite(v)&&v>0)||
  bid>ask||qty>depth||((strict||!testnetStrategyBook(p,bid,ask))&&(ask-bid)/bid*10000>p.decision.maxSpreadBps))throw Error('AI_BINANCE_FRESH_BOOK_OR_DEPTH_REQUIRED');
 if(Math.abs(price-source.price)/source.price*10000>Math.min(demoReferenceLimit(p),source.maximumBasisBps)+1e-9||
  (strict&&(!p.collaboration||!(p.collaboration.entryLow<=price&&price<=p.collaboration.entryHigh)))||
  (p.collaboration&&!testnetStrategyBook(p,bid,ask)))throw Error('AI_BINANCE_MIRROR_PRICE_RANGE');
}
