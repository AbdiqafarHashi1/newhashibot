import test from 'node:test';
import assert from 'node:assert/strict';
import {fairReviews,evaluateSetup,hourlyChanges,paperOnly,rankedQueue} from '../../supabase/functions/_shared/ranked-vip.ts';
import {metrics,report} from '../../scripts/ranked-vip/metrics.ts';
import type {StrategyCandidate} from '../../supabase/functions/_shared/strategy-gpt-candidates.ts';
import {discoverStrategyCandidates} from '../../supabase/functions/_shared/strategy-gpt-candidates.ts';
import {scannerObservation} from '../../supabase/functions/_shared/scanner-observation.ts';
import {requested,watchPractice} from '../../scripts/ranked-vip/fx-watch.ts';

const t=Date.parse('2026-12-22T11:00:00Z'),m=300000;
const peers={BTCUSDT:.01,ADAUSDT:.01,ETHUSDT:.01,SOLUSDT:.02,XRPUSDT:.005,DOTUSDT:.01};
const dump=Object.fromEntries(Object.entries(peers).map(([s,v])=>[s,-v]));
const c={strategyId:'BREAKOUT_RETEST',market:'crypto',sourceSymbol:'BTCUSDT',track:'SCALP',side:'buy',
 timeframe:'5m',confirmedAt:t,atr:2,stop:96,tp1:112} as const;
