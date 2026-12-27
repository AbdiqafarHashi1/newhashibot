import test from 'node:test';
import assert from 'node:assert/strict';
import { scannerObservation } from '../../supabase/functions/_shared/scanner-observation.ts';
import { BYBIT_SOURCE, BYBIT_IDENTITY, BYBIT_BASIS } from '../../supabase/functions/_shared/bybit-opportunity-market.ts';
import { discoverStrategyCandidates, validateStrategyCandidate, admitStrategyCandidate, strategyCandidateHash } from '../../supabase/functions/_shared/strategy-gpt-candidates.ts';
import { alignStrategyStop, spaceCryptoSetup } from '../../supabase/functions/_shared/strategy-spacing.ts';
import { cryptoSignalConfirmation } from '../../supabase/functions/_shared/crypto-signal-confirmation.ts';
import { intradayExit } from '../../supabase/functions/_shared/strategy-intraday-exit.ts';
import { rangeHold } from '../../supabase/functions/_shared/operating-horizon.ts';
import { entryHold, shortlisted } from '../../supabase/functions/_shared/vip-focus.ts';
import { evaluateSetup } from '../../supabase/functions/_shared/ranked-vip.ts';
import type { Bar } from '../../supabase/functions/_shared/vip-engine/types.ts';

type Track='SCALP'|'INTRADAY';
const source={source:BYBIT_SOURCE,provider:'BYBIT',identity:BYBIT_IDENTITY,url:BYBIT_IDENTITY,priceBasis:BYBIT_BASIS} as const;
const at=Date.parse('2026-12-22T12:00:00Z');
const now=at+3000;
const fixture=(track:Track)=>{
  const width=track==='SCALP'?300000:900000;
  const rows=Array.from({length:32},(_,i)=>({at:at-(31-i)*width,open:98,high:98.6,low:97.6,close:98.2,volume:20}));
  const put=(i:number,open:number,high:number,low:number,close:number)=>Object.assign(rows[i],{open,high,low,close});
  if(track==='SCALP'){
    put(21,98.5,102.5,98.3,99.4);
    for(let i=22;i<30;i++)put(i,99.5,100,99.1,99.6);
    put(30,99.6,100.9,99.5,100.7);
    put(31,100.2,100.6,99.9,100.5);
  }else{
    put(14,98,98.5,96,98.1);
    for(let i=21;i<30;i++)put(i,100.1,100.8,99.93,100.2);
    put(24,100.1,100.8,99.6,100.05);
    put(28,100.1,102.9,99.97,100.15);
    put(30,100.3,100.4,99.68,99.9);
    put(31,99.85,100.62,99.6,100.5);
  }
  return rows;
};
const mirror=(rows:Bar[])=>rows.map(b=>({...b,high:200-b.low,low:200-b.high,close:200-b.close,open:200-b.open}));
function discover(track:Track,rows:Bar[],rankedVip=true,crypto=true){
 const observation=scannerObservation(crypto?'BTCUSDT':'XAUUSDT',crypto?'vip_crypto':'vip_forex_gold',
   track==='SCALP'?'5m':'15m',rows,source,[],now);
 assert.ok(observation);assert.equal(observation.bars.length,32);
 return discoverStrategyCandidates(observation,{now,tracks:[track],rankedVip}).candidates;
}
const find=(track:Track,rows:Bar[],ranked=true,crypto=true)=>discover(track,rows,ranked,crypto)
 .find(c=>c.evidence.trigger===(track==='SCALP'?'PAUSE_FIRST_RETEST':'DEFENDED_SWING_PULLBACK'));
const policy={roundTripFeeBps:11,slippageBps:5,fundingBps:0,spreadReserveFraction:1,costEvidenceId:'fixture',
  minimumNetRewardR:1,maximumSpreadBps:10,maximumAdverseAtr:.5,quoteMaxAgeMs:15000};
