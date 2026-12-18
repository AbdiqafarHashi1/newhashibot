import test from 'node:test';
import assert from 'node:assert/strict';
import {AI_PERSONAL_DEMO_RISK_PROFILE,buildAiPersonalDemoCapitalLimits,assertAiPersonalDemoRiskScope,type AiPersonalDemoRiskPolicy} from '../../supabase/functions/_shared/ai-personal-demo-risk.ts';
import {resolveVersionedAccountPolicy,type OwnedExecutionAccount,type PolicyConfiguration} from '../../supabase/functions/_shared/account-policy-authority.ts';
import {DEFAULT_BYBIT_PERSONAL_POLICY} from '../../supabase/functions/_shared/account-execution-brain/contracts.ts';
import {evaluatePersonalCapitalEnvelope,type PersonalCapitalInput,type PersonalCapitalApproval} from '../../supabase/functions/_shared/personal-capital-envelope.ts';
import {authorizeCanonicalAccountSignal} from '../../supabase/functions/_shared/production-account-authorization.ts';
import {aiOpportunityHash,validateAiOpportunityPlan} from '../../supabase/functions/_shared/ai-opportunity-contract.ts';
import {BYBIT_SOURCE,BYBIT_IDENTITY,BYBIT_BASIS} from '../../supabase/functions/_shared/bybit-opportunity-market.ts';
import {authorizationFixture,NOW as AUTHORIZATION_NOW} from './authorization.fixtures.ts';

const AT='2026-12-18T06:00:00.000Z',NOW=Date.parse(AT);
function fixture(){
 const account:OwnedExecutionAccount={id:'account-a',customerId:'customer-a',immutableIdentity:'bybit:demo:native-a',provider:'BYBIT',accountType:'PERSONAL',active:true,executionEnabled:true,runtimeControl:'START',policyProfileId:DEFAULT_BYBIT_PERSONAL_POLICY.policy_id,policyVersion:'1.0.0'};
 const scope={accountId:account.id,customerId:account.customerId,accountType:'PERSONAL' as const,provider:'BYBIT' as const,environment:'DEMO' as const,accountCurrency:'USDT' as const,accountPolicyVersion:account.policyVersion,capitalPolicyVersion:1};
 const approval:PersonalCapitalApproval={...buildAiPersonalDemoCapitalLimits(1000,10000),scope,approvalId:'approval-1',approvedBy:'admin-a',approvedAt:'2026-12-18T05:00:00.000Z',baselineId:'native-baseline-1',baselineAt:'2026-12-18T04:59:59.000Z',baselineCashBalanceAmount:1000};
 const policy:AiPersonalDemoRiskPolicy={risk_profile:AI_PERSONAL_DEMO_RISK_PROFILE,source:'AI_ONLY',market:'crypto',objective:'PERSONAL_GROWTH',personal_capital:approval};
 const context={account_id:account.id,user_id:account.customerId,provider:'BYBIT' as const,account_type:'PERSONAL' as const,environment:'DEMO' as const};
 const base={...DEFAULT_BYBIT_PERSONAL_POLICY,max_risk_per_trade_pct:3,max_portfolio_risk_pct:5,max_daily_drawdown_pct:6,max_total_drawdown_pct:15,max_open_positions_total:2,max_leverage_allowed:20};
 const configuration:PolicyConfiguration={preset:'GROWTH',personalRiskProfile:'STANDARD',riskPerTradePct:3,maxOpenRiskPct:5,maxCorrelatedRiskPct:5,maxDailyDrawdownPct:6,maxTotalDrawdownPct:15,maxConcurrentPositions:2,maxLeverage:20};
 const input:PersonalCapitalInput={scope,approval,snapshot:{scope,snapshotId:'snapshot-1',observedAt:AT,balance:1000,equity:1000,balanceCreditAmount:0,equityCreditAmount:0,freeMargin:1000,usedMargin:0,reservedMarginAmount:0,openRiskAmount:0,pendingRiskAmount:0,uncertainRiskAmount:0,dailyLossUsedAmount:0,grossNotionalAmount:0,reservedNotionalAmount:0,activeOrReservedPositionCount:0,supportedMaximumPositions:2,exposureComplete:true,accountLeverage:20,accountToUsdRate:1,conversionEvidenceId:'native-usdt-rate'},
  settledProfit:{scope,receiptId:'reconciled-ledger-1',baselineId:approval.baselineId,baselineAt:approval.baselineAt,through:AT,complete:true,cashflowsReconciled:true,feesIncluded:true,fundingAndSwapIncluded:true,netTradingPnlAmount:0,depositsAmount:0,withdrawalsAmount:0,nonTradingAdjustmentsAmount:0}};
 return {account,policy,context,base,configuration,input};
}
function profit(x:PersonalCapitalInput,amount:number,deposits=0){x.settledProfit!.netTradingPnlAmount=amount;x.settledProfit!.depositsAmount=deposits;Object.assign(x.snapshot,{balance:1000+amount+deposits,equity:1000+amount+deposits,freeMargin:1000+amount+deposits});}

