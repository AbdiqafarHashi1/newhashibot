import {approvedPropAccountProfile} from './prop-account-profile.ts';
import {isSourceBoundPhase3PropRules} from './prop-program.ts';
import {derivePhase3Mt5Evidence} from './phase3-mt5-ledger.ts';
import {observedMt5News} from './mt5-news-context.ts';

export async function persistPhase3PropReview(db:any,account:any,proof:any,cycle:any,derived:ReturnType<typeof derivePhase3Mt5Evidence>){
 if(!cycle)return;
 const r=derived.review;
 const result=await db.rpc('record_phase3_prop_cycle_review',{p_account:account.id,p_cycle:cycle.id,p_snapshot:proof.id,p_review:{
  schema_version:'phase3-prop-cycle-review/v1',program_id:derived.evidence.program,
  provider_reward_conditions_met:r.providerRewardConditionsMet,provider_reward_confirmed:r.providerRewardConfirmed,
  maximum_floor:r.maximumFloor,daily_floor:r.dailyFloor,ledger_complete:true,
  first_trade_at:derived.firstTradeAt,review_state:r.state,review_reasons:r.reviewReasons,
  quick_strike_pct:r.quickStrikePct,consistency_pct:r.consistencyPct,
  trading_days:derived.evidence.tradingDays,gross_positive_profit:derived.evidence.grossPositiveCycleProfit,
  highest_booked_balance:derived.evidence.highestBookedBalance,history_fingerprint:derived.historyFingerprint,
 }});
 if(result.error||!result.data)throw Error('PHASE3_PROVIDER_REVIEW_NOT_PERSISTED');
 return result.data;
}

/** Flat snapshots also refresh reward evidence while new entries are paused.
 * A server-observed target stops trading independently of this review. */
export async function refreshPhase3PropCycleReview(db:any,customerId:string,accountId:string,now=Date.now()){
 const read=await db.from('connected_execution_accounts').select('*').eq('id',accountId).eq('customer_id',customerId).maybeSingle();
 if(read.error||!read.data)throw Error('PHASE3_ACCOUNT_SCOPE_REQUIRED');
 const a=read.data;
 if(a.provider!=='MT5_PROP'||!isSourceBoundPhase3PropRules(a.policy_overrides?.approved_prop_rules))return {state:'NOT_APPLICABLE'};
 const profile=approvedPropAccountProfile(a);
 const tracked=await db.rpc('track_phase3_mt5_risk',{p_customer:customerId,p_account:accountId});
 if(tracked.error||tracked.data?.state!=='READY')throw Error('PHASE3_ACCOUNT_HISTORY_NOT_READY');
 const {proof,tracking,history}=tracked.data;
 if(proof.positions.length||proof.orders.length)return {state:'POSITIONS_STILL_MANAGED'};
 if(!['PROP_FUNDED','PROP_INSTANT'].includes(a.account_mode))return {state:'EVALUATION_LEDGER_RECORDED'};
 const row=await db.from('prop_profit_cycles').select('*').eq('execution_account_id',accountId).eq('customer_id',customerId).order('cycle_number',{ascending:false}).limit(1).maybeSingle();
 if(row.error||!row.data)throw Error('PHASE3_CURRENT_PROFIT_CYCLE_REQUIRED');
 const derived=derivePhase3Mt5Evidence({account:a,profile,proof,tracking,history,cycle:row.data,openRisk:0,newsClear:!observedMt5News(proof,now).in_high_impact_news_window},now);
 return persistPhase3PropReview(db,a,proof,row.data,derived);
}
