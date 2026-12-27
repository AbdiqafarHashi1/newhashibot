import test from 'node:test';
import assert from 'node:assert/strict';
import {authorizationFixture,NOW,OBSERVED} from './authorization.fixtures.ts';
import {aiOpportunityHash,validateAiOpportunityPlan,aiManagementForOpportunity} from '../../supabase/functions/_shared/ai-opportunity-contract.ts';
import {BYBIT_SOURCE,BYBIT_IDENTITY,BYBIT_BASIS} from '../../supabase/functions/_shared/bybit-opportunity-market.ts';
import {prepareAiExecutionAdmission,assertAiExecutionLineage} from '../../supabase/functions/_shared/ai-execution-admission.ts';
import {authorizeCanonicalAccountSignal} from '../../supabase/functions/_shared/production-account-authorization.ts';
import {evaluatePersonalCapitalEnvelope} from '../../supabase/functions/_shared/personal-capital-envelope.ts';
import {aiDemoSignalMirrorScope} from '../../supabase/functions/_shared/ai-demo-signal-mirror.ts';
import {demoLeverageFor,demoLeverageLevels} from '../../supabase/functions/_shared/demo-leverage.ts';
import {currentAccountAdoptionTruth} from '../../supabase/functions/_shared/account-adoption-truth.ts';

