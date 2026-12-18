import test from 'node:test';
import assert from 'node:assert/strict';
import {assessAiAPlusEntry,type AiEntryQualityInput} from '../../supabase/functions/_shared/ai-entry-quality.ts';
import {parseAiExecutionAccountPolicy,assertAiPolicyAccountScope} from '../../supabase/functions/_shared/ai-execution-account-policy.ts';
import {prepareAiExecutionAdmission,aiAdmissionReceipt} from '../../supabase/functions/_shared/ai-execution-admission.ts';
import {aiOpportunityHash,validateAiOpportunityPlan,type AiOpportunityPlan} from '../../supabase/functions/_shared/ai-opportunity-contract.ts';
import {BYBIT_SOURCE,BYBIT_IDENTITY,BYBIT_BASIS} from '../../supabase/functions/_shared/bybit-opportunity-market.ts';
import {authorizationFixture,NOW} from './authorization.fixtures.ts';
import {buildAiPersonalDemoCapitalLimits} from '../../supabase/functions/_shared/ai-personal-demo-risk.ts';

function qualityInput():AiEntryQualityInput {
 return {plan:{source:{source:'BYBIT_LINEAR_KLINES',provider:'BYBIT',instrumentType:'USDT_PERPETUAL'},
  decision:{schema:'bybit-decision/v1',rank:1,rewardR:999,maxSpreadBps:8},side:'buy',confirmation:{price:100},stop:95,
  management:{kind:'TP1_THEN_RUNNER',tp1Fraction:.5,breakEvenAfterTp1:true}} as AiOpportunityPlan,
  entryPrice:100,stopPrice:95,tp1Price:110,tp2Price:115,bid:100,ask:100.04,sourceToExecutionRate:1,riskPerPriceUnit:1,costPerQuantity:.1};
}
test('A+ computes actual weighted gross and after-cost reward without trusting the GPT reward claim',()=>{
 const input=qualityInput(),before=structuredClone(input),r=assessAiAPlusEntry(input);
 assert.equal(r.eligible,true);assert.equal(r.metrics.grossRewardR,2.5);
 assert.equal(r.metrics.netRewardR,12.4/5.1);assert.equal(r.metrics.chaseR,0);
 assert.deepEqual(input,before,'The filter must not change targets, stops, rank or fees');
 input.costPerQuantity=2.1;
 const costly=assessAiAPlusEntry(input);assert.equal(costly.eligible,false);
 assert.deepEqual(costly.reasonCodes,['AI_A_PLUS_NET_REWARD_REQUIRED']);
 assert.equal(costly.metrics.netRewardR,10.4/7.1);
});
test('A+ enforces rank, actual geometry, confirmation chase and both spread ceilings',()=>{
 const cases:[(x:AiEntryQualityInput)=>void,string][]=[
  [x=>{x.plan.decision!.rank=3},'AI_A_PLUS_RANK_REQUIRED'],
  [x=>{x.tp1Price=105;x.tp2Price=110},'AI_A_PLUS_GROSS_REWARD_REQUIRED'],
  [x=>{x.entryPrice=100.51},'AI_A_PLUS_ENTRY_CHASE_LIMIT'],
  [x=>{x.ask=100.051},'AI_A_PLUS_SPREAD_LIMIT'],
  [x=>{x.plan.decision!.maxSpreadBps=3},'AI_A_PLUS_SPREAD_LIMIT'],
  [x=>{x.costPerQuantity=Number.NaN},'AI_A_PLUS_CURRENT_GEOMETRY_AND_COSTS_REQUIRED'],
  [x=>{x.riskPerPriceUnit=0},'AI_A_PLUS_CURRENT_GEOMETRY_AND_COSTS_REQUIRED'],
  [x=>{x.plan.source.source='BINANCE_USDM_KLINES'},'AI_A_PLUS_ORIGINAL_BYBIT_REQUIRED'],
 ];
 for(const [change,reason] of cases){const input=qualityInput();change(input);const r=assessAiAPlusEntry(input);assert.equal(r.eligible,false);assert.ok(r.reasonCodes.includes(reason),JSON.stringify(r));}
 const boundary=qualityInput();boundary.plan.decision!.rank=2;boundary.ask=100.05;
 boundary.tp1Price=110;boundary.tp2Price=110;boundary.plan.management={kind:'FULL_TARGET',tp1Fraction:1,breakEvenAfterTp1:false};boundary.costPerQuantity=1;
 const accepted=assessAiAPlusEntry(boundary);assert.equal(accepted.eligible,true,JSON.stringify(accepted));
 assert.equal(accepted.metrics.grossRewardR,2);assert.equal(accepted.metrics.netRewardR,1.5);
});
test('A+ treats buy/sell and native contract cash valuation symmetrically',()=>{
 const buy=qualityInput(),sell=qualityInput();sell.plan.side='sell';sell.plan.stop=105;
 Object.assign(sell,{stopPrice:105,tp1Price:90,tp2Price:85});
 const a=assessAiAPlusEntry(buy),b=assessAiAPlusEntry(sell);assert.deepEqual(a,b);
 buy.riskPerPriceUnit=10;buy.costPerQuantity=1;const scaled=assessAiAPlusEntry(buy);
 assert.equal(scaled.eligible,a.eligible);assert.equal(scaled.metrics.grossRewardR,a.metrics.grossRewardR);
 assert.ok(Math.abs(scaled.metrics.netRewardR!-a.metrics.netRewardR!)<1e-12);
 const chased=qualityInput();chased.entryPrice=100.5;assert.equal(assessAiAPlusEntry(chased).metrics.chaseR,.1);
 assert.equal(assessAiAPlusEntry(chased).eligible,true);
});
test('profiles are explicit and A+ / aggressive risk cannot be selected outside Personal Bybit Demo',async()=>{
 const f=await authorizationFixture('BYBIT','crypto'),a=f.evidence.account,raw=a.policy_overrides.ai_execution;
 const legacy=parseAiExecutionAccountPolicy(raw);assert.equal(legacy.quality_profile,undefined);assert.equal(legacy.risk_profile,undefined);
 const selected=parseAiExecutionAccountPolicy({...raw,quality_profile:'A_PLUS_V1'});assert.doesNotThrow(()=>assertAiPolicyAccountScope(selected,a));
 for(const patch of [{environment:'live'},{environment:'testnet'},{provider:'BINANCE'},{account_mode:'PROP_EVALUATION'}])assert.throws(()=>assertAiPolicyAccountScope(selected,{...a,...patch}));
 for(const field of ['quality_profile','risk_profile'])assert.throws(()=>parseAiExecutionAccountPolicy({...raw,[field]:'UNKNOWN'}),/PROFILE_INVALID/);
 const aggressive=parseAiExecutionAccountPolicy({...raw,risk_profile:'DEMO_AGGRESSIVE_COMPOUND_V1',
  personal_capital:{...raw.personal_capital,...buildAiPersonalDemoCapitalLimits(10000,20000)}});
 assert.doesNotThrow(()=>assertAiPolicyAccountScope(aggressive,a));
 assert.throws(()=>assertAiPolicyAccountScope(aggressive,{...a,environment:'live'}),/RISK_PROFILE_SCOPE_REQUIRED/);
 assert.throws(()=>assertAiPolicyAccountScope({...aggressive,personal_capital:null},a),/RISK_PROFILE_SCOPE_REQUIRED/);
});

