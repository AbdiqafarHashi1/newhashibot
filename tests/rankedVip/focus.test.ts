import test from 'node:test';
import assert from 'node:assert/strict';
import {study,type Study,type Mark} from '../../scripts/ranked-vip/prop-study.ts';
import {focusTen,entryHold,instrumentName,shortlisted} from '../../supabase/functions/_shared/vip-focus.ts';
import {deferRoutineReview,condenseReview} from '../../supabase/functions/_shared/vip-review-budget.ts';
import {evaluateSetup} from '../../supabase/functions/_shared/ranked-vip.ts';
const c={side:'buy',sourceSymbol:'XAUUSDT',strategyId:'BREAKOUT_RETEST',timeframe:'15m',
 atr:2,stop:98,tp1:108,confirmedAt:3,confirmationBoundary:100,evidence:{breakoutAt:1}} as const;
const bars=[{open:99,high:102,low:98,close:101,at:1},{open:101,high:102,low:100.5,close:101.5,at:2},
 {open:100.2,high:101.9,low:99.9,close:101.6,at:3}];
test('ten instruments only, correct gold/session frames and isolated silver',()=>{
 assert.equal(new Set(focusTen).size,10);
 for(const name of ['XAUUSD.s','XAUUSDT','XAU_USD'])assert.equal(instrumentName(name),'XAUUSD');
 assert.ok(shortlisted('forex','XAUUSD.s','GOLD_SESSION_RETEST','15m'));
 assert.ok(shortlisted('forex','XAUUSDT','GOLD_4H_RECLAIM','1h'));
 assert.ok(shortlisted('forex','XAG_USD','BREAKOUT_RETEST','15m'));
 assert.ok(!shortlisted('forex','XAGUSD','FX_SESSION_RETEST','15m'));
 assert.ok(!shortlisted('forex','USDZAR.s','BREAKOUT_RETEST','15m'));
 assert.ok(shortlisted('forex','XAUUSDT','BREAKOUT_RETEST','5m'));
 assert.ok(!shortlisted('crypto','BTCUSDT','BREAKOUT_SUSTAINED_RETEST','5m'));
 assert.ok(shortlisted('crypto','BTCUSDT','TREND_PULLBACK','15m'));
});
test('gold checks first defended retest, prior target touches and 1.25R minimum',()=>{
 assert.equal(entryHold(c,bars,101.6,1.25),null);
 assert.equal(entryHold(c,bars,101.6,1.249),'GOLD_NET_ROOM');
 for(const change of [{high:108},{low:100.2}]){
  assert.equal(entryHold(c,[bars[0],{...bars[1],...change},bars[2]],101.6,1.4),'GOLD_FIRST_RETEST_REQUIRED');
 }
 assert.equal(entryHold({...c,evidence:undefined},bars,101.6,2),'GOLD_FIRST_RETEST_REQUIRED');
 assert.equal(entryHold(c,[...bars.slice(0,2),{...bars[2],high:106}],101.6,2),'GOLD_VOLATILITY_OR_CLOSE');
 assert.equal(entryHold(c,bars,102.2,2),'LATE_ENTRY');
 assert.equal(entryHold(c,bars,100,2),'ENTRY_NO_LONGER_DEFENDED');
 assert.equal(entryHold(c,bars.slice(0,2),101.6,2),'ENTRY_NO_LONGER_DEFENDED');
});
test('symmetric short trigger and crypto overrun',()=>{
 const short=bars.map(x=>({...x,open:200-x.open,close:200-x.close,high:200-x.low,low:200-x.high}));
 const idea={...c,side:'sell',stop:102,tp1:92} as const;
 assert.equal(entryHold(idea,short,98.4,1.4),null);
 assert.equal(entryHold(idea,short,97.8,1.4),'LATE_ENTRY');
 assert.equal(entryHold({...c,sourceSymbol:'BTCUSDT',tp1:101.85},bars,101.6,1.1),'OBJECTIVE_ALREADY_TOUCHED');
});
test('verified four-hour reclaim does not require a second unrelated one-hour wick',()=>{
 const h=3600000;
 const ok=evaluateSetup({...c,strategyId:'GOLD_4H_RECLAIM',market:'forex',timeframe:'1h',track:'SWING',confirmedAt:4*h},
  [1,2,3,4].map(i=>({...bars[2],at:i*h})),{eligible:true,entryPrice:101.6,netRewardR:1.6,modeledCostPerUnit:.05},
  {XAUUSDT:.01,EURUSDUSDT:.01,USDJPYUSDT:-.02},{decision:'APPROVE',rank:1});
 assert.equal(ok.reason,'QUALIFIED');
});
test('review deferral requires current complete coverage and renews sooner for a candidate',()=>{
 for(const [minutes,urgent,complete,expected] of [[45,false,true,true],[46,false,true,false],[30,false,false,false],
 [10,false,true,true],[40,true,true,false],[10,true,true,false],[6,false,true,false],[-1,false,true,false],[NaN,false,true,false]] as const){
  assert.equal(deferRoutineReview(minutes*60000,urgent,complete),expected);
 }
});
test('compact review preserves instruction order, zero, false, null and nested facts',()=>{
 const data={observations:[{id:'a',facts:{low:0,active:false}},{id:'b',facts:{high:7}}],
 setupPolicy:{structure:[{id:1,pressure:{strength:0},tape:{active:false}},{id:2}]}};
 const output=condenseReview(data as unknown as Parameters<typeof condenseReview>[0]);
 assert.deepEqual(output.factFields,['active','high','low']);
 assert.deepEqual(output.observations.map(x=>x.facts),[[false,null,0],[null,7,null]]);
 assert.deepEqual(output.setupPolicy.structureFields,['id','pressure.strength','tape.active']);
 assert.deepEqual(output.setupPolicy.structure,[[1,0,false],[2,null,null]]);
 assert.equal(data.observations[0].facts.low,0);
});
const mark=(day:string,balance=2500000,opened=true):Mark=>({day,second:1,balance,flat:true,opened,floating:0});
const initial={...mark('2026-12-27',2500000,false),second:0};
const series=(day:number,n:number,profit:number)=>[ {...initial,day:'2027-01-'+String(day).padStart(2,'0')},
 ...Array.from({length:n},(_,i)=>mark('2027-01-'+String(day+i).padStart(2,'0'),2500000+(i+1)*profit)) ];
