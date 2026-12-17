import {attachInternalDemoFixture} from './support/internalDemoFixture';
import {deriveAccountObjectiveEvidence} from '../../supabase/functions/_shared/account-objective-evidence';
import {signal as nativeSignalFixture} from './support/accountPolicyFixture';
import {test} from 'node:test';import assert from 'node:assert/strict';
import {assemblePropMt5Context} from '../../supabase/functions/_shared/automatic-mt5-policy-evidence';
import {DEFAULT_MT5_PROP_EVALUATION_POLICY as policy} from '../../supabase/functions/_shared/account-execution-brain/contracts';
import {validateAdminAccountControls} from '../../supabase/functions/_shared/admin-account-controls';
function fixture(){const at='2026-10-18T03:00:00Z';return{now:Date.parse(at),value:{account:{id:'a',customer_id:'c',provider:'MT5_PROP',account_mode:'PROP_EVALUATION',environment:'demo',provider_account_identity:'terminal',policy_profile_id:policy.policy_id,policy_version:policy.policy_version,policy_overrides:{policy_configuration:{preset:'PROP_SAFE',riskPerTradePct:.3,allowedStrategies:['trend_pullback']},approved_prop_rules:{schema_version:'prop-account-rules/v1',drawdown_model:'CONSERVATIVE_OBSERVED_HIGH_WATER',firm_name:'Owner supplied contract',source_reference:'Customer contract ref 1',customer_id:'c',execution_account_id:'a',policy_version:policy.policy_version,approved_by:'admin',approved_at:at,reset_timezone:'Africa/Nairobi',initial_balance:10000,daily_loss_cap_pct:4,total_loss_cap_pct:8,min_trading_days:4,current_trading_days:2,news_trading_allowed:false,weekend_holding_allowed:false,breach_status:'HEALTHY'}}},proof:{owner_id:'c',account_id:'terminal',captured_at:at,terminal_identity:{provider_environment:'demo',hedging:true},terminal_authenticated:true,trade_permission:true,terminal_autotrading:true,read_status:{positions:true,orders:true},balance:10500,equity:10300,free_margin:10300,margin:0,leverage:100,currency:'USD',positions:[],orders:[]},tracking:{execution_account_id:'a',customer_id:'c',continuity_state:'OBSERVED',last_observed_at:at,currency:'USD',reset_timezone:'Africa/Nairobi',daily_starting_balance:10500,daily_peak_equity:10600,initial_balance:10000,total_peak_equity:11000},policy,symbol:'EURUSD',recentCommandErrors:0,specs:[{canonical_symbol:'EURUSD',broker_symbol:'EURUSD.r',synchronized_at:at,tick_at:at,account_currency:'USD',trade_mode:4,point:.00001,digits:5,contract_size:100000,tick_size:.00001,tick_value:1,volume_min:.01,volume_max:100,volume_step:.01,quote_to_account_conversion:1,fill_policies:['IOC'],stops_level_points:10,bid:1.1,ask:1.10002}]}}}
test('Prop context preserves approved scope, clock, stricter caps and conservative initial-balance denominator',()=>{const{value,now}=fixture(),r=assemblePropMt5Context(value,now);assert.equal(r.provider,'MT5_PROP');assert.equal(r.account_context.account_type,'PROP_EVALUATION');assert.equal(r.account_context.daily_drawdown.starting_balance,10500);assert.equal(r.account_context.daily_drawdown.current_drawdown_amount,300);assert.equal(r.account_context.daily_drawdown.max_allowed_pct,4);assert.equal(r.account_context.total_drawdown.max_allowed_pct,8);assert.equal(r.account_context.prop_rules?.weekend_holding_allowed,false);assert.equal(r.account_context.news_state.in_high_impact_news_window,true)});
test('missing approvals, foreign accounts, reset changes and unsupported rules cannot become Prop authority',()=>{for(const mutate of [(x:any)=>delete x.account.policy_overrides.approved_prop_rules,(x:any)=>x.account.policy_overrides.approved_prop_rules.customer_id='other',(x:any)=>x.account.policy_overrides.approved_prop_rules.drawdown_model='invented',(x:any)=>x.tracking.reset_timezone='UTC',(x:any)=>x.tracking.initial_balance=9999,(x:any)=>x.account.policy_overrides.approved_prop_rules.daily_loss_cap_pct=NaN]){const{value,now}=fixture();mutate(value);assert.throws(()=>assemblePropMt5Context(value,now))}});
test('owner asset and leverage controls preserve strategy/risk assignment and reject excessive or ambiguous limits',()=>{const{value}=fixture();const checked=validateAdminAccountControls(value.account,{limits:{allowedSymbols:['EURUSD'],maxLeverage:2,maxConcurrentPositions:1}});assert.deepEqual(checked.configuration.allowedSymbols,['EURUSD']);assert.deepEqual(checked.configuration.allowedStrategies,['trend_pullback']);assert.equal(checked.configuration.riskPerTradePct,.3);for(const limits of [{maxLeverage:1000},{maxConcurrentPositions:1.5},{allowedSymbols:[]},{allowedSymbols:['BTCUSDT']},{allowedSymbols:['EURUSD','EURUSD']},{unknown:true}])assert.throws(()=>validateAdminAccountControls(value.account,{limits}));assert.deepEqual(validateAdminAccountControls(value.account,{limits:{allowedSymbols:null}}).configuration.allowedSymbols,policy.allowed_symbols)});