export async function mirrorFixture(provider:'BYBIT'|'BINANCE'='BYBIT'){
 const f=await authorizationFixture(provider,'crypto'),x=f.evidence,p=f.plan,a=x.account;
 Object.assign(p.source,{source:BYBIT_SOURCE,provider:'BYBIT',identity:BYBIT_IDENTITY,priceBasis:BYBIT_BASIS,instrumentType:'USDT_PERPETUAL',closedAt:'2026-12-14T12:00:00.000Z'});
 p.origin='STRATEGY_GPT';p.expiresAt='2026-12-14T12:01:30.000Z';p.entry={kind:'CURRENT_QUOTE',maxChaseR:1};
 p.decision={schema:'bybit-decision/v1',entryKind:'IMMEDIATE',rank:4,rankReason:'Observed breakout and paid market context agree.',rewardR:1.5,maxSpreadBps:8,maxFundingBps:1,confirmedClose:100,rankExpiresAt:p.expiresAt};
 p.consumerProfile!.profileIds=['SIGNAL_CRYPTO'];
 p.collaboration={schema:'strategy-gpt-collaboration/v1',candidateKey:'test-native-breakout',candidateHash:'d'.repeat(64),strategyId:'BREAKOUT_RETEST',strategyVersion:'1',contextRunId:'22222222-2222-4222-8222-222222222222',contextAsOf:'2026-12-14T11:55:00.000Z',contextExpiresAt:'2026-12-14T12:30:00.000Z',contextDecision:'APPROVE',contextReason:'Observed breakout and paid market context agree.',candidateCreatedAt:OBSERVED,confirmationBoundary:99,entryLow:99.5,entryHigh:101};
 p.provenance.planHash='';p.provenance.planHash=await aiOpportunityHash(p);validateAiOpportunityPlan(p);
 x.ai_opportunity.plan_hash=p.provenance.planHash;x.ai_opportunity.state.planHash=p.provenance.planHash;x.strategy_plan.provenance.ai_origin.planHash=p.provenance.planHash;
 x.signal.expires_at=p.expiresAt;x.strategy_plan.entry_plan.expires_at=p.expiresAt;
 a.policy_overrides.ai_execution.quality_profile='A_PLUS_V1';a.policy_overrides.ai_execution.source_mappings=[];
 x.ai_evidence.quote.identity='BYBIT:demo:BTCUSDT:USDT_PERPETUAL';x.ai_roster[0].source=BYBIT_SOURCE;
 Object.assign(x.ai_evidence.quote,{bidSize:10000,askSize:10000});
 Object.assign(f.sourceQuote,{provider:'BYBIT',identity:BYBIT_IDENTITY,priceBasis:BYBIT_BASIS,instrumentType:'USDT_PERPETUAL'});
 x.ai_demo_signal_mirror={schema:'ai-demo-signal-mirror/v1',mode:'SAMPLE_ALL_PUBLISHED',accountId:a.id,customerId:a.customer_id,provider:'BYBIT',environment:'DEMO',providerAccountIdentity:a.provider_account_identity,accountPolicyVersion:a.policy_version,aiSourceVersion:a.policy_overrides.ai_execution.version,approvedBy:a.customer_id,approvedAt:'2026-12-14T11:00:00.000Z',reference:'Owner approved published demo quality samples'};
 x.ai_demo_signal_source_current=true;
 x.ai_evidence.cost.source='SIGNED_ACCOUNT_FEE_AND_NATIVE_BID_ASK';
 x.ai_evidence.cost.funding={schema:'bybit-native-funding/v1',symbol:p.sourceSymbol,observedAt:OBSERVED,rate:0.0001,nextFundingAt:'2026-12-14T16:00:00.000Z',intervalMinutes:480};
 if(provider==='BINANCE'){
  delete a.policy_overrides.ai_execution.quality_profile;
  Object.assign(x.ai_demo_signal_mirror,{provider,environment:'TESTNET'});
  x.ai_evidence.quote.identity='BINANCE:testnet:BTCUSDT:USDT_PERPETUAL';
  delete x.ai_evidence.cost.funding;
  x.ai_evidence.cost.binanceFunding={schema:'binance-testnet-funding/v1',symbol:p.sourceSymbol,observedAt:OBSERVED,rate:0.0001,nextFundingAt:'2026-12-14T16:00:00.000Z'};
 }
 return f;
}
async function authorize(f:Awaited<ReturnType<typeof mirrorFixture>>,nowIso=NOW){
 let commit:any;const x=f.evidence,db={rpc:async(name:string,args:any)=>{
  if(name==='load_production_account_authorization_input')return{data:structuredClone(x)};
  if(name==='commit_production_account_authorization'){commit=args;return{data:{id:args.p_decision.decisionId,decision:args.p_decision.decision}};}
  throw Error('UNEXPECTED_RPC:'+name);
 }};
 await authorizeCanonicalAccountSignal(db,{customerId:x.account.customer_id,accountId:x.account.id,signalId:x.signal.id,idempotencyKey:'demo-mirror-fixture'},nowIso,{sourceQuote:f.sourceQuote,clock:()=>Date.parse(nowIso)});
 assert.ok(commit);return commit;
}
function busyLossHistory(f:Awaited<ReturnType<typeof mirrorFixture>>){
 const x=f.evidence,c=x.context,pc=x.ai_evidence.personalCapital;
 c.open_positions=['ETHUSDT','SOLUSDT','DOGEUSDT'].map((symbol,i)=>({ticket_or_id:'existing-'+i,symbol,canonical_symbol:symbol,side:'BUY',quantity:1,entry_price:100,current_price:100,stop_loss:95,take_profit:110,unrealized_pnl:0,swap:0,commission:0,open_risk_amount:300,open_risk_pct:3,notional_value:10000,opened_at:OBSERVED}));
 c.exposure={total_notional_usd:30000,total_open_risk_usd:900,total_open_risk_pct:9,active_position_count:3,positions_by_symbol:Object.fromEntries(c.open_positions.map((p:any)=>[p.symbol,1]))};
 c.used_margin=2000;c.free_margin=8000;
 Object.assign(c.daily_drawdown,{current_drawdown_pct:10,current_drawdown_amount:1000,is_violated:true});
 Object.assign(c.total_drawdown,{current_drawdown_pct:20,current_drawdown_amount:2000,is_violated:true});
 Object.assign(pc.snapshot,{usedMargin:2000,freeMargin:8000,openRiskAmount:900,dailyLossUsedAmount:1000,grossNotionalAmount:30000,activeOrReservedPositionCount:3});
 Object.assign(x.ai_evidence.objective.risk,{openRiskAmount:900,availablePositionSlots:0,providerRemainingRiskAmount:0,providerBreach:true});
}

