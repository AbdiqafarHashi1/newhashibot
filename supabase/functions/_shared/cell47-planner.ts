import {demoCustomRule} from './cell47-demo-engine-selection.ts';
import {CELL47_PRESETS,cell47Risk,cell47SlotAvailable,type Cell47Preset,type Cell47Stage} from './cell47-profile.ts';
import type {Cell47Signal} from './cell47-signals.ts';

export interface Cell47AccountSnapshot {
  equity:number;balance:number;startingBalance:number;dayOpenBalance:number;
  openSymbols:string[];grossNotional:number;pendingEntries:number;
  fundedReduced:boolean;recentClosed:{net:number;closedAt:number}[];
  bookedMonthProfit:number;monthEnd:boolean;monthLocked:boolean;now:number;
  creditedEvaluationProfit?:number;
  fixedDailyLossBasis?:boolean;
}
export function cell47AccountPlan(preset:Cell47Preset,stage:Cell47Stage,s:Cell47AccountSnapshot){
  const p=CELL47_PRESETS[preset];
  if(![s.equity,s.balance,s.startingBalance,s.dayOpenBalance,s.grossNotional,s.bookedMonthProfit].every(Number.isFinite)
   ||Math.min(s.equity,s.balance,s.startingBalance,s.dayOpenBalance)<=0||s.grossNotional<0)throw Error('CELL47_COMPLETE_ACCOUNT_EVIDENCE_REQUIRED');
  const current=cell47Risk(preset,stage,s.equity,s.startingBalance,s.fundedReduced);
  const decision=(action:'ENTER'|'HOLD'|'FLATTEN',reason:string,gross?:number)=>({...current,action,reason,gross});
  if(s.equity<=s.startingBalance*(1+p.staticLoss))return decision('FLATTEN','STATIC_GUARD');
  if(s.equity<=s.dayOpenBalance+p.dailyLoss*(p.providerRules||p.adapter==='BYBIT_API'||s.fixedDailyLossBasis?s.startingBalance:s.dayOpenBalance))return decision('FLATTEN','DAILY_LOSS_GUARD');
  const cap=p.profitCap[stage];
  if(cap!==undefined&&s.equity-s.dayOpenBalance>=cap*s.startingBalance)return decision('FLATTEN','DAILY_PROFIT_CAP');
  if(s.pendingEntries>0)return decision('HOLD','RECONCILIATION_PENDING');
  if(stage==='FUNDED'){
    if(s.monthLocked)return decision('HOLD','MONTHLY_LOCK');
    const gross=s.balance-s.startingBalance;
    if(gross>=s.startingBalance*p.harvest.mid_month || s.monthEnd&&s.bookedMonthProfit>=s.startingBalance*p.harvest.month_end_min&&gross>0){
      return decision('FLATTEN','PAYOUT_HARVEST',s.monthEnd?Math.min(gross,s.bookedMonthProfit):gross);
    }
    const last=[...s.recentClosed].sort((a,b)=>b.closedAt-a.closedAt).slice(0,3);
    if(last.length===3&&last.every(trade=>trade.net<0)&&s.now-last[0].closedAt<48*60*60*1000)return decision('HOLD','FUNDED_LOSS_COOLDOWN');
  }else{
    const target=p.target[stage]!;
    if(p.adapter==='BYBIT_API'&&!Number.isFinite(s.creditedEvaluationProfit))return decision('HOLD','CREDITED_EVALUATION_PROFIT_REQUIRED');
    if((p.adapter==='BYBIT_API'?s.creditedEvaluationProfit!:s.balance-s.startingBalance)>=target*s.startingBalance)return decision('FLATTEN','EVALUATION_TARGET');
  }
  return decision('ENTER','ENTRY_ALLOWED');
}

export function planCell47Entry(preset:Cell47Preset,signal:Omit<Cell47Signal,'engine'>&{engine:string;rewardR?:number;firstRewardR?:number;maximumHoldMs?:number},s:Pick<Cell47AccountSnapshot,'openSymbols'|'equity'|'grossNotional'>,reference:number,risk:number){
  if(!cell47SlotAvailable(preset,signal.symbol,s.openSymbols)||!Number.isFinite(reference)||reference<=0)return null;
  const {side}=signal, fill=reference*(1+side*.0005);
  const stop=signal.fillRelative?fill-side*signal.stop:signal.stop;
  const stoppedFill=stop*(1-side*.0005);
  const distance=side*(fill-stoppedFill)+.0006*(fill+stoppedFill);
  if(stop<=0||side*(fill-stop)<=0)return null;
  const quantity=Math.min(s.equity*risk/distance,(10*s.equity-s.grossNotional)/fill);
  if(!(quantity>0))return null;
  const runner=signal.engine==='C2_DONCHIAN',custom=demoCustomRule(signal.engine);
  const reward=custom?('rr' in custom?custom.rr:custom.reward):runner?1.5:1.35;
  const firstReward=custom&&'firstReward' in custom?custom.firstReward:reward;
  const partial=!!custom&&firstReward<reward;
  const hold=custom?custom.hold*({'5m':300000,'15m':900000,'1h':3600000,'4h':14400000}[custom.tf]):undefined;
  if(custom&&(signal.rewardR!==reward||Math.abs(Number(signal.firstRewardR)-firstReward)>1e-7||signal.maximumHoldMs!==hold))return null;
  return {symbol:signal.symbol,engine:signal.engine,side,reference,fill,stop,quantity,risk,
    takeProfit:fill+side*reward*Math.abs(fill-stop),runner,...(custom?{reward,firstReward,partial,maximumHoldMs:hold}:{})};
}

