// Offline retrospective only. See docs/research/STRATEGY-LAB-REPLAY.md for inputs.
// No credentials, model, account, database, or trading gateway.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {strict as assert} from 'node:assert';
import {consecutiveMarketBars,scheduledMarketClosed} from '../../supabase/functions/_shared/conditional-market.ts';
import {findLabSetups,LAB_METHODS} from '../../supabase/functions/_shared/strategy-lab.ts';
import {scannerObservation} from '../../supabase/functions/_shared/scanner-observation.ts';
import {aggregate,intervals,holds,verified} from './track-comparison/rules.mjs';

const sha = raw => createHash('sha256').update(raw).digest('hex');
const sources = {};
function read(file,hash) {
  const data = file.endsWith('.gz') ? gunzipSync(readFileSync(file)) : readFileSync(file);
  sources[file] = sha(data);
  if(hash) assert.equal(sources[file], hash, file);
  return JSON.parse(data);
}
const root = 'docs/research';
const archive = process.argv[2] ?? '.tmp/lab-nov';
const crypto = process.argv[3] ?? '.tmp/lab-crypto';
const gold = process.argv[4] ?? '.tmp/lab-gold';
const binance = root+'/mission1-qualification-b-20261202/data';
const quotes = (rows,width) => rows.map(r=>({
  at:Date.parse(r.open_time)+width,open:r.open,high:r.high,low:r.low,close:r.close,volume:0,
  ask:{open:r.ask_open,high:r.ask_high,low:r.ask_low,close:r.ask_close}
}));
function archived(file) {
  const receipt=read(file+'.manifest.json');
  const digest=receipt.rowsSha256??receipt.rows_sha256;
  assert.match(digest,/^[0-9a-f]{64}$/);
  return read(file+'.json.gz',digest);
}
const klines = (file,frame) => archived(file).map(r=>({
  at:r[0]+intervals[frame],open:+r[1],high:+r[2],low:+r[3],close:+r[4],volume:+r[5]
}));
const funds = file => archived(file).map(r=>{
  assert.ok(Number.isFinite(+r.fundingRate)&&+r.markPrice>0&&Number.isSafeInteger(r.fundingTime));
  return {at:r.fundingTime,fee:+r.fundingRate * +r.markPrice};
});
function check(bars,width) {
  assert.ok(bars.length && bars.every((b,i)=>verified(b)&&b.at%width===0&&(!i||b.at>bars[i-1].at)));
  return bars;
}

// Keep real partial session buckets only if all absent minutes were scheduled closures.
function goldBars(rows,width) {
  const groups = new Map();
  for(const b of check(rows,60000)) {
    const at = Math.ceil(b.at/width)*width;
    if(!groups.has(at))groups.set(at,[]);
    groups.get(at).push(b);
  }
  const ohlc = q=>({open:q[0].open,high:Math.max(...q.map(b=>b.high)),
    low:Math.min(...q.map(b=>b.low)),close:q.at(-1).close});
  const bars=[];
  for(const [at,q] of groups) {
    const times = new Set(q.map(x=>x.at));
    let complete=true;
    for(let t=at-width;t<at;t+=60000) {
      if(!times.has(t+60000)&&!scheduledMarketClosed('XAUUSD',t,'EXNESS_BROKER_BID_ASK'))complete=false;
    }
    if(complete)bars.push({at,...ohlc(q),ask:ohlc(q.map(b=>b.ask)),volume:0});
  }
  return bars;
}