test('3% remains unavailable to ordinary GROWTH; exact approved demo context enables only its bounded profile',()=>{
 const x=fixture();assert.throws(()=>resolveVersionedAccountPolicy(x.account,x.base,x.configuration),/POLICY_BOUND_VIOLATION:riskPerTradePct/);
 const policy=resolveVersionedAccountPolicy(x.account,x.base,x.configuration,false,{policy:x.policy,context:x.context});
 assert.equal(policy.max_risk_per_trade_pct,3);assert.equal(policy.max_portfolio_risk_pct,5);assert.equal(policy.max_daily_drawdown_pct,6);assert.equal(policy.max_total_drawdown_pct,15);assert.equal(policy.max_open_positions_total,2);assert.equal(policy.max_leverage_allowed,20);
 for(const [key,value]of Object.entries({riskPerTradePct:3.01,maxOpenRiskPct:5.01,maxDailyDrawdownPct:6.01,maxTotalDrawdownPct:15.01,maxConcurrentPositions:3,maxLeverage:21}))assert.throws(()=>resolveVersionedAccountPolicy(x.account,x.base,{...x.configuration,[key]:value},false,{policy:x.policy,context:x.context}),/POLICY_BOUND_VIOLATION/);
 assert.equal(resolveVersionedAccountPolicy(x.account,x.base,{...x.configuration,riskPerTradePct:1.5},false,{policy:x.policy,context:x.context}).max_risk_per_trade_pct,1.5);
 assert.equal(resolveVersionedAccountPolicy(x.account,x.base,{preset:'GROWTH'}).max_risk_per_trade_pct,2);
});
test('live, testnet, other providers, Prop and foreign or unapproved capital cannot acquire demo authority',()=>{
 const mutations=[(x:any)=>x.context.environment='LIVE',(x:any)=>x.context.environment='TESTNET',(x:any)=>x.context.user_id='customer-b',(x:any)=>x.context.account_id='account-b',
  (x:any)=>{x.context.provider=x.account.provider=x.base.provider='BINANCE';},(x:any)=>{x.context.account_type=x.account.accountType=x.base.account_type='PROP_EVALUATION';},
  (x:any)=>x.policy.source='LEGACY',(x:any)=>x.policy.personal_capital=null,(x:any)=>x.policy.personal_capital.scope.accountId='account-b',
  (x:any)=>x.policy.personal_capital.scope.accountCurrency='USD',(x:any)=>x.policy.personal_capital.approvalId='',(x:any)=>x.policy.personal_capital.hardPerTradeRiskAmount=30,
  (x:any)=>x.policy.personal_capital.maximumPortfolioRiskPct=50,(x:any)=>x.configuration.houseMoney='house-money/v1'];
 for(const mutate of mutations){const x=fixture();mutate(x);assert.throws(()=>resolveVersionedAccountPolicy(x.account,x.base,x.configuration,false,{policy:x.policy,context:x.context}),/AI_ACCOUNT_RISK_PROFILE/);}
 const x=fixture();assert.throws(()=>resolveVersionedAccountPolicy(x.account,{...x.base,max_risk_per_trade_pct:2},x.configuration,false,{policy:x.policy,context:x.context}),/POLICY_BOUND_VIOLATION/);
});
test('cash ceilings come from the explicit growth ceiling; the capital allocation is not a hidden size freeze',()=>{
 assert.equal(buildAiPersonalDemoCapitalLimits(1000,10000).hardPerTradeRiskAmount,300);
 for(const [principal,ceiling]of [[NaN,10000],[1000,999],[1000,Infinity],[1000,1e9+1],[0,1000]])assert.throws(()=>buildAiPersonalDemoCapitalLimits(principal,ceiling),/AI_DEMO_CAPITAL_CEILING_REQUIRED/);
 const x=fixture();const stored={id:x.account.id,customer_id:x.account.customerId,provider:'bybit',account_mode:'PERSONAL',environment:'demo',policy_version:'1.0.0'};assert.equal(assertAiPersonalDemoRiskScope(x.policy,stored),x.policy.personal_capital);
 const initial=evaluatePersonalCapitalEnvelope(x.input,NOW).budget!;assert.equal(initial.newEntryRiskAmount,30);assert.equal(initial.portfolioRiskRemainingAmount,50);assert.equal(initial.dailyRiskRemainingAmount,60);
 profit(x.input,1000);const grown=evaluatePersonalCapitalEnvelope(x.input,NOW).budget!;assert.equal(grown.eligibleCapitalAmount,2000);assert.equal(grown.newEntryRiskAmount,60);assert.equal(grown.portfolioRiskRemainingAmount,100);assert.equal(grown.dailyRiskRemainingAmount,120);assert.equal(grown.reinvestedProfitAmount,1000);assert.equal(grown.maximumConcurrentPositions,2);assert.equal(grown.marginUtilizationLimitPct,30,'existing tighter capital tier is preserved');
 profit(x.input,20000);const capped=evaluatePersonalCapitalEnvelope(x.input,NOW).budget!;assert.equal(capped.eligibleCapitalAmount,10000);assert.equal(capped.newEntryRiskAmount,300);
});
test('aggregate pending/open risk and daily loss reduce sizing below 3%; deposits never compound',()=>{
 const x=fixture();profit(x.input,1000);x.input.snapshot.openRiskAmount=60;assert.equal(evaluatePersonalCapitalEnvelope(x.input,NOW).budget!.newEntryRiskAmount,40);
 x.input.snapshot.pendingRiskAmount=10;x.input.snapshot.uncertainRiskAmount=5;x.input.snapshot.dailyLossUsedAmount=30;assert.equal(evaluatePersonalCapitalEnvelope(x.input,NOW).budget!.newEntryRiskAmount,15);
 x.input.snapshot.dailyLossUsedAmount=45;assert.equal(evaluatePersonalCapitalEnvelope(x.input,NOW).status,'PAUSE');
 const deposit=fixture();profit(deposit.input,0,1000);assert.equal(evaluatePersonalCapitalEnvelope(deposit.input,NOW).budget!.eligibleCapitalAmount,1000);
 const loss=fixture();profit(loss.input,-500);assert.equal(evaluatePersonalCapitalEnvelope(loss.input,NOW).budget!.newEntryRiskAmount,15);
 const invalid=fixture();invalid.input.approval.maximumPortfolioRiskPct=NaN;assert.equal(evaluatePersonalCapitalEnvelope(invalid.input,NOW).status,'WAIT');
});

