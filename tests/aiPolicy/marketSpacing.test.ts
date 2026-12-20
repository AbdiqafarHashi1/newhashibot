import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import type {StrategyAdmission,StrategyCandidate,StrategyTrack} from '../../supabase/functions/_shared/strategy-gpt-candidates.ts';
import type {AiOpportunityPlan} from '../../supabase/functions/_shared/ai-opportunity-contract.ts';
import {alignStrategyStop,spaceCryptoSetup} from '../../supabase/functions/_shared/strategy-spacing.ts';
import {intradayExit} from '../../supabase/functions/_shared/strategy-intraday-exit.ts';
import {demoDepthWindow,demoMarginTarget,readDemoDepth} from '../../supabase/functions/_shared/demo-depth.ts';

const bars=Array.from({length:32},(_,i)=>({at:i+1,open:100,close:100,high:100.5,low:99.5,volume:1}));
function setup(track:StrategyTrack,side:'buy'|'sell'){
 const sign=side==='buy'?1:-1;
 return {market:'crypto',source:{source:'BYBIT_LINEAR_KLINES'},track,side,confirmedAt:32,strategyId:'BREAKOUT_RETEST',
  evidence:{},atr:1,referenceEntry:100,confirmationBoundary:100-sign*0.4,stop:100-sign*0.3,tp1:100+sign*5,tp2:100+sign*5,
  management:{kind:'FULL_TARGET',tp1Fraction:1,breakEvenAfterTp1:false}} as StrategyCandidate;
}
const admission={eligible:true,entryPrice:100,entryHigh:100.1,entryLow:99.9,modeledCostPerUnit:0.1,
 evidence:{quote:{tickSize:0.01}}} as StrategyAdmission;
