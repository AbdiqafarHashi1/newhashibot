import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {aiExecutionFundingReserveBps} from '../../supabase/functions/_shared/ai-bybit-funding.ts';

const NOW=Date.parse('2026-12-19T00:00:20Z'),AT=new Date(NOW-5000).toISOString();
const account='33333333-3333-4333-8333-333333333333',customer='44444444-4444-4444-8444-444444444444',signal='55555555-5555-4555-8555-555555555555';
function fixture(){
 const plan:any={id:signal,origin:'STRATEGY_GPT',sourceSymbol:'ADAUSDT',source:{provider:'BYBIT',source:'BYBIT_LINEAR_KLINES',instrumentType:'USDT_PERPETUAL'},timeframe:'5m',maxHoldBars:12,decision:{schema:'bybit-decision/v1',maxFundingBps:30}};
 const cost={observedAt:AT,costPerQuantity:0.0002104,source:'SIGNED_ACCOUNT_FEE_AND_NATIVE_BID_ASK',funding:{schema:'bybit-native-funding/v1',symbol:'ADAUSDT',observedAt:AT,rate:0.0001,nextFundingAt:new Date(NOW+2*3600000).toISOString(),intervalMinutes:480}};
 const evidence={account:{id:account,customer_id:customer,provider:'bybit',environment:'demo'},ai_opportunity:{plan},contract:{kind:'CRYPTO',account_currency:'USDT',quote_currency:'USDT',contract_multiplier:1,quote_to_account_conversion:1},ai_evidence:{cost,quote:{ask:.1315,identity:'BYBIT:demo:ADAUSDT:USDT_PERPETUAL',instrumentType:'USDT_PERPETUAL',priceBasis:'BID_ASK',quoteCurrency:'USDT',observedAt:AT}}};
 const decision={aiAdmission:{capital:{costPerQuantity:cost.costPerQuantity}},executionIntent:{positionPlan:{quantity:50,cost_reserve_amount:50*cost.costPerQuantity,expected_risk_amount:50*(.1315-.131265714+cost.costPerQuantity),entry_price:.1315,stop_loss:.131265714}}};
 return {plan,cost,evidence,decision};
}
async function setup(){
 const db=new PGlite();
 // Isolate the funding commit/claim boundary; existing authority gates are a
 // precondition, represented by the controllable prior-entry predicate here.
 await db.exec(`create role anon;create role authenticated;create role service_role;create schema hashibot_private;
  create function fixture_now() returns timestamptz language sql as $$select current_setting('fixture.at')::timestamptz$$;
  set fixture.at='2026-12-19T00:00:20Z';set fixture.prior_allowed='true';
  create table execution_account_policy_decisions(id text,customer_id uuid,execution_account_id uuid,signal_id uuid,decision_evidence jsonb);
  create table certified_runtime_artifacts(account_id text,execution_plan jsonb);
  create table ai_opportunity_plans(id uuid,plan jsonb);
  create function public.assert_ai_execution_lineage(jsonb) returns void language plpgsql as $$begin return;end$$;
  create function public.assert_ai_execution_commit(p_evidence jsonb,p_decision jsonb,p_plan jsonb) returns void language plpgsql as $$begin perform public.assert_ai_execution_lineage(p_evidence);end$$;
  create function public.ai_certified_entry_current(text,text) returns boolean language sql as $$select current_setting('fixture.prior_allowed')::boolean$$;
  create function public.load_ai_execution_authorization_input(uuid,uuid,uuid) returns jsonb language sql as $$select current_setting('fixture.evidence')::jsonb$$;`);
 await db.exec(readFileSync('supabase/migrations/20261219005708_strategy_funding_horizon_reserve.sql','utf8').replaceAll('clock_timestamp()','public.fixture_now()'));
 const row=async(sql:string,args:any[]=[]) => (await db.query<any>(sql,args)).rows[0];
 return {db,row};
}
test('SQL and TypeScript agree on zero, exact-boundary, short-interval and swing funding reserves',async()=>{
 const {db,row}=await setup();try{
  for(const [frame,bars,nextMs,interval,rate]of [['5m',12,3600001,480,.0001],['5m',12,3600000,480,.0001],['5m',12,60000,60,-.0001],['15m',48,60000,480,.0001],['1h',72,60000,480,-.0001]]as const){
   const {plan,cost}=fixture();plan.timeframe=frame;plan.maxHoldBars=bars;cost.funding.nextFundingAt=new Date(NOW+nextMs).toISOString();cost.funding.intervalMinutes=interval;cost.funding.rate=rate;
   const result=await row('select hashibot_private.ai_bybit_native_funding_reserve($1,$2,fixture_now()) reserve',[JSON.stringify(plan),JSON.stringify(cost)]);
   assert.equal(Number(result.reserve),aiExecutionFundingReserveBps(plan,cost,NOW));
  }
  const {plan,cost}=fixture();plan.timeframe='1h';plan.maxHoldBars=72;cost.funding.rate=.001;
  await assert.rejects(row('select hashibot_private.ai_bybit_native_funding_reserve($1,$2,fixture_now())',[JSON.stringify(plan),JSON.stringify(cost)]),/FUNDING_CEILING_EXCEEDED/);
 }finally{await db.close();}
});
test('authorization commit requires current funding and enough exact-quantity cost/risk reserve',async()=>{
 const {db,row}=await setup();try{
  const x=fixture();const commit=(e:any=x.evidence,d:any=x.decision)=>row('select public.assert_ai_execution_commit($1,$2,\'{}\')',[JSON.stringify(e),JSON.stringify(d)]);
  await commit();
  for(const key of ['funding','costPerQuantity']){const e:any=structuredClone(x.evidence);delete e.ai_evidence.cost[key];await assert.rejects(commit(e),/NATIVE_FUNDING/);}
  for(const key of ['rate','observedAt','nextFundingAt','intervalMinutes','symbol']){const e:any=structuredClone(x.evidence);delete e.ai_evidence.cost.funding[key];await assert.rejects(commit(e),/NATIVE_FUNDING/);}
  for(const key of ['quantity','cost_reserve_amount','expected_risk_amount']){const d:any=structuredClone(x.decision);delete d.executionIntent.positionPlan[key];await assert.rejects(commit(x.evidence,d),/NATIVE_FUNDING/);}
  const changed=structuredClone(x.evidence);changed.ai_evidence.cost.funding.nextFundingAt=new Date(NOW+60000).toISOString();
  await assert.rejects(commit(changed),/FUNDING_RESERVE_CHANGED/);
  const increased=structuredClone(x.decision),allIn=x.cost.costPerQuantity+.1315*.0001;
  increased.aiAdmission.capital.costPerQuantity=allIn;increased.executionIntent.positionPlan.cost_reserve_amount=50*allIn;increased.executionIntent.positionPlan.expected_risk_amount=50*(.1315-.131265714+allIn);
  await commit(changed,increased);
  await db.exec("set fixture.at='2026-12-19T00:00:46Z'");await assert.rejects(commit(),/NATIVE_FUNDING_REQUIRED/);
 }finally{await db.close();}
});
test('final native claim preserves earlier gates and rejects missing, stale or increased reserve without resizing',async()=>{
 const {db,row}=await setup();try{
  const x=fixture();await db.query('insert into execution_account_policy_decisions values($1,$2,$3,$4,$5)',['decision-1',customer,account,signal,JSON.stringify(x.decision)]);
  await db.query('insert into certified_runtime_artifacts values($1,$2)',[account,JSON.stringify({execution_plan_id:'plan-1',risk_decision:{decision_id:'decision-1'}})]);
  await db.query('insert into ai_opportunity_plans values($1,$2)',[signal,JSON.stringify(x.plan)]);
  const evidence=async(e:any)=>db.query("select set_config('fixture.evidence',$1,false)",[JSON.stringify(e)]);
  const claim=async()=>(await row('select ai_certified_entry_current($1,$2) ok',['plan-1',account])).ok;
  await evidence(x.evidence);assert.equal(await claim(),true);
  const changed=structuredClone(x.evidence);changed.ai_evidence.cost.funding.nextFundingAt=new Date(NOW+60000).toISOString();await evidence(changed);assert.equal(await claim(),false);
  await evidence(x.evidence);await db.exec("set fixture.prior_allowed='false'");assert.equal(await claim(),false);
  await db.exec("set fixture.prior_allowed='true';set fixture.at='2026-12-19T00:00:46Z'");assert.equal(await claim(),false);
  for(const role of ['anon','authenticated','service_role'])assert.equal((await row("select has_function_privilege($1,'hashibot_private.ai_bybit_native_funding_reserve(jsonb,jsonb,timestamptz)','EXECUTE') ok",[role])).ok,false);
 }finally{await db.close();}
});
