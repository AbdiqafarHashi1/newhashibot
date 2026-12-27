import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {nativeFxPullback,nativeFxPolicy} from '../../supabase/functions/_shared/forex-entries.ts';
import {admitStrategyCandidate,discoverStrategyCandidates,type StrategyTrack} from '../../supabase/functions/_shared/strategy-gpt-candidates.ts';
import {strategyBybitCostPolicy,strategyBybitMarketReasons} from '../../supabase/functions/_shared/strategy-gpt-runtime.ts';
import {alignStrategyStop,spaceCryptoSetup} from '../../supabase/functions/_shared/strategy-spacing.ts';
import {entryHold} from '../../supabase/functions/_shared/vip-focus.ts';
import {AI_DEFAULT_CONSUMER_CATALOG} from '../../supabase/functions/_shared/ai-consumer-profiles.ts';
import {operatingHorizon,rangeHold} from '../../supabase/functions/_shared/operating-horizon.ts';
import {evaluateSetup} from '../../supabase/functions/_shared/ranked-vip.ts';
import {scannerObservation} from '../../supabase/functions/_shared/scanner-observation.ts';
import {BYBIT_BASIS,BYBIT_IDENTITY,BYBIT_SOURCE,bybitBook,bybitContract} from '../../supabase/functions/_shared/bybit-opportunity-market.ts';
import {instrument,ticker} from '../aiPolicy/bybitMarket.fixtures.ts';
const at=Date.parse('2030-01-08T12:00:00Z'),now=at+1000;
const examples={XAUUSDT:[2000,.01],EURUSDUSDT:[1.1,.00001],GBPUSDUSDT:[1.3,.00001],USDJPYUSDT:[150,.001]};
type Pair=keyof typeof examples;
const symbols=Object.keys(examples) as Pair[];
const native={source:BYBIT_SOURCE,provider:'BYBIT',identity:BYBIT_IDENTITY,priceBasis:BYBIT_BASIS,url:null} as const;
const frame={SCALP:'5m',INTRADAY:'15m',SWING:'1h'} as const;
function fixture(symbol:Pair,d:number,track:StrategyTrack='INTRADAY',scale=.005){
 const [base,tick]=examples[symbol],width={SCALP:300000,INTRADAY:900000,SWING:3600000}[track];
 const price=(x:number)=>Number((Math.round(base*(1+d*(x-100)*scale)/tick)*tick).toPrecision(14));
 const bar=(i:number,open:number,high:number,low:number,close:number)=>({
  at:at-(31-i)*width,open:price(open),high:price(d>0?high:low),low:price(d>0?low:high),close:price(close),volume:100});
 const rows=Array.from({length:32},(_,i)=>bar(i,99.1,99.5,98.8,99.2));
 for(let i=23;i<=27;i++)rows[i]=bar(i,99.8+(i-23)*.15,100.3+(i-23)*.15,99.6+(i-23)*.15,100+(i-23)*.15);
 rows[28]=bar(28,100.6,103.75,100.5,103.25);
 rows[29]=bar(29,103.25,103.35,101.5,101.7);
 rows[30]=bar(30,101.7,101.75,100.55,100.7);
 rows[31]=bar(31,100.7,101.22,100.45,101.1);
 const o=scannerObservation(symbol,'vip_forex_gold',frame[track],rows,native,[],now)!;
 return {o,rows,tick,price};
}
function priced(symbol:Pair,d:number){
 const {o,rows,tick,price}=fixture(symbol,d);
 const c=discoverStrategyCandidates(o,{rankedVip:true,tracks:['INTRADAY'],now}).candidates.find(x=>x.evidence.trigger==='NATIVE_MEAN_RECOVERY');
 assert.ok(c,symbol);
 const candidate=alignStrategyStop(spaceCryptoSetup(operatingHorizon(c,AI_DEFAULT_CONSUMER_CATALOG),rows),tick);
 const contract=bybitContract(symbol,{...instrument(symbol),priceFilter:{tickSize:String(tick)}});
 const mid=price(101.1);
 const book=bybitBook(contract,{...ticker(symbol,now),markPrice:String(mid),bid1Price:String(mid-tick),
  ask1Price:String(mid+tick),ask1Size:'20',bid1Size:'20'},now,now);
 const quote={sourceSymbol:symbol,provider:'BYBIT',identity:BYBIT_IDENTITY,priceBasis:BYBIT_BASIS,
  observedAt:now,tickSize:tick,ask:book.ask,bid:book.bid};
 const original=strategyBybitCostPolicy(candidate,book,now);
 const policy=nativeFxPolicy(candidate,original);
 const a=admitStrategyCandidate(candidate,quote,policy,now);
 return {candidate,quote,a,policy,book,original,rows,o};
}
test('native FX recovery defends the mean on both sides and preserves the observed high or low',()=>{
 for(const symbol of symbols)for(const d of [1,-1]){
  const {rows,o}=fixture(symbol,d);
  const p=nativeFxPullback(rows,o.facts.atr14,symbol,'INTRADAY');
  assert.ok(p,symbol+' '+d+' atr '+o.facts.atr14);
  assert.equal(p.target,d>0?rows[28].high:rows[28].low);
  assert.equal(p.side,d>0?'buy':'sell');
  assert.ok(!discoverStrategyCandidates(o,{rankedVip:false,tracks:['INTRADAY'],now}).candidates.some(c=>c.evidence.trigger===p.evidence.trigger));
 }
});

