import test from 'node:test';
import assert from 'node:assert/strict';
import {authorizationFixture,NOW,OBSERVED} from './authorization.fixtures.ts';
import {aiOpportunityHash,validateAiOpportunityPlan,immutableAiManagement} from '../../supabase/functions/_shared/ai-opportunity-contract.ts';
import {prepareAiExecutionAdmission,validateAiPersonalPosition} from '../../supabase/functions/_shared/ai-execution-admission.ts';
import {authorizeCanonicalAccountSignal} from '../../supabase/functions/_shared/production-account-authorization.ts';
import {BYBIT_SOURCE,BYBIT_IDENTITY,BYBIT_BASIS} from '../../supabase/functions/_shared/bybit-opportunity-market.ts';

async function fixture(){
 const f=await authorizationFixture('BYBIT','crypto'),p=f.plan,x=f.evidence;
 p.origin='STRATEGY_GPT';Object.assign(p.source,{source:BYBIT_SOURCE,provider:'BYBIT',identity:BYBIT_IDENTITY,priceBasis:BYBIT_BASIS,instrumentType:'USDT_PERPETUAL'});
 p.consumerProfile!.profileIds=['SIGNAL_CRYPTO'];p.entry={kind:'CURRENT_QUOTE',maxChaseR:1};
 p.source.closedAt='2026-12-14T12:00:00.000Z';
 p.decision={schema:'bybit-decision/v1',entryKind:'IMMEDIATE',rank:5,rankReason:'A valid subscriber candidate, not an account rank winner.',rewardR:1.5,maxSpreadBps:10,maxFundingBps:1,confirmedClose:p.confirmation.price,rankExpiresAt:'2026-12-14T12:05:00.000Z'};
 p.expiresAt='2026-12-14T12:05:00.000Z';
 p.collaboration={schema:'strategy-gpt-collaboration/v1',candidateKey:'fixture:strategy',candidateHash:'a'.repeat(64),strategyId:'BREAKOUT_RETEST',strategyVersion:'v1',contextRunId:'77777777-7777-4777-8777-777777777777',contextAsOf:p.provenance.generatedAt,contextExpiresAt:'2026-12-14T12:30:00.000Z',contextDecision:'APPROVE',contextReason:'Current context and deterministic structure agree.',candidateCreatedAt:OBSERVED,confirmationBoundary:99,entryLow:99.9,entryHigh:100.3};
 p.provenance.planHash='';p.provenance.planHash=await aiOpportunityHash(p);validateAiOpportunityPlan(p);
 x.account.execution_instance_id='55555555-5555-4555-8555-555555555555';
 x.admin_demo_mirror={schema:'admin-demo-signal-mirror/v1',approvalId:'88888888-8888-4888-8888-888888888888',version:1,enabled:true,accountId:x.account.id,customerId:x.account.customer_id,executionInstanceId:x.account.execution_instance_id,providerAccountIdentity:x.account.provider_account_identity,provider:'BYBIT',environment:'DEMO',accountMode:'PERSONAL',accountPolicyVersion:x.account.policy_version,approvedBy:x.account.customer_id,approvedFrom:'2026-12-14T12:00:01.000Z',validUntil:'2026-12-15T00:00:00.000Z',source:'SUBSCRIBER_SIGNALS',discretionaryLimits:'BYPASS_FOR_DEMO_SAMPLING'};
 x.admin_demo_source_admitted=true;x.admission='STRATEGY_GPT';x.signal.source='strategy_gpt';x.signal.strategy_id='strategy.gpt.BREAKOUT_RETEST';x.strategy_plan.identity.strategy_id=x.signal.strategy_id;
 x.ai_opportunity.plan_hash=p.provenance.planHash;x.ai_opportunity.state.planHash=p.provenance.planHash;
 x.strategy_plan.provenance.ai_origin.planHash=p.provenance.planHash;
 x.signal.expires_at=p.expiresAt;x.strategy_plan.entry_plan.expires_at=p.expiresAt;
 x.account.policy_overrides.ai_execution.quality_profile='A_PLUS_V1';x.account.policy_overrides.ai_execution.source_mappings=[];
 x.ai_evidence.quote.identity='BYBIT:demo:BTCUSDT:USDT_PERPETUAL';x.ai_roster[0].source=BYBIT_SOURCE;
 Object.assign(f.sourceQuote,{provider:'BYBIT',identity:BYBIT_IDENTITY,priceBasis:BYBIT_BASIS,instrumentType:'USDT_PERPETUAL'});
 return f;
}
async function authorize(f:Awaited<ReturnType<typeof fixture>>){let result:any;
 const x=f.evidence,db={rpc:async(name:string,args:any)=>{
  if(name==='load_production_account_authorization_input')return {data:structuredClone(x)};
  if(name==='commit_production_account_authorization'){result=args;return {data:{id:args.p_decision.decisionId,decision:args.p_decision.decision}};}
  throw Error('UNEXPECTED_RPC:'+name);
 }};
 await authorizeCanonicalAccountSignal(db,{customerId:x.account.customer_id,accountId:x.account.id,signalId:x.signal.id,idempotencyKey:'admin-demo-mirror'},NOW,{sourceQuote:f.sourceQuote,clock:()=>Date.parse(NOW)});
 return result;
}
test('subscriber strategy traverses actual admission, sizing and protected-plan projection with true STRATEGY_GPT origin',async()=>{
 const f=await fixture(),before=structuredClone(f.plan),admission=await prepareAiExecutionAdmission({},f.evidence,NOW,{sourceQuote:f.sourceQuote,clock:()=>Date.parse(NOW)});
 assert.deepEqual(admission.reasons,[]);assert.equal(admission.objective?.decision,'TAKE');assert.equal(admission.profileSuitability?.profileId,'SIGNAL_CRYPTO');
 assert.equal(admission.entryQuality,undefined,'the account must not add an independent rank/A+ rejection to the public candidate');
 const r=await authorize(f),d=r.p_decision,p=r.p_execution_plan;
 assert.ok(['ALLOW','REDUCE'].includes(d.decision),JSON.stringify(d));assert.equal(p.status,'PLANNED');
 assert.equal(p.strategy_plan.evidence.strategy_specific.ai_origin.plan.origin,'STRATEGY_GPT');assert.deepEqual(f.plan,before);
 assert.equal(d.aiAdmission.sourceOrigin,'STRATEGY_GPT');assert.equal(d.aiAdmission.demoMirror.approvalId,f.evidence.admin_demo_mirror.approvalId);
 assert.equal(immutableAiManagement(p)?.planHash,f.plan.provenance.planHash);assert.ok(p.orders.some((o:any)=>o.role==='ENTRY'));
 assert.ok(p.orders.some((o:any)=>o.role==='STOP_LOSS'));
 assert.ok(d.executionIntent.positionPlan.expected_risk_amount<=admission.capital!.maximumRiskAmount+1e-8);
 assert.ok(d.executionIntent.positionPlan.required_margin<=f.evidence.context.free_margin);
});
test('mirror cannot leak into another customer, live, Prop, stale instance, preapproval or unadmitted source',async()=>{
 for(const change of [(x:any)=>delete x.admin_demo_mirror,(x:any)=>x.account.environment='live',(x:any)=>x.account.account_mode='PROP_EVALUATION',
  (x:any)=>x.admin_demo_mirror.customerId=crypto.randomUUID(),(x:any)=>x.account.execution_instance_id=crypto.randomUUID(),
  (x:any)=>x.admin_demo_mirror.approvedFrom=NOW,(x:any)=>x.admin_demo_source_admitted=false]){
  const f=await fixture();change(f.evidence);const a=await prepareAiExecutionAdmission({},f.evidence,NOW,{sourceQuote:f.sourceQuote,clock:()=>Date.parse(NOW)});
  assert.ok(a.reasons.length>0);assert.notEqual(a.eligibility?.decision,'ELIGIBLE');
 }
});
test('demo removes sampling cooldown and position/portfolio caps but retains native duplicate, quote, margin and stop checks',async()=>{
 const f=await fixture(),x=f.evidence;
 x.context.daily_drawdown.current_drawdown_pct=8;x.context.daily_drawdown.is_violated=true;
 x.account.policy_overrides.policy_configuration.lossResponse={version:'loss-response/v1',reduceAfterLosses:1,pauseAfterLosses:1,pauseMinutes:1000,reducedRiskMultiplier:.5,drawdownReducePct:1,maxEvidenceAgeMs:30000};
 const result=await authorize(f);assert.ok(['ALLOW','REDUCE'].includes(result.p_decision.decision),JSON.stringify(result.p_decision.reasonCodes));
 for(const change of [(x:any)=>x.context.free_margin=0,(x:any)=>x.ai_evidence.quote.observedAt='2026-12-14T11:00:00Z',
  (x:any)=>x.ai_evidence.quote.ask=96,(x:any)=>x.active_symbol_conflict=true]){
  const bad=await fixture();change(bad.evidence);const r=await authorize(bad);assert.equal(r.p_decision.decision,'BLOCK');assert.equal(r.p_execution_plan,null);
 }
});
test('sampling keeps the approved allocation and hard per-order risk while an exhausted daily budget does not suppress a sample',async()=>{
 const f=await fixture(),pc=f.evidence.ai_evidence.personalCapital,approval=f.evidence.account.policy_overrides.ai_execution.personal_capital;
 approval.approvedPrincipalAmount=1000;pc.snapshot.principalEvidence.principalCapAmount=1000;pc.snapshot.dailyLossUsedAmount=100;
 const a=await prepareAiExecutionAdmission({},f.evidence,NOW,{sourceQuote:f.sourceQuote,clock:()=>Date.parse(NOW)});
 assert.deepEqual(a.reasons,[]);assert.equal(a.capital!.maximumRiskAmount,5,'0.5% of the approved1000 allocation, not the10000 wallet');
 const r=await authorize(f);assert.ok(['ALLOW','REDUCE'].includes(r.p_decision.decision));
 assert.ok(r.p_decision.executionIntent.positionPlan.expected_risk_amount<=5);
 for(const field of ['quantity','leverage','expected_notional','required_margin','cost_reserve_amount']){
  const bad=structuredClone(r.p_decision.executionIntent.positionPlan);bad[field]=NaN;
  assert.throws(()=>validateAiPersonalPosition(a,f.evidence,bad,Date.parse(NOW)),/ADMIN_DEMO_NATIVE_CAPITAL_CHANGED/);
 }
});
test('current demo quote must remain within the original strategy entry range even if source/demo basis is acceptable',async()=>{
 const f=await fixture(),high=f.plan.collaboration!.entryHigh;f.sourceQuote.price=high;
 Object.assign(f.evidence.ai_evidence.quote,{price:high+.01,bid:high+.005,ask:high+.01});
 const a=await prepareAiExecutionAdmission({},f.evidence,NOW,{sourceQuote:f.sourceQuote,clock:()=>Date.parse(NOW)});
 assert.ok(a.reasons.includes('AI_STRATEGY_PROVIDER_ENTRY_OUTSIDE_RANGE'));
});
