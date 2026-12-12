import test from 'node:test';
import assert from 'node:assert/strict';
import {FTMO_RESET,FUNDEDNEXT_RESET_SCENARIOS,knownHorizonAdmission,nextResetAt,resetDayKey,simulateSequentialPhase,type PhaseModelOptions,type SequentialTrade} from '../../scripts/research/phase3/sequential-shortlist-model.ts';

const H=3600000,DAY=24*H,at=(s:string)=>Date.parse(s),start=at('2026-06-01T00:00:00Z');
const utc={id:'TEST_UTC',description:'Unit-test clock',fixedOffsetMinutes:0};
const options=(overrides:Partial<PhaseModelOptions>={}):PhaseModelOptions=>({initial:10000,start,deadline:start+30*DAY,riskPct:1,reset:utc,maxHoldMsById:{gold:6*H},review:s=>({state:'RESEARCH_ENTRY_CANDIDATE',maximumFloor:9000,dailyFloor:s.dayOpenBalance-500,riskHeadroom:125}),...overrides});
const trade=(offset:number,netR=1,maeR=.5,duration=H):SequentialTrade=>({id:'gold',symbol:'XAUUSD',start:start+offset,end:start+offset+duration,netR,maeR,costR:.05});

test('admission uses the known maximum horizon, irrespective of eventual early or late exit',()=>{
 const nearReset=trade(20*H,1,.5,H/2),laterExit={...nearReset,end:nearReset.start+6*H};
 const early=simulateSequentialPhase([nearReset],options()),late=simulateSequentialPhase([laterExit],options());
 assert.equal(early.closed,0);assert.equal(late.closed,0);assert.equal(early.blockedReset,1);assert.equal(late.blockedReset,1);
 const nearDeadline=trade(12*H,1,.5,H/2),deadline=nearDeadline.start+2*H;
 const a=simulateSequentialPhase([nearDeadline],options({deadline}));
 const b=simulateSequentialPhase([{...nearDeadline,end:nearDeadline.start+6*H}],options({deadline}));
 assert.equal(a.closed,0);assert.equal(b.closed,0);assert.equal(a.blockedHorizon,1);assert.equal(b.blockedHorizon,1);
 assert.equal(knownHorizonAdmission(start+18*H,start,start+DAY,6*H,utc),true);
 assert.equal(knownHorizonAdmission(start+18*H+1,start,start+DAY,6*H,utc),false);
});

test('FTMO clock follows Prague DST; FundedNext offset sensitivities remain distinct',()=>{
 assert.equal(nextResetAt(at('2026-03-28T23:00:00Z'),FTMO_RESET),at('2026-03-29T22:00:00Z'));
 assert.equal(nextResetAt(at('2026-10-24T22:00:00Z'),FTMO_RESET),at('2026-10-25T23:00:00Z'));
 const [plus2,plus3]=FUNDEDNEXT_RESET_SCENARIOS;
 const entry=at('2026-06-01T15:30:00Z');
 assert.equal(knownHorizonAdmission(entry,start,start+DAY,6*H,plus2),true);
 assert.equal(knownHorizonAdmission(entry,start,start+DAY,6*H,plus3),false);
 assert.equal(resetDayKey(at('2026-06-01T21:30:00Z'),plus2),'2026-06-01');
 assert.equal(resetDayKey(at('2026-06-01T21:30:00Z'),plus3),'2026-06-02');
});

test('whole-trade MAE changes stress diagnostics only, never cash, entry count or pass',()=>{
 const ledger=[trade(8*H),trade(10*H)],ordinary=simulateSequentialPhase(ledger,options());
 const stress=simulateSequentialPhase(ledger.map(t=>({...t,maeR:20})),options());
 assert.equal(stress.closed,ordinary.closed);assert.equal(stress.netReturnPct,ordinary.netReturnPct);
 assert.equal(stress.passAt,ordinary.passAt);assert.equal(stress.modeledBookedFirmBreach,false);
 assert.equal(stress.internalPeakStop,false);assert.equal(stress.internalDailyLockDays,0);
 assert.equal(stress.stressFirmFloorCross,true);assert.equal(stress.stressInternalFloorCross,true);
 assert.ok(stress.maxStressDrawdownPct>ordinary.maxStressDrawdownPct);
});

test('booked firm-floor, internal peak and daily lock outcomes are distinct',()=>{
 const internal=simulateSequentialPhase([trade(8*H,-3,3.1),trade(DAY+8*H,-3,3.1),trade(2*DAY+8*H,-3,3.1)],options());
 assert.equal(internal.internalPeakStop,true);assert.equal(internal.modeledBookedFirmBreach,false);
 const firm=simulateSequentialPhase([trade(8*H,-11,12)],options());
 assert.equal(firm.modeledBookedFirmBreach,true);assert.equal(firm.providerBreachVerified,false);
 const daily=simulateSequentialPhase([trade(8*H,-2.1,3),trade(10*H,10),trade(DAY+8*H,1)],options());
 assert.equal(daily.closed,2);assert.equal(daily.internalDailyLockDays,1);
 assert.equal(daily.internalPeakStop,false);assert.equal(daily.modeledBookedFirmBreach,false);
});

test('each phase starts with fresh balance, day count and gross-positive-profit history',()=>{
 const ledger=Object.freeze([Object.freeze(trade(8*H,1)),Object.freeze(trade(10*H,-.5)),Object.freeze(trade(DAY+8*H,1))]);
 const seen:{balance:number;tradingDays:number;gross:number}[]=[];
 const base=options(),o=options({review:(s,t)=>{seen.push({balance:s.balance,tradingDays:s.tradingDays,gross:s.grossPositiveCycleProfit});return base.review(s,t);}});
 const first=simulateSequentialPhase(ledger,o),firstCallCount=seen.length;
 const second=simulateSequentialPhase(ledger,o);
 assert.deepEqual(second,first);assert.deepEqual(seen[0],{balance:10000,tradingDays:0,gross:0});
 assert.deepEqual(seen[firstCallCount],seen[0]);
 assert.ok(first.grossPositiveCycleProfit>first.netReturnPct*100);
 assert.equal(ledger[0].netR,1);
});

test('unknown or incompatible holding horizons fail explicitly rather than silently altering samples',()=>{
 assert.throws(()=>simulateSequentialPhase([trade(8*H,1,.5,7*H)],options()),/INVALID_SEQUENTIAL_TRADE/);
 assert.throws(()=>simulateSequentialPhase([{...trade(8*H),id:'unregistered'}],options()),/INVALID_SEQUENTIAL_TRADE/);
});
