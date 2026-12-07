import {createHash} from 'node:crypto';
import {roundTrigger, withSixR, type Intent} from './reconciliation.js';
import type {Exposure,MarketRule,Setup} from './market.js';
import {DAY,QUARTER} from './market.js';
import type {PropConfig,PropPhase} from './config.js';

export type OwnedOrder={id:string;symbol:string;side:'long'|'short';risk:number;requested:number;
  filledObservedAt?:number;entryDay?:number;harvest:boolean};
export type AccountState={
  version:1;binding:string;phase:PropPhase;capital:number;offset:number;
  lastObservedAt:number;equity:number;day:number;dayStart:number;month:string;monthStart:number;
  watermark:number;staticLocked:boolean;dailyLocked:boolean;manualLocked:boolean;monthLocked:boolean;
  floorArmed:boolean;awaitingPayoutMark:boolean;resetMonth:string|null;targetLocked:boolean;
  targetLockMonth:string|null;pendingTarget:'equity'|'harvest-complete'|null;harvest:boolean;qualifyingDays:number[];harvestAttemptDays:number[];
  orders:Record<string,OwnedOrder>;lastUpdateId:number;blocked:string|null;
  alerts:{id:string;text:string;delivered?:boolean}[];
};
const month=(time:number)=>new Date(time).toISOString().slice(0,7);
const day=(time:number)=>Math.floor(time/DAY);
const same=(a:number,b:number)=>Math.abs(a-b)<.01;

export function initialState(config:PropConfig, exposure:Exposure, at:number):AccountState {
  if (exposure.positions.length || exposure.orders.length) throw new Error('Initial account must be dedicated and flat');
  if (config.mode==='live' && !same(exposure.equity,config.capital)) {
    throw new Error('First live enrollment requires observed equity equal to INITIAL_BALANCE');
  }
  const offset=config.mode==='demo'?exposure.equity-config.capital:0;
  const equity=exposure.equity-offset;
  return {version:1,binding:config.binding,phase:config.phase,capital:config.capital,offset,
    lastObservedAt:at,equity,day:day(at),dayStart:equity,month:month(at),monthStart:equity,
    watermark:0,staticLocked:false,dailyLocked:false,manualLocked:false,monthLocked:false,floorArmed:false,
    awaitingPayoutMark:false,resetMonth:null,targetLocked:false,targetLockMonth:null,pendingTarget:null,
    harvest:false,qualifyingDays:[],harvestAttemptDays:[],orders:{},lastUpdateId:-1,blocked:null,alerts:[]};
}

export function announce(state:AccountState,text:string,at:number) {
  state.alerts.push({id:`${at}-${state.alerts.length}`,text});
}

export function target(state:AccountState) {
  const reference=state.phase==='FUNDED_MONTHLY'?Math.max(state.capital,state.monthStart):state.capital;
  return reference*(state.phase==='PHASE_1'?1.082:1.052);
}
export function monthlyFloor(state:AccountState) {
  return state.floorArmed?Math.max(state.monthStart,state.capital)*1.01:state.monthStart*.985;
}

export function rollRisk(state:AccountState, rawEquity:number, at:number) {
  if (at<state.lastObservedAt) throw new Error('Authoritative clock moved backwards');
  const equity=rawEquity-state.offset;
  // An interrupted watcher cannot reconstruct midnight equity. Use the larger observed
  // balance for the next loss reference, and never forgive a lock from the prior session.
  const boundary=Math.max(state.equity,equity);
  if (state.day!==day(at)) {
    state.day=day(at);
    state.dayStart=boundary;
    state.dailyLocked=false;
  }
  if (state.month!==month(at)) {
    const scheduled=state.resetMonth===state.month;
    state.month=month(at);
    state.monthStart=scheduled?Math.min(equity,state.capital):boundary;
    state.awaitingPayoutMark=!!scheduled && equity>=target(state);
    state.floorArmed=false;
    state.monthLocked=false;
    if (state.phase==='FUNDED_MONTHLY') state.targetLocked=false;
    state.resetMonth=null;
  }
  state.equity=equity;
  state.lastObservedAt=at;
  if (state.awaitingPayoutMark && equity<target(state)) state.awaitingPayoutMark=false;
  if (equity<=.94*state.capital) state.staticLocked=true;
  if (equity<=.975*state.dayStart) state.dailyLocked=true;
  if (state.phase==='FUNDED_MONTHLY' && !state.targetLocked && !state.awaitingPayoutMark) {
    if (equity<=monthlyFloor(state)) state.monthLocked=true;
    else if (equity>=Math.max(state.monthStart,state.capital)*1.035) state.floorArmed=true;
  }
}

