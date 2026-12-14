import test from 'node:test';
import assert from 'node:assert/strict';
import {authorizationFixture, NOW, OBSERVED} from './authorization.fixtures.ts';
import {aiRequiredPositionSlots, assessAiExecutionCapacity, resolveAiCapacityPolicy} from '../../supabase/functions/_shared/ai-execution-capacity.ts';
import {prepareAiExecutionAdmission} from '../../supabase/functions/_shared/ai-execution-admission.ts';
import {authorizeCanonicalAccountSignal} from '../../supabase/functions/_shared/production-account-authorization.ts';
import {planAccountObjective} from '../../supabase/functions/_shared/account-objective-planner.ts';
import {portfolioRiskGate} from '../../supabase/functions/_shared/portfolio-exposure.ts';
import {DEFAULT_BINANCE_PERSONAL_POLICY, DEFAULT_MT5_PERSONAL_POLICY, DEFAULT_BYBIT_PROP_EVALUATION_POLICY, DEFAULT_BYBIT_PROP_FUNDED_POLICY, DEFAULT_BYBIT_PROP_INSTANT_POLICY} from '../../supabase/functions/_shared/account-execution-brain/contracts.ts';
import type {BrainProvider} from '../../supabase/functions/_shared/account-execution-brain/types.ts';

function reservation(x: any, changes: Record<string, unknown> = {}) {
  return {decision_id: 'prior-decision', customer_id: x.account.customer_id, execution_account_id: x.account.id,
    state: 'RESERVED', observed_evidence_id: null, canonical_symbol: 'ETHUSDT', provider_symbol: 'ETHUSDT',
    position_slots: 1, management_kind: 'FULL_TARGET', risk_amount: 1, margin_amount: 1, notional_amount: 10, ...changes};
}
function input(x: any) {
  return {accountId: x.account.id, customerId: x.account.customer_id, provider: x.account.provider as BrainProvider,
    providerEvidenceId: x.provider_evidence_id, symbol: x.signal.symbol, providerSymbol: x.capabilities.provider_symbol,
    management: x.ai_opportunity.plan.management, context: x.context,
    policy: resolveAiCapacityPolicy(x.policy, {preset: x.account.policy_preset, ...x.account.policy_overrides.policy_configuration}),
    reservations: x.ai_reservations};
}
function addPosition(x: any, symbol: string, canonicalSymbol = symbol, risk = 1) {
  const c = x.context, position = {ticket_or_id: 'native-' + c.open_positions.length, symbol, canonical_symbol: canonicalSymbol, side: 'BUY', quantity: .1,
    entry_price: 100, current_price: 100, unrealized_pnl: 0, stop_loss: 90, take_profit: 120,
    open_risk_amount: risk, open_risk_pct: risk / c.balance * 100, notional_value: 10, opened_at: OBSERVED};
  c.open_positions.push(position);c.exposure.active_position_count = c.open_positions.length;
  c.exposure.total_open_risk_usd += risk;c.exposure.total_open_risk_pct += position.open_risk_pct;c.exposure.total_notional_usd += 10;
  c.exposure.positions_by_symbol[symbol] = (c.exposure.positions_by_symbol[symbol] ?? 0) + 1;
  x.ai_evidence.objective.risk.openRiskAmount += risk;x.ai_evidence.objective.risk.availablePositionSlots--;
  if (x.ai_evidence.personalCapital) {const s=x.ai_evidence.personalCapital.snapshot;s.activeOrReservedPositionCount++;s.openRiskAmount+=risk;s.grossNotionalAmount+=10;}
}
async function authorization(f: Awaited<ReturnType<typeof authorizationFixture>>) {
  let result: any;
  const db = {rpc: async (name: string, args: any) => {
    if (name === 'load_production_account_authorization_input') return {data: structuredClone(f.evidence)};
    if (name === 'commit_production_account_authorization') {result=args;return {data:{id: args.p_decision.decisionId, decision: args.p_decision.decision}};}
    throw Error('UNEXPECTED_RPC:' + name);
  }};
  await authorizeCanonicalAccountSignal(db,{customerId:f.evidence.account.customer_id,accountId:f.evidence.account.id,signalId:f.plan.id,idempotencyKey:'capacity-fixture'},NOW,{sourceQuote:f.sourceQuote,clock:()=>Date.parse(NOW)});
  assert.ok(result);return result;
}

