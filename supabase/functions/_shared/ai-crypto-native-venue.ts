import {bybitExternalExits} from './bybit-exit-history.ts';
import {readBybitPositionPages} from './bybit-position-pages.ts';
import {collectBybitPages} from './bybit-managed-protection.ts';
import type {AiCryptoOrder, AiCryptoOrderKind, AiCryptoVenue} from './ai-crypto-position-manager.ts';

type Row = Record<string, any>;
export type AiNativeRequest = (method:'GET'|'POST'|'DELETE',path:string,params:Record<string,string|number|boolean>)=>Promise<any>;
const requireValue = (ok:unknown,code:string):void=>{if(!ok)throw Error(code);};
const truth = (v:unknown)=>v===true||v==='true';
const number = (v:unknown)=>typeof v==='number'||typeof v==='string'&&v.trim()!==''?Number(v):NaN;
const iso = (v:unknown)=>{const n=number(v);requireValue(Number.isFinite(n)&&n>0,'AI_NATIVE_ORDER_TIME_REQUIRED');return new Date(n).toISOString();};
const state = (v:unknown):AiCryptoOrder['status']=>{
  const value=String(v).toUpperCase().replaceAll('_','');
  if(['NEW','UNTRIGGERED','TRIGGERED','PENDINGNEW'].includes(value))return 'OPEN';
  if(value==='PARTIALLYFILLED')return 'PARTIAL';
  if(value==='FILLED')return 'FILLED';
  if(['CANCELED','CANCELLED','PARTIALLYFILLEDCANCELED'].includes(value))return 'CANCELED';
  if(['EXPIRED','EXPIREDINMATCH','DEACTIVATED'].includes(value))return 'EXPIRED';
  if(value==='REJECTED')return 'REJECTED';
  throw Error('AI_NATIVE_ORDER_STATUS_UNCONFIRMED');
};
const absent = (error:unknown)=>/(?:^|[^0-9])-(?:2013|2011)(?:[^0-9]|$)/.test(String(error));

/** An exact order filter may still be paginated. Only an unchanged, scoped
 * boundary order may overlap pages; changing fills/status require a fresh read. */
async function readExactBybitOrders(request:AiNativeRequest,path:string,params:Record<string,string|number|boolean>,symbol:string,clientId:string,id?:string){
  let previous:Row|undefined;
  const material=(r:Row)=>JSON.stringify([r.symbol,String(r.orderId),r.orderLinkId,number(r.positionIdx),r.side,r.orderType,
    number(r.qty),number(r.cumExecQty),number(r.cumExecQty)>0?number(r.avgPrice):null,truth(r.reduceOnly),
    number(r.triggerPrice)>0?number(r.triggerPrice):null,number(r.triggerPrice)>0?number(r.triggerDirection):null,
    number(r.triggerPrice)>0?r.triggerBy:null,state(r.orderStatus)]);
  return collectBybitPages(async cursor=>{
    const response=await request('GET',path,{...params,...(cursor?{cursor}:{})});
    requireValue(Array.isArray(response.list),'AI_NATIVE_ORDER_LOOKUP_INCOMPLETE');
    const list=response.list as Row[];
    requireValue(list.every(r=>r&&r.symbol===symbol&&r.orderLinkId===clientId&&r.orderId&&(!id||String(r.orderId)===id)&&number(r.positionIdx)===0),'AI_NATIVE_ORDER_QUERY_SCOPE_MISMATCH');
    let admitted=list;
    if(cursor&&previous&&list[0]&&String(previous.orderId)===String(list[0].orderId)){
      requireValue(material(previous)===material(list[0]),'AI_NATIVE_ORDER_PAGE_CONFLICT');
      admitted=list.slice(1);
    }
    previous=list.at(-1);return {...response,list:admitted};
  });
}

