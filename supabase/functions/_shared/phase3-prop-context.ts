import {isSourceBoundPhase3PropRules} from './prop-program.ts';
import type {AccountExecutionContext,AccountPolicy} from './account-execution-brain/types.ts';

/** The account's tighter operating limits remain separate from the firm's
 * contractual floor. Booked balance, rather than floating equity peaks, drives
 * the named Instant programs' trailing floors. */
export function phase3ContextFloors(c:AccountExecutionContext,policy?:AccountPolicy){
 const r=c.prop_rules;
 if(!isSourceBoundPhase3PropRules(r))return null;
 const n=(key:string)=>{const v=r?.[key];if(typeof v!=='number'||!Number.isFinite(v))throw Error('PHASE3_OBSERVED_FLOOR_REQUIRED');return v};
 if(r?.ledger_complete!==true||r.evidence_observed_at!==c.updated_at||!r.provider_review_state)throw Error('PHASE3_COMPLETE_LEDGER_CONTEXT_REQUIRED');
 const initial=c.total_drawdown.initial_balance,high=n('highest_booked_balance');
 const cycleNumber=n('cycle_number');
 if(![initial,c.balance,c.equity,c.daily_drawdown.starting_balance].every(v=>Number.isFinite(v)&&v>0)||
  !Number.isFinite(Date.parse(c.updated_at))||!Number.isInteger(cycleNumber)||cycleNumber<1||n('provider_risk_headroom')<0||
  high<Math.max(initial,c.balance)||n('initial_balance')!==initial)throw Error('PHASE3_BOOKED_HIGH_RECONCILIATION_REQUIRED');
 const totalPct=n('total_loss_cap_pct');
 let floor=r.drawdown_model?.endsWith('STATIC_INITIAL')?initial*(1-totalPct/100):high-initial*totalPct/100;
 if(r.program_id==='FUNDEDNEXT_STELLAR_INSTANT'){
  floor=Math.min(initial,floor);
  if(cycleNumber>1){
   const start=n('cycle_start_balance'),carried=n('cycle_start_floor'),cycleHigh=n('cycle_highest_booked_balance');
   if(carried<initial*.94||carried>Math.min(initial,start)||cycleHigh<Math.max(start,c.balance)||cycleHigh>high)throw Error('PHASE3_CARRIED_FLOOR_REQUIRED');
   floor=Math.min(initial,Math.max(carried,cycleHigh-(start-carried)));
  }
 }
 const daily=r.daily_loss_cap_pct===null?null:c.daily_drawdown.starting_balance-initial*Number(r.daily_loss_cap_pct)/100;
 if(Math.abs(n('provider_maximum_floor')-floor)>1e-6||(daily===null?r.provider_daily_floor!==null:Math.abs(n('provider_daily_floor')-daily)>1e-6))throw Error('PHASE3_PROVIDER_FLOOR_MISMATCH');
 const internalDaily=Math.min(c.daily_drawdown.max_allowed_pct,policy?.max_daily_drawdown_pct??Infinity);
 const internalTotal=Math.min(c.total_drawdown.max_allowed_pct,policy?.max_total_drawdown_pct??Infinity);
 if(![internalDaily,internalTotal].every(v=>Number.isFinite(v)&&v>0))throw Error('PHASE3_ACCOUNT_LIMIT_REQUIRED');
 const internalTotalBase=r.drawdown_model?.endsWith('STATIC_INITIAL')?initial:r.program_id==='FUNDEDNEXT_STELLAR_INSTANT'?Math.min(initial,high):high;
 return {providerMaximumFloor:floor,providerDailyFloor:daily,
  maximumFloor:Math.max(floor,internalTotalBase-initial*internalTotal/100),
  dailyFloor:Math.max(daily??-Infinity,c.daily_drawdown.starting_balance-initial*internalDaily/100),
  totalLoss:Math.max(0,internalTotalBase-c.equity),dailyLoss:Math.max(0,c.daily_drawdown.starting_balance-c.equity)};
}