test('physical slot cost is two for MT5 runner children and one for FULL_TARGET or exchange positions',()=>{
  for(const provider of ['BINANCE','BYBIT','MT5_PERSONAL','MT5_PROP']) {
    assert.equal(aiRequiredPositionSlots(provider,{kind:'FULL_TARGET'}),1);
    assert.equal(aiRequiredPositionSlots(provider,{kind:'TP1_THEN_RUNNER'}),provider.startsWith('MT5')?2:1);
  }
  assert.throws(()=>aiRequiredPositionSlots('MT5_PROP',{kind:'UNVERIFIED'}),/MANAGEMENT_REQUIRED/);
});

test('preset/default limits retain minimum of base and saved selection; Crypto Prop default remains two',()=>{
  for(const [preset,binance,mt5] of [['CONSERVATIVE',2,2],['BALANCED',4,4],['GROWTH',5,4]] as const) {
    assert.equal(resolveAiCapacityPolicy(DEFAULT_BINANCE_PERSONAL_POLICY,{preset}).maximumPositions,binance);
    assert.equal(resolveAiCapacityPolicy(DEFAULT_MT5_PERSONAL_POLICY,{preset}).maximumPositions,mt5);
  }
  for(const p of [DEFAULT_BYBIT_PROP_EVALUATION_POLICY,DEFAULT_BYBIT_PROP_FUNDED_POLICY,DEFAULT_BYBIT_PROP_INSTANT_POLICY])assert.equal(resolveAiCapacityPolicy(p,{preset:'PROP_SAFE'}).maximumPositions,2);
  assert.equal(resolveAiCapacityPolicy(DEFAULT_BYBIT_PROP_EVALUATION_POLICY,{preset:'PROP_SAFE',maxConcurrentPositions:3}).maximumPositions,3);
  assert.throws(()=>resolveAiCapacityPolicy(DEFAULT_BYBIT_PROP_INSTANT_POLICY,{preset:'PROP_SAFE',maxConcurrentPositions:3}),/POLICY_BOUND/);
  for(const bad of [1.5,0,-1,NaN,Infinity,'2',null])assert.throws(()=>resolveAiCapacityPolicy(DEFAULT_BINANCE_PERSONAL_POLICY,{preset:'BALANCED',maxConcurrentPositions:bad}),/POLICY_BOUND|CAPACITY/);
});

test('missing or foreign reservation evidence never becomes zero capacity usage',async()=>{
  const x=(await authorizationFixture('BINANCE','crypto')).evidence;
  for(const value of [null,undefined,{},[reservation(x,{customer_id:'other'})],[reservation(x,{position_slots:2})],[reservation(x,{management_kind:'UNKNOWN'})],[reservation(x),reservation(x)]]) {
    assert.throws(()=>assessAiExecutionCapacity({...input(x),reservations:value}),/EVIDENCE_REQUIRED|MANAGEMENT_REQUIRED/);
  }
});

test('exact current observed receipt avoids double counting; stale receipt and uncertain send hold capacity',async()=>{
  const x=(await authorizationFixture('MT5_PROP','forex','PHASE_1')).evidence;addPosition(x,'GBPUSD.a','GBPUSD');
  const r=reservation(x,{canonical_symbol:'GBPUSD',provider_symbol:'GBPUSD.a',management_kind:'TP1_THEN_RUNNER',position_slots:2,state:'OBSERVED',observed_evidence_id:x.provider_evidence_id});
  const current=assessAiExecutionCapacity({...input(x),reservations:[r]});assert.equal(current.reservedPhysicalPositions,0);assert.equal(current.openPhysicalPositions,1);
  const stale=assessAiExecutionCapacity({...input(x),reservations:[{...r,observed_evidence_id:'old'}]});assert.equal(stale.reservedPhysicalPositions,2);assert.ok(stale.reasonCodes.includes('AI_PHYSICAL_POSITION_CAPACITY_REACHED'));
  assert.ok(assessAiExecutionCapacity({...input(x),reservations:[{...r,state:'UNCERTAIN'}]}).reasonCodes.includes('AI_ACCOUNT_SUBMISSION_RECONCILIATION_REQUIRED'));
});

