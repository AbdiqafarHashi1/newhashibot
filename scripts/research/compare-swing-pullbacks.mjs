// Restore #370 supabase/functions under .tmp/base, then run with node --import tsx.
// Arguments are a November development directory as in CLOSED-FRAME-REVIEW.md
// and optionally a private directory of JSON arrays of {s,f,bars} using only
// undisputed 1h Bybit bars [closeMs,open,high,low,close] through Dec 20 21:50 UTC.
import {readFileSync,readdirSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {scannerObservation} from '../../supabase/functions/_shared/scanner-observation.ts';
import {discoverStrategyCandidates as before} from '../../.tmp/base/supabase/functions/_shared/strategy-gpt-candidates.ts';
import {discoverStrategyCandidates as after,admitStrategyCandidate} from '../../supabase/functions/_shared/strategy-gpt-candidates.ts';
import {alignStrategyStop,spaceCryptoSetup} from '../../supabase/functions/_shared/strategy-spacing.ts';
import {intradayExit} from '../../supabase/functions/_shared/strategy-intraday-exit.ts';

const [archive,privateDir]=process.argv.slice(2),hour=3600000;
const ticks={AVAXUSDT:.001,DOTUSDT:.0001,SOLUSDT:.01,LINKUSDT:.001,ADAUSDT:.0001,
 BTCUSDT:.1,XRPUSDT:.0001,DOGEUSDT:.00001,BNBUSDT:.01,ETHUSDT:.01};
const source={source:'BYBIT_LINEAR_KLINES',provider:'BYBIT',identity:'scenario',url:null,priceBasis:'LAST_TRADE'};
function hourly(path){
 const data=JSON.parse(gunzipSync(readFileSync(path))),rows=[];
 for(let i=3;i<data.length;i++){
  const at=data[i][0]+hour/4,b=data.slice(i-3,i+1);
  if(at%hour||b.some((bar,k)=>bar[0]!==at-hour+k*hour/4))continue;
  rows.push({at,open:+b[0][1],high:Math.max(...b.map(r=>+r[2])),low:Math.min(...b.map(r=>+r[3])),
   close:+b[3][4],volume:b.reduce((sum,x)=>sum+Number(x[5]),0)});
 }
 return rows;
}

function simulate(c,bars,now,tickSize,slippageBps){
 const duration=c.maxHoldBars,d=c.side==='buy'?1:-1;
 if(bars.length!==duration||bars.some((b,j)=>b.at!==c.confirmedAt+(j+1)*hour))return;
 const mid=bars[0].open,spread=Math.max(mid*.0002,tickSize);
 const quote={...source,sourceSymbol:c.sourceSymbol,bid:mid-spread/2,ask:mid+spread/2,observedAt:now,tickSize};
 const policy={roundTripFeeBps:11,slippageBps,fundingBps:6,spreadReserveFraction:1,costEvidenceId:'scenario',
  minimumNetRewardR:1,maximumSpreadBps:10,maximumAdverseAtr:.5,quoteMaxAgeMs:15000};
 const admission=admitStrategyCandidate(c,quote,policy,now);
 if(!admission.eligible)return;
 const entry=admission.entryPrice,cost=admission.modeledCostPerUnit,exit=intradayExit(c,admission);
 let qty=1,pnl=0;
 for(const b of bars){
  const stop=qty===1?c.stop:entry,adverse=d===1?b.low:b.high,favorable=d===1?b.high:b.low;
  let fill;
  if(d*(adverse-stop)<=0)fill=d*(b.open-stop)<0?b.open:stop;
  else{
   if(qty===1&&exit.management.kind==='TP1_THEN_RUNNER'&&d*(favorable-exit.tp1)>=0){
    qty=.5;pnl=.5*d*(exit.tp1-entry);
    // If intrabar order is unknown assume an immediate return to entry.
    if(d*(adverse-entry)<=0)fill=entry;
   }
   if(fill===undefined&&d*(favorable-exit.tp2)>=0)fill=exit.tp2;
   if(fill===undefined&&b===bars.at(-1))fill=b.close;
  }
  if(fill!==undefined)return {net:(pnl+qty*d*(fill-entry)-cost)/(d*(entry-c.stop)+cost),end:b.at};
 }
}

const results={};
function compare(group,s,bars,start){
 const summary=results[group]??={windows:0,original:0,changed:0,added:0,base:[],stress:[]},busy={};
 for(let i=31;i<bars.length;i++){
  if(bars[i].at<start)continue;
  const now=bars[i].at+100;
  const o=scannerObservation(s,'vip_crypto','1h',bars.slice(i-31,i+1),source,[],now);
  if(!o)continue;
  const get=fn=>fn(o,{now,tracks:['SWING']}).candidates;
  const a=get(before).map(x=>JSON.stringify(x)),b=get(after);
  summary.windows++;summary.original+=a.length;
  summary.changed+=a.filter(x=>!b.some(y=>JSON.stringify(y)===x)).length;
  for(const raw of b.filter(x=>!a.includes(JSON.stringify(x)))){
   summary.added++;
   const c=alignStrategyStop(spaceCryptoSetup(raw,o.bars),ticks[s]);
   for(const [mode,bps] of [['base',5],['stress',14]]){
    if(busy[mode]>c.confirmedAt)continue;
    const trade=simulate(c,bars.slice(i+1,i+1+c.maxHoldBars),now,ticks[s],bps);
    if(trade){summary[mode].push(+trade.net.toFixed(3));busy[mode]=trade.end;}
   }
  }
 }
}

for(const s of ['BTCUSDT','ETHUSDT','SOLUSDT']){
 const dir='docs/research/mission1-qualification-b-20261202/data/';
 compare('May-July',s,hourly(dir+'klines-'+s+'-15m-1746057600000-1754006400000.json.gz'),0);
}
for(const file of readdirSync(archive).sort()){
 const [,s,f]=file.split('-');
 if(f==='15m'&&ticks[s])compare('November',s,hourly(archive+'/'+file),Date.parse('2026-11-01T00:00Z'));
}
if(privateDir)for(const file of readdirSync(privateDir).filter(x=>x.endsWith('.json'))){
 for(const {s,f,bars} of JSON.parse(readFileSync(privateDir+'/'+file))){
  if(f==='1h'&&ticks[s])compare('December',s,bars.map(([at,open,high,low,close])=>({at,open,high,low,close,volume:0})),Date.parse('2026-12-19T00:00Z'));
 }
}
console.log(JSON.stringify(results));
