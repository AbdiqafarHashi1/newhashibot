import assert from 'node:assert/strict';
import {test} from 'node:test';
import {HYRO_INSTANT_PRESET,HYRO_INSTANT_PROGRAM,HYRO_INSTANT_VERSION,HYRO_INSTANT_TERMS,isHyroInstantRules,reviewHyroInstant,type HyroInstantEvidence,type HyroInstantClosedPosition} from '../../supabase/functions/_shared/hyro-instant-program.ts';
import {buildCell47AccountSelection} from '../../supabase/functions/_shared/prop-account-profile.ts';
import {demoPropMode,isInstantDemo,allowsDemoPropSignal} from '../../supabase/functions/_shared/cell47-demo-engine-selection.ts';
import {cell47BybitClosedPositionSettlement} from '../../supabase/functions/_shared/cell47-bybit.ts';
const now='2026-12-12T10:00:00Z';
function position(day:number,net=5):HyroInstantClosedPosition{return {position_key:'p'+day,entry_order_id:'e'+day,ids:['c'+day],opened_at:`2026-12-${String(day).padStart(2,'0')}T08:00:00Z`,closed_at:`2026-12-${String(day).padStart(2,'0')}T09:00:00Z`,entry_notional:500,gross_pnl:net,net_pnl:net,open_fee:0,close_fee:0};}
function evidence(patch:Partial<HyroInstantEvidence>={}):HyroInstantEvidence{return {
 binding:{execution_account_id:'a',customer_id:'c',provider_account_identity:'bybit-identity',program_id:HYRO_INSTANT_PROGRAM,program_version:HYRO_INSTANT_VERSION,initial_balance:10000,currency:'USDT',issued_at:'2026-12-01T00:00:00Z',contract_reference:'provider-contract',contract_verified:true,automation_permission_reference:'account-specific-provider-permission',automation_permission_verified:true,verified_at:'2026-12-01T00:00:00Z'},
 execution_account_id:'a',customer_id:'c',provider_account_identity:'bybit-identity',cycle_id:'cycle1',cycle_number:1,cycle_baseline_balance:10000,prior_payout_confirmed:false,withdrawal_reconciled:false,
 snapshot_id:'signed-snapshot',observed_at:now,now,currency:'USDT',balance:10100,equity:10100,provider_day:'2026-12-12',day_start_equity:10000,day_start_equity_verified:true,day_start_equity_reference:'provider-day-reference',
 gross_notional:0,initial_margin:0,open_positions:0,open_orders:0,open_stop_risk_cash:0,history_complete:true,history_from:'2026-12-01T00:00:00Z',closed_positions:[position(2),position(3),position(4)],
 lifetime_position_loss_warning_count:0,lifetime_margin_warning_count:0,lifetime_notional_warning_count:0,margin_breach_latched:false,notional_breach_latched:false,provider_breach:false,objective_locked:false,profit_split:.8,
 reward_usd_per_usdt:1,reward_conversion_verified:true,reward_conversion_observed_at:now,...patch};}