test('pending risk consumes shared USD/currency capacity and duplicate symbol capacity before provider fill',async()=>{
  const x=(await authorizationFixture('MT5_PROP','forex','PHASE_1')).evidence;
  const pending=reservation(x,{canonical_symbol:'GBPUSD',provider_symbol:'GBPUSD.a',risk_amount:90});
  const c=assessAiExecutionCapacity({...input(x),reservations:[pending]});assert.equal(c.correlatedOpenRiskAmount,90);
  const gate=portfolioRiskGate({symbol:'EURUSD',positions:c.pendingExposure,requestedRiskPct:.7,portfolioLimitPct:1.5,correlatedLimitPct:1.5});
  assert.ok(gate.reasons.includes('CORRELATED_RISK_CAPACITY_EXCEEDED'));
  assert.ok(assessAiExecutionCapacity({...input(x),reservations:[{...pending,canonical_symbol:'EURUSD',provider_symbol:'EURUSD.a'}]}).reasonCodes.includes('AI_SYMBOL_POSITION_CAPACITY_REACHED'));
});

test('MT5 native aliases use observed canonical contracts, including crypto currency exposure',async()=>{
  const x=(await authorizationFixture('MT5_PROP','crypto','PHASE_1')).evidence;addPosition(x,'ETHUSD.pro','ETHUSDT',10);
  assert.equal(assessAiExecutionCapacity(input(x)).correlatedOpenRiskAmount,10);
  x.context.open_positions[0].canonical_symbol='BTCUSDT';
  assert.ok(assessAiExecutionCapacity(input(x)).reasonCodes.includes('AI_SYMBOL_POSITION_CAPACITY_REACHED'));
  delete x.context.open_positions[0].canonical_symbol;
  assert.ok(assessAiExecutionCapacity(input(x)).reasonCodes.includes('CORRELATION_EVIDENCE_UNAVAILABLE'));
});

const cases = [
  ['BINANCE','crypto','PERSONAL'],['BYBIT','crypto','PERSONAL'],['MT5_PERSONAL','forex','PERSONAL'],
  ['BYBIT','crypto','PHASE_1'],['BYBIT','crypto','PHASE_2'],['BYBIT','crypto','FUNDED'],['BYBIT','crypto','INSTANT'],
  ['MT5_PROP','forex','PHASE_1'],['MT5_PROP','forex','PHASE_2'],['MT5_PROP','forex','FUNDED'],['MT5_PROP','forex','INSTANT'],
  ['MT5_PROP','crypto','PHASE_1'],['MT5_PROP','crypto','PHASE_2'],['MT5_PROP','crypto','FUNDED'],
] as const;
for(const [provider,market,phase] of cases)test(`real admission enforces physical two-position limit: ${provider} ${market} ${phase}`,async()=>{
  const f=await authorizationFixture(provider,market,phase),x=f.evidence;
  addPosition(x,market==='crypto'?'ETHUSDT':'GBPUSD');
  if(!provider.startsWith('MT5'))addPosition(x,'SOLUSDT');
  const a=await prepareAiExecutionAdmission({},x,NOW,{sourceQuote:f.sourceQuote,clock:()=>Date.parse(NOW)});
  assert.ok(a.reasons.includes('AI_PHYSICAL_POSITION_CAPACITY_REACHED'),a.reasons.join(','));
  assert.equal(a.capacity?.maximumPositions,2);assert.equal(a.capacity?.existingManagementAffected,false);
  const result=await authorization(f);assert.equal(result.p_decision.decision,'BLOCK');assert.equal(result.p_execution_plan,null);
});

