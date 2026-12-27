import { BYBIT_SOURCE, BYBIT_IDENTITY, BYBIT_BASIS, nativeMarket, type BybitBook } from './bybit-opportunity-market.ts';
import type { StrategyCandidate, StrategyAdmission, StrategyAdmissionPolicy } from './strategy-gpt-candidates.ts';
import { providerEnvironmentContract } from './provider-environment.ts';
import { binanceInstrumentRule } from './automatic-symbol-rules.ts';

type Proof = 'FRESH' | 'STALE' | 'INACTIVE' | 'UNKNOWN';
type Readiness = { bybit: Proof; binance: Proof };
const unknown: Readiness = {bybit:'UNKNOWN',binance:'UNKNOWN'};
const base = providerEnvironmentContract('binance','testnet').baseUrl + '/fapi/v1/';
const proof = (v: unknown): Proof => v==='FRESH'||v==='STALE'||v==='INACTIVE' ? v : 'UNKNOWN';
const native = (c: StrategyCandidate) => nativeMarket(c.sourceSymbol)===c.market && (c.market==='crypto'||c.symbol===c.sourceSymbol) &&
 c.source.source===BYBIT_SOURCE && c.source.provider==='BYBIT' && c.source.identity===BYBIT_IDENTITY && c.source.priceBasis===BYBIT_BASIS;

async function readiness(db:any): Promise<Readiness> {
 try {
  const rpc=db.rpc('owner_demo_preflight_status',{});
  const {data,error}=await (typeof rpc.abortSignal==='function'?rpc.abortSignal(AbortSignal.timeout(800)):rpc);
  return error?unknown:{bybit:proof(data?.bybit),binance:proof(data?.binance)};
 } catch { return unknown; }
}

// Copy only validated public exchangeInfo filters, never the response body.
// These are the three filter types consumed by assembleAiBinanceEvidence.
function instrument(symbols:unknown,symbol:string,at:number) {
 const gold=symbol==='XAUUSDT';
 const row=binanceInstrumentRule(symbols,symbol,at,'testnet',gold);
 const raw=row.raw_exchange_info;
 const details=gold?{pair:raw.pair,baseAsset:raw.baseAsset,underlyingType:raw.underlyingType,marginAsset:raw.marginAsset,
  orderTypes:raw.orderTypes.filter((t:string)=>['MARKET','STOP_MARKET','TAKE_PROFIT_MARKET'].includes(t))}:{};
 const filters=row.raw_exchange_info.filters;
 const field=(kind:string,key:string)=>{
  const value=filters.find((f:any)=>f.filterType===kind)?.[key];
  if(typeof value!=='string'||!/^\d{1,20}(\.\d{1,20})?$/.test(value))throw Error('INVALID_FILTER');
  return value;
 };
 return {at,environment:'testnet',instrument:{symbol,status:'TRADING',quoteAsset:raw.quoteAsset,contractType:raw.contractType,...details,filters:[
  {filterType:'PRICE_FILTER',tickSize:field('PRICE_FILTER','tickSize')},
  {filterType:'MIN_NOTIONAL',notional:field('MIN_NOTIONAL','notional')},
  {filterType:'MARKET_LOT_SIZE',minQty:field('MARKET_LOT_SIZE','minQty'),maxQty:field('MARKET_LOT_SIZE','maxQty'),stepSize:field('MARKET_LOT_SIZE','stepSize')},
 ]}};
}

// Advisory only. Native dispatch still verifies actual side, depth, funding,
// source basis, margin and entry validity for the full order at submit time.
function checkBook(raw:any,c:StrategyCandidate,bybit:BybitBook,a:StrategyAdmission,p:StrategyAdmissionPolicy,at:number){
 const buy=c.side==='buy',side=buy?'ask':'bid';
 if(![raw?.bidPrice,raw?.askPrice,raw?.[side+'Qty']].every(v=>typeof v==='string'&&/^\d{1,20}(\.\d{1,20})?$/.test(v)))
  return {status:'UNAVAILABLE'};
 const bid=Number(raw?.bidPrice),ask=Number(raw?.askPrice),size=Number(raw?.[side+'Qty']);
 if(raw?.symbol!==c.sourceSymbol||![bid,ask,size].every(x=>Number.isFinite(x)&&x>0)||bid>ask||
    !Number.isSafeInteger(raw.time))return {status:'UNAVAILABLE'};
 if(raw.time>at||at-raw.time>Math.min(15000,p.quoteMaxAgeMs)||raw.time<c.confirmedAt)return {status:'STALE'};
 const price=buy?ask:bid,reference=buy?bybit.ask:bybit.bid;
 const spreadBps=(ask-bid)/bid*10000,basisBps=(price-reference)/reference*10000;
 if(!Number.isFinite(spreadBps)||!Number.isFinite(basisBps))return {status:'UNAVAILABLE'};
 const status=spreadBps>p.maximumSpreadBps?'SPREAD':Math.abs(basisBps)>(c.market==='forex'?5:50)+1e-9?'BASIS':
   a.entryLow===null||a.entryHigh===null||price<a.entryLow||price>a.entryHigh?'PRICE_RANGE':'IN_RANGE';
 return {status,observedAt:raw.time,price,size,spreadBps,basisBps};
}