const trial=(marks:Mark[],asOfDay='2027-01-09'):Study=>({model:'TRIAL',asOfDay,cycleEnd:'2027-01-09',phases:[{marks}]});
test('free trial separate 3 days, earlier cycle bound, expiry and flat condition',()=>{
 const a=series(1,3,42000);
 assert.equal(study(trial(a)).allTargetsObserved,true);
 assert.equal(study(trial(series(1,2,70000))).allTargetsObserved,false);
 assert.equal(study(trial([...a.slice(0,3),{...a[3],flat:false}],'2027-01-03')).allTargetsObserved,false);
 assert.equal(study(trial([initial,mark('2026-12-27')])).result[0].finalDay,'2027-01-09');
 assert.equal(study(trial([initial],'2027-01-10')).result[0].status,'EXPIRED');
 assert.throws(()=>study({...trial(a),phases:[{marks:a},{marks:a}]}),/WRONG_MODEL/);
});
test('two-step requires 5 days in each phase and a fresh ledger',()=>{
 const marks=series(1,5,40000),phase2=series(7,5,25000);
 const x:Study={model:'STELLAR_TWO_STEP',asOfDay:'2027-01-11',phases:[{marks}]};
 assert.equal(study(x).allTargetsObserved,false);
 assert.equal(study({...x,phases:[{marks},{marks:phase2}]}).allTargetsObserved,true);
 assert.throws(()=>study({...x,phases:[{marks},{marks:phase2.slice(1)}]}),/FRESH_START/);
 assert.throws(()=>study({...x,phases:[{marks:marks.slice(0,5)},{marks:phase2}]}),/INCOMPLETE/);
});
test('phase risk includes open losses, midnight reset, total drawdown and irreversible breach',()=>{
 const open={...mark('2026-12-27',2550000),flat:false,floating:-125000};
 const roll={...open,day:'2026-12-28',second:0,opened:false};
 assert.throws(()=>study(trial([initial,open])),/ROLLOVER/);
 const loss=study(trial([initial,open,roll,mark('2026-12-28',2650000),mark('2026-12-29',2700000)]));
 assert.equal(loss.result[0].status,'LIMIT_TOUCHED');
 assert.equal(loss.result[0].minimumDailyRoomUSD,0);
 assert.equal(study(trial(series(1,3,-90000))).result[0].status,'LIMIT_TOUCHED');
 assert.equal(study(trial(series(1,1,-100000))).result[0].status,'NEAR_LIMIT');
 assert.throws(()=>study(trial([initial,mark('2026-12-27',NaN)])),/INVALID_MARK/);
 assert.throws(()=>study(trial([initial,initial])),/INVALID_MARK/);
});