test('actual Hyro Instant is a source-pinned program separate from emulation and from live Bybit Personal',()=>{
 const a={id:'a',customer_id:'c',provider:'bybit',environment:'demo',account_mode:'PERSONAL'};
 const r=buildCell47AccountSelection(a,HYRO_INSTANT_PRESET,'FUNDED',10000,['crypto.custom-instant-retest-v2'],'admin',false,{actorAuthorized:true});
 assert.equal(isHyroInstantRules(r),true);assert.equal(demoPropMode(r),'PROP_INSTANT');assert.equal(r.demo_product,undefined);
 assert.equal(isInstantDemo({...a,policy_overrides:{approved_prop_rules:r}}),false);
 assert.equal(allowsDemoPropSignal({...a,policy_overrides:{approved_prop_rules:r}},{engine:'crypto.custom-instant-retest-v2',custom_version:'crypto.custom-instant-retest-v2',symbol:'BTCUSDT',fillRelative:false}),true);
 assert.equal(isHyroInstantRules({...r,provider_rules:{...HYRO_INSTANT_TERMS,daily_loss_limit:.05}}),false);
 assert.throws(()=>buildCell47AccountSelection({...a,environment:'live'},HYRO_INSTANT_PRESET,'FUNDED',10000),/PROGRAM_SCOPE/);
 assert.throws(()=>buildCell47AccountSelection(a,HYRO_INSTANT_PRESET,'PHASE_1',10000),/STAGE_NOT_SUPPORTED/);
});
test('reward eligibility below the internal3% target does not force a stop',()=>{
 const r=reviewHyroInstant(evidence());assert.equal(r.providerNumericConditionsMet,true);assert.equal(r.providerRewardConfirmed,false);
 assert.equal(r.entryAllowed,true);assert.equal(r.state,'ACTIVE');assert.equal(r.internalTargetReached,false);
});
test('exact3% locks the objective, with three qualifying close-days and separate provider confirmation',()=>{
 const e=evidence({balance:10300,equity:10300});const r=reviewHyroInstant(e);
 assert.equal(r.state,'PAYOUT_WAIT');assert.equal(r.entryAllowed,false);assert.equal(r.providerRewardConfirmed,false);
 assert.equal(reviewHyroInstant({...e,closed_positions:[position(2),position(3)]}).state,'OBJECTIVE_REVIEW');
 const confirmed=reviewHyroInstant({...e,payout_confirmation:{execution_account_id:'a',cycle_id:'cycle1',program_id:HYRO_INSTANT_PROGRAM,program_version:HYRO_INSTANT_VERSION,balance:10300,reference:'actual-review',confirmed_at:now,eligible:true}});
 assert.equal(confirmed.state,'PAYOUT_READY');assert.equal(confirmed.providerRewardConfirmed,true);
 assert.equal(reviewHyroInstant({...e,open_positions:1,gross_notional:1000,initial_margin:200}).state,'CLOSING');
 assert.equal(reviewHyroInstant({...e,provider_breach:true}).providerNumericConditionsMet,false);
});
test('daily equity anchor is required and cannot be substituted by day balance',()=>{
 assert.equal(reviewHyroInstant(evidence({day_start_equity_verified:false})).state,'EVIDENCE_REQUIRED');
 const r=reviewHyroInstant(evidence({day_start_equity:10500,equity:10100}));
 assert.equal(r.dailyFloor,10200);assert.equal(r.state,'PROVIDER_BREACH');
 assert.equal(reviewHyroInstant(evidence({provider_day:'2026-12-11'})).state,'EVIDENCE_REQUIRED');
});
test('position loss warnings and exposure warning episodes survive a paid cycle reset',()=>{
 const one=reviewHyroInstant(evidence({closed_positions:[position(2,-200.01)]}));assert.equal(one.positionLossWarningCount,1);assert.equal(one.state,'ACTIVE');
 const twice=reviewHyroInstant(evidence({closed_positions:[position(2,-200.01),position(3,-201)]}));assert.equal(twice.state,'PROVIDER_BREACH');
 const reset={cycle_id:'cycle2',cycle_number:2,prior_payout_confirmed:true,withdrawal_reconciled:true};
 assert.equal(reviewHyroInstant(evidence({...reset,lifetime_position_loss_warning_count:2})).state,'PROVIDER_BREACH');
 const exposure=reviewHyroInstant(evidence({initial_margin:2500.01,gross_notional:10000,open_positions:1}));assert.equal(exposure.marginWarningCount,1);assert.equal(exposure.shouldFlatten,true);
 assert.equal(reviewHyroInstant(evidence({initial_margin:2500.01,lifetime_margin_warning_count:1,margin_breach_latched:true})).marginWarningCount,1);
 assert.equal(reviewHyroInstant(evidence({...reset,initial_margin:2500.01,lifetime_margin_warning_count:1})).state,'PROVIDER_BREACH');
 assert.equal(reviewHyroInstant(evidence({...reset,gross_notional:20000.01,lifetime_notional_warning_count:1})).state,'PROVIDER_BREACH');
});
test('repeat cycles require a verified reset and first-cycle days never repeat after confirmed payout',()=>{
 assert.equal(reviewHyroInstant(evidence({cycle_number:2})).state,'EVIDENCE_REQUIRED');
 const r=reviewHyroInstant(evidence({cycle_number:2,cycle_id:'cycle2',prior_payout_confirmed:true,withdrawal_reconciled:true,closed_positions:[],balance:10300,equity:10300}));
 assert.equal(r.providerNumericConditionsMet,true);assert.equal(r.state,'PAYOUT_WAIT');
 assert.equal(reviewHyroInstant(evidence({cycle_number:2,cycle_id:'cycle2',prior_payout_confirmed:true,withdrawal_reconciled:true,cycle_baseline_balance:10100})).state,'EVIDENCE_REQUIRED');
});
test('missing history/permission cannot advertise entry or payout; nominal USDT is not assumed USD',()=>{
 assert.equal(reviewHyroInstant(evidence({history_complete:false})).state,'EVIDENCE_REQUIRED');
 const e=evidence();e.binding.automation_permission_verified=false;assert.equal(reviewHyroInstant(e).state,'EVIDENCE_REQUIRED');
 const missing=reviewHyroInstant(evidence({reward_conversion_verified:false}));assert.equal(missing.entryAllowed,true);assert.equal(missing.providerNumericConditionsMet,false);
 const depeg=reviewHyroInstant(evidence({balance:10031.25,equity:10031.25,reward_usd_per_usdt:.99}));assert.equal(depeg.providerNumericConditionsMet,false);
 const duplicated=evidence({closed_positions:[position(2),position(2)]});assert.equal(reviewHyroInstant(duplicated).state,'EVIDENCE_REQUIRED');
});
test('signed Bybit partial rows aggregate one complete position with real gross/fees/value and IDs',()=>{
 const at=Date.parse('2026-12-02T08:00:00Z'),entry={orderId:'entry',side:'Buy',createdTime:String(at),cumExecQty:'10',avgPrice:'100'};
 const item={signal:{symbol:'BTCUSDT'},venue_execution:{tick:.01,step:.01}};
 const row=(id:string,exit:number)=>({symbol:'BTCUSDT',side:'Sell',orderId:id,avgEntryPrice:'100',avgExitPrice:String(exit),updatedTime:String(at+3600000),closedSize:'5',closedPnl:String((exit-100)*5-.6),cumEntryValue:'500',cumExitValue:String(exit*5),openFee:'.3',closeFee:'.3',execType:'Trade'});
 const r=cell47BybitClosedPositionSettlement([row('one',102),row('two',101)],item,entry,at+7200000);
 assert.equal(r.accounting_complete,true);assert.equal(r.entry_notional,1000);assert.equal(r.gross_pnl,15);assert.equal(r.open_fee,.6);assert.equal(r.close_fee,.6);assert.equal(r.net_pnl,13.8);assert.equal(r.closed_quantity,10);assert.equal(r.entry_order_id,'entry');
 assert.deepEqual(r.ids,['one','two']);assert.equal(r.position_key,'BTCUSDT:entry');
 assert.throws(()=>cell47BybitClosedPositionSettlement([row('one',102),row('one',101)],item,entry,at+7200000),/UNCONFIRMED/);
 const old={...row('one',102),closedSize:'10',cumEntryValue:'1000',cumExitValue:'1020',openFee:undefined};
 assert.equal(cell47BybitClosedPositionSettlement([old],item,entry,at+7200000).accounting_complete,false);
});