for (const venue of ['BYBIT','BINANCE'] as const) {
 test(venue+' sizes the approved sample against its own ask before recording the plan',async()=>{
  const f=await mirrorFixture(venue),x=f.evidence;
  const baseline=await authorize(f),before=structuredClone(f.plan);
  Object.assign(x.ai_evidence.quote,{bidSize:3000,askSize:2.001});
  const result=await authorize(f),d=result.p_decision,pos=d.executionIntent?.positionPlan;
  assert.ok(pos,JSON.stringify(d.reasonCodes));
  assert.equal(pos.quantity,2);
  assert.ok(pos.expected_risk_amount<baseline.p_decision.executionIntent.positionPlan.expected_risk_amount);
  assert.equal(d.aiAdmission.capital.maximumRiskAmount,baseline.p_decision.aiAdmission.capital.maximumRiskAmount);
  assert.equal(pos.leverage,5);
  assert.equal(result.p_execution_plan.capital_allocation_plan.allocation.quantity,pos.quantity);
  assert.deepEqual(result.p_execution_plan.ai_management,aiManagementForOpportunity(before));
  assert.deepEqual(f.plan,before);
  x.ai_admission=d.aiAdmission;
  assert.doesNotThrow(()=>currentAccountAdoptionTruth(x,result.p_execution_plan,Date.parse(NOW)));
 });
 test(venue+' rejects missing, untrusted or sub-minimum sample depth before dispatch',async()=>{
  const f=await mirrorFixture(venue);
  for(const value of [undefined,0,-1,0.01,NaN,Infinity,'100',true]){
   f.evidence.ai_evidence.quote.askSize=value;
   const result=await authorize(f);
   assert.equal(result.p_execution_plan,null,String(value));
   assert.ok(result.p_decision.reasonCodes.includes('AI_DEMO_NATIVE_BOOK_DEPTH_INSUFFICIENT'));
  }
 });
 test(venue+' short uses the bid and can use a minimum-sized whole exit when the book is thin',async()=>{
  const f=await mirrorFixture(venue),x=f.evidence,p=f.plan;
  p.side='sell';p.confirmation.operator='BELOW';p.stop=105;p.tp1=92.5;p.tp2=92.5;
  Object.assign(p.management,{kind:'FULL_TARGET',tp1Fraction:1,breakEvenAfterTp1:false});
  Object.assign(p.collaboration!,{confirmationBoundary:101,entryLow:99,entryHigh:100.5});
  p.provenance.planHash='';p.provenance.planHash=await aiOpportunityHash(p);validateAiOpportunityPlan(p);
  x.ai_opportunity.plan_hash=x.ai_opportunity.state.planHash=x.strategy_plan.provenance.ai_origin.planHash=p.provenance.planHash;
  Object.assign(x.signal,{direction:'sell',stop_loss:p.stop,tp1:p.tp1,tp2:p.tp2});
  x.strategy_plan.decision.action='SELL';
  Object.assign(x.strategy_plan.risk_proposal,{initial_stop:p.stop,tp1:p.tp1,tp2:p.tp2,proposed_risk_reward:1.5});
  Object.assign(x.ai_evidence.quote,{bidSize:3.345,askSize:1000});
  const result=await authorize(f);
  assert.equal(result.p_decision.executionIntent?.positionPlan.quantity,3.345,JSON.stringify(result.p_decision.reasonCodes));
  assert.equal(result.p_execution_plan.ai_management.kind,'FULL_TARGET');
  x.ai_evidence.quote.bidSize=0.06;
  const small=await authorize(f);
  assert.equal(small.p_decision.executionIntent?.positionPlan.quantity,0.06,JSON.stringify(small.p_decision.reasonCodes));
  x.ai_evidence.quote.bidSize=0.049;
  assert.equal((await authorize(f)).p_execution_plan,null);
 });
}

test('published demo sample enters with three open symbols and loss-halt history, keeping exact per-trade risk and exits',async()=>{
 const f=await mirrorFixture(),baseline=await authorize(f),before=structuredClone(f.plan);
 assert.ok(['ALLOW','REDUCE'].includes(baseline.p_decision.decision),JSON.stringify(baseline.p_decision));
 busyLossHistory(f);
 const normal=evaluatePersonalCapitalEnvelope(f.evidence.ai_evidence.personalCapital,Date.parse(NOW));assert.notEqual(normal.status,'PROPOSED');
 const r=await authorize(f),d=r.p_decision,p=r.p_execution_plan;
 assert.ok(['ALLOW','REDUCE'].includes(d.decision),JSON.stringify({reasons:d.reasonCodes,admission:d.aiAdmission}));
 assert.equal(d.aiAdmission.capacity.maximumPositions,4);assert.equal(d.aiAdmission.capacity.availablePhysicalPositions,1);
 assert.equal(d.aiAdmission.personalCapital.budget.newEntryRiskAmount,baseline.p_decision.aiAdmission.personalCapital.budget.newEntryRiskAmount);
 assert.equal(d.executionIntent.positionPlan.expected_risk_amount,baseline.p_decision.executionIntent.positionPlan.expected_risk_amount);
 assert.deepEqual(p.ai_management,aiManagementForOpportunity(f.plan));assert.deepEqual(f.plan,before);
 assert.equal(d.aiAdmission.entryQuality,undefined,'normal A+ rank filter does not sample away published rank4 signals');
 f.evidence.ai_admission=d.aiAdmission;
 assert.doesNotThrow(()=>currentAccountAdoptionTruth(f.evidence,p,Date.parse(NOW)),'last adoption keeps the explicit sample scope, even after ordinary loss-halt thresholds');
 delete f.evidence.ai_demo_signal_mirror;
 assert.throws(()=>currentAccountAdoptionTruth(f.evidence,p,Date.parse(NOW)),/CURRENT_AI_DEMO_SAMPLING_REQUIRED/);
});

