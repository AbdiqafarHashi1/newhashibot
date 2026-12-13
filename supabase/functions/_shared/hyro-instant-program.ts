import { validAccountHarvestObjective, type AccountHarvestObjective } from './account-harvest-objective.ts';

/** Actual Hyro Instant contract, separate from legacy sandbox emulation.
 * Sources are current public terms; account permission and payouts are never
 * inferred from these sources or from selecting this profile.
 */
export const HYRO_INSTANT_PRESET='HYRO_BYBIT_INSTANT_20261212' as const;
export const HYRO_INSTANT_PROGRAM='HYRO_INSTANT' as const;
export const HYRO_INSTANT_VERSION='2026-12-12' as const;
export const HYRO_INSTANT_TERMS=Object.freeze({
 contract:HYRO_INSTANT_PRESET,program_id:HYRO_INSTANT_PROGRAM,program_version:HYRO_INSTANT_VERSION,
 provider:'HYROTRADER',platform:'BYBIT',venue_environment:'demo',account_currency:'USDT',reset_timezone:'UTC',daily_basis:'START_OF_DAY_EQUITY_MINUS_INITIAL_ALLOWANCE',
 daily_loss_limit:.03,static_loss_limit:.05,maximum_position_loss_fraction:.02,maximum_position_loss_warnings:1,
 maximum_initial_margin_fraction:.25,maximum_initial_notional_multiple:2,maximum_margin_warnings:1,maximum_notional_warnings:1,
 first_reward_qualifying_days:3,qualifying_entry_notional_fraction:.05,qualifying_gross_move_fraction:.01,
 minimum_reward_after_split:25,reward_profit_cap_fraction:.05,default_profit_split:.8,
 internal_cycle_target_fraction:.03,internal_daily_guard_fraction:.025,internal_static_guard_fraction:.045,internal_risk_fraction:.0035,
 first_reward_days_only:true,warning_counters_survive_payout:true,payout_resets_to_initial:true,
 automation_requires:'EXPLICIT_ACCOUNT_PERMISSION_FOR_THIS_STRATEGY',
 sources:Object.freeze([
  'https://www.hyrotrader.com/faq/getting-started/what-is-hyro-instant/',
  'https://www.hyrotrader.com/faq/rules/how-is-the-5-daily-drawdown-calculated/',
  'https://www.hyrotrader.com/faq/rules/are-there-any-other-rules-for-a-funded-account/',
  'https://www.hyrotrader.com/faq/hyrotrader-account/how-does-the-first-payout-work-on-hyro-instant/',
  'https://www.hyrotrader.com/pages/terms-and-conditions/',
  'https://www.hyrotrader.com/blog/prop-firms-that-allow-bots/',
 ]),
});
const stable=(v:any):string=>JSON.stringify(v&&typeof v==='object'?Array.isArray(v)?v.map(x=>JSON.parse(stable(x))):Object.fromEntries(Object.keys(v).sort().map(k=>[k,JSON.parse(stable(v[k]))])):v??null);
export function isHyroInstantRules(r:any){
 return !!r&&r.schema_version==='crypto-prop-account-rules/v2'&&r.bundle==='CELL47_CRYPTO_PROP'&&r.firm_profile===HYRO_INSTANT_PRESET
  &&r.provider_program_id===HYRO_INSTANT_PROGRAM&&r.provider_program_version===HYRO_INSTANT_VERSION&&r.account_stage==='FUNDED'&&r.program_mode==='PROP_INSTANT'
  &&r.adapter==='BYBIT_API'&&r.reset_timezone==='UTC'&&r.risk_per_trade===.0035&&r.daily_loss_guard===-.025&&r.static_floor_guard===-.045
  &&r.payout_harvest?.mid_month===.03&&r.payout_harvest?.month_end_min===.03&&stable(r.provider_rules)===stable(HYRO_INSTANT_TERMS);
}

/** Only immutable, signed, completely closed position evidence. All partial
 * close rows for one opening position are aggregated before this interface.
 */
