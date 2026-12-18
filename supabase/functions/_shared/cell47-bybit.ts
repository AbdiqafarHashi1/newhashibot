import {collectBybitPages,confirmedBybitTp1} from './bybit-managed-protection.ts';
import {bybitV5Call} from './bybit-v5-auth.ts';
import {cell47VenueQuantity,type planCell47Entry} from './cell47-planner.ts';

export async function ownedCell47Bybit(db:any,account:any,request:typeof fetch=fetch){
  if(account.provider!=='bybit'||!['demo','live'].includes(account.environment)||!account.credential_ref)throw Error('CELL47_BYBIT_SCOPE_REQUIRED');
  const resolved=await db.rpc('resolve_execution_account_credentials',{
    p_customer_id:account.customer_id,p_provider:'bybit',p_account_id:account.account_id,
    p_execution_instance_id:account.execution_instance_id,p_credential_ref:account.credential_ref,
  });
  const secret=Array.isArray(resolved.data)?resolved.data[0]:resolved.data;
  if(resolved.error||!secret?.api_key||!secret?.api_secret)throw Error('CELL47_BYBIT_OWNED_CREDENTIAL_REQUIRED');
  const scope={environment:account.environment,apiKey:secret.api_key,apiSecret:secret.api_secret};
  return {
    get:(path:string,params:Record<string,string|number|boolean>)=>bybitV5Call({...scope,path,method:'GET',params},request),
    post:(path:string,body:Record<string,unknown>)=>bybitV5Call({...scope,path,method:'POST',body},request),
  };
}
type Venue=Awaited<ReturnType<typeof ownedCell47Bybit>>;
const market=(symbol:string)=>({category:'linear',symbol});
export const cell47BybitOrderId=(intentId:string,leg:'e'|'p'|'x')=>'c47'+leg+intentId.replaceAll('-','');
export function cell47TickPrice(price:number,tick:number,roundUp:boolean){
  if(!Number.isFinite(price)||!Number.isFinite(tick)||price<=0||tick<=0)throw Error('CELL47_BYBIT_TICK_PRICE');
  const n=price/tick, steps=roundUp?Math.ceil(n-1e-9):Math.floor(n+1e-9);
  if(steps<=0)throw Error('CELL47_BYBIT_TICK_PRICE');
  return Number((steps*tick).toPrecision(14));
}
export async function prepareCell47BybitOrder(venue:Venue,intentId:string,entry:Omit<NonNullable<ReturnType<typeof planCell47Entry>>,'symbol'>&{symbol:string},maximumNotional?:number,maximumInitialMargin?:number){
  const [instruments,tickers,positionLeverage]=await Promise.all([
    venue.get('/v5/market/instruments-info',market(entry.symbol)),
    venue.get('/v5/market/tickers',market(entry.symbol)),
    maximumInitialMargin===undefined?Promise.resolve(null):venue.get('/v5/position/list',market(entry.symbol)),
  ]);
  const instrument=instruments.list?.[0],quote=tickers.list?.[0],tick=Number(instrument?.priceFilter?.tickSize);
  if(instruments.list?.length!==1||instrument.symbol!==entry.symbol||instrument.contractType!=='LinearPerpetual'||instrument.status!=='Trading'||instrument.settleCoin!=='USDT')throw Error('CELL47_BYBIT_INSTRUMENT_NOT_CERTIFIED');
  const side=entry.side===1?'Buy':'Sell';
  const price=Number(side==='Buy'?quote?.ask1Price:quote?.bid1Price);
  if(!(price>0)||Math.abs(price/entry.reference-1)>.0035)throw Error('CELL47_BYBIT_BASIS_GUARD');
  const lot=instrument.lotSizeFilter,step=Number(lot.qtyStep),min=Number(lot.minOrderQty);
  const stop=cell47TickPrice(entry.stop,tick,side==='Buy');
  const stressedDistance=(fill:number,stopPrice:number)=>{
    const exit=stopPrice*(1-entry.side*.0005);
    return entry.side*(fill-exit)+.0006*(fill+exit);
  };
  const liveFill=price*(1+entry.side*.0005),liveDistance=stressedDistance(liveFill,stop);
  if(!(liveDistance>0))throw Error('CELL47_BYBIT_INVALID_PROTECTION');
  if(maximumNotional!==undefined&&!(Number.isFinite(maximumNotional)&&maximumNotional>0))throw Error('INSTANT_DEMO_EXPOSURE_LIMIT');
  let leverage:number|undefined,marginPerUnit:number|undefined;
  if(maximumInitialMargin!==undefined){
   if(!Number.isFinite(maximumInitialMargin)||maximumInitialMargin<=0||!Array.isArray(positionLeverage?.list)||positionLeverage.nextPageCursor)throw Error('HYRO_MARGIN_EVIDENCE_REQUIRED');
   const rows=positionLeverage.list.filter((p:any)=>p.symbol===entry.symbol&&Number(p.positionIdx)===0);
   leverage=Number(rows[0]?.leverage);
   if(rows.length!==1||!Number.isFinite(leverage)||leverage<=0)throw Error('HYRO_SIGNED_SYMBOL_LEVERAGE_REQUIRED');
   // Reserve initial margin plus both fee sides before venue rounding. This
   // never changes the account's configured leverage or its margin mode.
   marginPerUnit=liveFill/leverage+2*.0006*liveFill;
  }
  const safeUnits=Math.min(entry.quantity,entry.quantity*stressedDistance(entry.fill,entry.stop)/liveDistance,maximumNotional===undefined?Infinity:.9*maximumNotional/liveFill,marginPerUnit===undefined?Infinity:.9*maximumInitialMargin!/marginPerUnit);
  const qty=cell47VenueQuantity(safeUnits,1,step,min,Number(lot.maxMktOrderQty),entry.runner===true||entry.partial===true);
  const minNotional=Number(lot.minNotionalValue);
  if(!(minNotional>0)||qty*price<minNotional||(entry.runner||entry.partial)&&qty*price/2<minNotional)throw Error('CELL47_BYBIT_MIN_NOTIONAL');
  const tp=cell47TickPrice(liveFill+entry.side*(entry.reward??(entry.runner?1.5:1.35))*Math.abs(liveFill-stop),tick,side==='Sell');
  if(entry.side*(price-stop)<=0||entry.side*(tp-price)<=0)throw Error('CELL47_BYBIT_INVALID_PROTECTION');
  return {
    qty,step,min,tick,side,stop,runner:entry.runner,best:price,...(entry.partial?{partial:true,firstReward:entry.firstReward}:{}),...(entry.maximumHoldMs?{maximumHoldMs:entry.maximumHoldMs}:{}),
    ...(marginPerUnit===undefined?{}:{exposure:{notional:qty*liveFill,initial_margin:qty*marginPerUnit,leverage,source:'SIGNED_BYBIT_POSITION_LEVERAGE',price:liveFill}}),
    order:{...market(entry.symbol),orderType:'Market',side,qty:String(qty),positionIdx:0,
      orderLinkId:cell47BybitOrderId(intentId,'e'),stopLoss:String(stop),slTriggerBy:'MarkPrice',tpslMode:'Full',
      ...(entry.runner?{}:{takeProfit:String(tp),tpTriggerBy:'MarkPrice'}),
    },
  };
}
async function orderProof(venue:Venue,symbol:string,orderLinkId:string){
  for(const resource of ['/v5/order/realtime','/v5/order/history']){
    const result=await venue.get(resource,{...market(symbol),orderLinkId});
    const order=result.list?.find((row:any)=>row.orderLinkId===orderLinkId&&row.symbol===symbol);
    if(order)return order;
  }
  return null;
}
export async function reconcileCell47BybitOrder(venue:Venue,item:any,now:number,atr?:number){
  const p=item.venue_execution,symbol=item.signal.symbol;
  if(!p?.order?.orderLinkId)return {state:item.state,execution:p};
  const proof=await orderProof(venue,symbol,p.order.orderLinkId);
  if(!proof)return {state:item.state,execution:p};
  const fills=Number(proof.cumExecQty);
  if(['Rejected','Cancelled','Deactivated'].includes(proof.orderStatus)&&fills===0)return {state:'CLOSED',execution:p};
  if(!['Filled','PartiallyFilledCanceled','Cancelled'].includes(proof.orderStatus)||!(fills>0))return {state:item.state,execution:p};
  const positions=await venue.get('/v5/position/list',market(symbol));
  if(!Array.isArray(positions.list)||positions.nextPageCursor)throw Error('CELL47_BYBIT_POSITION_EVIDENCE_REQUIRED');
  if(positions.list.some((row:any)=>Number(row.size)>0&&(row.positionIdx!==0||row.side!==p.side)))throw Error('CELL47_BYBIT_POSITION_SCOPE_MISMATCH');
  const position=positions.list.find((row:any)=>row.symbol===symbol&&row.positionIdx===0&&row.side===p.side&&Number(row.size)>0);
  if(!position){
    if(p.partial){const leg=await orderProof(venue,symbol,cell47BybitOrderId(item.id,'p'));if(leg&&['New','PartiallyFilled','Untriggered'].includes(leg.orderStatus)){await venue.post('/v5/order/cancel',{...market(symbol),orderLinkId:cell47BybitOrderId(item.id,'p')});return {state:item.state,execution:p};}}
    const settlement=await readCell47BybitSettlement(venue,item,proof,now);
    return {state:'CLOSED',execution:{...p,filled:true,settlement}};
  }
  const entry=Number(proof.avgPrice),size=Number(position.size),mark=Number(position.markPrice),stop=Number(position.stopLoss),side=p.side==='Buy'?1:-1;
  if(![entry,mark,stop,size].every(n=>Number.isFinite(n)&&n>0)||side*(stop-p.stop)<-p.tick/2||size>fills+1e-9)throw Error('CELL47_BYBIT_NATIVE_PROTECTION_REQUIRED');
  if(!p.runner){
    const target=Number(position.takeProfit);
    if(!(target>0)||side*(target-entry)<=0)throw Error('CELL47_BYBIT_NATIVE_TARGET_REQUIRED');
    if(!p.partial)return {state:'PLACED',execution:{...p,protection_verified:true}};
    const link=cell47BybitOrderId(item.id,'p'),half=cell47VenueQuantity(fills,1,p.step,p.min,p.qty,true)/2;
    if(Math.abs(2*half-fills)>p.step/100)throw Error('CUSTOM_PROP_PARTIAL_EXACT_HALF_REQUIRED');
    const leg=await orderProof(venue,symbol,link);
    if(!leg&&Math.abs(size-fills)<p.step/100){
      const price=cell47TickPrice(entry+side*p.firstReward*Math.abs(entry-p.stop),p.tick,side===-1);
      // If TP1 is already crossed, use an owned reduce-only market leg.
      const crossed=side*(mark-price)>=0;
      await venue.post('/v5/order/create',{...market(symbol),side:side===1?'Sell':'Buy',orderType:crossed?'Market':'Limit',...(crossed?{}:{price:String(price),timeInForce:'GTC'}),qty:String(half),positionIdx:0,reduceOnly:true,orderLinkId:link});
      return {state:'PLACED',execution:{...p,protection_verified:false}};
    }
    const valid=leg&&(leg.reduceOnly===true||leg.reduceOnly==='true')&&leg.side===(side===1?'Sell':'Buy');
    if(valid&&confirmedBybitTp1(leg,{symbol,orderLinkId:link})&&Math.abs(size-half)<p.step/100&&Math.abs(Number(leg.cumExecQty)-half)<p.step/100){
      const be=cell47TickPrice(entry,p.tick,side===-1);
      if(side*(be-stop)>p.tick/2){
        if(side*(mark-be)<=0){await venue.post('/v5/order/create',{...market(symbol),side:side===1?'Sell':'Buy',positionIdx:0,orderType:'Market',qty:String(size),reduceOnly:true,orderLinkId:cell47BybitOrderId(item.id,'x')});}
        else await venue.post('/v5/position/trading-stop',{...market(symbol),positionIdx:0,tpslMode:'Full',slTriggerBy:'MarkPrice',stopLoss:String(be)});
      }
    }
    return {state:'PLACED',execution:{...p,protection_verified:!!valid&&['New','PartiallyFilled','Filled'].includes(leg.orderStatus)}};
  }
  const execution={...p,best:side*Math.max(side*p.best,side*mark)};
  const link=cell47BybitOrderId(item.id,'p');
  const target=await orderProof(venue,symbol,link);
  if(target&&(target.reduceOnly===true||target.reduceOnly==='true')
    && target.side===(side===1?'Sell':'Buy')&&['New','PartiallyFilled','Filled'].includes(target.orderStatus))
    execution.protection_verified=true;
  const half=cell47VenueQuantity(fills,1,p.step,p.min,p.qty,true)/2;
  if(Math.abs(2*half-fills)>p.step/100)throw Error('CELL47_BYBIT_EXACT_HALF_FILL_REQUIRED');
  if(!target&&Math.abs(size-fills)<p.step/100){
    const price=cell47TickPrice(entry+side*1.5*Math.abs(entry-p.stop),p.tick,side===-1);
    await venue.post('/v5/order/create',{...market(symbol),side:side===1?'Sell':'Buy',orderType:'Limit',timeInForce:'GTC',
      qty:String(half),price:String(price),positionIdx:0,reduceOnly:true,orderLinkId:link});
  }else if(confirmedBybitTp1(target??undefined,{symbol,orderLinkId:link})&&Math.abs(size-half)<p.step/100){
    const boundary=Math.floor(now/(4*3_600_000))*(4*3_600_000);
    const freshAtr=typeof atr==='number'&&atr>0&&boundary>(p.trailBoundary??0);
    const raw=freshAtr?entry+side*Math.max(0,side*(execution.best-entry)-2.2*atr):entry;
    const targetStop=cell47TickPrice(raw,p.tick,side===-1);
    if(side*(targetStop-stop)>p.tick/2){
      if(side*(mark-targetStop)<=0){
        await venue.post('/v5/order/create',{...market(symbol),side:side===1?'Sell':'Buy',orderType:'Market',
          qty:String(size),positionIdx:0,reduceOnly:true,orderLinkId:cell47BybitOrderId(item.id,'x')});
      } else await venue.post('/v5/position/trading-stop',{...market(symbol),positionIdx:0,tpslMode:'Full',slTriggerBy:'MarkPrice',stopLoss:String(targetStop)});
    }
    if(freshAtr)execution.trailBoundary=boundary;
  }
  return {state:'PLACED',execution};
}