for(const venue of ['BYBIT','BINANCE'] as const) test(venue+' uses 3% free margin at 5x for tight scalps even with open positions',async()=>{
 const f=await mirrorFixture(venue),p=f.plan,x=f.evidence;busyLossHistory(f);
 p.stop=99.8;p.tp1=101;p.tp2=101.5;p.decision!.rewardR=6.25;
 Object.assign(p.collaboration!,{confirmationBoundary:99.9,entryLow:99.95,entryHigh:100.2});
 p.provenance.planHash='';p.provenance.planHash=await aiOpportunityHash(p);validateAiOpportunityPlan(p);
 x.ai_opportunity.plan_hash=p.provenance.planHash;x.ai_opportunity.state.planHash=p.provenance.planHash;x.strategy_plan.provenance.ai_origin.planHash=p.provenance.planHash;
 Object.assign(x.signal,{stop_loss:p.stop,tp1:p.tp1,tp2:p.tp2});Object.assign(x.strategy_plan.risk_proposal,{initial_stop:p.stop,tp1:p.tp1,tp2:p.tp2});
 x.context.free_margin=2000;x.context.used_margin=8000;x.ai_evidence.personalCapital.snapshot.freeMargin=2000;x.ai_evidence.personalCapital.snapshot.usedMargin=8000;
 const r=await authorize(f),d=r.p_decision;
 assert.ok(['ALLOW','REDUCE'].includes(d.decision),JSON.stringify(d.reasonCodes));
 assert.ok(d.executionIntent.positionPlan.required_margin+d.executionIntent.positionPlan.cost_reserve_amount<=2000);
 const pos=d.executionIntent.positionPlan;
 assert.equal(pos.leverage,5);
 assert.equal(d.aiAdmission.capital.maximumLeverage,5);
 assert.equal(d.aiAdmission.capital.maximumNotionalAmount,300);
 assert.ok(pos.required_margin<=60&&pos.required_margin>59.9);
 assert.ok(pos.expected_risk_amount<=50);
 x.context.free_margin=1000;x.context.used_margin=9000;
 x.ai_evidence.personalCapital.snapshot.freeMargin=1000;x.ai_evidence.personalCapital.snapshot.usedMargin=9000;
 const smaller=(await authorize(f)).p_decision.executionIntent.positionPlan;
 assert.equal(smaller.leverage,5);
 assert.ok(smaller.required_margin<=30&&smaller.required_margin>29.9);
 Object.assign(x.ai_evidence.quote,{bid:99.99,ask:100,bidSize:4,askSize:0.5,demoUsdcReference:1000,
  demoDepth:{provider:venue,symbol:p.sourceSymbol,time:Date.parse(NOW),bids:[[99.99,4]],asks:[[100,0.5],[100.01,4]]}});
 const deep=await authorize(f),choice=deep.p_decision;
 assert.ok(choice.executionIntent,JSON.stringify(choice.reasonCodes));
 const expected=venue==='BINANCE'?300:150;
 assert.equal(choice.aiAdmission.capital.maximumNotionalAmount,expected);
 assert.equal(choice.executionIntent.positionPlan.quantity,expected/100);
 x.ai_admission=choice.aiAdmission;
 assert.doesNotThrow(()=>currentAccountAdoptionTruth(x,deep.p_execution_plan,Date.parse(NOW)));
 delete x.ai_admission;
 x.ai_evidence.quote.demoDepth.time-=5100;
 const stale=await authorize(f);
 assert.equal(stale.p_decision.executionIntent.positionPlan.quantity,0.5);
 x.ai_evidence.cost.bracketMaximumLeverage=4;
 assert.ok((await authorize(f)).p_decision.reasonCodes.includes('AI_DEMO_FIVE_X_UNAVAILABLE'));
 assert.equal(r.p_execution_plan.strategy_plan.risk_proposal.initial_stop,99.8);
});