test('range floor, adverse wick, wider invalidation and tick rounding never move a target or depend on a later bar',()=>{
 for(const side of ['buy','sell'] as const){
  const sign=side==='buy'?1:-1;
  for(const [track,floor] of [['SCALP',0.8],['INTRADAY',1.25],['SWING',1.75]] as const){
   const c=setup(track,side),wide=spaceCryptoSetup(c,bars);
   assert.equal(wide.stop,100-sign*floor);
   assert.equal(wide.tp2,c.tp2);assert.equal(wide.evidence.adverseWick,0.5);
   assert.equal(spaceCryptoSetup(c,bars.map(b=>({...b,high:101,low:99}))).stop,100-sign*2*floor);
   const broken={...c,confirmationBoundary:100-sign*3};
   assert.ok(sign*(broken.confirmationBoundary-spaceCryptoSetup(broken,bars).stop)>=0.25);
   assert.throws(()=>spaceCryptoSetup(c,bars.slice(-10)),/HISTORY/);
   assert.throws(()=>spaceCryptoSetup(c,[...bars,{...bars[0],at:33}]),/HISTORY/);
   assert.equal(alignStrategyStop(wide,0.5).stop,100-sign*Math.ceil(floor*2)/2);
   const fx={...c,market:'forex' as const};
   assert.equal(spaceCryptoSetup(fx,bars),fx);
   for(const sourceSymbol of ['XAUUSDT','EURUSDUSDT','GBPUSDUSDT','USDJPYUSDT']){
    const scoped=spaceCryptoSetup({...fx,sourceSymbol,symbol:sourceSymbol},bars);
    assert.equal(scoped.stop,wide.stop);
    assert.equal(scoped.tp1,fx.tp1);
   }
  }
 }
});
test('a retest with a half-ATR stop above the broken ceiling gets a stop below the range boundary',()=>{
 const c={...setup('INTRADAY','buy'),atr:0.00225,referenceEntry:0.5986,confirmationBoundary:0.5974,stop:0.597475,tp1:0.6035,tp2:0.6035};
 const recent=bars.map(b=>({...b,open:0.598,close:0.5986,high:0.599,low:0.5976}));
 const adjusted=alignStrategyStop(spaceCryptoSetup(c,recent),0.0001);
 assert.equal(adjusted.stop,0.5957);
 assert.equal(adjusted.tp2,0.6035);
 const cost=0.0001+0.5988*0.0016;
 assert.ok((adjusted.tp2-0.5988-cost)/(0.5988-adjusted.stop+cost)<1);
});
test('signed split formula agrees with SQL for all tracks in both directions and rejects altered levels',async()=>{
 const db=new PGlite();try{
  await db.exec('create schema hashibot_private;create role anon;create role authenticated;create role service_role;');
  await db.exec(await readFile('supabase/migrations/20261220010000_strategy_track_spacing.sql','utf8'));
  const valid=async(c:StrategyCandidate,p:unknown)=>(await db.query<{ok:boolean}>(
   'select hashibot_private.strategy_intraday_exit_valid($1::jsonb,$2::jsonb,$3::jsonb) ok',
   [c,admission,p].map(x=>JSON.stringify(x)))).rows[0].ok;
  for(const side of ['buy','sell'] as const){
   const sign=side==='buy'?1:-1;
   for(const [track,first] of [['SCALP',2.25],['INTRADAY',2.5],['SWING',3]] as const){
    const raw=setup(track,side),c=spaceCryptoSetup(raw,bars),p=intradayExit(c,admission);
    assert.equal(p.tp1,100+sign*first);assert.equal(p.tp2,c.tp2);
    assert.equal(p.management.breakEvenAfterTp1,true);
    assert.equal(await valid(c,p),true);
    assert.equal(await valid(c,{...p,tp1:p.tp1+0.01}),false);
    assert.equal(await valid(c,{...p,tp2:p.tp2+0.01}),false);
    if(track!=='INTRADAY')assert.equal(await valid(raw,p),false);
    const tighter={...c,tp1:100+sign,tp2:100+sign};
    const full=intradayExit(tighter,admission);
    assert.equal(full.management.kind,'FULL_TARGET');assert.equal(await valid(tighter,full),true);
   }
  }
 }finally{await db.close();}
});
test('sandbox order books are bounded by side, age, instrument, venue, stop distance and signal range',async()=>{
 const time=1780000000000,symbol='DOTUSDT',asks=[['100','1'],['100.01','3'],['100.06','9']],bids=[['99.99','2'],['99.98','4']];
 const plan={origin:'STRATEGY_GPT',market:'crypto',sourceSymbol:symbol,side:'buy',stop:99,tp1:101,
  collaboration:{entryLow:99.9,entryHigh:100.1}} as AiOpportunityPlan;
 for(const venue of ['BYBIT','BINANCE'] as const){
  let url='';
  const book=await readDemoDepth(venue,symbol,async(input,init)=>{
   assert.equal(init?.headers,undefined);url=String(input);
   return Response.json(venue==='BYBIT'?{retCode:0,result:{s:symbol,ts:time,b:bids,a:asks}}:{T:time,bids,asks});
  });
  assert.ok(book);assert.equal(new URL(url).hostname,venue==='BYBIT'?'api-demo.bybit.com':'demo-fapi.binance.com');
  const check=(p=plan,depth=book,now=time)=>demoDepthWindow(p,venue,depth,99.99,100,now);
  assert.equal(check()?.size,4);
  assert.equal(check({...plan,stop:99.95})?.size,1);
  assert.equal(check({...plan,collaboration:{...plan.collaboration!,entryHigh:100}})?.size,1);
  assert.equal(check({...plan,side:'sell',stop:101,tp1:98})?.size,6);
  assert.equal(check(plan,book,time+5001),null);
  assert.equal(check(plan,book,time-1),null);
  assert.equal(check(plan,{...book,symbol:'ETHUSDT'}),null);
  assert.equal(check(plan,{...book,provider:venue==='BYBIT'?'BINANCE':'BYBIT'}),null);
  assert.equal(check(plan,{...book,asks:[[100,1],[99.95,2]]}),null);
  assert.equal(demoDepthWindow(plan,venue,book,99.99,100.01,time),null);
  assert.equal(await readDemoDepth(venue,symbol,async()=>new Response('',{status:503})),null);
 }
 assert.equal(demoMarginTarget(10000,0),300);
 assert.ok(Math.abs(demoMarginTarget(4962.87,5000)-298.8861)<1e-9);
 assert.equal(demoMarginTarget(5,5000),5);
 assert.equal(demoMarginTarget(1000,NaN),30);
});