for(const track of ['SCALP','INTRADAY'] as const){
 for(const d of [1,-1]){
  test(track+' '+(d>0?'long':'short')+' reaches the native quote checks and VIP rank with an intact observed target',async()=>{
    const bars=d>0?fixture(track):mirror(fixture(track));
    const raw=find(track,bars);
    assert.ok(raw,JSON.stringify(discover(track,bars)));
    assert.equal(raw.side,d>0?'buy':'sell');
    assert.equal(raw.tp1,d>0?(track==='SCALP'?102.5:102.9):(track==='SCALP'?97.5:200-102.9));
    assert.equal(discover(track,bars).filter(x=>x.strategyId===raw.strategyId).length,1);
    assert.ok(shortlisted('crypto',raw.sourceSymbol,raw.strategyId,raw.timeframe));
    const c=alignStrategyStop(spaceCryptoSetup(raw,bars),.001);
    validateStrategyCandidate(c);
    const hash=await strategyCandidateHash(c);
    const q={...source,sourceSymbol:c.sourceSymbol,observedAt:at+2000,bid:c.referenceEntry-.002,ask:c.referenceEntry+.002,tickSize:.001};
    const a=admitStrategyCandidate(c,q,policy,now);
    assert.ok(a.eligible,JSON.stringify(a.reasons));
    assert.deepEqual(cryptoSignalConfirmation(c,bars,a),[]);
    assert.equal(entryHold(c,bars,a.entryPrice!,a.netRewardR!),null);
    assert.equal(rangeHold(c,a.entryPrice!,intradayExit(c,a).tp1),null);
    const changes=Object.fromEntries(['BTC','ETH','SOL','XRP','ADA','BNB'].map(s=>[s+'USDT',d*.01]));
    assert.equal(evaluateSetup(c,bars,a,changes,{decision:'APPROVE',rank:8}).reason,'QUALIFIED');
    assert.equal(evaluateSetup(c,bars,a,changes,{decision:'HOLD',rank:8}).reason,'VIP_APPROVAL_REQUIRED');
    assert.equal(admitStrategyCandidate(c,{...q,ask:q.ask+.5},policy,now).eligible,false);
    assert.equal(admitStrategyCandidate(c,{...q,observedAt:at-1},policy,now).eligible,false);
    assert.equal(await strategyCandidateHash(c),hash);
  });
 }
 test(track+' is restricted to ranked crypto, rejects candle gaps, spent targets and costs above available room',()=>{
   const rows=fixture(track);
   assert.equal(find(track,rows,false),undefined);
   assert.equal(find(track,rows,true,false),undefined);
   assert.equal(find(track,rows.map((r,i)=>i<2?{...r,at:r.at-900000}:r)),undefined);
   assert.equal(find(track,rows.map(b=>({...b,high:b.high+1000,low:b.low+1000,open:b.open+1000,close:b.close+1000}))),undefined);
   const last=rows.at(-1)!;
   last.high=103;
   assert.equal(find(track,rows),undefined);
 });
}
test('a nearby swing cannot be skipped in favor of a farther target and a broken level is rejected',()=>{
 const bars=fixture('SCALP');
 bars[10].high=102.9;
 bars[21].high=101.1;
 assert.equal(find('SCALP',bars),undefined);
 bars[21].high=102.5;bars[31].low=99;
 assert.equal(find('SCALP',bars),undefined);
 const pullback=fixture('INTRADAY');
 pullback[30].low=98.7;
 assert.equal(find('INTRADAY',pullback),undefined);
});
test('a viable primary keeps its original evidence and entry window when an alternative also fits',async()=>{
 const bars=fixture('INTRADAY');
 [bars[27],bars[28]]=[{...bars[28],at:bars[27].at},{...bars[27],at:bars[28].at}];
 const findPrimary=(ranked:boolean)=>discover('INTRADAY',bars,ranked).find(c=>c.strategyId==='TREND_PULLBACK');
 const original=findPrimary(false),current=findPrimary(true);
 assert.ok(original&&current);assert.deepEqual(current,original);
 assert.equal(current.entryExpiresAt,at+300000);
});
test('the retest requires an actual break, resumed hour and intact recent support',()=>{
 const scalp=fixture('SCALP');
 scalp[30].close=100.02;assert.equal(find('SCALP',scalp),undefined);
 const pullback=fixture('INTRADAY');
 pullback[27].close=100.6;assert.equal(find('INTRADAY',pullback),undefined);
 const worn=fixture('INTRADAY');
 worn[27].low=99.7;assert.equal(find('INTRADAY',worn),undefined);
});