async function nativeFixture(rank=1){
 const f=await authorizationFixture('BYBIT','crypto'),p=f.plan,x=f.evidence;
 Object.assign(p.source,{source:BYBIT_SOURCE,provider:'BYBIT',identity:BYBIT_IDENTITY,priceBasis:BYBIT_BASIS,instrumentType:'USDT_PERPETUAL'});
 p.tp1=110;p.tp2=115;
 p.decision={schema:'bybit-decision/v1',entryKind:'CONDITIONAL',rank,rankReason:'Ranked observed market structure.',rewardR:2.5,maxSpreadBps:8,maxFundingBps:1,confirmedClose:100,rankExpiresAt:'2026-12-14T12:01:00.000Z'};
 p.provenance.planHash='';p.provenance.planHash=await aiOpportunityHash(p);validateAiOpportunityPlan(p);
 x.ai_opportunity.plan_hash=p.provenance.planHash;x.ai_opportunity.state.planHash=p.provenance.planHash;
 x.strategy_plan.provenance.ai_origin.planHash=p.provenance.planHash;
 x.signal.tp1=p.tp1;x.signal.tp2=p.tp2;x.strategy_plan.risk_proposal.tp1=p.tp1;x.strategy_plan.risk_proposal.tp2=p.tp2;
 x.account.policy_overrides.ai_execution.quality_profile='A_PLUS_V1';x.account.policy_overrides.ai_execution.source_mappings=[];
 x.ai_evidence.quote.identity='BYBIT:demo:BTCUSDT:USDT_PERPETUAL';x.ai_roster[0].source=BYBIT_SOURCE;
 Object.assign(f.sourceQuote,{provider:'BYBIT',identity:BYBIT_IDENTITY,priceBasis:BYBIT_BASIS,instrumentType:'USDT_PERPETUAL'});
 return f;
}
test('actual admission enforces opt-in A+ before objective ranking and retains exact Bybit auto-mapping',async()=>{
 const f=await nativeFixture(),before=structuredClone(f.plan);
 const run=()=>prepareAiExecutionAdmission({},f.evidence,NOW,{sourceQuote:f.sourceQuote,clock:()=>Date.parse(NOW)});
 const good=await run();assert.deepEqual(good.reasons,[]);assert.equal(good.eligibility?.decision,'ELIGIBLE');assert.equal(good.entryQuality?.eligible,true);
 assert.equal(good.assetEligibility?.eligible,true);assert.equal(f.evidence.account.policy_overrides.ai_execution.source_mappings.length,0);
 assert.equal(aiAdmissionReceipt(good).entryQuality?.profile,'A_PLUS_V1');
 // Stop risk is5, actual native round-trip costs2 plus full funding reserve.01.
 f.evidence.ai_evidence.cost.costPerQuantity=2;
 const costly=await run();assert.ok(costly.reasons.includes('AI_A_PLUS_NET_REWARD_REQUIRED'));
 assert.equal(costly.eligibility?.decision,'INELIGIBLE');assert.equal(costly.objective?.decision,'WAIT');
 assert.deepEqual(f.plan,before);
 delete f.evidence.account.policy_overrides.ai_execution.quality_profile;
 const standard=await run();assert.deepEqual(standard.reasons,[]);assert.equal(standard.eligibility?.decision,'ELIGIBLE');assert.equal(standard.entryQuality,undefined);
 const lowRank=await nativeFixture(3),rejected=await prepareAiExecutionAdmission({},lowRank.evidence,NOW,{sourceQuote:lowRank.sourceQuote,clock:()=>Date.parse(NOW)});
 assert.ok(rejected.reasons.includes('AI_A_PLUS_RANK_REQUIRED'));assert.equal(rejected.objective?.decision,'WAIT');
});
