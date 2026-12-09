import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {
  CELL47_PRESETS, cell47Risk, cell47SlotAvailable,
  type Cell47Engine, type Cell47Symbol,
} from '../../supabase/functions/_shared/cell47-profile.ts';
import {cell47VenueQuantity} from '../../supabase/functions/_shared/cell47-planner.ts';

const day = 86_400_000;
const epsilon = 1e-7;
const firm = 'CFT_2STEP' as const;
const profile = CELL47_PRESETS[firm];

export const CELL47_PROTECTED_ROLLING_RELEASE = Object.freeze({
  id: 'CFT_2STEP_V1_PROTECTED_ROLLING',
  evaluationPreset: firm,
  fundedBaseRisk: profile.risk.FUNDED!,
  fundedReducedRisk: profile.throttle.reduced_risk,
  profitWindowDays: 30,
  minimumTradingDays: 15,
  calendarEligibilityDays: 30,
  harvestThreshold: .02,
  retainProfit: .10,
  reserveAboveInternalFloor: .015,
  minimumDebit: .0075,
  narrowHeadroom: .0125,
  headroomRiskFraction: .25,
  c1c6FrictionInR: .12,
  stopSlippageReserve: .0005,
  mode: 'PROVIDER_PREVIEW',
} as const);

interface Position {
  symbol: Cell47Symbol;
  side: 1 | -1;
  quantity: number;
  mark: number;
  stop: number;
}

interface NetOutcome {
  id: string;
  timestamp: number;
  net: number;
}

interface PreviewSnapshot {
  now: number;
  startingBalance: number;
  dayOpenBalance: number;
  balance: number;
  equity: number;
  liquidatableEquity: number;
  grossNotional: number;
  fundedReduced: boolean;
  cooldownUntil: number;
  pendingOrders: number;
  positions: readonly Position[];
  cycle: {
    beganAt: number;
    lastCompletedDebitAt?: number;
    providerEligible: boolean;
    entryDays: readonly number[];
    netOutcomes: readonly NetOutcome[];
  };
}

interface Candidate {
  symbol: Cell47Symbol;
  engine: Cell47Engine;
  side: 1 | -1;
  reference: number;
  stop: number;
  fillRelative: boolean;
  instrument: {
    commission: number;
    slippage: number;
    contractSize: number;
    lotStep: number;
    minimumLots: number;
    maximumLots: number;
  };
}

function validateSnapshot(s: PreviewSnapshot) {
  if (![s.now,s.startingBalance,s.dayOpenBalance,s.balance,s.equity,s.liquidatableEquity,
    s.grossNotional,s.cooldownUntil,s.cycle.beganAt].every(Number.isFinite)
    || Math.min(s.startingBalance,s.dayOpenBalance,s.balance,s.equity,s.liquidatableEquity) <= 0
    || s.grossNotional < 0 || !Number.isInteger(s.pendingOrders) || s.pendingOrders < 0
    || s.cycle.beganAt > s.now || typeof s.cycle.providerEligible !== 'boolean' || typeof s.fundedReduced !== 'boolean'
    || (s.cycle.lastCompletedDebitAt !== undefined && (!Number.isFinite(s.cycle.lastCompletedDebitAt)
      || s.cycle.lastCompletedDebitAt < s.cycle.beganAt || s.cycle.lastCompletedDebitAt > s.now))) {
    throw Error('CFT_PROTECTED_ROLLING_PROVIDER_SNAPSHOT_REQUIRED');
  }
  if (new Set(s.positions.map(p=>p.symbol)).size !== s.positions.length || s.positions.some(p=>
    (p.side!==1&&p.side!==-1) || ![p.quantity,p.mark,p.stop].every(x=>Number.isFinite(x)&&x>0))) {
    throw Error('CFT_PROTECTED_ROLLING_POSITION_EVIDENCE_REQUIRED');
  }
  if (new Set(s.cycle.netOutcomes.map(x=>x.id)).size !== s.cycle.netOutcomes.length
    || s.cycle.netOutcomes.some(x=>!x.id||!Number.isFinite(x.net)||!Number.isFinite(x.timestamp)||x.timestamp>s.now)
    || s.cycle.entryDays.some(x=>!Number.isSafeInteger(x)||x<0||x>Math.floor(s.now/day))) {
    throw Error('CFT_PROTECTED_ROLLING_CONTIGUOUS_LEDGER_REQUIRED');
  }
}

