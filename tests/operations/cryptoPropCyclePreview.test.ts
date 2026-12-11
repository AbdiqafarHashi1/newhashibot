import test from 'node:test';
import assert from 'node:assert/strict';
import {previewCryptoPropCycle,type CycleRules,type CycleState,type CycleObservation} from '../../supabase/functions/_shared/crypto-prop-cycle-preview.ts';
const now=1800000000000;
const rules:CycleRules={provider:'fixture',contractId:'contract',accountId:'a',mode:'INSTANT',targetPct:3,maxRiskPct:.35,dailyLossPct:3,totalLossPct:6,drawdown:'TRAILING',providerFloor:23500,verifiedAt:now};
const state:CycleState={accountId:'a',contractId:'contract',cycleId:'cycle-1',cycleStartBalance:25000,initialBalance:25000,dailyStartBalance:25000,peakEquity:25000,state:'ACTIVE'};
const obs:CycleObservation={accountId:'a',contractId:'contract',observedAt:now,balance:25000,equity:25000,openStopRiskCash:0,positions:0,pendingOrders:0,bookedCycleProfit:0};
test('instant preview uses stricter verified provider loss floor and caps risk by headroom',()=>{
 assert.equal(previewCryptoPropCycle(rules,state,obs,now).riskPct,.35);
 const tight={...obs,equity:24260,openStopRiskCash:8};
 assert.ok(Math.abs(previewCryptoPropCycle(rules,state,tight,now).riskPct*24260/100-1)<1e-8);
 assert.equal(previewCryptoPropCycle(rules,state,{...tight,openStopRiskCash:9},now).reason,'NO_RISK_HEADROOM');
 assert.equal(previewCryptoPropCycle({...rules,providerFloor:24500},state,{...obs,equity:24499,positions:1},now).state,'BREACH_LOCKED');
});
test('payout target requires booked and marked profit, then settled flat evidence',()=>{
 const reached={...obs,balance:25750,equity:25750,bookedCycleProfit:750};
 const marked={...state,peakEquity:25750};
 assert.equal(previewCryptoPropCycle(rules,marked,{...reached,bookedCycleProfit:0},now).action,'PREVIEW_ENTRY');
 assert.equal(previewCryptoPropCycle(rules,marked,{...reached,positions:1},now).state,'CLOSING');
 assert.equal(previewCryptoPropCycle(rules,marked,reached,now).state,'PAYOUT_LOCKED');
 assert.equal(previewCryptoPropCycle(rules,{...marked,state:'CLOSING'},{...reached,balance:25700,equity:25700,bookedCycleProfit:700},now).reason,'TARGET_SETTLEMENT_SHORTFALL');
 assert.equal(previewCryptoPropCycle(rules,{...marked,state:'PAYOUT_LOCKED'},reached,now).action,'HOLD');
});
test('funded five percent policy can be represented separately from the measured Cell47 harvest baseline',()=>{
 const funded={...rules,mode:'FUNDED' as const,targetPct:5,drawdown:'STATIC' as const};
 assert.equal(previewCryptoPropCycle(funded,{...state,peakEquity:26250},{...obs,balance:26250,equity:26250,bookedCycleProfit:1250},now).state,'PAYOUT_LOCKED');
});
test('missing or stale contract evidence and unowned observations fail closed',()=>{
 assert.equal(previewCryptoPropCycle({...rules,verifiedAt:now-8*86400000},state,obs,now).action,'HOLD');
 assert.equal(previewCryptoPropCycle(rules,state,{...obs,accountId:'other'},now).action,'HOLD');
 assert.equal(previewCryptoPropCycle(rules,state,{...obs,observedAt:now-60001},now).action,'HOLD');
 assert.equal(previewCryptoPropCycle(rules,state,{...obs,pendingOrders:1},now).reason,'RECONCILIATION_REQUIRED');
});
