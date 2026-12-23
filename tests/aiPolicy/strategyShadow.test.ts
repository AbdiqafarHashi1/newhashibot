import {ownerVipCandidates} from '../../supabase/functions/_shared/owner-vip-candidates.ts';
import {validateStrategyCandidate} from '../../supabase/functions/_shared/strategy-gpt-candidates.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {LAB_METHODS} from '../../supabase/functions/_shared/strategy-lab.ts';
import {shadowSetups,SHADOW_METHODS,type ShadowMethod} from '../../supabase/functions/_shared/strategy-shadow.ts';
import {scannerObservation,type ScannerObservation} from '../../supabase/functions/_shared/scanner-observation.ts';
import {WIDTH} from '../../supabase/functions/_shared/vip-engine/types.ts';
import {BYBIT_BASIS,BYBIT_IDENTITY} from '../../supabase/functions/_shared/bybit-opportunity-market.ts';
import {AI_DEFAULT_CONSUMER_CATALOG as catalog} from '../../supabase/functions/_shared/ai-consumer-profiles.ts';
import {paperRows} from '../../supabase/functions/_shared/strategy-prospects.ts';
import {auditPaperModes} from '../../supabase/functions/_shared/strategy-shadow-audit.ts';
import {comparisonRows} from '../../supabase/functions/_shared/strategy-specialist.ts';
import {PublicMarketQueue} from '../../supabase/functions/_shared/opportunity-transport.ts';
import {readFileSync} from 'node:fs';

