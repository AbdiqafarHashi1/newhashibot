import test from 'node:test';
import assert from 'node:assert/strict';
import {authorizationFixture,NOW} from './authorization.fixtures.ts';
import {authorizeCanonicalAccountSignal} from '../../supabase/functions/_shared/production-account-authorization.ts';
import {prepareAiExecutionAdmission,assertAiExecutionLineage} from '../../supabase/functions/_shared/ai-execution-admission.ts';
import type {BrainProvider} from '../../supabase/functions/_shared/account-execution-brain/types.ts';
async function authorize(f:Awaited<ReturnType<typeof authorizationFixture>>,clock=()=>Date.parse(NOW)){
 let commit:any=null;const x=f.evidence;
 const db={rpc:async(name:string,args:any)=>{
  if(name==='load_production_account_authorization_input')return {data:structuredClone(x)};
  if(name==='commit_production_account_authorization'){commit=args;return {data:{id:args.p_decision.decisionId,decision:args.p_decision.decision}};}
  throw Error('UNEXPECTED_RPC:'+name);
 }};
 await authorizeCanonicalAccountSignal(db,{customerId:x.account.customer_id,accountId:x.account.id,signalId:x.signal.id,idempotencyKey:'fixture:'+x.account.provider},NOW,{sourceQuote:f.sourceQuote,clock});
 assert.ok(commit);return commit;
}
for(const [provider,market,phase] of [
 ['BINANCE','crypto','PERSONAL'],['BYBIT','crypto','PERSONAL'],['MT5_PERSONAL','forex','PERSONAL'],
 ['MT5_PROP','forex','PHASE_1'],['MT5_PROP','forex','PHASE_2'],['MT5_PROP','forex','FUNDED'],['MT5_PROP','forex','INSTANT'],
 ['BYBIT','crypto','PHASE_1'],['BYBIT','crypto','PHASE_2'],['BYBIT','crypto','FUNDED'],['BYBIT','crypto','INSTANT'],['MT5_PROP','crypto','PHASE_1'],['MT5_PROP','crypto','PHASE_2'],['MT5_PROP','crypto','FUNDED'],
] as const){
 test(`actual authorization sizes and routes an immutable AI runner: ${provider} ${market} ${phase}`,async()=>{
  const f=await authorizationFixture(provider as BrainProvider,market,phase),r=await authorize(f),d=r.p_decision,p=r.p_execution_plan;
  assert.ok(['ALLOW','REDUCE'].includes(d.decision),JSON.stringify({decision:d.decision,reasons:d.reasonCodes,ai:d.aiAdmission.objective?.reasonCodes},null,2));
  assert.equal(p.status,'PLANNED');assert.equal(d.aiAdmission.objective.phase,phase);
  assert.equal(p.ai_management.planHash,f.plan.provenance.planHash);assert.equal(p.ai_management.tp1Fraction,.5);
  assert.equal(p.strategy_plan.risk_proposal.initial_stop,f.plan.stop);assert.equal(p.strategy_plan.risk_proposal.tp1,f.plan.tp1);
  assert.ok(d.executionIntent.positionPlan.expected_risk_amount<=d.aiAdmission.objective.authorizedRiskAmount+1e-8);
  assert.ok(p.orders.some((o:any)=>o.role==='ENTRY'||o.role.startsWith('ENTRY_TP')));
  assert.deepEqual(d.configuration.allowedSymbols,[f.plan.symbol]);assert.deepEqual(d.configuration.allowedStrategies,['ai.origin.'+market]);
 });
}
test('authorization rejects changed AI stop, disabled source, stale quote and unsettled submission without emitting an execution plan',async()=>{
 for(const mutate of [(f:any)=>f.evidence.strategy_plan.risk_proposal.initial_stop-=1,(f:any)=>f.evidence.ai_entry_current=false,(f:any)=>f.sourceQuote.observedAt='2026-12-14T11:00:00.000Z',(f:any)=>f.evidence.ai_reservations=[{execution_account_id:f.evidence.account.id,customer_id:f.evidence.account.customer_id,state:'UNCERTAIN',risk_amount:1,margin_amount:1,notional_amount:10}]]){
  const f=await authorizationFixture('BINANCE','crypto');mutate(f);const r=await authorize(f);assert.equal(r.p_decision.decision,'BLOCK');assert.equal(r.p_execution_plan,null);
 }
});
test('a current source revision and actual unexpired owner approval are required even when the loaded current-entry flag is true',async()=>{
 for(const mutate of [
  (f:any)=>f.evidence.ai_program.version++,
  (f:any)=>f.evidence.ai_program.approved_by=null,
  (f:any)=>f.evidence.ai_program.approved_at='2026-12-14T12:00:21.000Z',
  (f:any)=>f.evidence.ai_program.valid_until=NOW,
 ]){
  const f=await authorizationFixture('BINANCE','crypto');mutate(f);
  assert.equal(f.evidence.ai_entry_current,true);
  await assert.rejects(assertAiExecutionLineage(f.evidence,Date.parse(NOW)),/CURRENT_AI_SOURCE_PROGRAM_REQUIRED/);
  const r=await authorize(f);assert.equal(r.p_decision.decision,'BLOCK');assert.equal(r.p_execution_plan,null);
 }
});
test('admission evaluates a quote received after request start at the trusted receipt clock',async()=>{
 const f=await authorizationFixture('BINANCE','crypto'),started=Date.parse(NOW),received=started+2000;
 f.sourceQuote.observedAt=new Date(started+1000).toISOString();f.sourceQuote.expiresAt=new Date(started+31000).toISOString();
 const a=await prepareAiExecutionAdmission({},f.evidence,NOW,{sourceQuote:f.sourceQuote,clock:()=>received});
 assert.deepEqual(a.reasons,[]);assert.equal(a.eligibility?.decision,'ELIGIBLE');assert.equal(a.evaluatedAt,new Date(received).toISOString());
 assert.equal(a.objective?.observedAt,new Date(received).toISOString());
 assert.equal(f.sourceQuote.observedAt,new Date(started+1000).toISOString());
 assert.equal(f.evidence.ai_evidence.quote.observedAt,'2026-12-14T12:00:15.000Z');
 const committed=await authorize(f,()=>received);
 assert.ok(['ALLOW','REDUCE'].includes(committed.p_decision.decision));
 assert.equal(committed.p_decision.evaluatedAt,new Date(received).toISOString());
});
test('slow quote acquisition cannot extend the entry window, provider quote/cost freshness or approval deadline',async()=>{
 for(const scenario of ['entry','provider','cost','approval','clock'] as const){
  const f=await authorizationFixture('BINANCE','crypto'),started=Date.parse(NOW);let received=started+2000;
  if(scenario==='entry'){f.evidence.signal.expires_at=new Date(started+1000).toISOString();}
  if(scenario==='provider'){f.evidence.ai_evidence.quote.observedAt=new Date(started-29000).toISOString();}
  if(scenario==='cost'){f.evidence.ai_evidence.cost.observedAt=new Date(started-29000).toISOString();}
  if(scenario==='approval'){f.evidence.ai_program.valid_until=new Date(started+1000).toISOString();}
  if(scenario==='clock')received=started-1;
  let ticks=0;
  const a=await prepareAiExecutionAdmission({},f.evidence,NOW,{sourceQuote:f.sourceQuote,clock:()=>++ticks===1?started:received});
  assert.equal(a.eligibility,null,scenario);assert.equal(a.objective,null,scenario);
  const expected=scenario==='entry'?'AI_ENTRY_REFERENCE_EXPIRED_OR_CHANGED':scenario==='approval'?'CURRENT_AI_SOURCE_PROGRAM_REQUIRED':scenario==='clock'?'AI_TRUSTED_RECEIPT_CLOCK_REQUIRED':'AI_CURRENT_QUOTES_AND_COSTS_REQUIRED';
  assert.ok(a.reasons.includes(expected),scenario+': '+a.reasons.join(','));
 }
});
