import test from 'node:test';
import assert from 'node:assert/strict';
import {observedAiBybitFunding,aiExecutionFundingReserveBps} from '../../supabase/functions/_shared/ai-bybit-funding.ts';
import type {AiOpportunityPlan} from '../../supabase/functions/_shared/ai-opportunity-contract.ts';

const NOW=Date.parse('2026-12-19T00:00:20Z'),AT=new Date(NOW-5000).toISOString();
export function fundingFixture(){
 const plan={origin:'STRATEGY_GPT',sourceSymbol:'ADAUSDT',source:{provider:'BYBIT',source:'BYBIT_LINEAR_KLINES',instrumentType:'USDT_PERPETUAL'},timeframe:'5m',maxHoldBars:12,decision:{schema:'bybit-decision/v1',maxFundingBps:30}} as AiOpportunityPlan;
 const cost={observedAt:AT,costPerQuantity:0.0002104,funding:{schema:'bybit-native-funding/v1',symbol:'ADAUSDT',observedAt:AT,rate:0.0001,nextFundingAt:new Date(NOW+2*3600000).toISOString(),intervalMinutes:480}};
 return {plan,cost,now:NOW};
}
test('native funding receipt requires a complete current exact-contract ticker and interval',()=>{
 const ticker={symbol:'ADAUSDT',fundingRate:'-0.0001',nextFundingTime:String(NOW+3600000)},instrument={symbol:'ADAUSDT',status:'Trading',contractType:'LinearPerpetual',quoteCoin:'USDT',settleCoin:'USDT',fundingInterval:480};
 const receipt=observedAiBybitFunding('ADAUSDT',ticker,instrument,AT,NOW);assert.equal(receipt.rate,-0.0001);assert.equal(receipt.intervalMinutes,480);
 for(const changed of [{...ticker,fundingRate:''},{...ticker,fundingRate:null},{...ticker,nextFundingTime:String(NOW-1)},{...ticker,symbol:'LINKUSDT'}])assert.throws(()=>observedAiBybitFunding('ADAUSDT',changed,instrument,AT,NOW),/NATIVE_FUNDING_REQUIRED/);
 assert.throws(()=>observedAiBybitFunding('ADAUSDT',ticker,{...instrument,fundingInterval:0},AT,NOW),/NATIVE_FUNDING_REQUIRED/);
 assert.throws(()=>observedAiBybitFunding('ADAUSDT',ticker,instrument,AT,NOW+30000),/NATIVE_FUNDING_REQUIRED/);
});
test('a scalp before the next settlement reserves zero rather than the30bp ceiling',()=>{
 const {plan,cost,now}=fundingFixture(),unchanged=JSON.stringify(cost);
 assert.equal(aiExecutionFundingReserveBps(plan,cost,now),0);assert.equal(JSON.stringify(cost),unchanged);
 const stopRisk=0.1315-0.131265714,profit=0.1325-0.1315;
 const actualCost=cost.costPerQuantity+0.1315*aiExecutionFundingReserveBps(plan,cost,now)/10000;
 assert.ok((profit-actualCost)/(stopRisk+actualCost)>1);
 assert.ok((profit-actualCost-0.1315*.003)/(stopRisk+actualCost+0.1315*.003)<1,'charging a maximum as an actual cost would falsely reject this full target');
});
test('inclusive settlement boundaries and multiple swing settlements retain adverse funding and the ceiling',()=>{
 const {plan,cost,now}=fundingFixture();cost.funding.nextFundingAt=new Date(now+3600000).toISOString();
 assert.equal(aiExecutionFundingReserveBps(plan,cost,now),1);
 cost.funding.rate=-0.0001;assert.equal(aiExecutionFundingReserveBps(plan,cost,now),1);
 plan.timeframe='1h';plan.maxHoldBars=72;assert.equal(aiExecutionFundingReserveBps(plan,cost,now),9);
 cost.funding.rate=.001;assert.throws(()=>aiExecutionFundingReserveBps(plan,cost,now),/FUNDING_CEILING_EXCEEDED/);
});
test('missing, stale, crossed, cross-symbol and future funding receipts fail closed',()=>{
 const {plan,cost,now}=fundingFixture();
 for(const mutate of [(c:any)=>delete c.funding,(c:any)=>c.funding.symbol='LINKUSDT',(c:any)=>c.funding.observedAt=new Date(now+1).toISOString(),(c:any)=>c.funding.nextFundingAt=new Date(now).toISOString(),(c:any)=>c.funding.rate='0.0001',(c:any)=>c.funding.intervalMinutes=480.5]){
  const changed=structuredClone(cost);mutate(changed);assert.throws(()=>aiExecutionFundingReserveBps(plan,changed,now),/NATIVE_FUNDING_REQUIRED/);
 }
 assert.throws(()=>aiExecutionFundingReserveBps(plan,cost,now+30001),/NATIVE_FUNDING_REQUIRED/);
});
test('original AI plans retain their existing declared funding reserve',()=>{
 const {plan,now}=fundingFixture();plan.origin='AI_ORIGIN';assert.equal(aiExecutionFundingReserveBps(plan,{},now),30);
 delete plan.decision;assert.equal(aiExecutionFundingReserveBps(plan,{},now),0);
});
