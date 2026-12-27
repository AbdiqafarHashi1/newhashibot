import {inFocus,instrumentName} from './vip-focus.ts';
import type { ScannerObservation } from './scanner-observation.ts';
import type { StrategyCandidate, StrategyAdmission } from './strategy-gpt-candidates.ts';
import {OWNER_METHODS,ownerMethod} from './owner-vip-methods.ts';

export const paperOnly=new Set([
 'LIQUIDITY_SWEEP_REVERSAL','MOMENTUM_EXPANSION','FOUR_HOUR_STRUCTURAL_REVERSAL',
 'OPENING_RANGE_BREAKOUT','FAILED_BREAKDOWN_RECOVERY','SWEEP_CONFIRM_20','BOOK_SUPPORTED_REVERSAL','VWAP_RECLAIM'
]);
type Bar=Pick<ScannerObservation['bars'][number],'at'|'open'|'high'|'low'|'close'>;
type Market='crypto'|'forex';
type Returns=Record<string,number>;
type Assessment={score:number;reason:string};
const hold=(reason:string):Assessment=>({score:0,reason});
const width={'5m':300000,'15m':900000,'1h':3600000};
const finite=Number.isFinite;
export function hourlyChanges(observations:readonly ScannerObservation[],candidate:Pick<StrategyCandidate,'market'|'source'|'confirmedAt'>):Returns{
 const changes:Returns={};
 for(const o of observations){
  if(o.frame!=='5m'||o.provider!==candidate.source.provider||o.identity!==candidate.source.identity||
    o.source!==candidate.source.source||o.priceBasis!==candidate.source.priceBasis||
    o.channel!==(candidate.market==='crypto'?'vip_crypto':'vip_forex_gold'))continue;
  const rows=o.bars.filter(b=>b.at<=candidate.confirmedAt).slice(-13);
  if(rows.length!==13||rows.some((b,i)=>!finite(b.close)||b.close<=0||b.at!==candidate.confirmedAt-(12-i)*300000))continue;
  changes[o.sourceSymbol]=rows[12].close/rows[0].close-1;
 }
 return changes;
}
const fx=(s:string)=>inFocus(instrumentName(s));
// Positive means rising against USD. USDJPY has the opposite quotation.
const usd=(s:string)=>instrumentName(s).startsWith('USD')?-1:1;
export function evaluateSetup(c:Pick<StrategyCandidate,'strategyId'|'side'|'market'|'sourceSymbol'|'track'|'timeframe'|'confirmedAt'|'atr'|'stop'|'tp1'>,
 bars:readonly Bar[],a:Pick<StrategyAdmission,'eligible'|'entryPrice'|'netRewardR'|'modeledCostPerUnit'>,
 changes:Returns,review:{decision?:string;rank:number},historyBonus=0):Assessment {
 if(paperOnly.has(c.strategyId))return hold('VIP_PAPER_ONLY');
 if(review.decision!=='APPROVE'||!Number.isInteger(review.rank)||review.rank<1||review.rank>40)return hold('VIP_APPROVAL_REQUIRED');
 const d=c.side==='buy'?1:-1,entry=a.entryPrice,cost=a.modeledCostPerUnit,rr=a.netRewardR;
 if(!a.eligible||entry===null||cost===null||rr===null||![entry,cost,rr,c.atr,c.stop,c.tp1].every(x=>finite(x)&&x>0)
    ||rr<1||d*(entry-c.stop)<=0||d*(c.tp1-entry)<=0)return hold('VIP_COST_OR_BRACKET');
 const recent=bars.slice(-4);
 if(recent.length!==4||recent.some((b,i)=>b.at!==c.confirmedAt-(3-i)*width[c.timeframe]||
    ![b.open,b.high,b.low,b.close].every(x=>finite(x)&&x>0)||b.high<Math.max(b.open,b.close)||b.low>Math.min(b.open,b.close)))return hold('VIP_BAR_GAP');
 const [,,prev,last]=recent,dirClose=d*(last.close-last.open);
 if(dirClose<=0||last.high<=last.low)return hold('VIP_TRIGGER_CLOSE');
 const reversal=c.strategyId==='FAILED_BREAKOUT'||(ownerMethod(c.strategyId)&&OWNER_METHODS[c.strategyId][2]);
 // The sweep must precede the confirming candle. Never let a wick confirm itself.
 // ownerVipCandidates already verified the sweep of the closed 4h block and the later 1h close.
 const confirmedBlock=c.strategyId==='GOLD_4H_RECLAIM'&&c.timeframe==='1h'&&instrumentName(c.sourceSymbol)==='XAUUSD'&&c.market==='forex';
 if(reversal && !confirmedBlock && !(d*(last.close-(d>0?prev.high:prev.low))>0&&
   (d>0?prev.low<Math.min(recent[0].low,recent[1].low)&&last.low>prev.low:
        prev.high>Math.max(recent[0].high,recent[1].high)&&last.high<prev.high)))
   return hold('VIP_SECOND_CLOSE_REQUIRED');
 const crypto=c.market==='crypto';
 const peers=Object.entries(changes).filter(([s,v])=>finite(v)&&(crypto?!fx(s):fx(s)&&!/^XA[UG]|^EURJPY/.test(instrumentName(s))));
 if(!finite(changes[c.sourceSymbol])||peers.length<(crypto?6:2))return hold('VIP_BREADTH_INCOMPLETE');
 // EURJPY is a cross. Score agreement with EURUSD and USDJPY, never classify it as a USD leg.
 if(!crypto&&instrumentName(c.sourceSymbol)==='EURJPY'){
  const two=peers.filter(([s])=>['EURUSD','USDJPY'].includes(instrumentName(s)));
  if(two.length!==2)return hold('VIP_BREADTH_INCOMPLETE');
  peers.splice(0,peers.length,...two);
 }
 const cross=instrumentName(c.sourceSymbol)==='EURJPY';
 const signed=peers.map(([s,r])=>d*r*(crypto||cross?1:usd(s)*usd(c.sourceSymbol)));
 const contrary=signed.filter(x=>x<0).length/signed.length;
 const aligned=signed.filter(x=>x>0).length/signed.length;
 const own=changes[c.sourceSymbol]*d;
 if(contrary>=.75&&(own<=0||crypto))return hold('VIP_BROAD_COUNTERTREND');
 if(c.track==='SCALP'&&(own<0||dirClose>1.5*c.atr||d*(last.close-recent[0].open)>3*c.atr))
  return hold('VIP_SCALP_TIMING');
 // Rank on evidence known at quote time. No fitted win probabilities or future closes.
 const quality=(d>0?last.close-last.low:last.high-last.close)/(last.high-last.low);
 const costShare=cost/(Math.abs(entry-c.stop)+cost);
 const score=30*Math.min(1,rr/2)+20*(1-costShare)+15*quality+15*aligned+
   10*(41-review.rank)/40+(c.strategyId==='BREAKOUT_RETEST'?5:0)+
   (c.track==='SCALP'?0:3)+2*Math.max(0,Math.min(1,historyBonus));
 return finite(score)&&score>=55?{score,reason:'QUALIFIED'}:hold('VIP_QUALITY_FLOOR');
}
export type Ranked={market:Market;symbol:string;id:string;score:number;expires:number;dispatch:()=>Promise<boolean>};
// Rank to decide which idea on the same instrument goes first. Distinct
// symbols never compete for a count slot. A lost acknowledgement blocks
// that symbol for the pass, including a second flush after a fresh review.
export function rankedQueue(){
 const queue:Ranked[]=[],occupied=new Set<string>(),attempted=new Set<string>();
 return {
  offer(item:Ranked){if(item.symbol&&finite(item.score)&&item.score>=55)queue.push(item);},
  async flush(clock:()=>number,hold:(code:string)=>void){
   const batch=queue.splice(0).sort((a,b)=>b.score-a.score||a.id.localeCompare(b.id));
   await Promise.all((['crypto','forex'] as const).map(async market=>{
    for(const item of batch.filter(x=>x.market===market)){
     const key=market+':'+item.symbol;
     if(occupied.has(key)||attempted.has(item.id)){hold('VIP_DUPLICATE_OR_ACTIVE_SYMBOL');continue;}
     if(!finite(item.expires)||clock()>=item.expires){hold('VIP_RANKED_QUOTE_EXPIRED');continue;}
     attempted.add(item.id);
     try{if(await item.dispatch())occupied.add(key);}
     catch(err){occupied.add(key);hold(err instanceof Error&&/^[A-Z0-9_]{3,90}$/.test(err.message)?err.message:'VIP_COMMIT_UNKNOWN');}
    }
   }));
  }
 };
}
// Keep a busy crypto pass from consuming every exact-setup review slot.
export function fairReviews<T extends {item:{candidate:{market:Market}}}>(entries:T[]){
 const fx=entries.filter(x=>x.item.candidate.market==='forex'),crypto=entries.filter(x=>x.item.candidate.market==='crypto');
 return Array.from({length:Math.max(fx.length,crypto.length)},(_,i)=>[fx[i],crypto[i]]).flat().filter(Boolean);
}
