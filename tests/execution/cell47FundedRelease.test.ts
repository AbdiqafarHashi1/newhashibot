import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CELL47_PROTECTED_ROLLING_RELEASE, previewCftProtectedRolling,
} from '../../scripts/execution/cell47-funded-release.ts';

const day=86_400_000;
type Snapshot=Parameters<typeof previewCftProtectedRolling>[0];
type Candidate=NonNullable<Parameters<typeof previewCftProtectedRolling>[1]>;

function facts(): Snapshot {
  return {
    now:45*day,startingBalance:25_000,dayOpenBalance:25_600,balance:25_600,
    equity:25_600,liquidatableEquity:25_600,grossNotional:0,
    fundedReduced:false,cooldownUntil:0,pendingOrders:0,positions:[],
    cycle:{beganAt:5*day,providerEligible:true,entryDays:[10,11,22],netOutcomes:[
      {id:'expired',timestamp:10*day,net:900},
      {id:'may',timestamp:25*day,net:320},
      {id:'june',timestamp:40*day,net:280},
    ]},
  };
}
function signal(): Candidate {
  return {
    symbol:'BTCUSDT',engine:'C1_FVG',side:1,reference:74_000,stop:71_000,fillRelative:false,
    instrument:{commission:.0006,slippage:.0005,contractSize:1,lotStep:.001,minimumLots:.001,maximumLots:10},
  };
}

test('selects unmodified V1 Evaluation and the measured Funded risk tiers',()=>{
  assert.equal(CELL47_PROTECTED_ROLLING_RELEASE.evaluationPreset,'CFT_2STEP');
  assert.equal(CELL47_PROTECTED_ROLLING_RELEASE.fundedBaseRisk,.0055);
  assert.equal(CELL47_PROTECTED_ROLLING_RELEASE.fundedReducedRisk,.0025);
  assert.equal(CELL47_PROTECTED_ROLLING_RELEASE.mode,'PROVIDER_PREVIEW');
});

test('provider eligibility, flat position confirmation and fresh booked gains drive payout review',()=>{
  const s=facts();
  assert.deepEqual(previewCftProtectedRolling(s),{
    action:'PAYOUT_REVIEW',grossDebit:540,bookedNet:600,reserveFloor:23_250,cycleAnchor:5*day,
  });
  s.positions=[{symbol:'ETHUSDT',side:1,quantity:1,mark:2200,stop:2100}];
  assert.equal(previewCftProtectedRolling(s).action,'FLATTEN_FOR_PAYOUT_REVIEW');
  s.liquidatableEquity=25_420;
  assert.equal(previewCftProtectedRolling(s).action,'HOLD');
  s.liquidatableEquity=25_600;
  s.cycle.providerEligible=false;
  assert.equal(previewCftProtectedRolling(s).action,'HOLD');
  s.cycle.providerEligible=true;
  s.cycle.beganAt=31*day;
  s.cycle.entryDays=[];
  assert.equal(previewCftProtectedRolling(s).action,'HOLD');
});

test('prior booked profits and same-month duplicate payout reviews are fenced by debit evidence',()=>{
  const s=facts();
  s.cycle.lastCompletedDebitAt=40*day;
  assert.deepEqual(previewCftProtectedRolling(s),{action:'HOLD',reason:'PAYOUT_MONTH_LOCK'});
  s.now=71*day;
  s.cycle.netOutcomes=[{id:'prior',timestamp:40*day,net:700},{id:'current',timestamp:55*day,net:450}];
  assert.equal(previewCftProtectedRolling(s).action,'HOLD');
  s.cycle.netOutcomes=[{id:'dup',timestamp:55*day,net:500},{id:'dup',timestamp:55*day,net:500}];
  assert.throws(()=>previewCftProtectedRolling(s),/CONTIGUOUS_LEDGER_REQUIRED/);
});

test('friction gate and final lot normalization protect the replay risk budget',()=>{
  const s=facts(),c=signal();
  s.cycle.providerEligible=false;
  assert.equal(previewCftProtectedRolling(s,c).action,'ENTRY_PREVIEW');
  c.stop=73_950;
  assert.deepEqual(previewCftProtectedRolling(s,c),{action:'HOLD',reason:'FRICTION_LIMIT'});
  c.stop=71_000;
  s.dayOpenBalance=22_900;s.equity=22_882;s.balance=22_882;s.liquidatableEquity=22_882;
  assert.deepEqual(previewCftProtectedRolling(s,c),{action:'HOLD',reason:'VENUE_MINIMUM_QUANTITY'});
  s.equity=22_874;
  assert.deepEqual(previewCftProtectedRolling(s,c),{action:'FLATTEN',reason:'STATIC_GUARD'});
});