/** The symbol slot stays reserved until venue-confirmed closed quantity and P&L match. */
async function readCell47BybitSettlement(venue:Venue,item:any,entry:any,now:number){
 const symbol=item.signal.symbol,start=Number(entry.createdTime),size=Number(entry.cumExecQty);
 if(!Number.isFinite(start)||start<=0||start>now||!(size>0))throw Error('CELL47_BYBIT_SETTLEMENT_ENTRY_REQUIRED');
 const net=await collectBybitPages(cursor=>venue.get('/v5/position/closed-pnl',{
  ...market(symbol),startTime:Math.max(start,now-7*86400000+1000),endTime:now,limit:100,...(cursor?{cursor}:{}),
 }));
 return cell47BybitClosedPositionSettlement(net,item,entry,now);
}

/** Preserve the signed fields required for actual provider day/loss accounting.
 * https://bybit-exchange.github.io/docs/v5/position/close-pnl
 * Missing fee/value fields leave legacy net reconciliation intact but explicitly
 * cannot become actual Hyro Instant accounting evidence.
 */
export function cell47BybitClosedPositionSettlement(net:any[],item:any,entry:any,now:number){
 const symbol=item.signal.symbol,start=Number(entry.createdTime),size=Number(entry.cumExecQty);
 if(!Number.isFinite(start)||start<=0||start>now||!Number.isFinite(size)||size<=0||!['Buy','Sell'].includes(entry.side)||!Array.isArray(net))throw Error('CELL47_BYBIT_SETTLEMENT_ENTRY_REQUIRED');
 const rows=net.filter(row=>row.symbol===symbol&&row.side===(entry.side==='Buy'?'Sell':'Buy')
  && Math.abs(Number(row.avgEntryPrice)-Number(entry.avgPrice))<=Number(item.venue_execution.tick)+1e-9
  && Number(row.updatedTime)>=start&&Number(row.updatedTime)<=now
  && Number(row.closedSize)>0&&Number.isFinite(Number(row.closedPnl))&&typeof row.orderId==='string'&&row.orderId.length>0);
 const ids=rows.map(row=>String(row.orderId));
 const qty=rows.reduce((sum,row)=>sum+Number(row.closedSize),0);
 if(!rows.length||new Set(ids).size!==ids.length||Math.abs(qty-size)>Number(item.venue_execution.step)/100)
  throw Error('CELL47_BYBIT_SETTLEMENT_UNCONFIRMED');
 const base={source:'BYBIT_CLOSED_PNL',ids,closed_at:new Date(Math.max(...rows.map(row=>Number(row.updatedTime)))).toISOString(),
  closed_quantity:qty,entry_quantity:size,fully_closed:true,net_pnl:rows.reduce((sum,row)=>sum+Number(row.closedPnl),0)};
 const number=(v:any)=>v!==null&&v!==undefined&&v!==''&&Number.isFinite(Number(v));
 const complete=typeof entry.orderId==='string'&&entry.orderId.length>0&&rows.every(row=>[row.cumEntryValue,row.cumExitValue,row.openFee,row.closeFee,row.avgExitPrice].every(number)&&Number(row.cumEntryValue)>0&&Number(row.cumExitValue)>0&&['Trade','BustTrade'].includes(row.execType)
  &&Math.abs(Number(row.cumEntryValue)-Number(row.avgEntryPrice)*Number(row.closedSize))<=Math.max(1e-6,Number(item.venue_execution.tick)*Number(row.closedSize))
  &&Math.abs(Number(row.cumExitValue)-Number(row.avgExitPrice)*Number(row.closedSize))<=Math.max(1e-6,Number(item.venue_execution.tick)*Number(row.closedSize)));
 if(!complete)return {...base,accounting_complete:false};
 const entryNotional=rows.reduce((sum,row)=>sum+Number(row.cumEntryValue),0),exitNotional=rows.reduce((sum,row)=>sum+Number(row.cumExitValue),0);
 return {...base,accounting_complete:true,accounting_schema:'bybit-closed-position/v1',currency:'USDT',
  position_key:`${symbol}:${entry.orderId}`,entry_order_id:entry.orderId,opened_at:new Date(start).toISOString(),opened_at_source:'ENTRY_ORDER_CREATED_TIME',
  entry_notional:entryNotional,exit_notional:exitNotional,gross_pnl:(entry.side==='Buy'?1:-1)*(exitNotional-entryNotional),
  open_fee:rows.reduce((sum,row)=>sum+Number(row.openFee),0),close_fee:rows.reduce((sum,row)=>sum+Number(row.closeFee),0),
  provider_rows:rows.map(row=>({id:row.orderId,symbol:row.symbol,side:row.side,exec_type:row.execType,closed_size:Number(row.closedSize),
   entry_value:Number(row.cumEntryValue),exit_value:Number(row.cumExitValue),open_fee:Number(row.openFee),close_fee:Number(row.closeFee),net_pnl:Number(row.closedPnl),updated_at:new Date(Number(row.updatedTime)).toISOString()})),
 };
}