test('each contract uses its actual tick, spread, funding reserve and aligned volatility stop in both directions',()=>{
 for(const symbol of symbols)for(const d of [1,-1]){
  const {candidate:c,quote,a,policy,original,book,rows}=priced(symbol,d);
  assert.equal(a.eligible,true,symbol+' '+d+' '+a.reasons);
  assert.deepEqual(strategyBybitMarketReasons(c,book,policy,now),[]);
  assert.equal(policy.roundTripFeeBps,11);assert.equal(policy.slippageBps,5);
  assert.equal(policy.fundingBps,1);
  assert.equal(policy.spreadReserveFraction,1);
  assert.equal(policy.minimumNetRewardR,symbol==='XAUUSDT'?1.25:1);
  assert.equal(policy.maximumAdverseAtr,Math.min(.25,.2*Math.abs(c.referenceEntry-c.stop)/c.atr));
  assert.ok(Math.abs(c.stop/book.tick-Math.round(c.stop/book.tick))<1e-7);
  assert.ok(Math.abs(a.modeledCostPerUnit!-(quote.ask-quote.bid+.0017*a.entryPrice!))<1e-10);
  const worst=d>0?a.entryHigh!:a.entryLow!;
  const cost=quote.ask-quote.bid+worst*.0017;
  assert.ok((d*(c.tp1-worst)-cost)/(d*(worst-c.stop)+cost)>=policy.minimumNetRewardR-1e-10);
  assert.ok(d*(worst-c.referenceEntry)<=c.atr*policy.maximumAdverseAtr+1e-10);
  assert.equal(entryHold(c,rows,a.entryPrice!,a.netRewardR!),null);
  assert.equal(rangeHold(c,a.entryPrice!,c.tp1),null);
  const changes={EURUSDUSDT:d*.01,GBPUSDUSDT:d*.01,USDJPYUSDT:-d*.01,XAUUSDT:d*.01};
  if(symbol==='USDJPYUSDT')Object.keys(changes).forEach(k=>changes[k as Pair]*=-1);
  assert.equal(evaluateSetup(c,rows,a,changes,{decision:'APPROVE',rank:1}).reason,'QUALIFIED');
  assert.equal(nativeFxPolicy({...c,market:'crypto'},original),original);
  assert.equal(nativeFxPolicy({...c,symbol:'XAUUSD.s'},original),original);
  assert.equal(nativeFxPolicy(c,{...policy,minimumNetRewardR:1.5}).minimumNetRewardR,1.5);
  assert.ok(!admitStrategyCandidate(c,{...quote,ask:quote.ask*1.01},policy,now).eligible);
  assert.ok(!admitStrategyCandidate(c,quote,{...policy,fundingBps:100},now).eligible);
 }
});