export type HyroInstantClosedPosition={
 position_key:string;entry_order_id:string;ids:string[];opened_at:string;closed_at:string;
 entry_notional:number;gross_pnl:number;open_fee:number;close_fee:number;net_pnl:number;
};
export type HyroInstantBinding={
 execution_account_id:string;customer_id:string;provider_account_identity:string;
 program_id:typeof HYRO_INSTANT_PROGRAM;program_version:typeof HYRO_INSTANT_VERSION;
 initial_balance:number;currency:'USDT';issued_at:string;contract_reference:string;contract_verified:boolean;
 automation_permission_reference:string;automation_permission_verified:boolean;
 verified_at:string;revoked_at?:string|null;
};
export type HyroInstantEvidence={
 binding:HyroInstantBinding;execution_account_id:string;customer_id:string;provider_account_identity:string;
 cycle_id:string;cycle_number:number;cycle_baseline_balance:number;prior_payout_confirmed:boolean;withdrawal_reconciled:boolean;
 snapshot_id:string;observed_at:string;now:string;currency:'USDT';balance:number;equity:number;
 provider_day:string;day_start_equity:number;day_start_equity_verified:boolean;day_start_equity_reference:string;
 gross_notional:number;initial_margin:number;open_positions:number;open_orders:number;open_stop_risk_cash:number;
 history_complete:boolean;history_from:string;closed_positions:HyroInstantClosedPosition[];
 lifetime_position_loss_warning_count:number;lifetime_margin_warning_count:number;lifetime_notional_warning_count:number;
 margin_breach_latched:boolean;notional_breach_latched:boolean;provider_breach:boolean;objective_locked:boolean;
 profit_split:number;
 reward_usd_per_usdt?:number;reward_conversion_verified?:boolean;reward_conversion_observed_at?:string;
 payout_confirmation?:{execution_account_id:string;cycle_id:string;program_id:string;program_version:string;balance:number;reference:string;confirmed_at:string;eligible:boolean};
};
export type HyroInstantReview={
 state:'ACTIVE'|'EVIDENCE_REQUIRED'|'RISK_LOCK'|'PROVIDER_BREACH'|'CLOSING'|'OBJECTIVE_REVIEW'|'PAYOUT_WAIT'|'PAYOUT_READY';
 reasons:string[];entryAllowed:boolean;shouldFlatten:boolean;internalTargetReached:boolean;
 providerNumericConditionsMet:boolean;providerRewardConfirmed:boolean;qualifyingTradingDays:number;
 positionLossWarningCount:number;marginWarningCount:number;notionalWarningCount:number;
 marginBreachLatched:boolean;notionalBreachLatched:boolean;
 dailyFloor:number|null;staticFloor:number|null;internalDailyFloor:number|null;internalStaticFloor:number|null;
 maximumRiskFraction:number;remainingNotional:number;remainingMargin:number;rewardProfitCap:number;cycleProfit:number;
};

