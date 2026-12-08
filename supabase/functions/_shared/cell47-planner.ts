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

export function planCell47Entry(preset:Cell47Preset,signal:Cell47Signal,s:Pick<Cell47AccountSnapshot,'openSymbols'|'equity'|'grossNotional'>,reference:number,risk:number){
  if(!cell47SlotAvailable(preset,signal.symbol,s.openSymbols)||!Number.isFinite(reference)||reference<=0)return null;
  const {side}=signal, fill=reference*(1+side*.0005);
  const stop=signal.fillRelative?fill-side*signal.stop:signal.stop;
  const stoppedFill=stop*(1-side*.0005);
  const distance=side*(fill-stoppedFill)+.0006*(fill+stoppedFill);
  if(stop<=0||side*(fill-stop)<=0)return null;
  const quantity=Math.min(s.equity*risk/distance,(10*s.equity-s.grossNotional)/fill);
  if(!(quantity>0))return null;
  const runner=signal.engine==='C2_DONCHIAN';
  return {symbol:signal.symbol,engine:signal.engine,side,reference,fill,stop,quantity,risk,
    takeProfit:fill+side*(runner?1.5:1.35)*Math.abs(fill-stop),runner};
}

export function cell47VenueQuantity(units:number,contractSize:number,step:number,minimum:number,maximum:number,split:boolean){
  if(![units,contractSize,step,minimum,maximum].every(Number.isFinite)||Math.min(units,contractSize,step,minimum)<=0||maximum<minimum)throw Error('CELL47_VENUE_QUANTITY_INPUT_REQUIRED');
  const perStep=step*(split?2:1);
  const quantity=Number((Math.floor(Math.min(units/contractSize,maximum)/perStep+1e-10)*perStep).toPrecision(14));
  if(quantity===0||quantity>maximum||quantity/(split?2:1)+1e-12<minimum)throw Error('CELL47_VENUE_MINIMUM_QUANTITY');
  return quantity;
}