test('thin moves, spent targets, missing bars and shallow gold rejections never qualify the recovery',()=>{
 const {rows,o}=fixture('XAUUSDT',1);
 const run=()=>nativeFxPullback(rows,o.facts.atr14,'XAUUSDT','INTRADAY');
 assert.equal(nativeFxPullback(rows,o.facts.atr14,'XAUUSD.s','INTRADAY'),null);
 const quiet=fixture('XAUUSDT',1,'INTRADAY',.0002);
 assert.equal(nativeFxPullback(quiet.rows,quiet.o.facts.atr14,'XAUUSDT','INTRADAY'),null);
 rows[10].at-=900000;assert.equal(run(),null);rows[10].at+=900000;
 rows[31].open=rows[31].low;assert.equal(run(),null);
 rows[31].open=rows[30].close;rows[29].high=rows[28].high;assert.equal(run(),null);
});

test('gold entry interval excludes a tick that would pass the old one-R policy but miss the signed 1.25R minimum',()=>{
 for(const d of [1,-1]){
  const {candidate:c,quote,a,policy,original,book}=priced('XAUUSDT',d);
  const cost=a.modeledCostPerUnit!,entry=a.entryPrice!;
  const target=entry+d*(1.25*(d*(entry-c.stop)+cost)+cost+.5*book.tick);
  const tickTarget=Number(((d>0?Math.ceil:Math.floor)(target/book.tick)*book.tick).toPrecision(14));
  const near={...c,tp1:tickTarget,tp2:tickTarget};
  const strict=admitStrategyCandidate(near,quote,policy,now);
  assert.equal(strict.eligible,true);
  assert.ok(Math.abs((d>0?strict.entryHigh!:strict.entryLow!)-entry)<1e-8);
  const moved={...quote,ask:quote.ask+d*book.tick,bid:quote.bid+d*book.tick};
  assert.equal(admitStrategyCandidate(near,moved,original,now).eligible,true);
  assert.ok(admitStrategyCandidate(near,moved,policy,now).reasons.includes('STRATEGY_NET_REWARD_LIMIT'));
 }
});

test('database admission recomputes native FX economics and rejects widened or underpriced gold intervals',async()=>{
 const db=new PGlite();
 try{
  const src=readFileSync('supabase/migrations/20261218181051_strategy_gpt_context_authority.sql','utf8');
  const start=src.indexOf('create function hashibot_private.strategy_gpt_admission_valid(');
  assert.ok(start>0);
  await db.exec('create schema hashibot_private;'+src.slice(start,src.indexOf('end$$;',start)+6));
  const vip=readFileSync('supabase/migrations/20261223092646_owner_vip_demo_rules.sql','utf8');
  const read=(sql:string,prefix:string,suffix:string)=>{
   const start=sql.indexOf(prefix),end=sql.indexOf(suffix,start);
   assert.ok(start>=0&&end>start);
   return sql.slice(start,end+suffix.length);
  };
  await db.exec(read(src,'create function hashibot_private.strategy_gpt_consecutive(','end$$;'));
  await db.exec(read(vip,'create function hashibot_private.owner_vip_methods(','$fn$;'));
  await db.exec(read(vip,'CREATE OR REPLACE FUNCTION hashibot_private.strategy_gpt_candidate_valid(','end$function$;'));
  await db.exec(readFileSync('supabase/migrations/20261227020516_signal_horizons.sql','utf8'));
  for(const symbol of symbols)for(const d of [1,-1]){
   const {candidate:c,a,book,o}=priced(symbol,d);
   assert.equal((await db.query<{ok:boolean}>('select hashibot_private.strategy_gpt_candidate_valid($1,$2) ok',
     [JSON.stringify(c),JSON.stringify(o)])).rows[0].ok,true);
   const valid=async(admission:typeof a)=>(await db.query<{ok:boolean}>('select hashibot_private.strategy_gpt_admission_valid($1,$2,$3) ok',
     [JSON.stringify(c),JSON.stringify({...admission,marketEvidence:book}),new Date(now).toISOString()])).rows[0].ok;
   assert.equal(await valid(a),true,symbol+' '+d);
   assert.equal(await valid({...a,modeledCostPerUnit:0}),false);
   assert.equal(await valid({...a,...(d>0?{entryHigh:c.referenceEntry+c.atr}:{entryLow:c.referenceEntry-c.atr})}),false);
  }
 }finally{await db.close()}
});