test('actual authorization combines approved demo risk and A+ into one cost-aware plan without provider actions',async()=>{
 const f=await authorizationFixture('BYBIT','crypto','PERSONAL'),x=f.evidence,p=f.plan;
 Object.assign(p.source,{source:BYBIT_SOURCE,provider:'BYBIT',identity:BYBIT_IDENTITY,priceBasis:BYBIT_BASIS,instrumentType:'USDT_PERPETUAL'});
 p.tp1=110;p.tp2=115;
 p.decision={schema:'bybit-decision/v1',entryKind:'CONDITIONAL',rank:1,rankReason:'Ranked observed market structure.',rewardR:2.5,maxSpreadBps:8,maxFundingBps:1,confirmedClose:100,rankExpiresAt:'2026-12-14T12:01:00.000Z'};
 p.provenance.planHash='';p.provenance.planHash=await aiOpportunityHash(p);validateAiOpportunityPlan(p);
 x.ai_opportunity.plan_hash=p.provenance.planHash;x.ai_opportunity.state.planHash=p.provenance.planHash;
 x.strategy_plan.provenance.ai_origin.planHash=p.provenance.planHash;
 x.signal.tp1=p.tp1;x.signal.tp2=p.tp2;x.strategy_plan.risk_proposal.tp1=p.tp1;x.strategy_plan.risk_proposal.tp2=p.tp2;
 x.ai_evidence.quote.identity='BYBIT:demo:BTCUSDT:USDT_PERPETUAL';x.ai_roster[0].source=BYBIT_SOURCE;
 Object.assign(f.sourceQuote,{provider:'BYBIT',identity:BYBIT_IDENTITY,priceBasis:BYBIT_BASIS,instrumentType:'USDT_PERPETUAL'});
 Object.assign(x.policy,{max_risk_per_trade_pct:3,max_portfolio_risk_pct:5,max_daily_drawdown_pct:6,max_total_drawdown_pct:15,max_open_positions_total:2,max_leverage_allowed:20});
 x.account.policy_preset='GROWTH';x.account.policy_overrides.base_policy=x.policy;x.assignment.risk_preference=3;
 Object.assign(x.account.policy_overrides.policy_configuration,{preset:'GROWTH',personalRiskProfile:'STANDARD',riskPerTradePct:3,maxOpenRiskPct:5,maxCorrelatedRiskPct:5,maxDailyDrawdownPct:6,maxTotalDrawdownPct:15,maxConcurrentPositions:2,maxLeverage:20});
 const policy=x.account.policy_overrides.ai_execution;
 Object.assign(policy,{risk_profile:AI_PERSONAL_DEMO_RISK_PROFILE,quality_profile:'A_PLUS_V1',source_mappings:[]});
 Object.assign(policy.personal_capital,buildAiPersonalDemoCapitalLimits(10000,100000));
 // These values mirror the native Bybit assembler, which reads the saved base.
 Object.assign(x.context.risk_profile,{max_risk_per_trade_pct:3,max_open_risk_pct:5,max_leverage:20});
 x.context.daily_drawdown.max_allowed_pct=6;x.context.total_drawdown.max_allowed_pct=15;
 Object.assign(x.ai_evidence.objective.risk,{approvedRiskPerTradePct:3,maximumPortfolioRiskAmount:500,providerRemainingRiskAmount:600,availablePositionSlots:2,dailyFloorAmount:9400,maximumFloorAmount:8500});
 const original=structuredClone(p),calls:string[]=[];let committed:any=null;
 const db={rpc:async(name:string,args:any)=>{
  calls.push(name);
  if(name==='load_production_account_authorization_input')return {data:structuredClone(x)};
  if(name==='commit_production_account_authorization'){committed=args;return {data:{id:args.p_decision.decisionId,decision:args.p_decision.decision}};}
  throw Error('UNEXPECTED_DATABASE_OR_PROVIDER_ACTION:'+name);
 }};
 await authorizeCanonicalAccountSignal(db,{customerId:x.account.customer_id,accountId:x.account.id,signalId:x.signal.id,idempotencyKey:'isolated-aggressive-a-plus'},AUTHORIZATION_NOW,{sourceQuote:f.sourceQuote,clock:()=>Date.parse(AUTHORIZATION_NOW)});
 const d=committed?.p_decision,position=d?.executionIntent?.positionPlan;
 assert.equal(d?.decision,'ALLOW',JSON.stringify(d));assert.equal(d.authorizedRiskPct,3);
 assert.deepEqual(d.aiPersonalRisk,{profile:AI_PERSONAL_DEMO_RISK_PROFILE,approvalId:policy.personal_capital.approvalId,capitalPolicyVersion:policy.personal_capital.scope.capitalPolicyVersion});
 assert.equal(d.aiAdmission.entryQuality.profile,'A_PLUS_V1');assert.equal(d.aiAdmission.entryQuality.eligible,true);
 assert.equal(d.aiAdmission.personalCapital.budget.newEntryRiskAmount,300);
 assert.ok(position.expected_risk_amount<=300&&position.expected_risk_amount>299);
 assert.ok(Math.abs(position.cost_reserve_amount-position.quantity*.11)<1e-8,'Native costs plus full funding reserve cover the whole quantity');
 assert.ok(Math.abs(position.expected_risk_amount-(position.quantity*Math.abs(position.entry_price-position.stop_loss)+position.cost_reserve_amount))<1e-8);
 assert.ok(position.leverage<=20);assert.equal(committed.p_execution_plan.status,'PLANNED');
 assert.equal(committed.p_execution_plan.ai_management.planHash,p.provenance.planHash);assert.deepEqual(p,original);
 assert.deepEqual(calls,['load_production_account_authorization_input','commit_production_account_authorization']);
});
