import {intradayExit} from '../../supabase/functions/_shared/strategy-intraday-exit.ts';
import {costHeadroomBps} from '../../supabase/functions/_shared/strategy-blocks.ts';
import {readFileSync, readdirSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {scannerObservation} from '../../supabase/functions/_shared/scanner-observation.ts';
import {discoverStrategyCandidates as before} from '../../.tmp/base365/supabase/functions/_shared/strategy-gpt-candidates.ts';
import {discoverStrategyCandidates as after,admitStrategyCandidate} from '../../supabase/functions/_shared/strategy-gpt-candidates.ts';
import {alignStrategyStop,spaceCryptoSetup} from '../../supabase/functions/_shared/strategy-spacing.ts';
import {cryptoSignalConfirmation} from '../../supabase/functions/_shared/crypto-signal-confirmation.ts';
const hist=[],source={source:'BYBIT_LINEAR_KLINES',provider:'BYBIT',identity:'scenario',url:null,priceBasis:'LAST_TRADE'};
const [archive,mode,december]=process.argv.slice(2);
if(!archive||!['base','stress'].includes(mode))throw Error('Use ARCHIVE base|stress [PRIVATE_DECEMBER_DIRECTORY]');
const ticks={AVAXUSDT:.001,DOTUSDT:.0001,SOLUSDT:.01,LINKUSDT:.001,ADAUSDT:.0001,BTCUSDT:.1,XRPUSDT:.0001,DOGEUSDT:.00001,BNBUSDT:.01,ETHUSDT:.01};
const step={'5m':300000,'15m':900000,'1h':3600000},universe=/^(BTC|ETH|ADA|AVAX|BNB|LINK|XRP|SOL|DOGE|DOT)USDT$/;
const series=[];
if(december)for(let i=0;i<18;i+=2)for(const {s,f,bars} of JSON.parse(readFileSync(december+'/bar362-'+i+'.json'))){
 if(!s.match(universe))continue;
 series.push({s,f,bars:bars.map(([at,open,high,low,close])=>({at,open,high,low,close,volume:0})),group:'Dec'});
}
for(const file of readdirSync(archive).sort()){
 const [,s,f]=file.split('-');if(!s.match(universe))continue;
 const bars=JSON.parse(gunzipSync(readFileSync(archive+'/'+file))).map(r=>({at:r[0]+step[f],open:+r[1],high:+r[2],low:+r[3],close:+r[4],volume:+r[5]}));
 series.push({s,f,bars,group:'Nov'});
 if(f==='15m'){
 const h=[];for(let i=3;i<bars.length;i++)if(bars[i].at%3600000===0){
 const b=bars.slice(i-3,i+1);if(b.some((c,k)=>c.at!==b[0].at+k*step[f]))continue;
 h.push({at:b[3].at,open:b[0].open,high:Math.max(...b.map(c=>c.high)),low:Math.min(...b.map(c=>c.low)),close:b[3].close,volume:b.reduce((v,c)=>v+c.volume,0)})}
 series.push({s,f:'1h',bars:h,group:'Nov'});
 }
}
for(const s of ['BTCUSDT','ETHUSDT','SOLUSDT']){
 const bars=JSON.parse(gunzipSync(readFileSync('docs/research/mission1-qualification-b-20261202/data/klines-'+s+'-15m-1746057600000-1754006400000.json.gz'))).map(r=>({at:r[0]+900000,open:+r[1],high:+r[2],low:+r[3],close:+r[4],volume:+r[5]}));
 series.push({s,f:'15m',bars,group:'May'});
 const h=[];for(let i=3;i<bars.length;i++)if(bars[i].at%3600000===0){
 const b=bars.slice(i-3,i+1);if(b.some((c,k)=>c.at!==b[0].at+k*900000))continue;
 h.push({at:b[3].at,open:b[0].open,high:Math.max(...b.map(c=>c.high)),low:Math.min(...b.map(c=>c.low)),close:b[3].close,volume:b.reduce((v,c)=>v+c.volume,0)})}
 series.push({s,f:'1h',bars:h,group:'May'});
}
const counts={};
for(const {group,s,f,bars} of series){
 const first=group==='Dec'&&f==='1h'?31:59;for(let i=first;i<bars.length;i++){
 const range=bars.slice(i-first,i+1),now=bars[i].at+100, start=group==='Dec'?Date.parse('2026-12-19T03:10Z'):Date.parse('2026-11-01T00:00Z');
 if(group!=='May'&&now<start||now>=(group==='Dec'?Date.parse('2026-12-20T03:10Z'):Date.parse('2026-11-27T00:00Z')))continue;
 const o=scannerObservation(s,'vip_crypto',f,range,source,[],now);if(!o)continue;
 const get=fn=>fn(o,{now,tracks:['SCALP','INTRADAY','SWING']}).candidates;
 const a=get(before),b=get(after);
 const countsRow=counts[group+f]??={windows:0,before:0,after:0,lost:0};
 countsRow.windows++;countsRow.before+=a.length;countsRow.after+=b.length;
 countsRow.lost+=a.filter(c=>!b.find(d=>JSON.stringify(c)===JSON.stringify(d))).length;
 for(const raw of b.filter(x=>!a.find(y=>x.id===y.id))){
 const tickSize=ticks[s];if(!tickSize)throw Error(s);
 const c=alignStrategyStop(spaceCryptoSetup(raw,o.bars),tickSize),d=c.side==='buy'?1:-1;
 const next=bars[i+1];if(!next||next.at!==bars[i].at+step[f])continue;
 const spread=Math.max(next.open*.0002,tickSize);
 const q={sourceSymbol:s,provider:source.provider,identity:source.identity,priceBasis:source.priceBasis,observedAt:now,bid:next.open-spread/2,ask:next.open+spread/2,tickSize};
 const p={roundTripFeeBps:11,slippageBps:mode==='stress'?14:5,fundingBps:f==='1h'?6:1,spreadReserveFraction:1,costEvidenceId:'scenario',minimumNetRewardR:1,maximumSpreadBps:10,maximumAdverseAtr:.5,quoteMaxAgeMs:15000};
 const admission=admitStrategyCandidate(c,q,p,now),why=cryptoSignalConfirmation(c,o.bars,admission);
 if(!admission.eligible||why.length||bars[i+c.maxHoldBars]?.at!==bars[i].at+step[f]*c.maxHoldBars)continue;
 const entry=admission.entryPrice,cost=admission.modeledCostPerUnit,risk=d*(entry-c.stop);
 const exit=intradayExit(c,admission),cap=entry+d*Math.min(d*(c.tp2-entry),1.5*risk);
 function path(kind){
 const first=kind==='managed'&&exit.management.kind==='TP1_THEN_RUNNER'?exit.tp1:null;
 const target=kind==='cap'?cap:c.tp2;
 let pnl=0,qty=1,how='time';
 for(let j=1;j<=c.maxHoldBars;j++){
 const row=bars[i+j],stop=qty===1?c.stop:entry;
 const stopHit=d===1?row.low<=stop:row.high>=stop;
 const take=x=>d===1?row.high>=x:row.low<=x;
 let fill=null;
 if(stopHit){fill=d*(row.open-stop)<0?row.open:stop;how=qty===1?'sl':'be';}
 else {
 if(qty===1&&first!==null&&take(first)){pnl+=.5*d*(first-entry);qty=.5;}
 if(take(target)){fill=target;how='tp';}
 else if(j===c.maxHoldBars)fill=row.close;
 }
 if(fill!==null){
 pnl+=qty*d*(fill-entry);
 return {net:(pnl-cost)/(risk+cost),gross:pnl/(risk+cost),end:row.at,how};}
 }
 }
 hist.push({trigger:raw.evidence.trigger,id:c.id,head:costHeadroomBps(c),group,s,f,at:c.confirmedAt,family:c.strategyId,pass:!why.length,risk,cost,split:exit.management.kind==='TP1_THEN_RUNNER',base:path('full'),cap:path('cap'),managed:path('managed')});
 }
 }
}
const p=n=>+(n.toFixed(3));
function select(rows,kind='base'){
 const free={};return rows.slice().sort((a,b)=>a.at-b.at||b.head-a.head||a.id.localeCompare(b.id)).filter(c=>(!free[c.s]||free[c.s]<=c.at)&&(free[c.s]=c[kind].end));
}
const avg=(x,fn)=>p(x.reduce((sum,t)=>sum+fn(t),0)/x.length);

for(const group of ['Nov','Dec','May'])for(const f of ['5m','15m','1h']){
 const list=hist.filter(t=>t.group===group&&t.f===f);const ctr=counts[group+f];
 if(!ctr)continue;
 if(ctr.lost>0)throw Error('Original candidate lost '+group+' '+f);
 console.log(group,f,JSON.stringify(ctr),...['VALUE_RETEST','CHANNEL_RETEST'].map(name=>{
 const a=select(list.filter(x=>x.trigger===name),'managed');
 return [name,a.length,a.length?avg(a,x=>x.managed.net):null,a.filter(x=>x.managed.net>0).length].join(':')}));
}