export async function flattenCell47BybitPosition(venue:Venue,item:any) {
 const symbol=item.signal.symbol,p=item.venue_execution;
 const entry=await orderProof(venue,symbol,p.order?.orderLinkId);
 if(!entry)throw Error('CELL47_BYBIT_ENTRY_RECONCILIATION_REQUIRED');
 if(['New','PartiallyFilled','Untriggered'].includes(entry.orderStatus)){
  await venue.post('/v5/order/cancel',{...market(symbol),orderLinkId:p.order.orderLinkId});
  return {state:'PENDING' as const,execution:p};
 }
 if(p.partial){const leg=await orderProof(venue,symbol,cell47BybitOrderId(item.id,'p'));if(leg&&['New','PartiallyFilled','Untriggered'].includes(leg.orderStatus)){await venue.post('/v5/order/cancel',{...market(symbol),orderLinkId:cell47BybitOrderId(item.id,'p')});return {state:'PENDING' as const,execution:p};}}
 const positions=await venue.get('/v5/position/list',market(symbol));
 if(!Array.isArray(positions.list)||positions.nextPageCursor)throw Error('CELL47_BYBIT_POSITION_EVIDENCE_REQUIRED');
 const live=positions.list.filter((row:any)=>Number(row.size)>0);
 if(!live.length){
  if(Number(entry.cumExecQty)>0)return {state:'CLOSED' as const,execution:{...p,filled:true,settlement:await readCell47BybitSettlement(venue,item,entry,Date.now())}};
  return {state:'CLOSED' as const,execution:p};
 }
 if(live.length!==1||live[0].side!==p.side||live[0].positionIdx!==0||Number(live[0].size)>Number(entry.cumExecQty)+1e-9)
  throw Error('CELL47_BYBIT_POSITION_SCOPE_MISMATCH');
 const link=cell47BybitOrderId(item.id,'x');
 if(await orderProof(venue,symbol,link))return {state:'PENDING' as const,execution:p};
 await venue.post('/v5/order/create',{...market(symbol),side:p.side==='Buy'?'Sell':'Buy',positionIdx:0,orderType:'Market',
  reduceOnly:true,qty:String(live[0].size),orderLinkId:link});
 return {state:'PENDING' as const,execution:p};
}