function costs(market,entry,frame) {
  if(market==='crypto')return [16,30].map(bps=>entry*bps/10000);
  const carry=frame==='1h'?entry*2/10000:0;
  if(market==='gold')return [.11+carry,.20+2*carry];
  const usdCommission=entry>10?entry:1;
  return [7e-5*usdCommission+entry/10000+carry,1e-4*usdCommission+entry*3/10000+2*carry];
}
function evaluate(setup,ctx,future) {
  const {market,frame,at,symbol,rates}=ctx;
  const width=intervals[frame], first=future[0],d=setup.side==='buy'?1:-1;
  if(!first||first.at!==at+width)return {state:'missing'};
  const entry=d>0&&first.ask?first.ask.open:first.open;
  const risk=d*(entry-setup.stop),reward=d*(setup.target-entry);
  if(!(risk>0&&reward>0))return {state:'gap'};
  const [cost,stress]=costs(market,entry,frame);
  const reject=cost>risk*.5?'friction':reward<risk+2*cost?'payoff':null;
  if(future.length<holds[frame]||future.some((b,j)=>j&&!consecutiveMarketBars(symbol,
      future[j-1].at-width,b.at-width,width,'EXNESS_BROKER_BID_ASK')))return {state:'censored',reject};
  for(const [j,bar] of future.entries()) {
    const p=d<0&&bar.ask?bar.ask:bar;
    const hitStop=d*( (d>0?p.low:p.high)-setup.stop )<=0;
    const hitTarget=d*( (d>0?p.high:p.low)-setup.target )>=0;
    if(!hitStop&&!hitTarget&&j+1<holds[frame])continue;
    const exit=hitStop?'stop':hitTarget?'target':'time';
    const px=hitStop?(d*(p.open-setup.stop)<0?p.open:setup.stop):hitTarget?setup.target:p.close;
    // Pay adverse funding even on the exit bar. No credit for beneficial funding.
    const carry=rates.reduce((s,r)=>s+(at<r.at&&r.at<=bar.at?Math.max(0,d*r.fee):0),0);
    const gross=d*(px-entry);
    return {state:'scored',reject,exit,end:bar.at,bars:j+1,both:hitStop&&hitTarget,
      gross:gross/(risk+cost),net:(gross-cost-carry)/(risk+cost),stress:(gross-stress-carry)/(risk+cost)};
  }
  throw Error('Unreachable');
}

// Synthetic invariants never contribute to results. Run before restoring any data.
if (process.argv[2]==='--self-test') {
  const at=Date.parse('2025-06-02T00:00Z'),width=intervals['5m'];
  const ctx={market:'crypto',frame:'5m',symbol:'BTCUSDT',at,rates:[]};
  const long={side:'buy',stop:99,target:102};
  const bars=Array.from({length:12},(_,i)=>({at:at+width*(i+1),open:100,high:100.5,low:99.5,close:100}));
  const time=evaluate(long,ctx,bars);
  assert.equal(time.exit,'time');
  assert.ok(time.stress<time.net&&time.net<0);
  assert.equal(evaluate(long,ctx,bars.slice(0,-1)).state,'censored');
  assert.equal(evaluate(long,ctx,bars.slice(1)).state,'missing');
  assert.equal(evaluate({...long,target:100.4},ctx,bars).reject,'payoff');
  assert.equal(evaluate({...long,stop:99.8},ctx,bars).reject,'friction');
  const ambiguous=evaluate(long,ctx,[{...bars[0],high:103,low:98},...bars.slice(1)]);
  assert.ok(ambiguous.exit==='stop'&&ambiguous.both&&ambiguous.net===-1);
  const gap=evaluate(long,ctx,[bars[0],{...bars[1],open:98,low:97},...bars.slice(2)]);
  assert.ok(gap.net < -1);
  const short=evaluate({side:'sell',stop:101,target:98},{...ctx,market:'forex',symbol:'USDJPY'},
    bars.map(b=>({...b,ask:{...b,high:101.1}})));
  assert.equal(short.exit,'stop');
  const funded=evaluate(long,{...ctx,rates:[{at:at+width,fee:.01}]},bars);
  assert.ok(funded.net<time.net);
  const row={...ctx,...time};
  assert.equal(summarize([row,row]).n,1);
  assert.equal(summarize([row,{...row,at:time.end}]).n,2);
  assert.equal(summarize([{...row,reject:'friction'}]).n,0);
  assert.equal(summarize([{...row,reject:'friction'}],true).n,1);
  console.log('Strategy lab replay invariants passed.');
  process.exit(0);
}