const bars=[0,1,2,3].map(i=>({at:t-(3-i)*m,open:100,high:i===3?102:101,low:i===2?98:99,close:i===3?101.8:100,volume:1}));
const policy={entryPrice:101.8,netRewardR:1.65,modeledCostPerUnit:.2,eligible:true};
const ok={decision:'APPROVE',rank:1};
const src={source:'SIGNAL_FOREX_READER',identity:'oanda:practice:fixture',provider:'oanda',priceBasis:'BID',url:null} as const;
test('all eight losing methods stay paper and approval cannot override cost or missing evidence',()=>{
 assert.equal(paperOnly.size,8);
 for(const id of paperOnly)assert.equal(evaluateSetup({...c,strategyId:id as StrategyCandidate['strategyId']},bars,policy,peers,ok).reason,'VIP_PAPER_ONLY');
 assert.equal(evaluateSetup(c,bars,policy,peers,{...ok,decision:'HOLD'}).reason,'VIP_APPROVAL_REQUIRED');
 assert.equal(evaluateSetup(c,bars,{...policy,netRewardR:.98},peers,ok).score,0);
 assert.equal(evaluateSetup(c,bars,policy,{},ok).reason,'VIP_BREADTH_INCOMPLETE');
 assert.equal(evaluateSetup(c,bars,policy,dump,ok).reason,'VIP_BROAD_COUNTERTREND');
 assert.equal(evaluateSetup(c,bars.slice(-3),policy,peers,ok).reason,'VIP_BAR_GAP');
 assert.ok(evaluateSetup(c,bars,policy,peers,ok).score>evaluateSetup({...c,strategyId:'TREND_PULLBACK'},bars,policy,peers,ok).score);
});
test('reclaim needs a distinct close through the sweep high or low',()=>{
 const r={...c,strategyId:'FAILED_BREAKOUT'} as const;
 assert.ok(evaluateSetup(r,bars,policy,peers,ok).score>0);
 const weak=structuredClone(bars);weak[3].close=100.9;
 assert.equal(evaluateSetup(r,weak,policy,peers,ok).reason,'VIP_SECOND_CLOSE_REQUIRED');
 const reflected=bars.map(b=>({...b,low:200-b.high,high:200-b.low,close:200-b.close}));
 assert.ok(evaluateSetup({...r,side:'sell',stop:104,tp1:88},reflected,{...policy,entryPrice:98.2},dump,ok).score>0);
});
test('breadth discards future, mismatched feed, missing and stale observations',()=>{
 const b=Array.from({length:32},(_,i)=>({...bars[0],at:t-(31-i)*m,close:i===31?101:100}));
 const o=scannerObservation('EURUSD','vip_forex_gold','5m',b,src,[],t)!;
 const target={source:src,confirmedAt:t,market:'forex'} as const;
 const x=hourlyChanges([{...o,bars:[...o.bars,{...b[0],at:t+m,close:300}]},{...o,sourceSymbol:'GBPUSD',identity:'different'},
  {...o,sourceSymbol:'AUDUSD',bars:o.bars.slice(0,-1)},{...o,sourceSymbol:'USDJPY',bars:o.bars.filter(b=>b.at!==t-m)}],target);
 assert.deepEqual(Object.keys(x),['EURUSD']);assert.ok(Math.abs(x.EURUSD-.01)<1e-9);
});
test('opposite USDJPY convention and gold share the dollar context, crypto stays separate',()=>{
 const changes={EURUSDUSDT:.01,GBPUSDUSDT:.01,USDJPYUSDT:-.02,XAUUSDT:.03};
 const g={...c,market:'forex',sourceSymbol:'XAUUSDT'} as const;
 assert.equal(evaluateSetup(g,bars,policy,changes,ok).reason,'QUALIFIED');
 assert.equal(evaluateSetup(g,bars,policy,{...peers,XAUUSDT:.03},ok).reason,'VIP_BREADTH_INCOMPLETE');
 const score=evaluateSetup(g,bars,policy,changes,ok).score;
 assert.ok(score>evaluateSetup(g,bars,policy,{...changes,USDJPYUSDT:.02},ok).score);
});
test('ranked signals have no cross-symbol winner limit, cooldown or day ceiling',async()=>{
 const q=rankedQueue(),log:string[]=[],held:string[]=[];
 const offer=(id:string,symbol:string,score:number,market:'crypto'|'forex'='crypto')=>
 q.offer({id,score,market,symbol,expires:id==='late'?t:t+5000,dispatch:async()=>{
    log.push(id);if(id==='unknown')throw Error('timeout');return id!=='declined';}});
 offer('unknown','A',100);offer('unknownAgain','A',99);offer('late','B',95);
 offer('smaller','B',57);offer('approved','B',80);offer('declined','B',90);
 offer('fx','XAUUSDT',93,'forex');
 for(let i=0;i<21;i++)offer('coin'+i,'C'+i,60);
 await q.flush(()=>t,x=>held.push(x));
 offer('later','B',98);offer('laterA','A',98);offer('new','D',80);
 await q.flush(()=>t,x=>held.push(x));
 assert.deepEqual(log.filter(x=>!x.startsWith('coin')).sort(),['approved','declined','fx','new','unknown']);
 assert.equal(log.filter(x=>x.startsWith('coin')).length,21);
 assert.ok(held.includes('VIP_RANKED_QUOTE_EXPIRED'));assert.ok(held.includes('VIP_COMMIT_UNKNOWN'));
});
test('a duplicate receipt cannot dispatch twice even if declined',async()=>{
 const q=rankedQueue();let n=0;
 for(let i=0;i<2;i++)q.offer({market:'crypto',id:'same',symbol:'BTCUSDT',score:60,expires:t+1,dispatch:async()=>{n++;return false;}});
 await q.flush(()=>t,()=>{});assert.equal(n,1);
});
test('mixed review input reserves FX capacity in the first 32 slots',()=>{
 const row=(market:'crypto'|'forex')=>({item:{candidate:{market}}});
 const mix=fairReviews([...Array(70).fill(row('crypto')),...Array(5).fill(row('forex'))]);
 assert.equal(mix.length,75);assert.equal(mix.slice(0,32).filter(r=>r.item.candidate.market==='forex').length,5);
});
test('profit, PF and drawdown use closed receipts per venue and exclude unknowns',()=>{
 const rows=[-4,3,null,0,1].map((net,i)=>({key:String(i),method:'X',venue:'BYBIT' as const,closed:[2,1,null,4,3][i],net}));
 const r=metrics(rows);
 assert.deepEqual([r.net,r.pending,r.closed,r.winPct,r.profitFactor,r.averageWin,r.averageLoss,r.maxRealizedDrawdown],[0,1,4,50,1,2,-4,4]);
 assert.throws(()=>metrics([...rows,rows[0]]));assert.throws(()=>metrics([...rows,{...rows[0],venue:'BINANCE'}]));
 assert.equal(report([...rows,{...rows[0],venue:'BINANCE'}]).BINANCE.total.net,-4);
});
function series(){
 const bars=Array.from({length:32},(_,i)=>({at:t-(31-i)*900000,open:100,high:110,low:99,close:103,volume:2}));
 Object.assign(bars[30],{open:100,low:98,high:100.5,close:99.7});
 Object.assign(bars[31],{open:99.7,low:99.5,high:101.3,close:101});
 return bars;
}
test('the ranked scanner discovers a fresh defended reversal even with a prior inside close',()=>{
 const bars=series();
 const run=()=>discoverStrategyCandidates(scannerObservation('XAUUSD','vip_forex_gold','15m',bars,src,[],t)!,
   {now:t,tracks:['INTRADAY'],rankedVip:true}).candidates.find(c=>c.strategyId==='FAILED_BREAKOUT');
 assert.equal(run()?.confirmationBoundary,100.5);
 bars[31].close=100.3;assert.equal(run(),undefined);
});
const cost={roundTripFeeBps:2,slippageBps:2,fundingBps:1,costEvidenceId:'fixture'};
function practice(variant='good'){
 const names=['EUR_USD','XAU_USD','XPT_USD','XAG_USD','XPD_USD','USD_ZAR'];
 const config={readAllowed:true,feedId:'fixture',token:'fake',account:'001-101-001',costs:variant==='no-cost'?{}:Object.fromEntries(names.map(n=>[n,cost]))};
 const paths:string[]=[];
 const read:typeof fetch=async(url,options)=>{
  assert.equal(options?.method,'GET');assert.equal(options?.redirect,'error');
  const u=new URL(String(url));assert.equal(u.origin,'https://api-fxpractice.oanda.com');
  paths.push(u.pathname);
  if(u.pathname.endsWith('/instruments'))return Response.json({instruments:[
    ...names.map(name=>({name,type:name.startsWith('X')?'METAL':'CURRENCY',displayPrecision:4})),
    {name:'NAS_USD',type:'CFD',displayPrecision:1}]});
  if(u.pathname.endsWith('/pricing'))return Response.json({prices:names.map(instrument=>({
   instrument,status:variant==='closed'?'non-tradeable':'tradeable',time:new Date(t+(variant==='stale'?-60000:1000)).toISOString(),
   bids:[{price:'101'}],asks:[{price:variant==='spread'?'103':'101.01'}]}))});
  const candles=series().map(b=>({time:new Date(b.at-900000).toISOString(),complete:true,volume:b.volume,bid:{o:b.open,h:b.high,l:b.low,c:b.close}}));
  if(variant==='gap')candles.splice(22,1);
  return Response.json({instrument:variant==='cross'?'USD_CAD':u.pathname.split('/').at(-2),granularity:'M15',candles});
 };
 return {paths,config,read};
}
test('Ten distinct FX and metal names are coverage requests. Expense, catalogue, quotes and gaps fail closed',async()=>{
 assert.equal(new Set(requested).size,10);
 for(const variant of ['good','spread','closed','cross','stale','gap','no-cost','weekend']){
  const {config,read,paths}=practice(variant);
  const out=await watchPractice(config,{read,clock:()=>variant==='weekend'?Date.parse('2026-12-26T12:00:00Z'):t+2000,pause:async()=>{}});
  assert.equal(out.catalogCount,3);assert.equal(out.comparableNames,3);
  assert.equal(out.findings.filter(f=>f.status==='RESEARCH_ONLY').length,variant==='good'?3:0,variant);
  assert.ok(!paths.some(p=>/order|NAS_|\.s\b/.test(p)));
  if(variant==='weekend')assert.equal(paths.length,1);
 }
});
test('no reference requests without a dedicated practice feed',async()=>{
 const {config,paths,read}=practice();
 await assert.rejects(watchPractice({...config,readAllowed:false},{read}));assert.equal(paths.length,0);
});