const source={source:'BYBIT_LINEAR_KLINES' as const,provider:'BYBIT',identity:BYBIT_IDENTITY,url:null,priceBasis:BYBIT_BASIS};
function fixture(frame:'5m'|'15m'|'1h',at='2026-12-16T09:15Z',symbol='BTCUSDT',length=60){
  const end=Date.parse(at);
  const bars=Array.from({length},(_,i)=>({at:end-(length-i-1)*WIDTH[frame],
    open:100,low:99,high:101,close:100,volume:100}));
  const o=scannerObservation(symbol,symbol==='BTCUSDT'?'vip_crypto':'vip_forex_gold',frame,bars,source,[],end)!;
  return {...o,bars};
}
function put(o:ScannerObservation,ago:number,open:number,low:number,high:number,close:number,volume=100){
  Object.assign(o.bars.at(-1-ago)!,{open,low,high,close,volume});
}
const nine='2026-12-16T09:00Z',fx='EURUSDUSDT',gold='XAUUSDT';
function inside(){
 const o=fixture('5m',nine);put(o,10,100,99,112,100);put(o,2,100,98,102,101);
 put(o,1,101,100,101.8,101);put(o,0,101,100.3,103,102.8);return o;
}
function retest(frame:'15m'|'1h',symbol='BTCUSDT'){
 const o=fixture(frame,nine,symbol);put(o,10,100,88,101,100);
 put(o,1,100,99.8,102,101.4);put(o,0,101.35,100.8,102.5,102.3);return o;
}
function opening(at='2026-12-16T08:30Z'){
 const o=fixture('5m',at,fx);put(o,10,100,99,111,100);
 put(o,1,99,97,99.5,98);put(o,0,98,98,101,100.7);return o;
}
test('closed long and short fixtures for every experimental method',()=>{
 const names=new Set<ShadowMethod>();
 const check=(o:ScannerObservation,m:ShadowMethod)=>{
  const inverse=structuredClone(o);
  for(const b of inverse.bars)Object.assign(b,{open:200-b.open,high:200-b.low,low:200-b.high,close:200-b.close});
  const a=shadowSetups(o).find(x=>x.method===m),b=shadowSetups(inverse).find(x=>x.method===m);
  for(const chart of [o,inverse]){
   const proposal=ownerVipCandidates(chart,chart.closedAt).find(x=>x.strategyId===m);
   assert(proposal,m);validateStrategyCandidate(proposal);
   assert.equal(proposal.side,chart===o?'buy':'sell');
   assert.deepEqual(ownerVipCandidates(chart,chart.closedAt+90000),[]);
  }
  assert(a&&b,m);names.add(m);assert.equal(a.side,'buy');assert.equal(b.side,'sell');
  assert(a.stop<a.entry&&a.target>o.bars.at(-1)!.high&&b.stop>b.entry&&b.target<inverse.bars.at(-1)!.low);
  for(const k of ['stop','target','entry'] as const)assert(Math.abs(a[k]+b[k]-200)<1e-8,m);
 };
 check(inside(),'INSIDE_RANGE_BREAK');check(opening(),'FX_OPEN_RECLAIM');
 const metal=fixture('5m',nine,gold);put(metal,10,100,99,111,100);put(metal,0,100,97,102.3,102);
 check(metal,'GOLD_SESSION_REJECTION');
 const sweep=fixture('15m',nine);put(sweep,7,100,99,113,100);put(sweep,1,99.2,98,100.4,100);
 put(sweep,0,100,99.5,101.3,101);check(sweep,'SWEEP_CONFIRM_20');
 for(const s of [fx,gold])check(retest('15m',s),s===fx?'FX_SESSION_RETEST':'GOLD_SESSION_RETEST');
 const trend=fixture('15m',nine);put(trend,12,100,88,115,100);for(let i=4;i<=8;i++)put(trend,i,100,100,104,103);
 put(trend,0,100,99,102.3,102);check(trend,'TREND_RESET');check(retest('1h'),'SWING_4H_RETEST');
 const day=retest('1h',fx);put(day,1,100,99,101,100.7);check(day,'FX_DAY_BREAK');
 const reclaim=fixture('1h',nine,gold);put(reclaim,10,100,99,115,100);put(reclaim,2,100,96,101,100);
 put(reclaim,0,100,99,102.5,102.3);check(reclaim,'GOLD_4H_RECLAIM');
 const pause=fixture('1h',nine);put(pause,5,100,98,114,102);put(pause,0,100,99.5,102.6,102.3);
 check(pause,'CRYPTO_TREND_PAUSE');assert.deepEqual(names,new Set(Object.values(SHADOW_METHODS).flat()));
});
test('London clock, gaps, stale closes, spent objectives and GPT separation',()=>{
 assert(shadowSetups(opening('2026-07-15T07:30Z')).some(x=>x.method==='FX_OPEN_RECLAIM'));
 assert(!shadowSetups(opening('2026-12-16T07:30Z')).some(x=>x.method==='FX_OPEN_RECLAIM'));
 const o=inside();o.bars.splice(-6,1);assert.deepEqual(shadowSetups(o),[]);
 const spent=inside();spent.bars.at(-1)!.high=112;assert.deepEqual(shadowSetups(spent),[]);
 const s=inside();const collect=(at:number)=>paperRows([s],{},new Map(),at,undefined,undefined,'shadow');
 assert.equal(collect(s.closedAt+90001).length,0);assert.equal(collect(s.closedAt)[0].cost_bps,19);
 assert.deepEqual(paperRows([s],{},new Map(),s.closedAt,[],'id','shadow'),[]);
 assert(!paperRows([s],{},new Map(),s.closedAt).some(x=>x.method==='INSIDE_RANGE_BREAK'));
});
test('all profiles count research independently, with no permission for swing',()=>{
 const charts=[inside(),retest('15m',fx),retest('1h'),retest('1h',gold)];
 const rows=paperRows(charts,{},new Map(),charts[0].closedAt,undefined,undefined,'shadow');
 assert.equal(new Set(rows.map(r=>r.symbol+r.frame)).size,4);
 const audit=auditPaperModes([...rows,rows[0]],catalog,[rows[0]]);
 assert.equal(Object.keys(audit.modes).length,10);assert.equal(audit.distinctCharts,4);assert.equal(audit.shared,1);assert.equal(audit.newCharts,3);
 for(const p of catalog.profiles){
  const m=audit.modes[p.id];assert.equal(m.seen,2);
  const opt=['PERSONAL','SIGNAL'].includes(p.mode);assert.equal(m.optInRequired,Number(opt));
  assert.equal(m.inHorizon,Number(opt||p.market==='forex'));assert.equal(m.trackLimited+m.holdLimited+m.optInRequired+m.inHorizon,m.seen);
 }
});
test('rotate memory by asset, symbol and track, validate first and isolate experimental rules',()=>{
 const charts=[inside(),retest('15m',fx),retest('1h',gold)];
 const row=(s:string,f:string,m:string)=>[s,f,'buy',m,'RANGE','PAPER_RULE',20,7,13,-.1];
 const btc=row('BTCUSDT','5m','VWAP_RECLAIM'),eur=row(fx,'15m','SESSION_MOMENTUM'),xau=row(gold,'1h','DAILY_TREND_CONTINUATION');
 const many=Array.from({length:50},()=>btc);
 assert.deepEqual(comparisonRows([[],row(fx,'15m','FX_SESSION_RETEST'),...many,eur,xau],charts as any),[btc,eur,xau]);
});
test('low remaining public budget slows candles and does not delay quotes',async()=>{
 let clock=10000;const times:number[]=[];
 const queue=new PublicMarketQueue('BYBIT',async()=>{times.push(clock);return Response.json({retCode:0},
 {headers:{'X-Bapi-Limit':'10','X-Bapi-Limit-Status':'2'}});},()=>clock,{},async ms=>{clock+=ms;});
 queue.paceDiscoveryCandles();
 for(const path of ['kline','tickers','kline'])await queue.read(path,new URLSearchParams());
 assert.deepEqual(times,[10000,10000,11400]);
});
test('coverage keeps missing books, adverse funding and payoff holds separate',()=>{
 const chart=inside(),now=chart.closedAt;
 const noBook:any={},expensive:any={},bad:any={};
 const q={symbol:chart.sourceSymbol,bid:102.75,ask:102.85,at:now,
   nextFunding:now+5000,fundingMinutes:480,fundingRate:.08};
 function get(book:any,stats:any){
  return paperRows([chart],{},new Map(book?[[q.symbol,book]]:[]),now,undefined,undefined,'shadow',stats);
 }
 assert.equal(get(null,noBook)[0].cost_bps,19);assert.equal(noBook['crypto/5m'].noBook,1);
 assert.equal(get(q,expensive).length,0);assert.equal(expensive['crypto/5m'].payoff,1);
 assert.equal(get({...q,nextFunding:now},bad).length,0);
 assert.equal(bad['crypto/5m'].invalidCost,1);
});
test('new rule names match the DB check and are excluded from feedback before the cap',()=>{
 const migration=readFileSync(new URL('../../supabase/migrations/20261223090052_strategy_shadow_and_memory.sql',import.meta.url),'utf8');
 const [constraint,context]=migration.split('create or replace function');
 assert.equal(new Set([...LAB_METHODS,...Object.values(SHADOW_METHODS).flat()]).size,26);
 for(const m of LAB_METHODS)assert(constraint.includes("'"+m+"'")&&!context.includes("'"+m+"'"));
 for(const m of Object.values(SHADOW_METHODS).flat()){
  assert(constraint.includes("'"+m+"'"));assert(context.includes("'"+m+"'"));
 }
 assert(context.indexOf('not in')<context.indexOf('limit 256'));
 assert(!/refresh_strategy_|insert into|alter role/i.test(migration));
});