test('demo sampling cannot cross provider, customer, environment, account version, or source authority',async()=>{
 const f=await mirrorFixture(),x=f.evidence;
 for(const patch of [{environment:'live'},{provider:'binance'},{account_mode:'PROP_EVALUATION'},{customer_id:'other-owner'},{policy_version:'changed'},{provider_account_identity:'other-native'}])
  assert.throws(()=>aiDemoSignalMirrorScope({...x.account,...patch},x.ai_demo_signal_mirror,Date.parse(NOW)),/SCOPE_REQUIRED/);
 delete x.ai_demo_signal_mirror;
 assert.ok((await authorize(f)).p_decision.reasonCodes.includes('AI_STRATEGY_GPT_SIGNAL_ONLY'));
 const unpub=await mirrorFixture();unpub.evidence.ai_demo_signal_source_current=false;
 assert.ok((await authorize(unpub)).p_decision.reasonCodes.includes('AI_STRATEGY_GPT_SIGNAL_ONLY'));
});

test('sampling keeps native margin, same-symbol, pending orders, stale quotes, expiry and chase guards',async()=>{
 const cases:[(f:Awaited<ReturnType<typeof mirrorFixture>>)=>void,RegExp][]=[
  [f=>{busyLossHistory(f);f.evidence.context.free_margin=0;f.evidence.ai_evidence.personalCapital.snapshot.freeMargin=0},/MARGIN/],
  [f=>{busyLossHistory(f);f.evidence.context.open_positions[0].symbol='BTCUSDT';f.evidence.context.open_positions[0].canonical_symbol='BTCUSDT'},/SYMBOL/],
  [f=>{f.evidence.ai_evidence.pendingEntryOrders=1},/PENDING_ORDER/],
  [f=>{f.evidence.ai_evidence.quote.observedAt='2026-12-14T11:59:00Z'},/CURRENT_QUOTES/],
  [f=>{f.evidence.signal.expires_at=NOW},/EXPIRED/],
  [f=>{Object.assign(f.evidence.ai_evidence.quote,{price:106,bid:106,ask:106})},/CHASE_BOUND|PRICE_BASIS/],
 ];
 for(const [change,reason]of cases){const f=await mirrorFixture();change(f);const result=await authorize(f);assert.equal(result.p_execution_plan,null);assert.match(result.p_decision.reasonCodes.join(','),reason);}
 const f=await mirrorFixture();f.evidence.ai_evidence.cost.costPerQuantity=20;
 const expensive=await prepareAiExecutionAdmission({},f.evidence,NOW,{sourceQuote:f.sourceQuote,clock:()=>Date.parse(NOW)});
 assert.equal(expensive.eligibility?.decision,'INELIGIBLE');assert.ok(expensive.reasons.some(r=>/NET_REWARD|COST/.test(r)),expensive.reasons.join(','));
});

test('demo admission accepts a 150-second-old source only within the original fresh publication window',async()=>{
 const late=Date.parse('2026-12-14T12:02:30.000Z'),stamp=new Date(late).toISOString();
 const refresh=(v:any):any=>typeof v==='string'?(v===OBSERVED?stamp:v):Array.isArray(v)?v.map(refresh):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,value])=>[k,refresh(value)])):v;
 const f=refresh(await mirrorFixture()) as Awaited<ReturnType<typeof mirrorFixture>>,x=f.evidence,p=f.plan;
 delete x.strategy_plan.provenance.ai_origin.priceMapping; // Same native USDT contract needs no currency mapping.
 p.expiresAt='2026-12-14T12:05:00.000Z';p.decision!.rankExpiresAt=p.expiresAt;
 p.provenance.planHash='';p.provenance.planHash=await aiOpportunityHash(p);
 x.ai_opportunity.plan=p;x.strategy_plan.evidence.strategy_specific.ai_origin.plan=p;
 x.ai_opportunity.plan_hash=p.provenance.planHash;x.ai_opportunity.state.planHash=p.provenance.planHash;x.strategy_plan.provenance.ai_origin.planHash=p.provenance.planHash;
 x.signal.expires_at=new Date(late+90000).toISOString();x.strategy_plan.entry_plan.expires_at=x.signal.expires_at;
 f.sourceQuote.expiresAt=new Date(late+30000).toISOString();
 const result=await authorize(f,new Date(late+5000).toISOString());
 assert.ok(['ALLOW','REDUCE'].includes(result.p_decision.decision),JSON.stringify(result.p_decision.reasonCodes));
 await assertAiExecutionLineage(x,late+89999);
 await assert.rejects(assertAiExecutionLineage(x,late+90000),/ENTRY_REFERENCE_EXPIRED/);
 // A longer forged projection cannot override either source or quote expiry.
 x.signal.expires_at='2026-12-14T12:10:00.000Z';
 await assert.rejects(assertAiExecutionLineage(x,late+90000),/ENTRY_REFERENCE_EXPIRED/);
 const stale=structuredClone(f);stale.evidence.ai_evidence.quote.observedAt=new Date(late-40000).toISOString();
 assert.match((await authorize(stale,new Date(late+5000).toISOString())).p_decision.reasonCodes.join(','),/CURRENT_QUOTES/);
 const revoked=structuredClone(x);delete revoked.ai_demo_signal_mirror;
 await assert.rejects(assertAiExecutionLineage(revoked,late+5000),/STRATEGY_GPT_SIGNAL_ONLY/);
 p.expiresAt=new Date(late+20000).toISOString();p.decision!.rankExpiresAt=p.expiresAt;
 p.provenance.planHash='';p.provenance.planHash=await aiOpportunityHash(p);
 x.ai_opportunity.plan_hash=p.provenance.planHash;x.ai_opportunity.state.planHash=p.provenance.planHash;x.strategy_plan.provenance.ai_origin.planHash=p.provenance.planHash;
 await assert.rejects(assertAiExecutionLineage(x,late+20000),/EXPIRED/,'a tighter immutable plan expiry still wins');
});

