import {createAiCryptoNativeVenue} from './ai-crypto-native-venue.ts';
import {freshBybitResult, readBybitAccountObservation} from './bybit-account-observation.ts';
import {collectBybitPages} from './bybit-managed-protection.ts';
import {normalizedQuery, signBybitV5Get} from './bybit-v5-auth.ts';
import type {AiCryptoOrder, AiCryptoVenue} from './ai-crypto-position-manager.ts';
import type {EdgeProviderCredential} from './execution-ownership.ts';
import {OwnerDemoPreflightError,type DemoObservation,type DemoPlan,type DemoVenue,type NativeFill,type DemoInstrumentSource} from './owner-demo-lifecycle.ts';

const HOST='https://api-demo.bybit.com';
type Fields=Record<string,any>;
const requireTruth=(ok:unknown,reason:string)=>{if(!ok)throw Error(reason);};
const positive=(v:unknown)=>Number.isFinite(Number(v))&&Number(v)>0;
const observedNumber=(value:unknown):number|null=>(typeof value==='number'||typeof value==='string'&&value.trim()!=='')&&Number.isFinite(Number(value))?Number(value):null;

/** Demo-only transport. No configurable host, live fallback, leverage writes,
 * broad cancellation, or automatic retry of a timed-out POST is permitted. */
