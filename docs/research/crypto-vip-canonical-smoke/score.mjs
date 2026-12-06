// Run from repository root after run.mjs --full --export-confirmed.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {runVipPaperSubscriber} from '../../../supabase/functions/_shared/vip-paper-subscriber.ts';
const dir='docs/research/crypto-vip-canonical-smoke/',root='docs/research/personal-edge-20261127/';
const archive=root+'crypto-source-data.tar.gz',start=Date.UTC(2026,10,1),end=Date.UTC(2026,10,27),iso=t=>new Date(t).toISOString();
assert.equal(createHash('sha256').update(readFileSync(archive)).digest('hex'),JSON.parse(readFileSync(root+'crypto-source-data.json')).sha256);
const nativeDir=process.argv[2];
let native=null;
if(nativeDir){
 const raw=gunzipSync(readFileSync(join(nativeDir,'candles.json.gz')));
 const manifest=JSON.parse(readFileSync(join(nativeDir,'manifest.json')));
 assert.equal(createHash('sha256').update(raw).digest('hex'),manifest.candles_sha256);
 native=JSON.parse(raw);
}
const names=execFileSync('tar',['tzf',archive],{encoding:'utf8'}).split('\n'),cache=new Map();
function load(prefix){
 const matches=names.filter(n=>n.startsWith(prefix)&&n.endsWith('-'+end+'.json.gz'));assert.equal(matches.length,1);
 return JSON.parse(gunzipSync(execFileSync('tar',['xOzf',archive,matches[0]],{maxBuffer:2000000})));
}
function market(symbol){
 if(cache.has(symbol))return cache.get(symbol);
 const existing=symbol==='DOGEUSDT',m=existing||native?5:15,w=m*60000,tf=m+'m';
 const rows=native&&!existing?native[symbol]:load('klines-'+symbol+'-'+tf+'-').filter(r=>r[0]>=start);
 assert(rows?.length,'missing native market: '+symbol);
 const bars=new Map();
 for(const [t,o,h,l,c] of rows){
  assert(t>=start&&t<end&&t%w===0&&!bars.has(t),'noncanonical timeframe or duplicate: '+symbol);
  bars.set(t,{open_time:iso(t),open:+o,high:+h,low:+l,close:+c});
 }
 if(!native||existing)assert.equal(bars.size,(end-start)/w);
 const slice=(from,to)=>{
  const out=[];
  for(let t=from;t+w<=to;t+=w){
   const bar=bars.get(t);
   assert(bar,'missing '+tf+' candle for '+symbol+' at '+iso(t));
   out.push(bar);
  }
  return out;
 };
 const result={tf,w,slice,rates:load('funding-'+symbol+'-rates-')};cache.set(symbol,result);return result;
}
function score(s,delay,cost){
 const {w,tf,slice,rates}=market(s.symbol),at=Date.parse(s.event.at),arr=at+delay*60000;
 const {entry_plan:entry,risk_proposal:r,identity}=s.plan,deadline=Date.parse(s.entryDeadline),exp=Date.parse(entry.expires_at);
 assert(s.event.confirmedSignalId&&s.event.status==='ACTIVE'&&identity.strategy_id===s.strategy&&at>=start&&at<end);
 const base={id:s.event.setupId,at:s.event.at,delay,cost};
 if(at%w||arr%w)return {...base,status:'TIMING_UNAVAILABLE'};
 if(arr>=Math.min(deadline,exp))return {...base,status:'ENTRY_EXPIRED'};
 const buy=s.side==='buy';assert(buy||s.side==='sell');
 const waiting=slice(at,arr);
 if(waiting.some(b=>buy?b.low<=r.initial_stop||b.high>=r.tp1:b.high>=r.initial_stop||b.low<=r.tp1))return {...base,status:'MISSED'};
 const plan={signal_id:s.event.confirmedSignalId,strategy_id:s.strategy,strategy_version:identity.strategy_version,market:'crypto',provider:'binance_usdm',symbol:s.symbol,timeframe:tf,side:s.side,entry_low:entry.zone.low,entry_high:entry.zone.high,stop_loss:r.initial_stop,tp1:r.tp1,tp2:r.tp2,risk_reward:r.proposed_risk_reward,expires_at:entry.expires_at};
 const policy={mode:'offline_paper',admitted_at:iso(arr),fee_bps_per_side:cost},feed={provider:plan.provider,symbol:s.symbol,timeframe:tf,candles:slice(arr,Math.min(exp,end))};
 const state=t=>runVipPaperSubscriber(plan,policy,feed,iso(t)).trade;
 const lastEntry=state(Math.min(deadline,exp,end));
 if(lastEntry.effective_entry===null)return {...base,status:Math.min(deadline,exp)<=end?'NO_FILL':'PENDING_CENSORED'};
 const t=state(end);
 if(t.status!=='CLOSED')return {...base,status:'OPEN_CENSORED'};
 let funding=0;
 for(const f of rates.filter(f=>f.fundingTime>=arr&&f.fundingTime<Date.parse(t.closed_at))){
  const boundary=Math.floor(f.fundingTime/w)*w,before=state(boundary),after=state(boundary+w);
  const unit=(buy?1:-1)*Number(f.markPrice)*Number(f.fundingRate),q=[before.remaining,after.remaining];
  if(before.effective_entry===null&&after.effective_entry!==null)q.push(1);
  funding+=boundary===f.fundingTime?before.remaining*unit:Math.max(...q.map(x=>x*unit));
 }
 const fundingR=funding/Math.abs(t.effective_entry-r.initial_stop);
 return {...base,status:'COMPLETED',reason:t.closure_reason,closed:t.closed_at,entry:t.effective_entry,grossR:t.gross_r,feeR:t.fee_r,fundingR,netR:t.realized_r-fundingR};
}
const result={};
for(const panel of ['core','ten']){
 const rows=JSON.parse(gunzipSync(readFileSync(dir+panel+'-confirmed.json.gz')));
 assert.equal(new Set(rows.map(s=>s.event.setupId)).size,panel==='core'?7:25);
 assert.equal(rows.length,panel==='core'?7:25);
 const dates=new Set(rows.map(s=>s.event.at.slice(0,10)));
 const trades=[],arms=[];
 for(const delay of [0,5,15])for(const cost of [8,15]){
  const arm=rows.map(s=>score(s,delay,cost));trades.push(...arm);
  const completed=arm.filter(x=>x.status==='COMPLETED'),wins=completed.filter(x=>x.netR>0),loss=completed.filter(x=>x.netR<0);
  const sum=a=>a.reduce((v,x)=>v+x.netR,0);
  arms.push({delay,cost,counts:Object.fromEntries([...new Set(arm.map(x=>x.status))].map(k=>[k,arm.filter(x=>x.status===k).length])),wins:wins.length,winPct:completed.length?100*wins.length/completed.length:null,pf:loss.length?-sum(wins)/sum(loss):null,sumNetR:sum(completed)});
 }
 result[panel]={confirmed:rows.length,daysWithoutSignals:26-dates.size,arms,trades};
}
console.log(JSON.stringify(result,null,2));
