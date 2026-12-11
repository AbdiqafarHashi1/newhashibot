import {test} from 'node:test';
import assert from 'node:assert/strict';
import {previewHyroInstant,type HyroInstantEvidence} from '../../supabase/functions/_shared/crypto-hyro-instant-policy.ts';
import type {CycleState,CycleObservation} from '../../supabase/functions/_shared/crypto-prop-cycle-preview.ts';
const now=Date.parse('2026-12-11T12:00:00Z');
const s:CycleState={accountId:'a',contractId:'c',cycleId:'cy',cycleStartBalance:10000,initialBalance:10000,dailyStartBalance:10000,peakEquity:10500,state:'ACTIVE'};
const o:CycleObservation={accountId:'a',contractId:'c',observedAt:now,balance:10000,equity:10000,openStopRiskCash:0,positions:0,pendingOrders:0,bookedCycleProfit:0};
const e:HyroInstantEvidence={accountId:'a',contractId:'c',verifiedAt:now,contractVerified:true,automationPermissionVerified:true,dayStartEquity:10000,providerFloor:9500,usedMargin:0,grossNotional:0,warnings:0,qualifyingDays:[],firstPayoutCompleted:false,verifiedPayoutSplit:.8};
test('Hyro preview fails closed without contract and permission',()=>{
 assert.equal(previewHyroInstant(s,o,{...e,automationPermissionVerified:false},now).riskPct,0);
 assert.equal(previewHyroInstant(s,o,e,now).action,'PREVIEW_ENTRY');
 assert.equal(previewHyroInstant(s,o,{...e,usedMargin:2500},now).riskPct,0);
 assert.equal(previewHyroInstant(s,{...o,equity:9799},{...e,dayStartEquity:10100},now).state,'BREACH_LOCKED');
 assert.equal(previewHyroInstant(s,{...o,equity:9499},{...e,dayStartEquity:9600},now).state,'BREACH_LOCKED');
});
test('settled cycle needs qualifying days for first payout review, never payout authority',()=>{
 const settled={...o,balance:10310,equity:10310,bookedCycleProfit:310};
 assert.equal(previewHyroInstant(s,settled,e,now).payoutReview,false);
 assert.equal(previewHyroInstant(s,settled,{...e,qualifyingDays:['2026-12-09','2026-12-09','2026-12-10']},now).payoutReview,false);
 const result=previewHyroInstant(s,settled,{...e,qualifyingDays:['2026-12-09','2026-12-10','2026-12-11']},now);
 assert.equal(result.state,'PAYOUT_LOCKED');
 assert.equal(result.payoutReview,true);
 assert.equal(result.riskPct,0);
});

test('a locked Instant cycle can later become eligible for review without restarting trading',()=>{
 const locked={...s,state:'PAYOUT_LOCKED' as const};
 const settled={...o,balance:10310,equity:10310,bookedCycleProfit:310};
 const verified={...e,qualifyingDays:['2026-12-09','2026-12-10','2026-12-11']};
 const r=previewHyroInstant(locked,settled,verified,now);
 assert.equal(r.payoutReview,true);assert.equal(r.riskPct,0);assert.equal(r.action,'HOLD');
 assert.equal(previewHyroInstant(locked,{...settled,pendingOrders:1},verified,now).payoutReview,false);
 assert.equal(previewHyroInstant(locked,{...settled,bookedCycleProfit:200},verified,now).payoutReview,false);
});