export type HyroInstantEntryOrderEvidence={nativeOrderCount:number;pendingEntryOrders:number;verifiedProtectionOrders:number};
export function reviewHyroInstant(e:HyroInstantEvidence, ownerObjective?:AccountHarvestObjective,entryOrders?:HyroInstantEntryOrderEvidence):HyroInstantReview{
 const result:HyroInstantReview={state:'EVIDENCE_REQUIRED',reasons:[],entryAllowed:false,shouldFlatten:false,internalTargetReached:false,
  providerNumericConditionsMet:false,providerRewardConfirmed:false,qualifyingTradingDays:0,positionLossWarningCount:0,marginWarningCount:0,notionalWarningCount:0,
  marginBreachLatched:false,notionalBreachLatched:false,dailyFloor:null,staticFloor:null,internalDailyFloor:null,internalStaticFloor:null,
  maximumRiskFraction:0,remainingNotional:0,remainingMargin:0,rewardProfitCap:0,cycleProfit:0};
 const missing=(reason:string)=>{result.reasons.push(reason);return result;};
 if(ownerObjective!==undefined&&!validAccountHarvestObjective(ownerObjective))return missing('HYRO_OWNER_OBJECTIVE_INVALID');
 const b=e?.binding,now=Date.parse(e?.now),observed=Date.parse(e?.observed_at),issued=Date.parse(b?.issued_at),verified=Date.parse(b?.verified_at);
 if(!b||b.execution_account_id!==e.execution_account_id||b.customer_id!==e.customer_id||b.provider_account_identity!==e.provider_account_identity||b.program_id!==HYRO_INSTANT_PROGRAM||b.program_version!==HYRO_INSTANT_VERSION||b.currency!=='USDT'||e.currency!=='USDT'||b.contract_verified!==true||!b.contract_reference?.trim()||b.revoked_at!=null||!Number.isFinite(verified)||verified>now)
  return missing('HYRO_ACCOUNT_CONTRACT_REQUIRED');
 if(b.automation_permission_verified!==true||!b.automation_permission_reference?.trim())return missing('HYRO_ACCOUNT_STRATEGY_PERMISSION_REQUIRED');
 if(!Number.isFinite(now)||!Number.isFinite(observed)||observed>now||now-observed>90_000||!Number.isFinite(issued)||issued>observed||!e.snapshot_id)return missing('HYRO_CURRENT_SIGNED_SNAPSHOT_REQUIRED');
 const positive=[b.initial_balance,e.balance,e.equity,e.day_start_equity,e.cycle_baseline_balance];
 const nonnegative=[e.gross_notional,e.initial_margin,e.open_stop_risk_cash];
 const counts=[e.cycle_number,e.open_positions,e.open_orders,e.lifetime_position_loss_warning_count,e.lifetime_margin_warning_count,e.lifetime_notional_warning_count];
 if(positive.some(x=>typeof x!=='number'||!Number.isFinite(x)||x<=0)||nonnegative.some(x=>typeof x!=='number'||!Number.isFinite(x)||x<0)||counts.some(x=>!Number.isInteger(x)||x<0)||e.cycle_number<1||!e.cycle_id||[e.prior_payout_confirmed,e.withdrawal_reconciled,e.margin_breach_latched,e.notional_breach_latched,e.provider_breach,e.objective_locked].some(x=>typeof x!=='boolean'))
  return missing('HYRO_COMPLETE_ACCOUNT_EVIDENCE_REQUIRED');
 let pendingEntryOrders=e.open_orders;
 if(entryOrders!==undefined){
  if(!ownerObjective||![entryOrders.nativeOrderCount,entryOrders.pendingEntryOrders,entryOrders.verifiedProtectionOrders].every(v=>Number.isInteger(v)&&v>=0)||entryOrders.nativeOrderCount!==e.open_orders||entryOrders.pendingEntryOrders+entryOrders.verifiedProtectionOrders!==e.open_orders)return missing('HYRO_CURRENT_CLASSIFIED_ORDER_INVENTORY_REQUIRED');
  pendingEntryOrders=entryOrders.pendingEntryOrders;
 }
 const initial=b.initial_balance,tolerance=Math.max(1e-8,initial*1e-12);
 if(Math.abs(e.cycle_baseline_balance-initial)>tolerance||(e.cycle_number>1&&(!e.prior_payout_confirmed||!e.withdrawal_reconciled)))return missing('HYRO_VERIFIED_WITHDRAWAL_RESET_REQUIRED');
 if(e.day_start_equity_verified!==true||!e.day_start_equity_reference?.trim()||e.provider_day!==new Date(observed).toISOString().slice(0,10))return missing('HYRO_UTC_DAY_START_EQUITY_REQUIRED');
 if(e.history_complete!==true||!Number.isFinite(Date.parse(e.history_from))||Date.parse(e.history_from)>issued||!Array.isArray(e.closed_positions))return missing('HYRO_COMPLETE_POSITION_HISTORY_REQUIRED');
 const ids=new Set<string>(),positions=new Set<string>(),days=new Set<string>();let losses=0;
 for(const p of e.closed_positions){
  const opened=Date.parse(p.opened_at),closed=Date.parse(p.closed_at);
  if(!p.position_key||!p.entry_order_id||positions.has(p.position_key)||!Array.isArray(p.ids)||!p.ids.length||p.ids.some(id=>typeof id!=='string'||!id||ids.has(id))||new Set(p.ids).size!==p.ids.length
   ||!Number.isFinite(opened)||!Number.isFinite(closed)||opened<issued||closed<opened||closed>observed||![p.entry_notional,p.gross_pnl,p.open_fee,p.close_fee,p.net_pnl].every(x=>typeof x==='number'&&Number.isFinite(x))||p.entry_notional<=0)
   return missing('HYRO_RECONCILED_CLOSED_POSITION_REQUIRED');
  positions.add(p.position_key);p.ids.forEach(id=>ids.add(id));
  if(p.entry_notional+tolerance>=initial*.05&&Math.abs(p.gross_pnl)+tolerance>=p.entry_notional*.01)days.add(p.closed_at.slice(0,10));
  // Include fees; funding credits cannot hide a position loss above the cap.
  if(Math.min(p.net_pnl,p.gross_pnl-p.open_fee-p.close_fee)<-initial*.02-tolerance)losses++;
 }
 result.qualifyingTradingDays=days.size;
 result.positionLossWarningCount=Math.max(e.lifetime_position_loss_warning_count,losses);
 const marginBreach=e.initial_margin>initial*.25+tolerance,notionalBreach=e.gross_notional>initial*2+tolerance;
 result.marginWarningCount=e.lifetime_margin_warning_count+(marginBreach&&!e.margin_breach_latched?1:0);
 result.notionalWarningCount=e.lifetime_notional_warning_count+(notionalBreach&&!e.notional_breach_latched?1:0);
 result.marginBreachLatched=marginBreach;result.notionalBreachLatched=notionalBreach;
 result.dailyFloor=e.day_start_equity-initial*.03;result.staticFloor=initial*.95;
 result.internalDailyFloor=e.day_start_equity-initial*.025;result.internalStaticFloor=initial*.955;
 result.remainingMargin=Math.max(0,initial*.25-e.initial_margin);result.remainingNotional=Math.max(0,initial*2-e.gross_notional);
 result.cycleProfit=e.balance-e.cycle_baseline_balance;result.rewardProfitCap=initial*.05;
 const ownerTarget=ownerObjective?.mode==='PERCENT_TARGET'?e.cycle_baseline_balance*ownerObjective.targetPct/100:null;
 result.internalTargetReached=ownerObjective
  ?ownerTarget!==null&&result.cycleProfit>=ownerTarget
  :e.balance>=e.cycle_baseline_balance+initial*.03-tolerance||e.equity>=e.cycle_baseline_balance+initial*.03-tolerance;
 const exposed=e.open_positions>0||e.open_orders>0;
 const breached=e.provider_breach||e.equity<Math.max(result.dailyFloor,result.staticFloor)-tolerance||result.positionLossWarningCount>1||result.marginWarningCount>1||result.notionalWarningCount>1;
 if(breached){result.state='PROVIDER_BREACH';result.reasons=['HYRO_PROVIDER_LIMIT_BREACHED'];result.shouldFlatten=exposed;return result;}
 if(marginBreach||notionalBreach){result.state='RISK_LOCK';result.reasons=[marginBreach?'HYRO_MARGIN_LIMIT_WARNING':'HYRO_NOTIONAL_LIMIT_WARNING'];result.shouldFlatten=exposed;return result;}
 if(e.equity<=Math.max(result.internalDailyFloor,result.internalStaticFloor)+tolerance){result.state='RISK_LOCK';result.reasons=['HYRO_INTERNAL_DRAWDOWN_GUARD'];result.shouldFlatten=exposed;return result;}
 if(typeof e.profit_split!=='number'||!Number.isFinite(e.profit_split)||e.profit_split<.8||e.profit_split>.9)return missing('HYRO_CONFIRMED_PROFIT_SPLIT_REQUIRED');
 const dayReady=e.cycle_number>1?e.prior_payout_confirmed:days.size>=3;
 const fxAt=Date.parse(e.reward_conversion_observed_at??''),fx=e.reward_usd_per_usdt;
 const conversion=e.reward_conversion_verified===true&&typeof fx==='number'&&Number.isFinite(fx)&&fx>0&&Number.isFinite(fxAt)&&fxAt<=now&&now-fxAt<=90_000;
 result.providerNumericConditionsMet=!exposed&&result.cycleProfit>0&&conversion&&Math.min(result.cycleProfit,result.rewardProfitCap)*e.profit_split*fx!>=25-tolerance&&dayReady;
 if(ownerObjective?.mode==='PROVIDER_MINIMUM')result.internalTargetReached=result.providerNumericConditionsMet;
 const c=e.payout_confirmation,confirmed=Date.parse(c?.confirmed_at??'');
 result.providerRewardConfirmed=result.providerNumericConditionsMet&&!!c&&c.eligible===true&&c.execution_account_id===e.execution_account_id&&c.cycle_id===e.cycle_id&&c.program_id===HYRO_INSTANT_PROGRAM&&c.program_version===HYRO_INSTANT_VERSION&&Math.abs(c.balance-e.balance)<=tolerance&&!!c.reference?.trim()&&Number.isFinite(confirmed)&&confirmed<=now&&confirmed>=issued;
 if(result.internalTargetReached||e.objective_locked){
  if(ownerObjective){
   // An owner harvest goal pauses NEW entries. Do not substitute a discretionary
   // close for an AI plan's immutable stop, targets, break-even or time limit.
   result.state=result.providerRewardConfirmed?'PAYOUT_READY':result.providerNumericConditionsMet?'PAYOUT_WAIT':'OBJECTIVE_REVIEW';
   result.reasons=[result.providerRewardConfirmed?'HYRO_PROVIDER_REWARD_CONFIRMED':result.internalTargetReached?'HYRO_OWNER_HARVEST_OBJECTIVE':'HYRO_EXISTING_OBJECTIVE_LOCK'];
   return result;
  }
  if(exposed){result.state='CLOSING';result.shouldFlatten=true;result.reasons=['HYRO_INTERNAL_3PCT_OBJECTIVE'];return result;}
  if(result.cycleProfit<initial*.03-tolerance){result.state='OBJECTIVE_REVIEW';result.reasons=['HYRO_FLAT_PROFIT_BELOW_INTERNAL_TARGET'];return result;}
  result.state=result.providerRewardConfirmed?'PAYOUT_READY':result.providerNumericConditionsMet?'PAYOUT_WAIT':'OBJECTIVE_REVIEW';
  result.reasons=[result.providerRewardConfirmed?'HYRO_PROVIDER_REWARD_CONFIRMED':result.providerNumericConditionsMet?'HYRO_PROVIDER_REVIEW_REQUIRED':'HYRO_TARGET_REACHED_REWARD_CONDITIONS_PENDING'];
  return result;
 }
 result.maximumRiskFraction=Math.max(0,Math.min(.0035,(.9*Math.min(e.equity-result.internalDailyFloor,e.equity-result.internalStaticFloor)-e.open_stop_risk_cash)/e.equity));
 result.entryAllowed=result.maximumRiskFraction>0&&pendingEntryOrders===0&&result.remainingMargin>0&&result.remainingNotional>0;
 result.state='ACTIVE';result.reasons=[result.entryAllowed?'HYRO_ENTRY_ALLOWED':'HYRO_RECONCILIATION_OR_HEADROOM_REQUIRED'];
 return result;
}