test('real authorization holds a duplicate pending symbol even when total slots remain available',async()=>{
  const f=await authorizationFixture('BYBIT','crypto','PHASE_2');f.evidence.ai_reservations=[reservation(f.evidence,{canonical_symbol:'BTCUSDT',provider_symbol:'BTCUSDT'})];
  const result=await authorization(f);assert.equal(result.p_decision.decision,'BLOCK');assert.equal(result.p_execution_plan,null);
  assert.ok(result.p_decision.aiAdmission.capacity.reasonCodes.includes('AI_SYMBOL_POSITION_CAPACITY_REACHED'));
});

test('an occupied higher-ranked symbol cannot starve an eligible alternative',async()=>{
  const blocked=await authorizationFixture('BYBIT','crypto','PHASE_2');
  const eligible=await authorizationFixture('BYBIT','crypto','PHASE_2',{symbol:'ETHUSDT',planId:'55555555-5555-4555-8555-555555555555'});
  for(const f of [blocked,eligible])f.evidence.ai_reservations=[reservation(f.evidence,{canonical_symbol:'BTCUSDT',provider_symbol:'BTCUSDT'})];
  eligible.evidence.ai_evidence.cost.costPerQuantity=.2;
  const a=await prepareAiExecutionAdmission({},blocked.evidence,NOW,{sourceQuote:blocked.sourceQuote,clock:()=>Date.parse(NOW)});
  const b=await prepareAiExecutionAdmission({},eligible.evidence,NOW,{sourceQuote:eligible.sourceQuote,clock:()=>Date.parse(NOW)});
  assert.ok(a.reasons.includes('AI_SYMBOL_POSITION_CAPACITY_REACHED'),a.reasons.join(','));
  assert.equal(a.capacity?.availablePhysicalPositions,1);
  assert.deepEqual(b.reasons,[]);
  assert.ok(a.objectiveCandidate&&b.objectiveCandidate&&a.scope&&a.policy&&a.objectiveEvidence);
  const batch=await planAccountObjective({scope:a.scope,policy:a.policy,evidence:a.objectiveEvidence,candidates:[a.objectiveCandidate,b.objectiveCandidate],now:NOW});
  assert.equal(batch.selectedOpportunityId,eligible.plan.id);
  const held=batch.decisions.find(d=>d.opportunityId===blocked.plan.id)!;
  assert.ok(held.reasonCodes.includes('AI_SYMBOL_POSITION_CAPACITY_REACHED'));
  assert.equal(held.rank,null);
  assert.equal(held.authorizedRiskAmount,0);
  assert.equal(held.existingManagementAffected,false);
});

test('a reserved MT5 split consumes two slots while protective orders are not new-entry slots',async()=>{
  const f=await authorizationFixture('MT5_PERSONAL','forex');f.evidence.account.policy_overrides.policy_configuration.maxConcurrentPositions=4;
  f.evidence.ai_evidence.objective.risk.availablePositionSlots=4;
  f.evidence.ai_reservations=[reservation(f.evidence,{canonical_symbol:'GBPUSD',provider_symbol:'GBPUSD.a',position_slots:2,management_kind:'TP1_THEN_RUNNER'})];
  const a=await prepareAiExecutionAdmission({},f.evidence,NOW,{sourceQuote:f.sourceQuote,clock:()=>Date.parse(NOW)});
  assert.deepEqual(a.reasons,[]);assert.equal(a.capital?.reservedPositionSlots,2);assert.equal(a.capacity?.availablePhysicalPositions,2);
  f.evidence.ai_evidence.pendingEntryOrders=1;
  const result=await authorization(f);assert.equal(result.p_decision.decision,'BLOCK');assert.ok(result.p_decision.reasonCodes.includes('PENDING_ORDER_RECONCILIATION_REQUIRED'));
});
