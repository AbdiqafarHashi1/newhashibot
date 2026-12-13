import {test} from 'node:test';
import assert from 'node:assert/strict';
import {SOURCE_AT,iso} from '../aiPolicy/aiOpportunity.fixtures.ts';
import {reservationFixture as fixture} from './reservation.fixtures.ts';
import {observedAiReservationIds} from '../../supabase/functions/_shared/ai-reservation-observation.ts';


const ids=(f:Awaited<ReturnType<typeof fixture>>)=>observedAiReservationIds(f.context,f.proof,[f.tracked],f.now);

test('crypto reservation is observed only after exact native fill and complete account exposure readback',async()=>{
  const f=await fixture();assert.deepEqual(ids(f),['decision']);f.tracked.reservation.state='UNCERTAIN';assert.deepEqual(ids(f),['decision']);
  f.tracked.cryptoOrder!.raw_exchange_response.ai_monitor.entry_fill.status='PARTIAL';assert.deepEqual(ids(f),[]);
});
test('wrong account/native scope/source hash and timestamp cannot remove reserved capital',async()=>{
  const mutations=[(f:any)=>f.proof.customerId='other',(f:any)=>f.proof.providerAccountIdentity='other',(f:any)=>f.proof.executionScopeKey='other',(f:any)=>f.proof.environment='LIVE',
    (f:any)=>f.tracked.cryptoOrder.raw_exchange_response.ai_monitor.plan_hash='b'.repeat(64),(f:any)=>f.tracked.reservation.execution_plan_id='other',
    (f:any)=>f.tracked.cryptoOrder.raw_exchange_response.ai_monitor.observed_at=iso(SOURCE_AT+110000),(f:any)=>f.proof.observedAt=iso(SOURCE_AT),
    (f:any)=>f.proof.positionsComplete=false,(f:any)=>f.proof.ordersComplete=false];
  for(const change of mutations){const f=await fixture();change(f);assert.deepEqual(ids(f),[]);}
});
test('missing native fill, context risk not included, mixed native quantity and zero remaining all retain reserve',async()=>{
  const mutations=[(f:any)=>f.tracked.cryptoOrder.raw_exchange_response.ai_monitor.entry_fill.fill_order_id=null,(f:any)=>f.context.exposure.total_open_risk_usd=0,
    (f:any)=>f.context.open_positions[0].quantity=.5,(f:any)=>f.proof.positions[0].quantity=2,(f:any)=>f.tracked.cryptoOrder.remaining_quantity=0];
  for(const change of mutations){const f=await fixture();change(f);assert.deepEqual(ids(f),[]);}
});
test('the same aggregate native position cannot satisfy two reservations',async()=>{
  const f=await fixture(),other=structuredClone(f.tracked);other.reservation.decision_id='second';other.reservation.execution_plan_id='second-plan';other.executionPlan.execution_plan_id='second-plan';other.executionPlan.risk_decision.decision_id='second';other.cryptoOrder!.raw_exchange_response.certified_execution_plan_id='second-plan';
  assert.deepEqual(observedAiReservationIds(f.context,f.proof,[f.tracked,other],f.now),[]);
});
test('MT5 exact child position IDs plus closed TP1 native deals identify remaining runner exposure',async()=>{
  const f=await fixture(true);assert.deepEqual(ids(f),['decision']);f.tracked.mt5Truth!.last_provider_evidence.exit_observations=[];assert.deepEqual(ids(f),[]);
});
test('MT5 mismatched child IDs, quantity or bridge and an uncertain safety close retain reserve',async()=>{
  const mutations=[(f:any)=>f.proof.bridgeId='other',(f:any)=>f.proof.positions[0].positionIdentifier='other',
    (f:any)=>f.tracked.mt5Truth.last_provider_evidence.position_observations[0].quantity=.4,(f:any)=>f.tracked.mt5Truth.last_provider_evidence.children[0].filled_quantity=.3,
    (f:any)=>f.tracked.mt5Truth.last_provider_evidence.management={state:'CLOSE_PENDING',reason:'MAXIMUM_HOLD'}];
  for(const change of mutations){const f=await fixture(true);change(f);assert.deepEqual(ids(f),[]);}
});
