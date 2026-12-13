import {test} from 'node:test';
import assert from 'node:assert/strict';
import {derivePhase3Mt5Evidence,phase3ProviderDay} from '../../supabase/functions/_shared/phase3-mt5-ledger';
import {phase3PropAccountRules} from '../../supabase/functions/_shared/prop-program';
import {assemblePropMt5Context} from '../../supabase/functions/_shared/automatic-mt5-policy-evidence';
import {revalidateCurrentPropDispatch,assertCurrentPhase3PropTerms} from '../../supabase/functions/_shared/prop-dispatch-loss';
import {Mt5PropBrain} from '../../supabase/functions/_shared/account-execution-brain/mt5-prop-brain';
import {DEFAULT_MT5_PROP_INSTANT_POLICY,DEFAULT_MT5_PROP_EVALUATION_POLICY} from '../../supabase/functions/_shared/account-execution-brain/contracts';
import {signal} from './support/accountPolicyFixture';

function fixture(program:any='FTMO_INSTANT',phase:any='INSTANT'){
 const at='2026-12-11T12:00:00.000Z',baseline='2026-11-01T00:00:00.000Z',now=Date.parse(at),policy=phase==='INSTANT'?DEFAULT_MT5_PROP_INSTANT_POLICY:DEFAULT_MT5_PROP_EVALUATION_POLICY;
 const profile:any={...phase3PropAccountRules(program,10000,phase,{automationPermitted:true,eaEntitlementVerified:true,brokerResetTimezone:'Etc/GMT-2'}),customer_id:'customer',execution_account_id:'account',policy_version:policy.policy_version,approved_by:'owner',approved_at:baseline};
 const account:any={id:'account',customer_id:'customer',provider:'MT5_PROP',account_mode:phase==='INSTANT'?'PROP_INSTANT':'PROP_EVALUATION',environment:'demo',provider_account_identity:'terminal',policy_profile_id:policy.policy_id,policy_version:policy.policy_version,policy_overrides:{approved_prop_rules:profile}};
 const proof:any={id:19,owner_id:'customer',account_id:'terminal',captured_at:at,terminal_identity:{hedging:true,provider_environment:'demo',account_login:'123',account_server:'server',economic_calendar:{schema_version:'mt5-economic-calendar/v1',observed_at:at,account_login:'123',server:'server',complete:true,high_impact_in_window:false,buffer_minutes:30,currencies:['USD','EUR','GBP','JPY','AUD','CAD','CHF'],server_utc_offset_minutes:120}},terminal_authenticated:true,trade_permission:true,terminal_autotrading:true,read_status:{history:true,positions:true,orders:true},currency:'USD',balance:10000,equity:10000,free_margin:10000,margin:0,leverage:100,positions:[],orders:[]};
 const tracking:any={execution_account_id:account.id,customer_id:account.customer_id,continuity_state:'OBSERVED',last_observed_at:at,currency:'USD',reset_timezone:profile.reset_timezone,initial_balance:10000,daily_starting_balance:10000,daily_peak_equity:17000,total_peak_equity:17000};
 const history:any={execution_account_id:account.id,customer_id:account.customer_id,currency:'USD',snapshot_id:19,continuity_state:'OBSERVED',baseline_at:baseline,baseline_balance:10000,covered_from:baseline,covered_to:at,deals:[]};
 const cycle:any=phase==='INSTANT'?{id:'cycle',execution_account_id:account.id,customer_id:account.customer_id,program_id:program,program_version:profile.profile_version,baseline_observed_at:baseline,baseline_balance:10000,cycle_number:1,cycle_start_floor:program==='FTMO_INSTANT'?9000:9400}:undefined;
 return {account,profile,proof,tracking,history,cycle,openRisk:0,newsClear:true,now,policy};
}
function trade(f:any,position:string,opened:string,seconds:number,pnl:number){
 const start=Date.parse(opened),end=start+seconds*1000;
 for(const [i,t,p,entry] of [[0,start,0,0],[1,end,pnl,1]])f.history.deals.push({deal:{ticket:`${position}${i}`,position_id:position,time:Math.floor(t/1000),time_msc:t,type:0,entry,volume:.1,profit:p,commission:0,swap:0,fee:0},provider_day:phase3ProviderDay(t,f.profile,f.proof)});
 f.proof.balance+=pnl;f.proof.equity=f.proof.balance;f.proof.free_margin=f.proof.balance;
}
test('booked Instant floor ignores floating equity highs and reconciles every closed movement',()=>{
 const f=fixture();trade(f,'1','2026-12-08T10:00:00Z',120,100);trade(f,'2','2026-12-09T10:00:00Z',120,-50);
 const d=derivePhase3Mt5Evidence(f,f.now);assert.equal(d.evidence.highestBookedBalance,10100);assert.equal(d.review.maximumFloor,9100);assert.equal(d.evidence.netCycleProfit,50);assert.equal(d.review.state,'RESEARCH_ENTRY_CANDIDATE');
 f.proof.balance+=1;assert.throws(()=>derivePhase3Mt5Evidence(f,f.now),/BALANCE_RECONCILIATION/);
});
test('Quick Strike denominator uses profitable completed positions while losses stay in net profit',()=>{
 const f=fixture('FUNDEDNEXT_STELLAR_INSTANT');trade(f,'1','2026-12-08T10:00:00Z',20,20);trade(f,'2','2026-12-09T10:00:00Z',60,180);trade(f,'3','2026-12-10T10:00:00Z',40,-100);
 const d=derivePhase3Mt5Evidence(f,f.now);assert.equal(d.evidence.netCycleProfit,100);assert.equal(d.evidence.grossPositiveCycleProfit,200);assert.equal(d.review.quickStrikePct,10);assert.equal(d.review.state,'RESEARCH_ENTRY_CANDIDATE');
});
test('a profitable partial runner remains reconciled without inventing closed-position profit',()=>{
 const f=fixture('FUNDEDNEXT_STELLAR_INSTANT');trade(f,'1','2026-12-08T10:00:00Z',60,-50);
 const start=Date.parse('2026-12-09T10:00:00Z');
 for(const [ticket,at,entry,volume,profit] of [['20',start,0,.1,0],['21',start+60000,1,.05,100]] as const){
  f.history.deals.push({deal:{ticket,position_id:'2',time:at/1000,time_msc:at,type:0,entry,volume,profit,commission:0,swap:0,fee:0},provider_day:'2026-12-09'});
 }
 f.proof.balance+=100;f.proof.equity=f.proof.balance+10;f.proof.positions=[{identifier:'2',ticket:'2',quantity:.05}];
 const d=derivePhase3Mt5Evidence(f,f.now);
 assert.equal(d.evidence.netCycleProfit,50);assert.equal(d.evidence.grossPositiveCycleProfit,0);assert.equal(d.evidence.quickStrikeProfit,0);
 assert.equal(d.review.state,'RESEARCH_ENTRY_CANDIDATE');assert.equal(d.review.providerRewardConditionsMet,false);assert.equal(d.review.providerRewardConfirmed,false);
});
test('a reviewed withdrawal preserves the smaller carried Instant cushion',()=>{
 const f=fixture('FUNDEDNEXT_STELLAR_INSTANT');trade(f,'1','2026-12-02T10:00:00Z',60,200);
 const at=Date.parse('2026-12-03T10:00:00Z');f.history.deals.push({deal:{ticket:'withdrawal',time:at/1000,time_msc:at,type:2,entry:0,volume:0,profit:-100,commission:0,swap:0,fee:0},provider_day:'2026-12-03'});f.proof.balance-=100;f.proof.equity=f.proof.balance;
 Object.assign(f.cycle,{baseline_observed_at:'2026-12-04T10:00:00Z',baseline_balance:10100,cycle_number:2,cycle_start_floor:9600});
 trade(f,'2','2026-12-05T10:00:00Z',60,20);const d=derivePhase3Mt5Evidence(f,f.now);assert.equal(d.review.maximumFloor,9620);assert.equal(d.evidence.netCycleProfit,20);
});
test('a deal already included at the exact reviewed cycle boundary is never counted twice',()=>{
 const f=fixture('FUNDEDNEXT_STELLAR_INSTANT');trade(f,'1','2026-12-02T10:00:00Z',60,200);
 const at=Date.parse('2026-12-03T10:00:00Z');f.history.deals.push({deal:{ticket:'withdrawal',time:at/1000,time_msc:at,type:2,entry:0,volume:0,profit:-100,commission:0,swap:0,fee:0},provider_day:'2026-12-03'});
 f.proof.balance-=100;f.proof.equity=f.proof.balance;
 Object.assign(f.cycle,{baseline_observed_at:new Date(at).toISOString(),baseline_balance:10100,cycle_number:2,cycle_start_floor:9600});
 trade(f,'2','2026-12-05T10:00:00Z',60,20);
 const d=derivePhase3Mt5Evidence(f,f.now);assert.equal(d.evidence.netCycleProfit,20);assert.equal(d.review.maximumFloor,9620);
});
test('booked high follows millisecond deal chronology inside the same second',()=>{
 const f=fixture();trade(f,'9','2026-12-08T10:00:00.100Z',1.1,1000);trade(f,'1','2026-12-08T10:00:00.200Z',1.5,-1000);
 const d=derivePhase3Mt5Evidence(f,f.now);assert.equal(d.evidence.highestBookedBalance,11000);assert.equal(d.review.maximumFloor,10000);
});
test('reward confirmation needs the same account, cycle, unchanged balance and no later trade',()=>{
 const f=fixture();for(let i=0;i<4;i++)trade(f,String(i+1),`2026-11-0${i+2}T10:00:00Z`,60,75);
 let d=derivePhase3Mt5Evidence(f,f.now);assert.equal(d.review.objectiveReached,true);assert.equal(d.review.providerRewardConditionsMet,true);assert.equal(d.review.providerRewardConfirmed,false);
 f.cycle.provider_reward_confirmation={eligible:true,execution_account_id:'account',cycle_id:'cycle',program_id:'FTMO_INSTANT',balance:10300,captured_at:'2026-12-10T12:00:00Z'};
 d=derivePhase3Mt5Evidence(f,f.now);assert.equal(d.review.providerRewardConfirmed,true);
 f.cycle.provider_reward_confirmation.cycle_id='other';assert.equal(derivePhase3Mt5Evidence(f,f.now).review.providerRewardConfirmed,false);
 f.cycle.provider_reward_confirmation.cycle_id='cycle';f.cycle.provider_reward_confirmation.captured_at='2026-12-12T12:00:00Z';
 assert.equal(derivePhase3Mt5Evidence(f,f.now).review.providerRewardConfirmed,false);
});
test('ledger review binds the actual approval, owner, environment and current tracker',()=>{
 for(const change of [(f:any)=>f.profile={...f.profile,approved_by:'other'},(f:any)=>f.proof.owner_id='other',
  (f:any)=>f.proof.terminal_identity.provider_environment='live',(f:any)=>f.proof.positions=null,
  (f:any)=>f.tracking.customer_id='other',(f:any)=>f.tracking.last_observed_at='2026-12-10T00:00:00Z']){
  const f=fixture();change(f);assert.throws(()=>derivePhase3Mt5Evidence(f,f.now),/APPROVED_PROGRAM|BOUND_ACCOUNT_OBSERVATION/);
 }
});
test('admission rejects stale terms and a revoked current automation permission',()=>{
 const f=fixture(),context:any={account_id:f.account.id,user_id:f.account.customer_id,provider:f.account.provider,account_type:f.account.account_mode,environment:'DEMO',prop_rules:{...f.profile}};
 assert.doesNotThrow(()=>assertCurrentPhase3PropTerms(f.account,context));
 f.account.policy_overrides.approved_prop_rules={...f.profile,approved_at:'2026-12-10T00:00:00Z'};
 assert.throws(()=>assertCurrentPhase3PropTerms(f.account,context),/LOSS_BASIS/);
 f.account.policy_overrides.approved_prop_rules={...f.profile,automation_permitted:false};
 context.prop_rules={...f.account.policy_overrides.approved_prop_rules};
 assert.throws(()=>assertCurrentPhase3PropTerms(f.account,context),/AUTOMATION_PERMISSION/);
});
test('incomplete, foreign, duplicated or unsupported cashflow history cannot authorize accounting',()=>{
 for(const change of [(f:any)=>f.history.customer_id='other',(f:any)=>f.history.covered_to='2026-12-10T00:00:00Z',(f:any)=>f.history.deals.push(f.history.deals[0]),(f:any)=>f.history.deals[0].deal.type=2]){
  const f=fixture();trade(f,'1','2026-12-08T10:00:00Z',60,100);change(f);assert.throws(()=>derivePhase3Mt5Evidence(f,f.now));
 }
});
test('FundedNext reset day uses a fresh account-bound server offset',()=>{
 const f=fixture('FUNDEDNEXT_STELLAR_INSTANT');f.profile.reset_timezone='BROKER_SERVER';
 assert.equal(phase3ProviderDay(Date.parse('2026-12-10T22:15:00Z'),f.profile,f.proof),'2026-12-11');
 f.proof.terminal_identity.economic_calendar.server='other';assert.throws(()=>phase3ProviderDay(f.now,f.profile,f.proof),/BOUND_SERVER_CLOCK/);
});
test('historical broker day never falls back to the current seasonal offset',()=>{
 const f=fixture('FUNDEDNEXT_STELLAR_INSTANT');f.profile.reset_timezone='BROKER_SERVER';f.tracking.reset_timezone='BROKER_SERVER';
 trade(f,'1','2026-12-08T10:00:00Z',60,100);delete f.history.deals[0].provider_day;
 assert.throws(()=>derivePhase3Mt5Evidence(f,f.now),/HISTORICAL_SERVER_DAY/);
});
test('named evaluation and Instant programs pass complete context and recheck their exact floors at dispatch',()=>{
 for(const [program,phase] of [['FTMO_TWO_STEP','CHALLENGE'],['FUNDEDNEXT_STELLAR_TWO_STEP','CHALLENGE'],['FTMO_INSTANT','INSTANT'],['FUNDEDNEXT_STELLAR_INSTANT','INSTANT']]){
  const f=fixture(program,phase),at=f.proof.captured_at;
  const c=assemblePropMt5Context({account:f.account,proof:f.proof,tracking:f.tracking,policy:f.policy,phase3History:f.history,profitCycle:f.cycle,recentCommandErrors:0,symbol:'EURUSD',specs:[{canonical_symbol:'EURUSD',broker_symbol:'EURUSD.r',synchronized_at:at,tick_at:at,account_currency:'USD',trade_mode:4,point:.00001,digits:5,contract_size:100000,tick_size:.00001,tick_value:1,volume_min:.01,volume_max:100,volume_step:.01,quote_to_account_conversion:1,fill_policies:['IOC'],stops_level_points:10,bid:1.1,ask:1.10002}]},f.now).account_context;
  assert.equal(c.total_drawdown.current_drawdown_amount,0);assert.equal(c.prop_rules?.ledger_complete,true);assert.doesNotThrow(()=>revalidateCurrentPropDispatch(f.account,c,f.policy));assert.equal(new Mt5PropBrain().checkAccountLock(c,f.policy),null);
  const decision=new Mt5PropBrain().evaluateSignal({...signal,symbol:'EURUSD'},c,f.policy);assert.notEqual(decision.decision,'LOCK_ACCOUNT');
  assert.throws(()=>revalidateCurrentPropDispatch(f.account,{...c,equity:9000},f.policy),/LOSS_LOCK/);
  assert.throws(()=>revalidateCurrentPropDispatch(f.account,{...c,prop_rules:{...c.prop_rules!,provider_risk_headroom:undefined}},f.policy),/OBSERVED_FLOOR/);
  assert.throws(()=>revalidateCurrentPropDispatch(f.account,{...c,daily_drawdown:{...c.daily_drawdown,starting_balance:NaN}},f.policy),/BOOKED_HIGH_RECONCILIATION/);
 }
});
test('target reached with days pending keeps normal Brain gates available; completed phase requires provider review',()=>{
 const f=fixture('FTMO_TWO_STEP','CHALLENGE'),at=f.proof.captured_at;
 f.tracking.inception_at=f.history.baseline_at;
 f.account.policy_overrides.ai_execution={schema:'ai-execution-account/v1',source:'AI_ONLY',version:1,enabled:true,market:'forex',objective:'PROP_TWO_STEP',harvest_mode:'PERCENT_TARGET',harvest_target_pct:5,day_completion_enabled:true,asset_selection:{mode:'INHERIT_SHARED'},source_mappings:[],personal_capital:null};
 trade(f,'day1','2026-12-08T10:00:00Z',60,1100);
 const build=()=>assemblePropMt5Context({account:f.account,proof:f.proof,tracking:f.tracking,policy:f.policy,phase3History:f.history,recentCommandErrors:0,symbol:'EURUSD',specs:[{canonical_symbol:'EURUSD',broker_symbol:'EURUSD.r',synchronized_at:at,tick_at:at,account_currency:'USD',trade_mode:4,point:.00001,digits:5,contract_size:100000,tick_size:.00001,tick_value:1,volume_min:.01,volume_max:100,volume_step:.01,quote_to_account_conversion:1,fill_policies:['IOC'],stops_level_points:10,bid:1.1,ask:1.10002}]},f.now).account_context;
 const pending=build();assert.equal(pending.prop_rules?.current_trading_days,1);assert.equal(pending.prop_rules?.provider_review_state,'RESEARCH_ENTRY_CANDIDATE');assert.doesNotThrow(()=>revalidateCurrentPropDispatch(f.account,pending,f.policy));
 const decision=new Mt5PropBrain().evaluateSignal({...signal,symbol:'EURUSD',created_at:at},pending,f.policy);assert.ok(['EXECUTE','REDUCE_RISK'].includes(decision.decision),decision.reason);
 for(const [id,day] of [['day2','2026-12-09'],['day3','2026-12-10'],['day4','2026-12-11']])trade(f,id,`${day}T10:00:00Z`,60,0);
 const completed=build();assert.equal(completed.prop_rules?.provider_review_state,'PHASE_REVIEW');assert.equal(completed.prop_rules?.current_trading_days,4);
 assert.throws(()=>revalidateCurrentPropDispatch(f.account,completed,f.policy),/CURRENT_PHASE3_PROVIDER_REVIEW_REQUIRED/);
 assert.equal(new Mt5PropBrain().evaluateSignal({...signal,symbol:'EURUSD',created_at:at},completed,f.policy).decision_code,'SKIPPED_PROP_PROVIDER_REVIEW');
});