/** Bound quantity again at the final venue quote. A different tick value, contract
 * multiplier or adverse quote must never increase the modeled stop-loss budget. */
export function cell47Mt5QuoteQuantity(entry:NonNullable<ReturnType<typeof planCell47Entry>>,price:number,contractSize:number,tickSize:number,tickValue:number,step:number,minimum:number,maximum:number){
 if(![price,contractSize,tickSize,tickValue,entry.quantity,entry.fill,entry.stop].every(x=>Number.isFinite(x)&&x>0)||![1,-1].includes(entry.side)||entry.side*(price-entry.stop)<=0)throw Error('CELL47_MT5_QUOTE_RISK_EVIDENCE_REQUIRED');
 const side=entry.side,exit=entry.stop*(1-side*.0005),modelDistance=side*(entry.fill-exit)+.0006*(entry.fill+exit);
 const liveFill=price*(1+side*.0005),liveDistance=side*(liveFill-exit)+.0006*(liveFill+exit);
 if(!(modelDistance>0&&liveDistance>0))throw Error('CELL47_MT5_QUOTE_RISK_EVIDENCE_REQUIRED');
 const budget=entry.quantity*modelDistance,cashLossPerLot=liveDistance*tickValue/tickSize;
 const units=Math.min(entry.quantity,budget/cashLossPerLot*contractSize);
 if(!Number.isFinite(units)||units<=0)throw Error('CELL47_MT5_QUOTE_RISK_EVIDENCE_REQUIRED');
 return cell47VenueQuantity(units,contractSize,step,minimum,maximum,entry.runner);
}

export function cell47VenueQuantity(units:number,contractSize:number,step:number,minimum:number,maximum:number,split:boolean){
  if(![units,contractSize,step,minimum,maximum].every(Number.isFinite)||Math.min(units,contractSize,step,minimum)<=0||maximum<minimum)throw Error('CELL47_VENUE_QUANTITY_INPUT_REQUIRED');
  const perStep=step*(split?2:1);
  const quantity=Number((Math.floor(Math.min(units/contractSize,maximum)/perStep+1e-10)*perStep).toPrecision(14));
  if(quantity===0||quantity>maximum||quantity/(split?2:1)+1e-12<minimum)throw Error('CELL47_VENUE_MINIMUM_QUANTITY');
  return quantity;
}

/** Additional execution-time safety envelope, distinct from the preserved historical
 * Cell 47 research sizing. Use actual owned provider positions, not signal counts.
 * Unrealized mark-to-stop loss is a further equity loss, not the original entry risk.
 */
export type Cell47OpenStop={side:1|-1;mark:number;stop:number;units:number};
export function cell47ReservedStopRisk(positions:readonly Cell47OpenStop[]){
 let total=0;
 for(const p of positions){
  if(![p.mark,p.stop,p.units].every(n=>Number.isFinite(n)&&n>0)||![1,-1].includes(p.side)||p.side*(p.mark-p.stop)<=0)
   throw Error('CELL47_OPEN_STOP_EVIDENCE_REQUIRED');
  const adverse=p.stop*(1-p.side*.0005);
  total+=p.units*(Math.max(0,p.side*(p.mark-adverse))+.0006*adverse);
 }
 if(!Number.isFinite(total))throw Error('CELL47_OPEN_STOP_EVIDENCE_REQUIRED');
 return total;
}
export function cell47ExecutionRisk(preset:Cell47Preset,s:Cell47AccountSnapshot,requestedRisk:number,openStopRiskCash:number){
 const p=CELL47_PRESETS[preset];
 if(![s.equity,s.startingBalance,s.dayOpenBalance,requestedRisk,openStopRiskCash].every(Number.isFinite)||
   Math.min(s.equity,s.startingBalance,s.dayOpenBalance,requestedRisk)<=0||openStopRiskCash<0)throw Error('CELL47_HEADROOM_EVIDENCE_REQUIRED');
 const dailyBasis=p.providerRules||p.adapter==='BYBIT_API'||s.fixedDailyLossBasis?s.startingBalance:s.dayOpenBalance;
 const dailyFloor=s.dayOpenBalance+p.dailyLoss*dailyBasis,staticFloor=s.startingBalance*(1+p.staticLoss);
 // Reserve 10% of the remaining loss cushion for rounding and execution variation.
 // This is not a guarantee against gaps or slippage.
 const room=.9*Math.min(s.equity-dailyFloor,s.equity-staticFloor)-openStopRiskCash;
 return Math.max(0,Math.min(requestedRisk,room/s.equity));
}