test('an independently approved Binance testnet mirror authorizes the identical crypto plan and rechecks adoption',async()=>{
 const f=await mirrorFixture('BINANCE'),x=f.evidence;
 busyLossHistory(f);
 const r=await authorize(f),d=r.p_decision,p=r.p_execution_plan;
 assert.ok(['ALLOW','REDUCE'].includes(d.decision),JSON.stringify([d.reasonCodes,d.aiAdmission?.reasonCodes]));
 assert.equal(p.provider,'BINANCE');assert.equal(p.routing.environment,'TESTNET');
 assert.deepEqual(p.ai_management,aiManagementForOpportunity(f.plan));
 x.ai_admission=d.aiAdmission;
 assert.doesNotThrow(()=>currentAccountAdoptionTruth(x,p,Date.parse(NOW)));
 delete x.ai_demo_signal_mirror;
 assert.throws(()=>currentAccountAdoptionTruth(x,p,Date.parse(NOW)));
});

test('Binance owner 48h swing reaches protected adoption only with a verified funding schedule inside the original cap',async()=>{
 const f=await mirrorFixture('BINANCE'),x=f.evidence,p=f.plan;
 Object.assign(p,{track:'SWING',timeframe:'1h',maxHoldBars:48});
 p.decision!.maxFundingBps=30;
 p.provenance.planHash='';p.provenance.planHash=await aiOpportunityHash(p);validateAiOpportunityPlan(p);
 x.ai_opportunity.plan_hash=x.ai_opportunity.state.planHash=x.strategy_plan.provenance.ai_origin.planHash=p.provenance.planHash;
 x.strategy_plan.risk_proposal.maximum_holding={timeframe:'1h',bars:48};
 x.signal.timeframe=x.strategy_plan.market_context.timeframe='1h';x.ai_program.swing_enabled=true;x.ai_program.frames=['1h'];
 const funding=x.ai_evidence.cost.binanceFunding;
 const denied=await authorize(f);
 assert.ok(denied.p_decision.reasonCodes.includes('AI_BINANCE_FUNDING_CEILING_EXCEEDED'));
 assert.ok(denied.p_decision.reasonCodes.includes('CURRENT_STRATEGY_AUTHORITY_REQUIRED'));
 funding.settlements={schema:'binance-testnet-settlements/v1',symbol:'BTCUSDT',source:'https://demo-fapi.binance.com/fapi/v1/fundingRate',
  readAtMs:Date.parse(OBSERVED),lastTimeMs:Date.parse('2026-12-14T08:00Z'),previousTimeMs:Date.parse('2026-12-14T00:00Z')};
 const accepted=await authorize(f),decision=accepted.p_decision,execution=accepted.p_execution_plan;
 assert.ok(['ALLOW','REDUCE'].includes(decision.decision),JSON.stringify(decision.reasonCodes));
 assert.equal(execution.ai_management.maxHoldingSeconds,48*3600);
 assert.equal(execution.strategy_plan.risk_proposal.initial_stop,p.stop);
 assert.equal(execution.strategy_plan.risk_proposal.tp1,p.tp1);
 assert.equal(execution.strategy_plan.risk_proposal.tp2,p.tp2);
 x.ai_admission=decision.aiAdmission;
 assert.doesNotThrow(()=>currentAccountAdoptionTruth(x,execution,Date.parse(NOW)));
});