const coverage=[],decisions=[];
function run(window,market,symbol,frame,bars,start,end,rates=[]) {
  const width=intervals[frame],lo=Date.parse(start),hi=Date.parse(end);
  assert.ok(lo<hi);
  const history=check(bars,width).filter(b=>b.at<=hi);
  const native=market!=='crypto';
  const source=native?{source:'SIGNAL_FOREX_READER',provider:'EXNESS',priceBasis:'bid'}:
    {source:'BINANCE_USDM_KLINES',provider:'BINANCE',priceBasis:'last'};
  const row={window,market,symbol,frame,seen:0,valid:0,signals:0};
  let segment=0;
  for(const [i,b] of history.entries()) {
    if(i&&!consecutiveMarketBars(symbol,history[i-1].at-width,b.at-width,width,source.source))segment=i;
    if(b.at<lo||b.at>=hi)continue;
    row.seen++;
    const past=history.slice(Math.max(segment,i+1-(frame==='1h'?150:60)),i+1);
    if(past.length<32)continue;
    const o=scannerObservation(symbol,native?'vip_forex_gold':'vip_crypto',frame,past,
        {...source,identity:'archive:'+symbol,url:null},[],b.at);
    if(!o)continue;
    row.valid++;
    const ideas=findLabSetups({...o,bars:past,windowStart:past[0].at});
    assert.ok(ideas.every(x=>x.variant===market&&x.entry===b.close&&LAB_METHODS.includes(x.method)));
    assert.equal(new Set(ideas.map(s=>s.method)).size,ideas.length);
    for(const setup of ideas) {
      row.signals++;
      const ctx={window,market,symbol,frame,at:b.at,method:setup.method};
      const result=evaluate(setup,{...ctx,rates},history.slice(i+1,i+1+holds[frame]));
      decisions.push({...ctx,...result});
    }
  }
  coverage.push(row);
}
for(const symbol of ['BTCUSDT','ETHUSDT','SOLUSDT']) {
  const rates=funds(binance+'/funding-'+symbol+'-rates-1746057600000-1754006400000');
  const native=klines(binance+'/klines-'+symbol+'-15m-1746057600000-1754006400000','15m');
  for(const frame of ['5m','15m','1h']) {
    if(frame==='5m'&&symbol==='SOLUSDT')continue;
    const bars=frame==='5m'?['05','06','07'].flatMap(month=>{
      const file=crypto+'/'+symbol+'-'+month;
      const manifest=read(file+'.manifest.json');
      assert.equal(manifest.instrumentType,'USDT_PERPETUAL');
      return read(file+'.json',manifest.datasetSha256).map(r=>{
        assert.ok(r.symbol===symbol&&r.timeframe===frame);
        return {at:Date.parse(r.open_time)+300000,open:r.open,high:r.high,low:r.low,close:r.close,volume:r.volume};
      });
    }):aggregate(native,'15m',frame);
    if(frame==='5m'){
      // Independent monthly futures source must agree with stored native 15m candles.
      const rebuilt=aggregate(check(bars,intervals['5m']),'5m','15m');
      assert.ok(rebuilt.length===native.length&&rebuilt.every((b,i)=>
        ['at','open','high','low','close'].every(k=>b[k]===native[i][k])));
    }
    run('early','crypto',symbol,frame,bars,'2025-05-01','2025-07-01',rates);
    run('later','crypto',symbol,frame,bars,'2025-07-01','2025-08-01',rates);
  }
}
for(const symbol of ['ADA','AVAX','BNB','BTC','DOGE','ETH','LINK','SOL','XRP'].map(x=>x+'USDT')) {
  const frame=symbol==='DOGEUSDT'?'5m':'15m';
  const start=frame==='5m'?1793404800000:['BTCUSDT','ETHUSDT','SOLUSDT'].includes(symbol)?1793318400000:1793491200000;
  const bars=klines(archive+'/klines-'+symbol+'-'+frame+'-'+start+'-1795737600000',frame);
  const rates=funds(archive+'/funding-'+symbol+'-rates-1793491200000-1795737600000');
  for(const f of frame==='5m'?[frame]:[frame,'1h']) {
    run('nov','crypto',symbol,f,aggregate(bars,frame,f),'2026-11-01','2026-11-27',rates);
  }
}
for(const symbol of ['GBPUSD','USDJPY']){
  const rows=['02','03'].flatMap(m=>archived(root+'/mission1-forex-20261203/data/'+symbol+'-5m-2026-'+m));
  for(const frame of ['5m','15m','1h']) {
    const bars=aggregate(quotes(rows,300000),'5m',frame);
    run('early','forex',symbol,frame,bars,'2026-02-09','2026-03-01');
    run('later','forex',symbol,frame,bars,'2026-03-01','2026-04-01');
  }
}
const manifest=read(root+'/execution-frontier-20261114/develop-XAUUSD.json.gz').manifests;
const goldRows=['2026-05','2026-06'].flatMap(m=>read(gold+'/XAUUSD-1m-'+m+'.json',
  manifest.find(r=>r.month===m).rowsSha256));
