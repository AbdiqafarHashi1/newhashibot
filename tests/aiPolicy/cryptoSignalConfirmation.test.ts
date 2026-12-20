import {test} from 'node:test';
import assert from 'node:assert/strict';
import {cryptoSignalConfirmation} from '../../supabase/functions/_shared/crypto-signal-confirmation.ts';

function signal(five:boolean,long=true){
 const width=five?300000:900000,confirmedAt=Date.UTC(2026,11,19,13);
 const candidate={market:'crypto',track:five?'SCALP':'INTRADAY',timeframe:five?'5m':'15m',confirmedAt,
  strategyId:'TREND_PULLBACK',side:long?'buy':'sell',stop:long?96:104} as const;
 const bars=Array.from({length:32},(_,i)=>({at:confirmedAt-(31-i)*width,open:100,high:102,low:98,close:100,volume:100}));
 bars[31].close=long?101:99;
 return {candidate,bars,admission:{entryPrice:bars[31].close,modeledCostPerUnit:1}};
}

for(const five of [true,false])for(const long of [true,false]){
 test('reconfirm current '+(five?'scalp':'intraday')+' '+(long?'long':'short')+' without touching levels',()=>{
  const {candidate,bars,admission}=signal(five,long),run=()=>cryptoSignalConfirmation(candidate,bars,admission);
  assert.deepEqual(run(),[]);
  const before=structuredClone(candidate);
  admission.modeledCostPerUnit=5;
  assert.deepEqual(run(),['CRYPTO_COST_CONSUMES_STOP_DISTANCE']);
  admission.modeledCostPerUnit=1;
  bars[31].close=100;
  assert(run().includes('CRYPTO_WEAK_TRIGGER_CLOSE'));
  bars[31].close=long?101:99;
  bars[31-(five?12:4)].close=long?102:98;
  assert.deepEqual(run(),['CRYPTO_CONTINUATION_LOST_HOURLY_DIRECTION']);
  assert.deepEqual(cryptoSignalConfirmation({...candidate,strategyId:'FAILED_BREAKOUT'},bars,admission),[]);
  bars[31].at++;
  assert.deepEqual(run(),['CRYPTO_CONFIRMATION_HISTORY_REQUIRED']);
  assert.deepEqual(before,candidate);
 });
}
test('sweep needs wick rejection or a reclaim, unrelated tracks retain existing rules',()=>{
 const {candidate,bars,admission}=signal(true);
 const c={...candidate,strategyId:'FAILED_BREAKOUT'} as const;
 Object.assign(bars[30],{low:101,high:104,close:102,open:103});
 Object.assign(bars[31],{low:99.9,high:101.1,open:100,close:101});
 assert.deepEqual(cryptoSignalConfirmation(c,bars,admission),['CRYPTO_SWEEP_REJECTION_REQUIRED']);
 bars[31].low=98;
 assert.deepEqual(cryptoSignalConfirmation(c,bars,admission),[]);
 assert.deepEqual(cryptoSignalConfirmation({...c,market:'forex'},[],admission),[]);
 assert.deepEqual(cryptoSignalConfirmation({...c,track:'SWING'},[],admission),[]);
});

test('cost-heavy 5m scalps are held without stretching their stop or applying the rule to 15m',()=>{
 for(const five of [true,false])for(const buy of [true,false]){
  const {candidate,bars,admission}=signal(five,buy);
  admission.modeledCostPerUnit=2.5;
  assert.deepEqual(cryptoSignalConfirmation(candidate,bars,admission),[]);
  admission.modeledCostPerUnit=2.51;
  assert.deepEqual(cryptoSignalConfirmation(candidate,bars,admission),five?['CRYPTO_SCALP_COST_OVER_HALF_STOP']:[]);
 }
});