test('Binance sampling rejects live switches, the Bybit grant, mismatched contracts, price drift and missing funding',async()=>{
 for(const tamper of [
  (x:any)=>{x.account.environment='live';},
  (x:any)=>{x.ai_demo_signal_mirror.provider='BYBIT';x.ai_demo_signal_mirror.environment='DEMO';},
  (x:any)=>{x.capabilities.provider_symbol='ETHUSDT';},
  (x:any)=>{x.ai_evidence.quote.price+=1;},
  (x:any)=>{delete x.ai_evidence.cost.binanceFunding;},
  (x:any)=>{delete x.ai_demo_signal_mirror;},
 ]){
  const f=await mirrorFixture('BINANCE');tamper(f.evidence);
  const a=await prepareAiExecutionAdmission({} as any,f.evidence,NOW,{sourceQuote:f.sourceQuote,clock:()=>Date.parse(NOW)});
  assert.ok(a.reasons.length>0,tamper.toString());
 }
});

test('whole demo tiers fit the approved notional after costs and respect native steps and smaller ceilings',()=>{
 const levels=demoLeverageLevels(1,.01,20);
 assert.deepEqual(levels,[5,10,15,20]);
 for(const [required,want] of [[3.53,5],[5,5],[5.001,10],[10,10],[10.01,15],[15,15],[19.95,20],[20,20],[20.01,null]]){
  assert.equal(demoLeverageFor(levels,Number(required)*1000,1000),want);
 }
 assert.deepEqual(demoLeverageLevels(1,.01,3.9),[1,2,3]);
 assert.deepEqual(demoLeverageLevels(1,2,15),[5,15]);
 assert.deepEqual(demoLeverageLevels(1,1,12),[5,10]);
 assert.deepEqual(demoLeverageLevels(1,.01,100),levels);
 assert.deepEqual(demoLeverageLevels(2.5,1,20),[]);
 assert.equal(demoLeverageFor(levels,500,0),null);
});
for(const provider of ['BINANCE','BYBIT'] as const){
 test(provider+' demo sizes down inside the first leverage bracket while preserving the signal and stop',async()=>{
  const f=await mirrorFixture(provider),x=f.evidence,plan=structuredClone(f.plan);
  const max=500;
  x.contract.maximum_notional=max;
  x.context.provider_contract=x.contract;
  x.ai_evidence.cost.bracketMaximumNotionalAmount=max;
  const r=await authorize(f),d=r.p_decision;
  assert.ok(['ALLOW','REDUCE'].includes(d.decision),JSON.stringify(d.reasonCodes));
  const pos=d.executionIntent.positionPlan;
  assert.ok(pos.expected_notional<=max&&pos.expected_notional>0);
  assert.equal(pos.leverage,5);
  assert.equal(d.aiAdmission.personalCapital.candidate.selectedLeverage,pos.leverage);
  const leverage=r.p_execution_plan.provider_configuration?.find((item:any)=>['SET_LEVERAGE','VERIFY_PRECONFIGURED_LEVERAGE'].includes(item.action));
  assert.equal(Number(leverage?.provider_payload?.requiredLeverage??leverage?.provider_payload?.leverage),pos.leverage);
  assert.ok(pos.expected_risk_amount<=d.aiAdmission.personalCapital.budget.newEntryRiskAmount);
  assert.equal(pos.stop_loss,plan.stop);
  assert.deepEqual(f.plan,plan);
  assert.equal(r.p_execution_plan.status,'PLANNED');
  x.contract.maximum_notional=x.context.provider_contract.maximum_notional=x.ai_evidence.cost.bracketMaximumNotionalAmount=0.001;
  assert.equal((await authorize(f)).p_decision.decision,'BLOCK');
 });
}

for(const venue of ['BYBIT','BINANCE'] as const)test(venue+' re-evaluates only a rolled-back owner decision, at most once',async()=>{
 for(const mode of ['drift','repeated','timeout','revoked','wrongCode','stale'] as const){
  const f=await mirrorFixture(venue),x=f.evidence;
  let loaded=0,commits=0;
  const db={rpc:async(name:string,args:any)=>{
   if(name==='load_production_account_authorization_input'){
    const row=structuredClone(x);row.evidence_hash='snapshot'+(++loaded);
    if(loaded===2&&mode==='revoked')row.ai_demo_signal_mirror=null;
    if(loaded===2&&mode==='stale')row.ai_demo_signal_source_current=false;
    return {data:row};
   }
   assert.equal(name,'commit_production_account_authorization');
   assert.equal(args.p_evidence_hash,'snapshot'+(++commits));
   assert.equal(args.p_idempotency_key,'job:fixture');
   if(commits===1||mode==='repeated')return {data:null,error:{code:mode==='wrongCode'?'500':'P0001',
      message:mode==='timeout'?'TIMEOUT':'ACCOUNT_EVIDENCE_CHANGED'}};
   return {data:{id:args.p_decision.decisionId,decision:args.p_decision.decision}};
  }};
  const run=()=>authorizeCanonicalAccountSignal(db,{customerId:x.account.customer_id,accountId:x.account.id,signalId:x.signal.id,
    idempotencyKey:'job:fixture'},NOW,{refreshDemoQuote:true,sourceQuote:f.sourceQuote,clock:()=>Date.parse(NOW)});
  if(mode==='drift')assert.ok((await run()).id);else await assert.rejects(run);
  assert.equal(commits,['drift','repeated'].includes(mode)?2:1,mode);
  assert.equal(loaded,['timeout','wrongCode'].includes(mode)?1:2,mode);
 }
});