import {reviewCfdFile,type Snapshot} from '../../scripts/ranked-vip/cfd-snapshot.ts';
test('CFD files restrict research to the ten requested instruments and isolate account types',()=>{
 const x:Snapshot={venue:'BYBIT_TRADFI_CFD_DEMO',asOf:t+2000,sourceRef:'fixture',basis:'BID',
  products:[...requested,'AUDCHF.s','XPTUSD.s','XPDUSD.s'].map(label=>({
   label,kind:label.startsWith('X')?'METAL':'FOREX',open:true,tick:.0001,
   quote:{label,observedAt:t+1000,bid:101,ask:101.01},history:{label,frame:'15m',bars:series()},costs:cost
  }))};
 const a=reviewCfdFile(x);
 assert.equal(a.missing.length,0);assert.equal(a.results.length,10);assert.equal(a.results.filter(r=>r.candidates.some(p=>p.eligible)).length,0);
 x.products[0].quote.label='EURUSDUSDT';x.products[1].open=false;x.products[2].quote.observedAt=t+3000;
 x.products[3].history.bars.pop();x.products[4].costs={...cost,fundingBps:NaN};
 assert.deepEqual(reviewCfdFile(x).results.slice(0,5).map(r=>r.reason),
  ['CFD_PRODUCT_REQUIRED','CLOSED','STALE_OR_BAD_QUOTE','BAR_GAP','EXPLICIT_COSTS_REQUIRED']);
 x.products.push(x.products[0]);assert.throws(()=>reviewCfdFile(x));
});