export function canEnter(state:AccountState) {
  return !(state.staticLocked || state.dailyLocked || state.manualLocked || state.monthLocked ||
    state.targetLocked || state.pendingTarget || state.awaitingPayoutMark || state.blocked);
}

export function riskSize(state:AccountState,setup:Setup,rule:MarketRule,exposure:Exposure,at:number):
  {intent:Intent;risk:number} | null {
  if (!canEnter(state) || Object.keys(state.orders).length>=2 || Object.hasOwn(state.orders,setup.symbol) ||
      (state.harvest && (state.harvestAttemptDays.includes(state.day) ||
       state.qualifyingDays.includes(state.day) ||
       state.qualifyingDays.length+Object.keys(state.orders).length>=5))) return null;
  const side=setup.side==='long'?1:-1;
  const entry=rule.mark*(1+side*.001);
  let stop=setup.stop;
  if (setup.riskCap!==null) stop=entry-side*Math.min(side*(entry-stop),setup.riskCap);
  if (!Number.isFinite(stop) || stop<=0) return null;
  stop=roundTrigger(stop,rule.tick,side===-1);
  const distance=side*(entry-stop);
  if (distance<=0 || Math.abs(entry-setup.reference)>.5*distance) return null;
  const openRisk=Object.values(state.orders).reduce((a,o)=>a+o.risk,0);
  const nominal=state.capital*(state.harvest ? .0015 : state.equity>=state.capital*1.015 ? .02 : .0125);
  const floor=Math.max(.94*state.capital,.975*state.dayStart,
    state.phase==='FUNDED_MONTHLY'?monthlyFloor(state):-Infinity);
  const budget=Math.min(nominal,state.equity*.02-openRisk,state.equity-floor-openRisk);
  const usedMargin=exposure.positions.reduce((a,p)=>a+p.qty*p.mark/Math.min(p.leverage,5),0);
  const margin=Math.min(exposure.available,state.equity*.30-usedMargin);
  const perUnit=distance+.0005*(entry+stop)+.001*stop;
  const lots=Math.floor(Math.min(rule.maxQty,budget/perUnit,margin/(entry/5+entry*.0005))/rule.qtyStep+1e-9);
  const quantity=Number((lots*rule.qtyStep).toPrecision(14));
  if (quantity<rule.minQty || quantity*entry<rule.minNotional || quantity<=0) return null;
  const clientOrderId='hb-pr-'+createHash('sha256').update(`${state.binding}:${at}:${setup.symbol}:${setup.strategy}`).digest('hex').slice(0,27);
  let intent:Intent={strategy:setup.strategy,symbol:setup.symbol,side:setup.side,quantity,reference:entry,
    stopLoss:stop,takeProfit:0,tick:rule.tick,clientOrderId,initialStopLoss:stop,maxInitialRisk:budget};
  if (setup.strategy==='G') {
    if (entry+side*6*distance<=0) return null;
    intent=withSixR(intent);
  } else {
    if (entry+side*2.5*distance<=0) return null;
    intent.takeProfit=roundTrigger(entry+side*2.5*distance,rule.tick,side===-1);
  }
  return {intent,risk:quantity*perUnit};
}

export function creditDay(state:AccountState,order:OwnedOrder,at:number) {
  if (order.filledObservedAt===undefined || order.entryDay===undefined) return;
  if (order.harvest && at-order.filledObservedAt<QUARTER) return;
  if (!state.qualifyingDays.includes(order.entryDay)) state.qualifyingDays.push(order.entryDay);
}
