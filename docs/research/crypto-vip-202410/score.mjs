// Run from repository root after run.mjs; pass the same cache directory.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {runVipPaperSubscriber} from '../../../supabase/functions/_shared/vip-paper-subscriber.ts';
const dir='docs/research/crypto-vip-202410/',cache=new Map(),inputs=process.argv[2];
const start=Date.UTC(2024,9,1),end=Date.UTC(2024,10,1),iso=t=>new Date(t).toISOString();
const load=name=>JSON.parse(gunzipSync(readFileSync(inputs+'/'+name+'.zip.json.gz')));
const manifest=JSON.parse(readFileSync(inputs+'/manifest.json'));
const fundingFiles=manifest.filter(f=>f.file.includes('fundingRate'));
assert.equal(fundingFiles.length,10);
const hasMarks=fundingFiles.every(f=>f.header.includes('mark_price'));
function market(symbol){
 if(cache.has(symbol))return cache.get(symbol);
 const m=5,w=m*60000,tf=m+'m';
 const bars=load(symbol+'-'+tf+'-2024-10').filter(r=>r[0]>=start).map(([t,o,h,l,c],i)=>{
  assert.equal(t,start+i*w);return {open_time:iso(t),open:+o,high:+h,low:+l,close:+c};
 });
 assert.equal(bars.length,(end-start)/w);
 const result={tf,w,bars,rates:hasMarks?load(symbol+'-fundingRate-2024-10'):[]};cache.set(symbol,result);return result;
}
function score(s,delay,cost){
 const {w,tf,bars,rates}=market(s.symbol),at=Date.parse(s.event.at),arr=at+delay*60000;
 const {entry_plan:entry,risk_proposal:r,identity}=s.plan,deadline=Date.parse(s.entryDeadline),exp=Date.parse(entry.expires_at);
 assert(s.event.confirmedSignalId&&s.event.status==='ACTIVE'&&identity.strategy_id===s.strategy&&at>=start&&at<end);
 const base={id:s.event.setupId,at:s.event.at,delay,cost};
 if(at%w||arr%w)return {...base,status:'TIMING_UNAVAILABLE'};
 if(arr>=Math.min(deadline,exp))return {...base,status:'ENTRY_EXPIRED'};
 const buy=s.side==='buy';assert(buy||s.side==='sell');
 const waiting=bars.slice((at-start)/w,(arr-start)/w);
 if(waiting.some(b=>buy?b.low<=r.initial_stop||b.high>=r.tp1:b.high>=r.initial_stop||b.low<=r.tp1))return {...base,status:'MISSED'};
 const plan={signal_id:s.event.confirmedSignalId,strategy_id:s.strategy,strategy_version:identity.strategy_version,market:'crypto',provider:'binance_usdm',symbol:s.symbol,timeframe:tf,side:s.side,entry_low:entry.zone.low,entry_high:entry.zone.high,stop_loss:r.initial_stop,tp1:r.tp1,tp2:r.tp2,risk_reward:r.proposed_risk_reward,expires_at:entry.expires_at};
 const policy={mode:'offline_paper',admitted_at:iso(arr),fee_bps_per_side:cost},feed={provider:plan.provider,symbol:s.symbol,timeframe:tf,candles:bars.slice((arr-start)/w,(Math.min(exp,end)-start)/w)};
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
 return {...base,status:'COMPLETED',reason:t.closure_reason,closed:t.closed_at,entry:t.effective_entry,grossR:t.gross_r,feeR:t.fee_r,fundingR:hasMarks?fundingR:null,netR:t.realized_r-fundingR};
}
const result={};
for(const panel of ['core','ten']){
 const rows=JSON.parse(gunzipSync(readFileSync(dir+panel+'-confirmed.json.gz')));
 assert.equal(new Set(rows.map(s=>s.event.setupId)).size,rows.length);
 assert.equal(rows.length,JSON.parse(readFileSync(inputs+'/scanner.json')).arms[panel].activated);
 const dates=new Set(rows.map(s=>s.event.at.slice(0,10)));
 const trades=[],arms=[];
 for(const delay of [0,5,15])for(const cost of [8,15]){
  const arm=rows.map(s=>score(s,delay,cost));trades.push(...arm);
  const completed=arm.filter(x=>x.status==='COMPLETED'),wins=completed.filter(x=>x.netR>0),loss=completed.filter(x=>x.netR<0);
  const sum=a=>a.reduce((v,x)=>v+x.netR,0);
  arms.push({delay,cost,counts:Object.fromEntries([...new Set(arm.map(x=>x.status))].map(k=>[k,arm.filter(x=>x.status===k).length])),wins:wins.length,winPct:completed.length?100*wins.length/completed.length:null,pf:loss.length?-sum(wins)/sum(loss):null,sumNetR:sum(completed)});
 }
 result[panel]={fundingTreatment:hasMarks?'observed_marks':'cost_only_no_marks',confirmed:rows.length,daysWithoutSignals:31-dates.size,arms,trades};
}
console.log(JSON.stringify(result,null,2));