export function previewCftProtectedRolling(s: PreviewSnapshot, candidate?: Candidate) {
  validateSnapshot(s);
  const p=CELL47_PROTECTED_ROLLING_RELEASE;
  const staticFloor=s.startingBalance*(1+profile.staticLoss);
  if (s.equity<=staticFloor) return {action:'FLATTEN',reason:'STATIC_GUARD'} as const;
  if (s.equity<=s.dayOpenBalance*(1+profile.dailyLoss)) return {action:'FLATTEN',reason:'DAILY_LOSS_GUARD'} as const;
  if (s.pendingOrders>0) return {action:'HOLD',reason:'RECONCILIATION_PENDING'} as const;
  const lastDebit=s.cycle.lastCompletedDebitAt;
  const anchor=lastDebit??s.cycle.beganAt;
  const month=(at:number)=>new Date(at).toISOString().slice(0,7);
  if (lastDebit!==undefined&&month(lastDebit)===month(s.now)) return {action:'HOLD',reason:'PAYOUT_MONTH_LOCK'} as const;

  const eligibleDays=new Set(s.cycle.entryDays.filter(d=>d>=Math.floor(anchor/day))).size;
  const eligible=s.cycle.providerEligible
    && (eligibleDays>=p.minimumTradingDays || s.now-anchor>=p.calendarEligibilityDays*day);
  if (eligible) {
    const window=s.now-p.profitWindowDays*day;
    const booked=s.cycle.netOutcomes.filter(o=>o.timestamp>=window
      && (lastDebit===undefined?o.timestamp>=anchor:o.timestamp>anchor)).reduce((total,o)=>total+o.net,0);
    const net=Math.min(booked,booked+s.liquidatableEquity-s.balance);
    const reserve=staticFloor+s.startingBalance*p.reserveAboveInternalFloor;
    const flatBalance=s.positions.length?s.liquidatableEquity:Math.min(s.balance,s.liquidatableEquity);
    const grossDebit=Math.min(net*(1-p.retainProfit),flatBalance-reserve);
    if(net>=s.startingBalance*p.harvestThreshold-epsilon && grossDebit>=s.startingBalance*p.minimumDebit-epsilon){
      const evidence={grossDebit,bookedNet:booked,reserveFloor:reserve,cycleAnchor:anchor};
      return s.positions.length
        ? {action:'FLATTEN_FOR_PAYOUT_REVIEW',...evidence} as const
        : {action:'PAYOUT_REVIEW',...evidence} as const;
    }
  }

  if (!candidate || s.now<s.cooldownUntil) return {action:'HOLD',reason:'AWAITING_ENTRY_OR_COOLDOWN'} as const;
  const c=candidate, v=c.instrument;
  if (![c.reference,c.stop,v.commission,v.slippage,v.contractSize,v.lotStep,v.minimumLots,v.maximumLots].every(Number.isFinite)
    || c.reference<=0||c.stop<=0||v.commission<0||v.commission>=1||v.slippage<0||v.slippage>=1
    || (c.side!==1&&c.side!==-1)) throw Error('CFT_PROTECTED_ROLLING_VENUE_EVIDENCE_REQUIRED');
  if (!cell47SlotAvailable(firm,c.symbol,s.positions.map(x=>x.symbol))) return {action:'HOLD',reason:'SLOT_LIMIT'} as const;

  const fill=c.reference*(1+c.side*v.slippage);
  const stop=c.fillRelative?fill-c.side*c.stop:c.stop;
  const stopDistance=c.side*(fill-stop);
  if(stop<=0||stopDistance<=0) return {action:'HOLD',reason:'INVALID_STOP'} as const;
  if(c.engine!=='C2_DONCHIAN'&&2*(v.commission+v.slippage)*c.reference/stopDistance>p.c1c6FrictionInR)
    return {action:'HOLD',reason:'FRICTION_LIMIT'} as const;
  const stopFill=stop*(1-c.side*v.slippage);
  const riskPerUnit=c.side*(fill-stopFill)+v.commission*(fill+stopFill);
  const headroom=s.equity-staticFloor;
  const current=cell47Risk(firm,'FUNDED',s.equity,s.startingBalance,s.fundedReduced);
  let budget=s.equity*current.risk;
  if(headroom<s.startingBalance*p.narrowHeadroom){
    const committed=s.positions.reduce((total,pos)=>{
      const slippedStop=pos.stop*(1-pos.side*(v.slippage+p.stopSlippageReserve));
      return total+pos.quantity*Math.max(0,pos.side*(pos.mark-slippedStop)+v.commission*slippedStop);
    },0);
    budget=Math.min(budget,Math.max(0,headroom*p.headroomRiskFraction-committed));
  }
  const units=Math.min(budget/riskPerUnit,(10*s.equity-s.grossNotional)/fill);
  if(units<=0)return {action:'HOLD',reason:'AVAILABLE_RISK_OR_MARGIN'} as const;
  const runner=c.engine==='C2_DONCHIAN';
  let lots:number;
  try{
    lots=cell47VenueQuantity(units,v.contractSize,v.lotStep,v.minimumLots,v.maximumLots,runner);
  }catch(error){
    if(error instanceof Error&&error.message==='CELL47_VENUE_MINIMUM_QUANTITY')
      return {action:'HOLD',reason:'VENUE_MINIMUM_QUANTITY'} as const;
    throw error;
  }
  return {action:'ENTRY_PREVIEW',symbol:c.symbol,side:c.side,lots,fill,stop,
    target:fill+c.side*(runner?1.50:1.35)*stopDistance,runner,atRisk:lots*v.contractSize*riskPerUnit,
    fundedReduced:current.reduced} as const;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const request = JSON.parse(readFileSync(process.argv[2] ?? 0,'utf8'));
    console.log(JSON.stringify({release:CELL47_PROTECTED_ROLLING_RELEASE.id,
      mode:CELL47_PROTECTED_ROLLING_RELEASE.mode,decision:previewCftProtectedRolling(request.snapshot,request.candidate)},null,2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode=1;
  }
}