test('a new losing day resets Prop daily loss from midnight balance without resetting overall drawdown',()=>{const{value,now}=fixture();value.tracking.daily_starting_balance=9600;value.tracking.daily_peak_equity=9600;value.tracking.total_peak_equity=10000;value.proof.balance=9600;value.proof.equity=9600;value.proof.free_margin=9600;const c=assemblePropMt5Context(value,now).account_context;assert.equal(c.daily_drawdown.current_drawdown_amount,0);assert.equal(c.daily_drawdown.current_drawdown_pct,0);assert.equal(c.daily_drawdown.is_violated,false);assert.equal(c.total_drawdown.current_drawdown_amount,400);assert.equal(c.total_drawdown.current_drawdown_pct,4)});
import {ftmoSwingAccountRules} from '../../supabase/functions/_shared/prop-program';
import {Mt5PropBrain} from '../../supabase/functions/_shared/account-execution-brain/mt5-prop-brain';
import {assertCompleteProductionContext} from '../../supabase/functions/_shared/observed-account-policy-evidence';
test('source-bound static program uses original capital and midnight balance without erasing actual peaks or loss caps',()=>{const{value,now}=fixture();Object.assign(value.account.policy_overrides.approved_prop_rules,{...ftmoSwingAccountRules(10000),drawdown_model:'FTMO_2STEP_STATIC_INITIAL'});value.tracking.reset_timezone='Europe/Prague';value.tracking.total_peak_equity=14000;value.proof.balance=10500;value.proof.equity=10300;const c=assemblePropMt5Context(value,now).account_context;assert.equal(c.total_drawdown.high_water_mark,14000);assert.equal(c.total_drawdown.current_drawdown_amount,0);assert.equal(c.daily_drawdown.current_drawdown_amount,200);assert.equal(c.total_drawdown.max_allowed_pct,9);assert.equal(new Mt5PropBrain().checkAccountLock(c,policy),null);assert.doesNotThrow(()=>new Mt5PropBrain().evaluateSignal(nativeSignalFixture,c,policy));assert.doesNotThrow(()=>assertCompleteProductionContext(c,{customerId:'c',accountId:'a',provider:'MT5_PROP',observedAt:c.updated_at},now));
 value.proof.equity=9100;value.proof.free_margin=9100;const breached=assemblePropMt5Context(value,now).account_context;assert.equal(breached.total_drawdown.current_drawdown_pct,9);assert(new Mt5PropBrain().checkAccountLock(breached,policy));
});
test('static basis cannot be selected by an unrelated program, wrong source or wrong reset clock',()=>{for(const change of [{program_id:undefined},{source_reference:'https://untrusted.invalid'},{reset_timezone:'UTC'},{daily_loss_cap_pct:9}]){const{value,now}=fixture();Object.assign(value.account.policy_overrides.approved_prop_rules,{...ftmoSwingAccountRules(10000),drawdown_model:'FTMO_2STEP_STATIC_INITIAL',...change});value.tracking.reset_timezone='Europe/Prague';assert.throws(()=>assemblePropMt5Context(value,now),/STATIC_PROP_PROGRAM_TERMS_REQUIRED/);}});