for(const frame of ['5m','15m','1h']) {
  const bars=goldBars(quotes(goldRows,60000),intervals[frame]);
  run('early','gold','XAUUSD',frame,bars,'2026-05-01','2026-06-01');
  run('later','gold','XAUUSD',frame,bars,'2026-06-01','2026-07-01');
}

// No winner selection. Declaration order breaks ties at the same close.
// Each view is its own paper comparison. Only 'combined' deduplicates across views.
function summarize(rows,ignoreGate=false) {
  const occupied=new Map(),trades=[];
  const counts={raw:rows.length,missing:0,gap:0,friction:0,payoff:0,censored:0,overlap:0};
  for(const r of rows) {
    const key=[r.market,r.window,r.symbol].join('/');
    if(r.at<(occupied.get(key)??0)){counts.overlap++;continue;}
    if(!ignoreGate&&r.reject){counts[r.reject]++;continue;}
    if(r.state!=='scored') {
      counts[r.state]++;
      if(r.state==='censored')occupied.set(key,r.at+holds[r.frame]*intervals[r.frame]);
      continue;
    }
    trades.push(r);occupied.set(key,r.end);
  }
  const n=trades.length,days=new Map();
  let loss=0,gain=0,stress=0;
  for(const t of trades) {
    const day=new Date(t.at).toISOString().slice(0,10);
    days.set(day,(days.get(day)??0)+t.net);
    loss-=Math.min(0,t.net);gain+=Math.max(0,t.net);stress+=t.stress;
  }
  const round=x=>+x.toFixed(4);
  const best=days.size>1?[...days].sort((a,b)=>b[1]-a[1])[0]:null;
  const remaining=best?trades.filter(t=>new Date(t.at).toISOString().slice(0,10)!==best[0]):[];
  const rejected=trades.filter(t=>t.reject);
  const mean=(rows,key)=>rows.length?round(rows.reduce((s,r)=>s+r[key],0)/rows.length):null;
  assert.equal(counts.raw,n+counts.overlap+counts.censored+counts.friction+counts.payoff+counts.gap+counts.missing);
  return {...counts,n,days:days.size,symbols:new Set(trades.map(r=>r.symbol)).size,
    wins:trades.filter(r=>r.net>0).length,stops:trades.filter(r=>r.exit==='stop').length,
    firstBarStops:trades.filter(r=>r.exit==='stop'&&r.bars===1).length,
    ambiguous:trades.filter(r=>r.both).length,time:trades.filter(r=>r.exit==='time').length,
    meanR:n?round((gain-loss)/n):null,pf:loss?round(gain/loss):null,stressR:n?round(stress/n):null,
    meanExBestDay:mean(remaining,'net'),grossR:mean(trades,'gross'),
    ...(ignoreGate?{wouldFail:rejected.length,wouldFailMeanR:mean(rejected,'net')}:{})};
}
decisions.sort((a,b)=>a.at-b.at||LAB_METHODS.indexOf(a.method)-LAB_METHODS.indexOf(b.method));
const results={};
for(const market of ['crypto','forex','gold']) {
  for(const window of market==='crypto'?['early','later','nov']:['early','later']) {
    const rows=decisions.filter(r=>r.market===market&&r.window===window);
    const by=key=>Object.fromEntries(key.map(x=>[x,summarize(rows.filter(r=>r.frame===x||r.method===x))]));
    results[market+'/'+window]={combined:summarize(rows),ungated:summarize(rows,true),frames:by(Object.keys(intervals)),methods:by(LAB_METHODS)};
  }
}
const pooled=summarize(decisions);
assert.equal(pooled.n,Object.values(results).reduce((n,r)=>n+r.combined.n,0));
console.log(JSON.stringify({version:1,sources,coverage,pooled,results},null,2));
