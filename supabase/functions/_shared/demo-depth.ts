import {isSignalTradFi} from './demo-tradfi.ts';
import type {AiOpportunityPlan} from './ai-opportunity-contract.ts';
import {providerEnvironmentContract} from './provider-environment.ts';

type Venue='BINANCE'|'BYBIT';
type Level=[number,number];
export interface DemoDepth {provider:Venue;symbol:string;time:number;bids:Level[];asks:Level[]}
const positive=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>0;
function levels(raw:unknown,side:1|-1):Level[]|null{
 if(!Array.isArray(raw)||!raw.length||raw.length>20)return null;
 const rows:Level[]=[];
 for(const pair of raw){
  if(!Array.isArray(pair)||pair.length!==2||pair.some(n=>typeof n!=='string'&&typeof n!=='number'))return null;
  const [price,qty]=pair.map(Number);
  if(!positive(price)||!positive(qty)||(rows.length&&side*(price-rows[rows.length-1][0])<=0))return null;
  rows.push([price,qty]);
 }
 return rows;
}

/** Only request public depth at the owner's matching sandbox. If it is not
 * available, use the original account ticker without assuming deeper size. */
export async function readDemoDepth(provider:Venue,symbol:string,request:typeof fetch=fetch):Promise<DemoDepth|null>{
 if(!/^[A-Z0-9]{2,24}USDT$/.test(symbol)||!['BYBIT','BINANCE'].includes(provider))return null;
 const bybit=provider==='BYBIT';
 const host=providerEnvironmentContract(provider,bybit?'demo':'testnet').baseUrl;
 const path=bybit?'/v5/market/orderbook?category=linear&':'/fapi/v1/depth?';
 try{
  const response=await request(host+path+'symbol='+symbol+'&limit=20',{method:'GET',redirect:'error',credentials:'omit',signal:AbortSignal.timeout(2500)});
  if(!response.ok)return null;
  const body=await response.json();
  if(bybit&&(body?.retCode!==0||body.result?.s!==symbol))return null;
  if(!bybit&&(body?.code!==undefined||body?.symbol&&body.symbol!==symbol||body?.s&&body.s!==symbol))return null;
  const book=bybit?body.result:body;
  const asks=levels(bybit?book.a:book.asks,1),bids=levels(bybit?book.b:book.bids,-1),time=bybit?book.ts:book.T;
  if(!asks||!bids||!Number.isSafeInteger(time)||asks[0][0]<=bids[0][0])return null;
  return {provider,symbol,time,bids,asks};
 }catch{return null;}
}

/** Only executable levels inside the original signal window count. Never
 * mix snapshots across an instrument, venue or changed best bid/ask. */
export function demoDepthWindow(plan:AiOpportunityPlan,provider:Venue,book:DemoDepth|null|undefined,
 bid:number,ask:number,now:number,needed=Infinity){
 if(!book||!plan.collaboration||(plan.market!=='crypto'&&!isSignalTradFi(plan))||plan.origin!=='STRATEGY_GPT'||
  book.provider!==provider||book.symbol!==plan.sourceSymbol||!Number.isSafeInteger(book.time)||
  !Number.isFinite(now)||book.time>now||now-book.time>5000||!positive(bid)||!positive(ask)||ask<=bid||
  book.bids?.[0]?.[0]!==bid||book.asks?.[0]?.[0]!==ask)return null;
 const buy=plan.side==='buy',start=buy?ask:bid,sign=buy?1:-1;
 const rows=levels(buy?book.asks:book.bids,sign);
 const {entryLow,entryHigh}=plan.collaboration;
 if(!rows||!positive(entryLow)||!positive(entryHigh)||entryHigh<entryLow)return null;
 const allowance=Math.min(start*0.0005,sign*(start-plan.stop)*0.1);
 if(!positive(allowance))return null;
 let size=0,worst=start;
 for(const [price,quantity] of rows){
  if(price<entryLow||price>entryHigh||sign*(price-start)>allowance||sign*(plan.tp1-price)<=0)break;
  size+=quantity;worst=price;
  if(size>=needed)break;
 }
 return positive(size)?{size,worst,slippage:Math.abs(worst-start)}:null;
}

/** USDC is only a nominal dollar reference on the enrolled Binance demo.
 * Margin, stop risk and fees remain payable entirely from available USDT. */
export function demoMarginTarget(free:number,extra:unknown){
 if(!positive(free))throw Error('AI_DEMO_FREE_MARGIN_REQUIRED');
 return Math.min(free,(free+(positive(extra)?extra:0))*0.03);
}
