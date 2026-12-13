import {opportunity,SOURCE_AT,iso} from '../aiPolicy/aiOpportunity.fixtures.ts';
import {aiManagementForOpportunity} from '../../supabase/functions/_shared/ai-opportunity-contract.ts';
import type {AiReservationSnapshotProof,AiReservationTrackedOrder} from '../../supabase/functions/_shared/ai-reservation-observation.ts';

export async function reservationFixture(mt5=false){
  const source=await opportunity(),management=aiManagementForOpportunity(source),now=iso(SOURCE_AT+100000),observed=iso(SOURCE_AT+99000),entryAt=iso(SOURCE_AT+40000),provider=mt5?'MT5_PROP':'BINANCE',environment=mt5?'DEMO':'TESTNET',symbol=mt5?'BTCUSD':'BTCUSDT';
  const plan:any={execution_plan_id:'plan',provider,routing:{account_id:'account',environment,provider_symbol:symbol},ai_management:management,
    capital_allocation_plan:{allocation:{quantity:1}},risk_decision:{decision_id:'decision',account:{customer_id:'customer'}},
    strategy_plan:{decision:{action:'BUY'},provenance:{ai_origin:{opportunityId:source.id,planHash:source.provenance.planHash,sourcePolicyVersion:source.policyVersion}},evidence:{strategy_specific:{ai_origin:{plan:source,management:source.management}}},risk_proposal:{initial_stop:source.stop,tp1:source.tp1,tp2:source.tp2,maximum_holding:{bars:source.maxHoldBars,timeframe:source.timeframe}}},
    orders:mt5?[{role:'ENTRY_TP1',client_order_id:'child1',quantity:.5},{role:'ENTRY_TP2',client_order_id:'child2',quantity:.5}]:[]};
  const proof:AiReservationSnapshotProof={schema:'ai-reservation-native-snapshot/v1',customerId:'customer',executionAccountId:'account',providerAccountIdentity:'native',provider,environment,executionScopeKey:'scope',bridgeId:'bridge',sourceReference:'signed-snapshot',observedAt:now,positionsComplete:true,ordersComplete:true,
    positions:mt5?[{positionId:'12',positionIdentifier:'12',symbol,side:'BUY',quantity:.5,entryPrice:100}]:[{positionId:null,symbol,side:'BUY',quantity:1,entryPrice:100}]};
  const context:any={account_id:'account',user_id:'customer',provider,environment,updated_at:now,open_positions:proof.positions.map(p=>({ticket_or_id:p.positionId??symbol,symbol,side:'BUY',quantity:p.quantity,entry_price:p.entryPrice,open_risk_amount:5})),exposure:{active_position_count:1,total_open_risk_usd:5}};
  const reservation={decision_id:'decision',customer_id:'customer',execution_account_id:'account',execution_plan_id:'plan',signal_id:source.id,ai_source_version:7,state:'SUBMITTED'};
  const tracked:AiReservationTrackedOrder={reservation,executionPlan:plan,...(mt5?{mt5Truth:{customer_id:'customer',execution_account_id:'account',mt5_account_id:'native',bridge_id:'bridge',execution_plan_id:'plan',lifecycle_state:'BREAKEVEN',last_provider_evidence:{execution_plan_id:'plan',ai_management:management,native_observed_at:observed,
    children:[{client_order_id:'child1',position_id:'11',position_identifier:'11',filled_quantity:.5,opened_at:Date.parse(entryAt)/1000},{client_order_id:'child2',position_id:'12',position_identifier:'12',filled_quantity:.5,opened_at:Date.parse(entryAt)/1000}],
    position_observations:[{position_id:'12',position_identifier:'12',symbol,side:'BUY',quantity:.5,entry_price:100}],exit_observations:[{ticket:'tp1-native',position_id:'11',is_exit:true,volume:.5,price:105,time:Date.parse(observed)/1000}]}}}:{cryptoOrder:{customer_id:'customer',account_id:'native',execution_scope_key:'scope',execution_provider:'binance',environment:'testnet',symbol,direction:'buy',remaining_quantity:1,native_protection_verified:true,
    raw_exchange_response:{certified_execution_plan_id:'plan',certified_execution_account_id:'account',ai_management:management,ai_monitor:{schema:'ai-crypto-monitor/v1',opportunity_id:source.id,plan_hash:source.provenance.planHash,state:'PROTECTED',observed_at:observed,entry_fill:{order_id:'native-entry',fill_order_id:'native-entry',quantity:1,price:100,observed_at:entryAt,status:'FILLED'}}}}})};
  return {context,proof,tracked,now};
}