/** Authenticated requests are supplied by the existing account-scoped monitor. */
export function createAiCryptoNativeVenue(provider:'BINANCE'|'BYBIT',request:AiNativeRequest):AiCryptoVenue {
  return {
    ...(provider==='BYBIT'?{externalExits:(entry:AiCryptoOrder,known:AiCryptoOrder[],remaining:number,at:number)=>bybitExternalExits(request,entry,known,remaining,at)}:{}),
    async position(symbol,managedDemoFill){
      const response=provider==='BINANCE'?await request('GET','/fapi/v2/positionRisk',{symbol}):
        await readBybitPositionPages(cursor=>request('GET','/v5/position/list',{category:'linear',symbol,...(cursor?{cursor}:{})}),{symbol,oneWay:true,demo:!!managedDemoFill,managedDemoFill});
      const rows=provider==='BINANCE'?response:response.list;
      requireValue(Array.isArray(rows),'AI_NATIVE_POSITION_SNAPSHOT_REQUIRED');
      requireValue(rows.every((r:Row)=>r.symbol===symbol&&Number.isFinite(number(provider==='BINANCE'?r.positionAmt:r.size))),'AI_NATIVE_POSITION_SNAPSHOT_INVALID');
      if(provider==='BYBIT')requireValue(rows.length===1&&number(rows[0].positionIdx)===0&&!response.nextPageCursor&&
        Number.isSafeInteger(response._bybit_response_time)&&Math.abs(Date.now()-response._bybit_response_time)<=15000,'AI_BYBIT_FRESH_POSITION_REQUIRED');
      const open=rows.filter((r:Row)=>number(provider==='BINANCE'?r.positionAmt:r.size)!==0);
      requireValue(open.length<=1,'AI_NATIVE_POSITION_AMBIGUOUS');
      if(!open.length)return null;
      const p=open[0],side=provider==='BINANCE'?(number(p.positionAmt)>0?'BUY':'SELL'):String(p.side).toUpperCase();
      requireValue(['BUY','SELL'].includes(side)&& (provider!=='BINANCE'||p.positionSide==='BOTH') && (provider!=='BYBIT'||number(p.positionIdx)===0),'AI_NATIVE_ONE_WAY_POSITION_REQUIRED');
      return {symbol,side:side as 'BUY'|'SELL',quantity:Math.abs(number(provider==='BINANCE'?p.positionAmt:p.size)),entryPrice:number(provider==='BINANCE'?p.entryPrice:p.avgPrice),price:number(p.markPrice)};
    },
    async priceTick(symbol){
      const response=await request('GET',provider==='BINANCE'?'/fapi/v1/exchangeInfo':'/v5/market/instruments-info',provider==='BINANCE'?{symbol}:{category:'linear',symbol});
      const rows=provider==='BINANCE'?response.symbols:response.list;
      requireValue(Array.isArray(rows),'AI_NATIVE_SYMBOL_RULES_REQUIRED');
      const exact=rows.filter((x:Row)=>x.symbol===symbol);
      requireValue(exact.length===1,'AI_NATIVE_SYMBOL_RULES_AMBIGUOUS');
      const tick=number(provider==='BINANCE'?exact[0].filters?.find((f:Row)=>f.filterType==='PRICE_FILTER')?.tickSize:exact[0].priceFilter?.tickSize);
      requireValue(Number.isFinite(tick)&&tick>0,'AI_NATIVE_PRICE_TICK_REQUIRED');return tick;
    },
    async lookup(symbol,clientId,kind,id){
      const conditional=kind==='STOP'||kind==='TARGET';
      let r:Row,fill:Row|null=null;
      if(provider==='BINANCE'){
        try {r=await request('GET',conditional?'/fapi/v1/algoOrder':'/fapi/v1/order',{symbol,...(id?(conditional?{algoId:id}:{orderId:id}):(conditional?{clientAlgoId:clientId}:{origClientOrderId:clientId}))});}
        catch(error){if(absent(error))return null;throw error;}
        requireValue(r&&r.symbol===symbol&&/^[0-9]+$/.test(String(conditional?r.algoId:r.orderId))&&String(conditional?r.clientAlgoId:r.clientOrderId)===clientId&&(!id||String(conditional?r.algoId:r.orderId)===id),'AI_NATIVE_ORDER_QUERY_SCOPE_MISMATCH');
        if(conditional&&r.actualOrderId&&String(r.actualOrderId)!=='0'){
          fill=await request('GET','/fapi/v1/order',{symbol,orderId:String(r.actualOrderId)});
          requireValue(fill&&String(fill.orderId)===String(r.actualOrderId)&&fill.symbol===symbol&&fill.side===r.side,'AI_NATIVE_TRIGGER_FILL_SCOPE_MISMATCH');
        }
        const execution=conditional?fill:r;
        const status=state(execution?.status??r.algoStatus);
        requireValue(!conditional||['STOP_MARKET','TAKE_PROFIT_MARKET'].includes(r.orderType??r.type),'AI_NATIVE_CONDITIONAL_TYPE_MISMATCH');
        requireValue(!conditional||(kind==='STOP'?(r.orderType??r.type)==='STOP_MARKET':(r.orderType??r.type)==='TAKE_PROFIT_MARKET'),'AI_NATIVE_CONDITIONAL_ROLE_MISMATCH');
        requireValue(!conditional||r.positionSide==='BOTH','AI_NATIVE_ONE_WAY_ORDER_REQUIRED');
        return {id:String(conditional?r.algoId:r.orderId),clientId,symbol,side:String(r.side).toUpperCase() as 'BUY'|'SELL',kind,status,
          quantity:number(conditional?r.quantity:r.origQty),filledQuantity:execution?number(execution.executedQty):0,
          averagePrice:execution&&number(execution.executedQty)>0?number(execution.avgPrice):null,
          triggerPrice:conditional?number(r.triggerPrice):null,reduceOnly:truth(r.reduceOnly),
          triggerReference:conditional?(r.workingType==='MARK_PRICE'?'MARK_PRICE':r.workingType==='CONTRACT_PRICE'?'LAST_PRICE':null):null,
          updatedAt:iso(execution?.updateTime??r.updateTime),fillOrderId:execution&&number(execution.executedQty)>0?String(execution.orderId):null};
      }
      const params={category:'linear',symbol,...(id?{orderId:id}:{orderLinkId:clientId}),limit:50};
      let rows=await readExactBybitOrders(request,'/v5/order/realtime',params,symbol,clientId,id);
      if(!rows.length)rows=await readExactBybitOrders(request,'/v5/order/history',params,symbol,clientId,id);
      requireValue(rows.length<=1,'AI_NATIVE_ORDER_LOOKUP_AMBIGUOUS');
      if(!rows.length)return null;
      r=rows[0];
      requireValue(r.symbol===symbol&&r.orderLinkId===clientId&&r.orderId&&(!id||String(r.orderId)===id)&&number(r.positionIdx)===0,'AI_NATIVE_ORDER_QUERY_SCOPE_MISMATCH');
      requireValue(!conditional||r.orderType==='Market'&&number(r.triggerPrice)>0,'AI_NATIVE_CONDITIONAL_TYPE_MISMATCH');
      requireValue(!conditional||number(r.triggerDirection)===(kind==='STOP'?(r.side==='Sell'?2:1):(r.side==='Sell'?1:2)),'AI_NATIVE_TRIGGER_DIRECTION_MISMATCH');
      return {id:String(r.orderId),clientId,symbol,side:String(r.side).toUpperCase() as 'BUY'|'SELL',kind,status:state(r.orderStatus),quantity:number(r.qty),
        filledQuantity:number(r.cumExecQty),averagePrice:number(r.cumExecQty)>0?number(r.avgPrice):null,triggerPrice:conditional?number(r.triggerPrice):null,
        reduceOnly:truth(r.reduceOnly),triggerReference:conditional?(r.triggerBy==='MarkPrice'?'MARK_PRICE':r.triggerBy==='LastPrice'?'LAST_PRICE':null):null,updatedAt:iso(r.updatedTime),fillOrderId:number(r.cumExecQty)>0?String(r.orderId):null};
    },
    async place(r){
      let response:Row;
      if(provider==='BINANCE')response=await request('POST',r.kind==='CLOSE'?'/fapi/v1/order':'/fapi/v1/algoOrder',r.kind==='CLOSE'?
        {symbol:r.symbol,side:r.side,type:'MARKET',quantity:r.quantity,reduceOnly:true,newClientOrderId:r.clientId}:
        {symbol:r.symbol,side:r.side,algoType:'CONDITIONAL',type:r.kind==='STOP'?'STOP_MARKET':'TAKE_PROFIT_MARKET',quantity:r.quantity,triggerPrice:r.triggerPrice!,reduceOnly:true,workingType:r.triggerReference==='MARK_PRICE'?'MARK_PRICE':'CONTRACT_PRICE',clientAlgoId:r.clientId});
      else response=await request('POST','/v5/order/create',{category:'linear',symbol:r.symbol,side:r.side==='BUY'?'Buy':'Sell',orderType:'Market',qty:String(r.quantity),reduceOnly:true,positionIdx:0,orderLinkId:r.clientId,
        ...(r.kind==='CLOSE'?{}:{closeOnTrigger:true,triggerPrice:String(r.triggerPrice),triggerBy:r.triggerReference==='MARK_PRICE'?'MarkPrice':'LastPrice',triggerDirection:r.kind==='STOP'?(r.side==='SELL'?2:1):(r.side==='SELL'?1:2)})});
      const id=String(provider==='BINANCE'&&r.kind!=='CLOSE'?response.algoId??'':response.orderId??'');
      requireValue(id,'AI_NATIVE_ACK_ID_REQUIRED');return {id};
    },
    async cancel(order){
      if(provider==='BINANCE')await request('DELETE',order.kind==='STOP'||order.kind==='TARGET'?'/fapi/v1/algoOrder':'/fapi/v1/order',{symbol:order.symbol,...(order.kind==='STOP'||order.kind==='TARGET'?{algoId:order.id}:{orderId:order.id})});
      else await request('POST','/v5/order/cancel',{category:'linear',symbol:order.symbol,orderId:order.id});
    },
  };
}
