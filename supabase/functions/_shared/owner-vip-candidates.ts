// Re-evaluate current native bars. No stored trial, outcome or model nomination
// can enter this path. The regular quote, review, plan and mirror checks follow.
import {findLabSetups,labContext,type LabSetup} from './strategy-lab.ts';
import {shadowSetups,type ShadowSetup} from './strategy-shadow.ts';
import {BYBIT_IDENTITY,BYBIT_BASIS,BYBIT_SOURCE,bybitSymbol,nativeMarket,type BybitBook} from './bybit-opportunity-market.ts';
import type {ScannerObservation} from './scanner-observation.ts';
import type {StrategyCandidate,StrategyFrame} from './strategy-gpt-candidates.ts';
import {appliesTo,methodLabel} from './owner-vip-methods.ts';
const tracks={'5m':'SCALP','15m':'INTRADAY','1h':'SWING'} as const;
const hold={'5m':12,'15m':16,'1h':48};
export function ownerBookShape(o:ScannerObservation){
 if(o.frame!=='5m')return false;
 const b=o.bars.at(-1),p=o.bars.at(-2);
 if(!b||!p)return false;
 const d=Math.sign(b.close-b.open);
 const lows=o.bars.slice(-5,-1).map(x=>d>0?x.low:-x.high);
 const edge=d>0?b.low:-b.high;
 return d*(b.close-p.close)>0&&edge<=Math.min(...lows)&&d*b.open-edge>=Math.abs(b.open-b.close)
   &&(d*b.close-edge)>=.65*(b.high-b.low);
}
export function ownerVipCandidates(o:ScannerObservation,now:number,q?:BybitBook):StrategyCandidate[]{
 const frame=o.frame as StrategyFrame,symbol=o.sourceSymbol;
 const market=nativeMarket(symbol);
 if(o.source!==BYBIT_SOURCE||o.identity!==BYBIT_IDENTITY||o.provider!=='BYBIT'||o.priceBasis!==BYBIT_BASIS||
    !market||bybitSymbol(o.symbol)!==symbol||o.channel!==(market==='crypto'?'vip_crypto':'vip_forex_gold')||
    !Object.hasOwn(tracks,frame)||!Number.isSafeInteger(now)||!Number.isSafeInteger(o.closedAt)||
    now<o.closedAt||now-o.closedAt>=90000||o.bars.length>120)return [];
 const chart=labContext(o);
 if(!chart)return [];
 const {b}=chart,track=tracks[frame];
 const current=q&&q.symbol===symbol&&Number.isSafeInteger(q.at)&&q.at>=o.closedAt&&q.at<=now&&now-q.at<=15000?{...q,now}:undefined;
 const items:(LabSetup|ShadowSetup)[]=[...findLabSetups(o,current),...shadowSetups(o).filter(x=>!x.fade)];
 const result:StrategyCandidate[]=[];
 for(const x of items){
  const direction=x.side==='buy'?1:-1,method=x.method;
  if(!appliesTo(method,track,symbol,market)||direction*(b.close-x.stop)<=0||
     direction*(x.target-b.close)<=0||direction*(x.target-(direction>0?b.high:b.low))<=0)continue;
  // Reconfirm the directional body and the trigger half at the new quote.
  // Never extend a level in order to pass the cost check.
  const boundary=direction*Math.max(direction*b.open,direction*(b.high+b.low)/2,direction*x.stop);
  if(!(direction*(b.close-boundary)>0))continue;
  const version='1.0.0';
  result.push({id:['strategy-gpt',version,method,o.id,x.side,track].join(':'),version,strategyId:method,
   observationId:o.id,symbol:o.symbol,sourceSymbol:symbol,market,timeframe:frame,track,side:x.side,
   source:{source:o.source,identity:o.identity,provider:o.provider,priceBasis:o.priceBasis},
   confirmedAt:o.closedAt,referenceEntry:b.close,confirmationBoundary:boundary,stop:x.stop,tp1:x.target,tp2:x.target,
   management:{kind:'FULL_TARGET',tp1Fraction:1,breakEvenAfterTp1:false},atr:x.atr,maxHoldBars:hold[frame],
   entryExpiresAt:o.closedAt+300000,setupFamily:method,
   thesis:'Owner demo test of '+methodLabel(method)+' on a closed '+frame+' bar with a fixed structural stop and objective.',
   invalidationReason:'Loss of the trigger half, stale quote, invalid bracket or insufficient net reward prevents entry.',
   evidence:{trigger:method,ownerTrial:'vip-demo/v1',spacingModel:'lab-structure/v1',atr:x.atr,sourceClose:o.closedAt,
    regime:x.regime,session:x.session,targetSource:x.targetSource,levelsChangedForEligibility:false}});
 }
 return result;
}
