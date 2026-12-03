/** Frozen BTC September continuation screen; no external actions. */
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {watchedStrategyCatalog} from '../../../supabase/functions/_shared/watched-strategy-catalog.ts';
const ids=['crypto.launch-trend-pullback-48-1.5-5','crypto.m1-swing-continuation-4h-v1'];
const caps=[48,36], width=4*3600000;
const first=Date.UTC(2025,8,2), end=Date.UTC(2025,9,1), origin=Date.UTC(2025,8,1)-960*width;
const files=process.argv.slice(2).map(p=>readFileSync(p));
if(files.length!==2)throw Error('expected native prefix and September tail');
const raw=files.flatMap(b=>JSON.parse(b.toString()) as any[][]);
const rows=raw.map((r,i)=>{
 const t=origin+i*width;
 if(r[0]!==t||r[6]!==t+width-1)throw Error('noncontiguous native bars');
 const [open,high,low,close,volume,quote_volume]=[1,2,3,4,5,7].map(k=>typeof r[k]==='string'&&r[k].trim()?Number(r[k]):NaN);
 if(![open,high,low,close,volume,quote_volume].every(Number.isFinite)||low<=0||low>Math.min(open,close)||high<Math.max(open,close)||volume<0||quote_volume<0)throw Error('invalid OHLCV');
 return {symbol:'BTCUSDT',market_type:'crypto' as const,timeframe:'4h',open_time:new Date(t).toISOString(),open,high,low,close,volume,quote_volume,source:'BINANCE_USDM_PUBLIC_API',instrument_type:'USDT_PERPETUAL' as const};
});
if(rows.length!==(end-origin)/width)throw Error('unexpected calendar coverage');
const defs=ids.map(id=>{
 const x=watchedStrategyCatalog().find(d=>d.id===id);
 if(!x)throw Error('missing frozen catalog definition: '+id);
 return x;
});
const events=rows.flatMap((bar,i)=>{
 const t=Date.parse(bar.open_time);
 if(t<first||t>=end)return [];
 const proposals=defs.flatMap((def,k)=>{
  const v=def.evaluate({symbol:'BTCUSDT',market:'crypto',timeframe:'4h',candles:rows.slice(i-960,i),evaluated_at:bar.open_time});
  if(v.status!=='candidate')return [];
  const sign=v.direction==='buy'||v.direction==='BUY'?1:v.direction==='sell'||v.direction==='SELL'?-1:0;
  if(!sign||![v.stop_loss,v.tp2].every(x=>x!=null&&Number.isFinite(x)))throw Error('invalid candidate: '+JSON.stringify(v));
  return [{k,id:ids[k],sign,reference:v.entry_low, stop:Number(v.stop_loss), target:Number(v.tp2)}];
 });
 return [{bar,t,proposals}];
});
const day=(t:number)=>new Date(t).toISOString().slice(0,10);
type Open={id:string,at:number,sign:number,open:number,stop:number,target:number,bars:number,cap:number};
function simulate(allowed:number[], costBps:number){
 let p:Open|undefined, rangeRejected=0, busy=0, entered=0, highWater=0, net=0, dd=0;
 const closed:Array<{id:string;date:string;closedAt:string;reason:string;r:number}>=[];
 for(const {bar,t,proposals} of events){
  const valid=proposals.filter(x=>allowed.includes(x.k));
  if(p)busy+=valid.length;
  if(!p){
   for(const c of valid){
    if(c.sign*(bar.open-c.stop)<=0||c.sign*(c.target-bar.open)<=0){rangeRejected++;continue}
    p={id:c.id,at:t,sign:c.sign,open:bar.open,stop:c.stop,target:c.target,bars:0,cap:caps[c.k]};entered++;break;
   }
  }
  if(!p)continue;
  p.bars++;
  const stopGap=p.sign*(bar.open-p.stop)<=0;
  const targetGap=p.sign*(bar.open-p.target)>=0;
  const stop=p.sign*((p.sign>0?bar.low:bar.high)-p.stop)<=0;
  const target=p.sign*((p.sign>0?bar.high:bar.low)-p.target)>=0;
  let exit:number|undefined, reason='';
  if(stopGap){exit=bar.open;reason='stop-gap'}
  else if(targetGap){exit=p.target;reason='target-gap'}
  else if(stop){exit=p.stop;reason=target?'ambiguous-stop-first':'stop'}
  else if(target){exit=p.target;reason='target'}
  else if(p.bars>=p.cap){exit=bar.close;reason='timeout'}
  if(exit===undefined)continue;
  const r=(p.sign*(exit-p.open)-(p.open+exit)/2*costBps/10000)/Math.abs(p.open-p.stop);
  net+=r; highWater=Math.max(highWater,net);dd=Math.max(dd,highWater-net);
  closed.push({id:p.id,date:day(p.at),closedAt:new Date(t+width-1).toISOString(),reason,r});p=undefined;
 }
 const gains=closed.reduce((s,t)=>s+Math.max(0,t.r),0),loss=closed.reduce((s,t)=>s-Math.min(0,t.r),0);
 return {costBps,entered,busy,rangeRejected,censored:p?{id:p.id,date:day(p.at)}:null,closed:closed.length,netR:net,profitFactor:loss>0?gains/loss:null,winRate:closed.length?closed.filter(t=>t.r>0).length/closed.length:null,realizedDrawdownR:dd,trades:closed};
}
const panels=[[0],[1],[0,1]].map(allowed=>{
 const fit=events.filter(e=>e.proposals.some(x=>allowed.includes(x.k))),dates=new Set(fit.map(e=>day(e.t)));
 return {ids:allowed.map(k=>ids[k]),proposals:fit.reduce((s,e)=>s+e.proposals.filter(x=>allowed.includes(x.k)).length,0),candidateDays:dates.size,inactiveDays:29-dates.size,base:simulate(allowed,12),stress:simulate(allowed,22)};
});
console.log(JSON.stringify({inputs:files.map(b=>createHash('sha256').update(b).digest('hex')),range:[day(first),day(end)],closes:events.length,panels,proposals:events.filter(e=>e.proposals.length).map(e=>({at:e.bar.open_time,proposals:e.proposals}))},null,2));
