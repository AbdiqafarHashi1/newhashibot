import test from 'node:test';
import assert from 'node:assert/strict';
import {cell47ReservedStopRisk,cell47ExecutionRisk,cell47AccountPlan,type Cell47AccountSnapshot} from '../../supabase/functions/_shared/cell47-planner.ts';
const s:Cell47AccountSnapshot={equity:25000,balance:25000,startingBalance:25000,dayOpenBalance:25000,grossNotional:0,pendingEntries:0,openSymbols:[],fundedReduced:false,recentClosed:[],bookedMonthProfit:0,monthEnd:false,monthLocked:false,now:1800000000000};
test('provider dispatch caps new risk within both loss limits after owned stop exposure',()=>{
 const requested=cell47AccountPlan('CFT_2STEP','PHASE_1',s).risk;
 assert.equal(cell47ExecutionRisk('CFT_2STEP',s,requested,0),requested);
 const near={...s,equity:24100,balance:24100};
 const remaining=.9*(24100-24050);
 assert.ok(Math.abs(cell47ExecutionRisk('CFT_2STEP',near,requested,20)*24100-(remaining-20))<1e-8);
 assert.equal(cell47ExecutionRisk('CFT_2STEP',near,requested,remaining),0);
});
test('remaining stop loss includes unrealized gains at risk for both directions',()=>{
 const long=cell47ReservedStopRisk([{side:1,mark:110,stop:105,units:2}]);
 const short=cell47ReservedStopRisk([{side:-1,mark:100,stop:105,units:2}]);
 assert.ok(long>10&&short>10);
 assert.equal(cell47ReservedStopRisk([]),0);
 for(const stop of [0,NaN,112])assert.throws(()=>cell47ReservedStopRisk([{side:1,mark:110,stop,units:2}]),/OPEN_STOP_EVIDENCE/);
 assert.throws(()=>cell47ExecutionRisk('CFT_2STEP',s,.01,NaN),/HEADROOM_EVIDENCE/);
});
test('static guard and funded payout baseline are not replaced by the headroom calculation',()=>{
 assert.equal(cell47AccountPlan('CFT_2STEP','FUNDED',{...s,equity:22800,balance:22800}).reason,'STATIC_GUARD');
 assert.equal(cell47AccountPlan('CFT_2STEP','FUNDED',{...s,equity:26000,balance:26000}).reason,'PAYOUT_HARVEST');
 assert.equal(cell47ExecutionRisk('CFT_2STEP',{...s,equity:22800},.0055,0),0);
});