export function createOwnerDemoBybit(credential:EdgeProviderCredential,request:typeof fetch=fetch):DemoVenue {
 requireTruth(credential.ownership.provider==='bybit'&&credential.ownership.environment==='demo','OWNER_DEMO_CREDENTIAL_SCOPE_REQUIRED');
 const call=async(method:'GET'|'POST'|'DELETE',path:string,params:Record<string,string|number|boolean>):Promise<Fields>=>{
  const allowed=method==='GET'?[
   '/v5/account/wallet-balance','/v5/position/list','/v5/order/realtime','/v5/order/history',
   '/v5/execution/list','/v5/market/instruments-info','/v5/market/tickers',
  ]:['/v5/order/create','/v5/order/cancel'];
  requireTruth(method!=='DELETE'&&allowed.includes(path),'OWNER_DEMO_PROVIDER_PATH_FORBIDDEN');
  const query=normalizedQuery(params),body=method==='POST'?JSON.stringify(params):undefined;
  const timestamp=String(Date.now()),recvWindow='5000';
  const {signature}=await signBybitV5Get({timestamp,apiKey:credential.apiKey,apiSecret:credential.apiSecret,recvWindow,query:body??query});
  const response=await request(HOST+path+(method==='GET'&&query?'?'+query:''),{
   method,body,redirect:'error',signal:AbortSignal.timeout(8000),headers:{'Content-Type':'application/json',
    'X-BAPI-API-KEY':credential.apiKey,'X-BAPI-TIMESTAMP':timestamp,'X-BAPI-RECV-WINDOW':recvWindow,'X-BAPI-SIGN':signature},
  });
  const data=await response.json().catch(()=>null);
  // Do not include upstream messages, request headers, or bodies in durable diagnostics.
  requireTruth(response.ok&&data?.retCode===0,`OWNER_DEMO_BYBIT_${Number.isInteger(data?.retCode)?data.retCode:'HTTP_'+response.status}`);
  return freshBybitResult(data);
 };
 const native:AiCryptoVenue=createAiCryptoNativeVenue('BYBIT',call);
 const allPages=(path:string,params:Record<string,string|number|boolean>)=>collectBybitPages(cursor=>call('GET',path,{...params,...(cursor?{cursor}:{})}));
 return {
  ...native,
  async observe(allProducts=false):Promise<DemoObservation>{
   const main=await readBybitAccountObservation((path,params)=>call('GET',path,params));
   const extra=allProducts?await Promise.all([
    allPages('/v5/position/list',{category:'linear',settleCoin:'USDC',limit:200}),
    allPages('/v5/position/list',{category:'inverse',limit:200}),
    allPages('/v5/position/list',{category:'option',limit:200}),
    allPages('/v5/order/realtime',{category:'linear',settleCoin:'USDC',openOnly:0,limit:50}),
    allPages('/v5/order/realtime',{category:'inverse',openOnly:0,limit:50}),
    allPages('/v5/order/realtime',{category:'option',openOnly:0,limit:50}),
    allPages('/v5/order/realtime',{category:'spot',openOnly:0,limit:50}),
   ]):null;
   const positions=extra?[...main.positions,...extra[0],...extra[1],...extra[2]]:main.positions;
   const orders=extra?[...main.orders,...extra[3],...extra[4],...extra[5],...extra[6]]:main.orders;
   requireTruth(positions.every(p=>typeof p.symbol==='string'&&Number.isFinite(Number(p.size))&&Number(p.size)>=0),'OWNER_DEMO_POSITION_SNAPSHOT_INVALID');
   requireTruth(orders.every(o=>typeof o.symbol==='string'&&!!o.orderId&&typeof o.orderLinkId==='string'),'OWNER_DEMO_ORDER_SNAPSHOT_INVALID');
   return {positions,orders,observedAt:main.observedAt,allProducts,availableBalance:Number((main.wallet.list as Fields[])[0].totalAvailableBalance),
    walletBalance:Number((main.wallet.list as Fields[])[0].coin.find((c:Fields)=>c.coin==='USDT')?.walletBalance)};
  },
  async instrument(symbol){
   const [rules,quote,pos]=await Promise.all([
    call('GET','/v5/market/instruments-info',{category:'linear',symbol}),
    call('GET','/v5/market/tickers',{category:'linear',symbol}),
    call('GET','/v5/position/list',{category:'linear',symbol}),
   ]);
   const responses={rules,quote,position:pos};
   // A symbol-filtered Bybit position response can still carry a cursor, even
   // with one flat row. Follow it to a native terminal page before deciding
   // that the result is unique. Flat symbol/index records can overlap at a page
   // boundary with different valuation/history fields. Only explicit zero size,
   // one-way index and the same positive leverage admit that overlap; these are
   // the only position fields this preflight uses. No open position is deduped.
   // Same-page duplicates and foreign rows remain invalid, and fresh all-product
   // flatness is independently checked again immediately before an entry.
   try{
    let lastPage=pos,previousRows:Fields[]=[];
    const rows=await collectBybitPages(async cursor=>{
     lastPage=cursor?await call('GET','/v5/position/list',{category:'linear',symbol,cursor}):pos;
     if(!Array.isArray(lastPage.list))return lastPage;
     const nativeRows=lastPage.list;let admitted=nativeRows;
     const previous=previousRows.at(-1),first=nativeRows[0];
     if(cursor&&previous&&first&&previous.symbol===first.symbol&&observedNumber(previous.positionIdx)===observedNumber(first.positionIdx)){
      const conflicts=(['positionIdx','size','leverage'] as const).filter(key=>{
       const a=observedNumber(previous[key]),b=observedNumber(first[key]);
       return a===null||b===null||(key==='leverage'?a<=0||b<=0||a!==b:a!==0||b!==0);
      });
      if(previous.symbol!==symbol||conflicts.length){
       responses.position={...lastPage,list:[previous,first]};
       throw new OwnerDemoPreflightError('OWNER_DEMO_POSITION_BOUNDARY_CONFLICT','position',symbol,responses,previous.symbol!==symbol?['symbol',...conflicts]:conflicts);
      }
      admitted=nativeRows.slice(1);
     }
     previousRows=nativeRows;return {...lastPage,list:admitted};
    });
    responses.position={...pos,list:rows,nextPageCursor:lastPage.nextPageCursor};
   }catch(error){
    if(error instanceof OwnerDemoPreflightError)throw error;
    const reason=error instanceof Error&&/^[A-Z][A-Z0-9_]{0,100}$/.test(error.message)?error.message:'OWNER_DEMO_POSITION_PAGINATION_FAILED';
    throw new OwnerDemoPreflightError(reason,'position',symbol,responses);
   }
   const guard=(ok:unknown,reason:string,source:DemoInstrumentSource|'contract'|'mode'|'values')=>{if(!ok)throw new OwnerDemoPreflightError(reason,source,symbol,responses);};
   for(const source of ['rules','quote','position'] as const){const result=responses[source];guard(Array.isArray(result.list)&&result.list.length===1&&result.list[0]?.symbol===symbol&&!result.nextPageCursor,'OWNER_DEMO_EXACT_INSTRUMENT_REQUIRED',source);}
   const r=rules.list[0],q=quote.list[0],p=responses.position.list[0];
   guard(r.status==='Trading'&&r.contractType==='LinearPerpetual'&&r.quoteCoin==='USDT'&&r.settleCoin==='USDT','OWNER_DEMO_USDT_PERPETUAL_REQUIRED','contract');
   guard(observedNumber(p.positionIdx)===0&&observedNumber(p.size)===0&&(observedNumber(p.leverage)??0)>0,'OWNER_DEMO_FLAT_ONE_WAY_REQUIRED','mode');
   const values={tick:Number(r.priceFilter?.tickSize),step:Number(r.lotSizeFilter?.qtyStep),minQty:Number(r.lotSizeFilter?.minOrderQty),
    minNotional:Number(r.lotSizeFilter?.minNotionalValue),maxQty:Number(r.lotSizeFilter?.maxOrderQty),
    bid:Number(q.bid1Price),ask:Number(q.ask1Price),mark:Number(q.markPrice),leverage:Number(p.leverage),observedAt:new Date(quote._bybit_response_time).toISOString()};
   guard(Object.entries(values).every(([k,v])=>k==='observedAt'||positive(v))&&values.ask>=values.bid,'OWNER_DEMO_INSTRUMENT_RULES_INVALID','values');
   return values;
  },
  async enter(plan:DemoPlan){
   // IOC limit caps entry price and notional; it never rests on the book.
   const result=await call('POST','/v5/order/create',{category:'linear',symbol:plan.symbol,side:'Buy',orderType:'Limit',
    qty:String(plan.quantity),price:String(plan.limitPrice),timeInForce:'IOC',reduceOnly:false,positionIdx:0,orderLinkId:plan.entryClientId});
   requireTruth(result.orderId,'OWNER_DEMO_ENTRY_ACK_REQUIRED');return {id:String(result.orderId)};
  },
  async fills(order:AiCryptoOrder):Promise<NativeFill[]>{
   if(order.filledQuantity===0)return [];
   const rows=await allPages('/v5/execution/list',{category:'linear',symbol:order.symbol,orderId:order.fillOrderId??order.id,limit:100});
   const ids=new Set<string>();
   return rows.filter(r=>r.execType==='Trade').map(r=>{
    requireTruth(r.symbol===order.symbol&&String(r.orderId)===(order.fillOrderId??order.id)&&String(r.side).toUpperCase()===order.side
     &&r.execId&&!ids.has(String(r.execId))&&positive(r.execQty)&&positive(r.execPrice)&&positive(r.execTime)
     &&Number(r.execTime)<=Date.now()+1000&&Number.isFinite(Number(r.execFee)),'OWNER_DEMO_NATIVE_FILL_SCOPE_REQUIRED');
    ids.add(String(r.execId));
    return {id:String(r.execId),orderId:String(r.orderId),quantity:Number(r.execQty),price:Number(r.execPrice),fee:Number(r.execFee),at:new Date(Number(r.execTime)).toISOString()};
   });
  },
 };
}
