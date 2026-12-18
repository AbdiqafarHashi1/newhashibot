import type {AiCryptoOrder} from './ai-crypto-position-manager.ts';
import type {AiNativeRequest} from './ai-crypto-native-venue.ts';

export type ExternalExit=AiCryptoOrder & {origin:'USER_INITIATED'|'EXTERNAL';fee:number;netPnl:number;executionIds:string[]};
const requireProof:(ok:unknown)=>asserts ok=ok=>{if(!ok)throw Error('AI_BYBIT_EXIT_HISTORY_UNCONFIRMED');};
const close=(x:number,y:number)=>Number.isFinite(x)&&Number.isFinite(y)&&Math.abs(x-y)<1e-8;
const num=(x:unknown)=>{
 requireProof(typeof x==='string'&&/^-?\d+(\.\d+)?$/.test(x)&&Number.isFinite(Number(x)));
 return Number(x);
};

/** Signed, account-bound read only on unexplained reductions. Require the entire
 * entry-to-observation range and reject reversals, added size and ambiguous IDs.
 * Closed PnL is already net. Fees are retained for audit, never deducted twice. */
export async function bybitExternalExits(request:AiNativeRequest,entry:AiCryptoOrder,known:AiCryptoOrder[],remaining:number,now:number):Promise<ExternalExit[]>{
 const startTime=Date.parse(entry.updatedAt)-60000;
 requireProof(entry.status==='FILLED'&&entry.id&&now>=startTime&&now-startTime<7*86400000);
 const symbol=entry.symbol;
 const current=(at:unknown)=>Number.isSafeInteger(at)&&Number(at)>=now-15000&&Number(at)<=Date.now()+1000;
 async function pages(path:string){
  let cursor='',rows:any[]=[];
  for(let i=0;i<4;i++){
   const result=await request('GET',path,{category:'linear',symbol,startTime,endTime:now,limit:100,...(cursor?{cursor}:{})});
   requireProof(Array.isArray(result?.list)&&result.list.length<=100&&current(result._bybit_response_time));
   rows=rows.concat(result.list);
   if(!result.nextPageCursor)return rows;
   requireProof(cursor!==result.nextPageCursor);cursor=result.nextPageCursor;
  }
  throw Error('AI_BYBIT_EXIT_PAGINATION_LIMIT');
 }
 const executions=await pages('/v5/execution/list');
 const ids=new Set<string>(),orders=new Map<string,any[]>(),managed=new Set(known.map(o=>o.fillOrderId));
 const entries=executions.filter(x=>x.orderId===entry.id&&x.execType==='Trade');
 requireProof(entries.length&&close(entries.reduce((v,x)=>v+num(x.execQty),0),entry.filledQuantity));
 const first=Math.min(...entries.map(x=>num(x.execTime)));
 for(const x of executions){
  const stamp=num(x.execTime);
  requireProof(stamp>=startTime&&stamp<=now&&x.symbol===symbol&&x.execId&&!ids.has(x.execId));ids.add(x.execId);
  if(stamp<first||x.execType==='Funding')continue;
  requireProof(x.execType==='Trade'&&x.orderId&&num(x.execQty)>0&&num(x.execPrice)>0);
  if(x.orderId===entry.id){requireProof(x.side.toUpperCase()===entry.side&&num(x.closedSize)===0);continue;}
  requireProof(x.side===(entry.side==='BUY'?'Sell':'Buy')&&close(num(x.closedSize),num(x.execQty)));
  const list=orders.get(x.orderId)??[];list.push(x);orders.set(x.orderId,list);
 }
 for(const o of known)requireProof(o.fillOrderId&&close(orders.get(o.fillOrderId)?.reduce((v,x)=>v+num(x.execQty),0),o.filledQuantity));
 const unknown=[...orders].filter(([id])=>!managed.has(id));
 requireProof(unknown.length>0&&unknown.length<=8);
 const closed=await pages('/v5/position/closed-pnl'),exits:ExternalExit[]=[];
 for(const [id,fills] of unknown){
  const history=await request('GET','/v5/order/history',{category:'linear',symbol,orderId:id,limit:1});
  const order=history?.list?.[0],matches=closed.filter(x=>x.orderId===id),pnl=matches[0];
  const quantity=fills.reduce((v,x)=>v+num(x.execQty),0);
  requireProof(history?.list?.length===1&&!history.nextPageCursor&&current(history._bybit_response_time)&&order.orderId===id&&order.symbol===symbol&&
   order.positionIdx===0&&order.side===fills[0].side&&['Filled','PartiallyFilledCanceled','Cancelled'].includes(order.orderStatus)
   &&!/^hb[:_]|^hbai_/i.test(order.orderLinkId??'')&&close(num(order.cumExecQty),quantity)
   &&num(order.qty)>=quantity&&matches.length===1&&pnl.symbol===symbol&&pnl.side===order.side&&pnl.execType==='Trade'&&close(num(pnl.closedSize),quantity)
   &&num(pnl.updatedTime)>=first&&num(pnl.updatedTime)<=now);
  exits.push({id,clientId:order.orderLinkId||'',symbol,side:order.side.toUpperCase(),kind:'CLOSE',status:order.orderStatus==='Filled'?'FILLED':'CANCELED',
   quantity:num(order.qty),filledQuantity:quantity,averagePrice:fills.reduce((v,x)=>v+num(x.execPrice)*num(x.execQty),0)/quantity,
   triggerPrice:null,triggerReference:null,reduceOnly:order.reduceOnly===true,updatedAt:new Date(num(pnl.updatedTime)).toISOString(),fillOrderId:id,
   origin:order.createType==='CreateByUser'&&!order.orderLinkId?'USER_INITIATED':'EXTERNAL',netPnl:num(pnl.closedPnl),
   fee:fills.reduce((v,x)=>v+num(x.execFee),0),executionIds:fills.map(x=>x.execId).sort()});
 }
 requireProof(close(known.concat(exits).reduce((v,x)=>v+x.filledQuantity,remaining),entry.filledQuantity));
 return exits;
}