test('all eligible charts are diagnosed, unusable history and overlapping methods stay separate',()=>{
 const o=inside(),gap=structuredClone(o),s:any={},p:any={};
 gap.bars.splice(-5,1);
 const shadow=paperRows([o,gap],{},new Map(),o.closedAt,undefined,undefined,'shadow',s);
 const primary=paperRows([o,gap],{},new Map(),o.closedAt,undefined,undefined,'primary',p);
 for(const [counts,rows] of [[s,shadow],[p,primary]] as const){
  const c=counts['crypto/5m'];
  assert.equal(c.charts,2);assert.equal(c.invalidHistory,1);assert.equal(c.recordable,rows.length);
  assert.equal(c.raw,c.recordable+c.fade+c.payoff);
 }
 assert(shadow.length>0&&shadow.every(x=>x.origin==='RULE'&&x.run_id===undefined));
 assert(primary.every(x=>LAB_METHODS.includes(x.method as any)));
});
test('sector history is balanced without allowing price-ineligible signals or contaminating live memory',()=>{
 const charts=[inside(),retest('15m',fx),retest('1h',gold)];
 const row=(s:string,f:string,m:string)=>[s,f,'buy',m,'RANGE','PAPER_RULE',1,0,1,-1];
 const input=[...Array.from({length:40},()=>row('BTCUSDT','5m','VWAP_RECLAIM')),
  ...Object.values(SHADOW_METHODS).flat().map(m=>row(gold,'1h',m)),
  row(fx,'15m','SESSION_MOMENTUM'),row(gold,'1h','DAILY_TREND_CONTINUATION')];
 const result=comparisonRows(input,charts as any);
 assert.deepEqual(result.map(r=>r[0]),['BTCUSDT',fx,gold]);
 assert.equal(result.length,3);
});
test('missing budget headers do not manufacture a throttle',async()=>{
 let clock=10000;const times:number[]=[];
 const queue=new PublicMarketQueue('BYBIT',async()=>{times.push(clock);return Response.json({retCode:0});},()=>clock,{},async ms=>{clock+=ms;});
 queue.paceDiscoveryCandles();
 for(const path of ['kline','kline','tickers'])await queue.read(path,new URLSearchParams());
 assert.deepEqual(times,[10000,10180,10180]);
});