import {revalidateCurrentPropDispatch} from '../../supabase/functions/_shared/prop-dispatch-loss';
import {DEFAULT_MT5_PROP_FUNDED_POLICY} from '../../supabase/functions/_shared/account-execution-brain/contracts';

test('dispatch re-checks both Prop stages at the exact floating loss limits despite stale flags',()=>{
 for(const assigned of [policy,DEFAULT_MT5_PROP_FUNDED_POLICY]){
  const {value,now}=fixture();
  const funded=assigned===DEFAULT_MT5_PROP_FUNDED_POLICY;
  Object.assign(value.account,{account_mode:funded?'PROP_FUNDED':'PROP_EVALUATION',policy_profile_id:assigned.policy_id,policy_version:assigned.policy_version});
  Object.assign(value.account.policy_overrides.approved_prop_rules,ftmoSwingAccountRules(10000,funded?'FUNDED':'CHALLENGE'),{policy_version:assigned.policy_version});
  Object.assign(value.tracking,{reset_timezone:'Europe/Prague',daily_starting_balance:10000,daily_peak_equity:11000,total_peak_equity:11000});
  value.proof.balance=10000;value.proof.equity=10000;
  const c=assemblePropMt5Context({...value,policy:assigned},now).account_context;
  assert.doesNotThrow(()=>revalidateCurrentPropDispatch(value.account,c,assigned));
  const dailyFloor=10000-100*Math.min(5,assigned.max_daily_drawdown_pct);
  const totalFloor=10000-100*Math.min(10,assigned.max_total_drawdown_pct);
  assert.doesNotThrow(()=>revalidateCurrentPropDispatch(value.account,{...c,equity:dailyFloor+.01},assigned));
  assert.throws(()=>revalidateCurrentPropDispatch(value.account,{...c,equity:dailyFloor},assigned),/CURRENT_PROP_ACCOUNT_LOSS_LOCK/);
  const afterReset={...c,equity:totalFloor,daily_drawdown:{...c.daily_drawdown,starting_balance:totalFloor}};
  assert.throws(()=>revalidateCurrentPropDispatch(value.account,afterReset,assigned),/CURRENT_PROP_ACCOUNT_LOSS_LOCK/);
  const wrongAccount={...value.account,account_mode:funded?'PROP_EVALUATION':'PROP_FUNDED'};
  assert.throws(()=>revalidateCurrentPropDispatch(wrongAccount,c,assigned),/CURRENT_PROP_STAGE_POLICY_REQUIRED/);
 }
});

test('dispatch requires current owner-scoped program rules without substituting another source or stage',()=>{
 const{value,now}=fixture();
 const c=assemblePropMt5Context(value,now).account_context;
 assert.doesNotThrow(()=>revalidateCurrentPropDispatch(value.account,c,policy));
 const changed={...c,prop_rules:{...c.prop_rules!,source_reference:'wrong firm terms'}};
 assert.throws(()=>revalidateCurrentPropDispatch(value.account,changed,policy),/CURRENT_PROP_LOSS_BASIS_REQUIRED/);
 assert.throws(()=>revalidateCurrentPropDispatch({...value.account,account_mode:'PROP_INSTANT'},c,policy),/CURRENT_PROP_STAGE_POLICY_REQUIRED/);
 assert.throws(()=>revalidateCurrentPropDispatch({...value.account,customer_id:'other'},c,policy),/PROP_RULE_APPROVAL_SCOPE_REQUIRED/);
});

test('approved Challenge and Funded Swing dispatch honor current session and firm permissions', () => {
  for (const [stage, assigned] of [
    ['CHALLENGE', policy],
    ['FUNDED', DEFAULT_MT5_PROP_FUNDED_POLICY],
  ] as const) {
    const {value, now} = fixture();
    Object.assign(value.account, {
      account_mode: assigned.account_type,
      policy_profile_id: assigned.policy_id,
      policy_version: assigned.policy_version,
    });
    Object.assign(value.account.policy_overrides.approved_prop_rules, ftmoSwingAccountRules(10000, stage), {
      policy_version: assigned.policy_version,
    });
    value.tracking.reset_timezone = 'Europe/Prague';
    const context = assemblePropMt5Context({...value, policy: assigned}, now).account_context;
    assert.equal(context.news_state.in_high_impact_news_window, true);
    assert.deepEqual(revalidateCurrentPropDispatch(value.account, context, assigned), {
      session_allowed: true,
      news_allowed: true,
      holding_allowed: true,
    });
    assert.equal(revalidateCurrentPropDispatch(value.account, {
      ...context, session_state: {...context.session_state, is_session_open: false},
    }, assigned).session_allowed, false);
  }
});

