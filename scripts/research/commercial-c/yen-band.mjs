// Same frozen 12-close / 2 ATR / 5R mathematics on a separately attributed, wall-clock-contiguous series.
import {readFileSync,writeFileSync} from 'node:fs';
import {launchSeries} from '../../../supabase/functions/_shared/launch-strategy-families.ts';
import {evaluateBrokerFamily,BROKER_FAMILY_CANDIDATES,brokerFamilyId} from '../../../supabase/functions/_shared/broker-strategy-families.ts';

const pack=JSON.parse(readFileSync(process.argv[2]));
const def=BROKER_FAMILY_CANDIDATES.find(c=>brokerFamilyId(c)==='forex.native-band-reentry-60-12-2-5');
function band(rows){
  const mean=rows.reduce((s,r)=>s+r.close,0)/rows.length;
  const sigma=Math.sqrt(rows.reduce((s,r)=>s+(r.close-mean)**2,0)/rows.length);
  return [mean-2*sigma,mean+2*sigma];
}
const result={};
for (const [source,history] of Object.entries(pack.data)){
  const events=[],rejects={};
  let prefix=[],warm=0,eligible=0;
  for(const [open,openBid,high,low,close,ask_open,ask_high,ask_low,ask_close,volume] of history){
    const at=open+60;
    if(at>=pack.end)break;
    const b={symbol:'USDJPY',market_type:'forex',source,timeframe:'1h',open_time:new Date(open*60000).toISOString(),
      open:openBid,high,low,close,ask_open,ask_high,ask_low,ask_close,volume};
    if(prefix.length && Date.parse(prefix.at(-1).open_time)+3600000!==open*60000)prefix=[];
    prefix.push(b);
    if(at<pack.start)continue;
    eligible++;
    if(prefix.length<100)continue;
    warm++;
    const s=launchSeries(prefix,12), i=prefix.length-1,prior=prefix[i-1];
    const [oldLow,oldHigh]=band(prefix.slice(-13,-1)),[newLow,newHigh]=band(prefix.slice(-12));
    const range=Math.abs(s.fast[i]-s.slow[i])<s.atr[i];
    const side=range && prior.close<oldLow && close>newLow && close>openBid?1:
      range && prior.close>oldHigh && close<newHigh && close<openBid?-1:0;
    const native=evaluateBrokerFamily({symbol:'USDJPY',market:'forex',timeframe:'1h',candles:prefix,evaluated_at:new Date(at*60000).toISOString()},def);
    if(source==='EXNESS_BROKER_BID_ASK'){
      if((!!side)!==(native.status==='candidate') || side && (native.direction!==(side===1?'buy':'sell') ||
        Math.abs(native.stop_loss-(close-side*2*s.atr[i]))>1e-9))throw Error('Entry math differs from canonical source evaluator');
    }else if(native.status==='candidate')throw Error('Unexpected foreign-source authorization');
    if(native.status!=='candidate')rejects[native.rejection_reason]=(rejects[native.rejection_reason]??0)+1;
    if(side)events.push({at,side,entry:close,risk:2*s.atr[i],symbol:'USDJPY'});
  }
  result[source]={eligible,warm,events,canonical_rejections:rejects};
}
writeFileSync(process.argv[3],JSON.stringify(result));

