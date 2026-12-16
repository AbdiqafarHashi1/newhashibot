type Fields=Record<string,unknown>;
const number=(value:unknown)=>value!==null&&value!==undefined&&typeof value!=='boolean'&&String(value).trim()!==''?Number(value):NaN;
const positive=(value:unknown)=>Number.isFinite(number(value))&&number(value)>0;
const yes=(value:unknown)=>value===true||value==='true';

/** Read-only native presence evidence, not certification of an owned lifecycle.
 * Only exact side/index, active close-only conditional orders covering the full
 * position count. Strings such as "0" are absent SL/TP values. */
export function bybitNativeProtectionProof(position:Fields,orders:Fields[]) {
 const symbol=String(position.symbol??''),side=String(position.side??''),quantity=number(position.size),index=number(position.positionIdx),mark=number(position.markPrice);
 const scopeValid=!!symbol&&['Buy','Sell'].includes(side)&&quantity>0&&Number.isFinite(quantity)&&[0,1,2].includes(index)&&mark>0&&Number.isFinite(mark);
 const favorable=(value:unknown,stop:boolean)=>scopeValid&&positive(value)&&(side==='Buy'?(stop?number(value)<mark:number(value)>mark):(stop?number(value)>mark:number(value)<mark));
 const nativeFull=position.tpslMode==='Full';
 const nativeSl=nativeFull&&favorable(position.stopLoss,true),nativeTp=nativeFull&&favorable(position.takeProfit,false);
 const scoped=orders.filter(order=>scopeValid&&order.symbol===symbol&&number(order.positionIdx)===index&&order.side===(side==='Buy'?'Sell':'Buy')&&
  ['New','Untriggered','PartiallyFilled'].includes(String(order.orderStatus))&&(yes(order.reduceOnly)||yes(order.closeOnTrigger))&&
  order.orderType==='Market'&&['MarkPrice','LastPrice','IndexPrice'].includes(String(order.triggerBy))&&positive(order.triggerPrice)&&String(order.orderId??'')!=='');
 const coverage=(stop:boolean)=>{
  const ids=new Set<string>();let covered=0;
  for(const order of scoped){
   const id=String(order.orderId),expectedDirection=side==='Buy'?(stop?2:1):(stop?1:2);
   if(ids.has(id)||number(order.triggerDirection)!==expectedDirection||!favorable(order.triggerPrice,stop))continue;
   const size=number(order.qty),filled=order.cumExecQty===undefined?0:number(order.cumExecQty);
   if(!Number.isFinite(size)||size<=0||!Number.isFinite(filled)||filled<0||filled>size)continue;
   ids.add(id);covered+=size-filled;
  }
  return {quantity:covered,orderIds:[...ids]};
 };
 const stopCoverage=coverage(true),targetCoverage=coverage(false),tolerance=Math.max(1e-10,quantity*1e-8);
 const sl=nativeSl||scopeValid&&stopCoverage.quantity+tolerance>=quantity,tp=nativeTp||scopeValid&&targetCoverage.quantity+tolerance>=quantity;
 return {symbol,side,position_idx:Number.isFinite(index)?index:null,quantity:Number.isFinite(quantity)?quantity:null,
  state:sl&&tp?'protected':sl||tp?'partially_protected':'unsafe',sl_present:sl,tp_present:tp,
  stop_order_ids:stopCoverage.orderIds,target_order_ids:targetCoverage.orderIds,
  evidence_scope:'CURRENT_NATIVE_PROTECTION_ONLY',owned_lifecycle_verified:false};
}