test('restricted firm dispatch honors the Friday cutoff and rejects permission drift', () => {
  const {value, now} = fixture();
  const context = assemblePropMt5Context(value, now).account_context;
  const restricted = {...policy, weekend_restriction: {...policy.weekend_restriction, close_cutoff_utc: '20:00'}};
  const onFriday = (time: string) => ({
    ...context,
    session_state: {...context.session_state, current_time_utc: `2026-10-16T${time}:00Z`},
  });
  assert.deepEqual(revalidateCurrentPropDispatch(value.account, onFriday('19:59'), restricted), {
    session_allowed: true,
    news_allowed: false,
    holding_allowed: true,
  });
  assert.equal(revalidateCurrentPropDispatch(value.account, onFriday('20:00'), restricted).holding_allowed, false);
  assert.throws(() => revalidateCurrentPropDispatch(value.account, {
    ...context, prop_rules: {...context.prop_rules!, news_trading_allowed: true},
  }, restricted), /CURRENT_PROP_LOSS_BASIS_REQUIRED/);
});

function internalMt5(phase:'PHASE_1'|'PHASE_2'|'FUNDED'|'INSTANT'='PHASE_1'){
 const {value,now}=fixture(),v:any=value,at=v.proof.captured_at,base='2026-10-17T03:00:00Z';
 const attached=attachInternalDemoFixture(v.account,policy,phase,10000,base);v.policy=attached.policy;v.profitCycle=attached.cycle;
 Object.assign(v.tracking,{reset_timezone:'UTC',inception_at:base,daily_starting_balance:10000,daily_peak_equity:10000,total_peak_equity:10000});
 Object.assign(v.proof,{id:'native-demo-snapshot',balance:10000,equity:10000,free_margin:10000,history:[]});v.proof.read_status.history=true;Object.assign(v.proof.terminal_identity,{history_coverage:{from:base,to:at},account_credit_amount:0,credit_observed_at:at});
 return{value:v,now};
}
test('ordinary MT5 demo uses actual internal stage policy, ledger and stricter loss guards without claiming a firm account',()=>{
 for(const phase of ['PHASE_1','PHASE_2','FUNDED','INSTANT'] as const){const {value,now}=internalMt5(phase);const r=assemblePropMt5Context(value,now);assert.ok(r.ai_evidence);const o=r.ai_evidence.objective,result=deriveAccountObjectiveEvidence(o,new Date(now).toISOString());assert.equal(result.state,'VERIFIED',JSON.stringify(result.reasonCodes));assert.equal(o.phase.providerConfirmed,false);assert.equal(o.phase.internalDemoConfirmed,true);assert.equal(o.phase.phase,phase);assert.equal(o.ledger?.netRealizedTradingProfitAmount,0);assert.equal(r.account_context.prop_rules?.source_reference,'internal:hashibot-demo-prop/v1');assert.equal(r.account_context.daily_drawdown.max_allowed_pct,phase==='INSTANT'?1.5:2);}
});
test('MT5 internal rehearsal retains immediate stop-on-loss and dispatch rechecks; live or foreign receipts are rejected',()=>{
 const {value,now}=internalMt5();value.proof.equity=9799;value.proof.free_margin=9799;const r=assemblePropMt5Context(value,now),c=r.account_context;assert.equal(c.daily_drawdown.is_violated,true);assert.ok(new Mt5PropBrain().checkAccountLock(c,value.policy));assert.throws(()=>revalidateCurrentPropDispatch(value.account,c,value.policy),/CURRENT_PROP_ACCOUNT_LOSS_LOCK/);
 for(const mutate of [(v:any)=>{v.account.environment='live';v.proof.terminal_identity.provider_environment='live';},(v:any)=>v.account.policy_overrides.approved_prop_rules.approved_by='foreign',(v:any)=>v.account.policy_overrides.approved_prop_rules.program_id='FTMO_TWO_STEP']){const x=internalMt5();mutate(x.value);assert.throws(()=>assemblePropMt5Context(x.value,x.now),/INTERNAL_DEMO/);}
});