async function tradfiFixture(venue:'BYBIT'|'BINANCE',symbol:string){
 const orig=await mirrorFixture(venue);
 // Test exchange contracts still use the USDT perpetual account policy.
 // Preserve asset class on the signal and its immutable source projection.
 const f=JSON.parse(JSON.stringify(orig).replaceAll('BTCUSDT',symbol));
 const p=f.plan,x=f.evidence;
 p.market='forex';p.consumerProfile.profileIds=['SIGNAL_FOREX'];
 p.provenance.planHash='';p.provenance.planHash=await aiOpportunityHash(p);
 validateAiOpportunityPlan(p);
 x.ai_opportunity.plan=p;x.ai_opportunity.plan_hash=p.provenance.planHash;
 x.ai_opportunity.state.planHash=p.provenance.planHash;
 x.strategy_plan.provenance.ai_origin.planHash=p.provenance.planHash;
 x.signal.market_type='forex';
 x.strategy_plan.evidence.strategy_specific.ai_origin.plan=p;
 x.strategy_plan.identity.strategy_id=x.signal.strategy_id='ai.origin.forex';
 x.ai_roster[0].market='forex';
 x.ai_program.enabled_markets=['crypto','forex'];
 x.strategy_plan.identity.asset_class=symbol==='XAUUSDT'?'GOLD':'FOREX';
 return f;
}
for(const venue of ['BYBIT','BINANCE'] as const)for(const symbol of ['XAUUSDT','EURUSDUSDT','GBPUSDUSDT','USDJPYUSDT']){
 test(venue+' sandbox mirrors authorized '+symbol+' with loss history, exact symbol and protection',async()=>{
  const f=await tradfiFixture(venue,symbol);
  busyLossHistory(f);
  const r=await authorize(f);
  assert.ok(['ALLOW','REDUCE'].includes(r.p_decision.decision),JSON.stringify(r.p_decision.reasonCodes));
  assert.equal(r.p_decision.executionIntent.positionPlan.leverage,5);
  assert.deepEqual(r.p_execution_plan.ai_management,aiManagementForOpportunity(f.plan));
  f.evidence.ai_admission=r.p_decision.aiAdmission;
  assert.doesNotThrow(()=>currentAccountAdoptionTruth(f.evidence,r.p_execution_plan,Date.parse(NOW)));
 });
}
test('unverified, unauthorised, mispriced and mismatched TradFi copies cannot enter',async()=>{
 for(const venue of ['BYBIT','BINANCE'] as const){
  const f=await tradfiFixture(venue,'EURUSDUSDT'),x=f.evidence;
  const saved=x.ai_demo_signal_mirror;
  x.ai_demo_signal_mirror=null;
  await assert.rejects(assertAiExecutionLineage(x,Date.parse(NOW)),/AI_STRATEGY_GPT_SIGNAL_ONLY/);
  x.ai_demo_signal_mirror=saved;
  x.ai_demo_signal_source_current=false;
  await assert.rejects(assertAiExecutionLineage(x,Date.parse(NOW)),/AI_STRATEGY_GPT_SIGNAL_ONLY/);
  x.ai_demo_signal_source_current=true;
  x.ai_evidence.quote.ask=101.25;x.ai_evidence.quote.bid=101.24;
  const result=await authorize(f);
  assert.equal(result.p_decision.decision,'BLOCK');
  assert.ok(result.p_decision.reasonCodes.includes('AI_STRATEGY_GPT_ENTRY_RANGE_INVALID'));
  const wrong=await tradfiFixture(venue,'EURUSDUSDT');
  wrong.evidence.capabilities.provider_symbol='EURUSDT';
  assert.equal((await authorize(wrong)).p_decision.decision,'BLOCK');
 }
});