type Pending = {started:number;book?:any;reason?:string;done:Promise<void>};
/** Per publishing pass. Reuse the authoritative Bybit quote and overlap the
 * public Binance testnet reads with it. No private endpoints or order actions.
 * Both outcomes remain private candidate diagnostics, outside the VIP plan. */
export function createDemoPreflight(db:any,enabled:boolean,request:typeof fetch,clock:()=>number){
 let access:Promise<Readiness>|undefined,accessAt=0,accounts=unknown,blocked=false;
 let contracts:Promise<void>|undefined,rules:{at:number;symbols:unknown}|undefined;
 const pending=new Map<string,Pending>();
 const read=async(path:string)=>{
  if(blocked)return;
  const response=await request(base+path,{method:'GET',redirect:'error',signal:AbortSignal.timeout(1500)});
  if([403,418,429].includes(response.status))blocked=true;
  if(response.ok)return await response.json();
 };
 function start(c:StrategyCandidate){
  if(!enabled||!native(c)||blocked||clock()>=c.entryExpiresAt)return;
  const symbol=c.sourceSymbol,prior=pending.get(symbol);
  if(prior&&clock()-prior.started<1500)return;
  const slot:Pending={started:clock(),done:Promise.resolve()};
  pending.set(symbol,slot);
  // A same-pass second review can arrive substantially later.
  if(!access||clock()-accessAt>=5000){accessAt=clock();access=readiness(db);accounts=unknown;}
  slot.done=access.then(async status=>{
   accounts=status;
   if(!['FRESH','STALE'].includes(status.binance)||symbol!==c.symbol||clock()>=c.entryExpiresAt){
    slot.reason='NOT_CHECKED';return;
   }
   contracts??=read('exchangeInfo').then(data=>{if(Array.isArray(data?.symbols))rules={at:clock(),symbols:data.symbols};}).catch(()=>{});
   slot.book=await read('ticker/bookTicker?symbol='+symbol);
   if(!slot.book)slot.reason='UNAVAILABLE';
  }).catch(()=>{slot.reason='UNAVAILABLE';});
 }
 async function snapshot(c:StrategyCandidate,book:BybitBook,a:StrategyAdmission,p:StrategyAdmissionPolicy){
  if(!enabled||!native(c)||!a.eligible)return null;
  const slot=pending.get(c.sourceSymbol);
  // Never wait for exchangeInfo. Give a pending quote at most 40 ms, and
  // none when near the admission deadline. Slow reads simply lose the hint.
  if(slot&&!slot.book&&!slot.reason&&clock()+1000<Math.min(c.entryExpiresAt,book.at+p.quoteMaxAgeMs)){
   let timer:ReturnType<typeof setTimeout>|undefined;
   try{await Promise.race([slot.done,new Promise<void>(done=>{timer=setTimeout(done,40);})]);}
   finally{clearTimeout(timer);}
  }
  const at=clock(),fresh=book.symbol===c.sourceSymbol&&book.at>=c.confirmedAt&&book.at<=at&&at-book.at<=p.quoteMaxAgeMs;
  let rule;
  if(fresh&&slot&&['FRESH','STALE'].includes(accounts.binance)&&c.symbol===c.sourceSymbol&&rules&&rules.at<=at&&at-rules.at<=60000){
   try{rule=instrument(rules.symbols,c.sourceSymbol,rules.at);}catch{ /* Normal contract lookup still required. */ }
  }
  const quote=!fresh||!slot?{status:'NOT_CHECKED'}:slot.book?checkBook(slot.book,c,book,a,p,at):
    {status:slot.reason??(blocked?'UNAVAILABLE':'TIMEOUT')};
  return {schema:'demo-preflight/v1',at,bybit:{status:fresh?'SOURCE_BOOK':'STALE',proof:accounts.bybit},
    binance:{...quote,proof:accounts.binance,...(rule?{rule}:{})}};
 }
 return {start,snapshot};
}
