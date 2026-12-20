import {readFileSync,readdirSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {findPatterns,aggregate,intervals,holds} from './rules.mjs';
import {replay,summarize} from './replay.mjs';

const parse=file=>JSON.parse(gunzipSync(readFileSync(file)));
const series=[];
function add(group,symbol,frame,market,bars,from=0,to=Infinity){
  if(!intervals[frame]||!Array.isArray(bars)||bars.some((b,i)=>b.at%intervals[frame]||(i&&b.at<=bars[i-1].at)))
    throw Error('Invalid history '+symbol);
  series.push({group,symbol,frame,market,bars,from,to});
}
const [archive,privatePath,dayStart,dayEnd]=process.argv.slice(2);
if(archive&&archive!=='-'){
  for(const file of readdirSync(archive).sort()){
    const parts=/^klines-([A-Z]+)-(5m|15m)-(1793404800000|1793318400000|1793491200000)-1795737600000\.json\.gz$/.exec(file);
    if(!parts||parts[1]==='LTCUSDT')continue;
    const [,symbol,frame]=parts;
    const bars=parse(archive+'/'+file).map(r=>({at:r[0]+intervals[frame],open:+r[1],high:+r[2],low:+r[3],close:+r[4],volume:+r[5]}));
    const start=Date.parse('2026-11-01T00:00Z');
    add('Nov',symbol,frame,'crypto',bars,start);
    if(frame==='15m')add('Nov',symbol,'1h','crypto',aggregate(bars,frame,'1h'),start);
  }
  // A distinct, previously used development period, never a final holdout.
  for(const symbol of ['BTCUSDT','ETHUSDT','SOLUSDT']){
    const candles=parse('docs/research/mission1-qualification-b-20261202/data/klines-'+symbol+'-15m-1746057600000-1754006400000.json.gz');
    const bars=candles.map(r=>({at:r[0]+900000,open:+r[1],high:+r[2],low:+r[3],close:+r[4],volume:+r[5]}));
    for(const frame of ['15m','1h']){
      const data=aggregate(bars,'15m',frame);
      add('May-Jul-2025',symbol,frame,'crypto',data);
    }
  }
  for(const symbol of ['GBPUSD','USDJPY']){
    const rows=['02','03'].flatMap(month=>parse('docs/research/mission1-forex-20261203/data/'+symbol+'-5m-2026-'+month+'.json.gz'));
    const bars=rows.map(r=>({at:Date.parse(r.open_time)+300000,open:r.open,high:r.high,low:r.low,close:r.close,
       ask:{open:r.ask_open,high:r.ask_high,low:r.ask_low,close:r.ask_close}}));
    for(const frame of ['5m','15m','1h']){
      const data=aggregate(bars,'5m',frame);
      for(const [label,from,to] of [['Feb','02-09','03-01'],['Mar','03-01','04-01']]){
        const end=Date.parse('2026-'+to+'T00:00Z');
        add(label,symbol,frame,'fx',data.filter(b=>b.at<=end),Date.parse('2026-'+from+'T00:00Z'),end);
      }
    }
  }
}
if(privatePath){
  const rows=JSON.parse(readFileSync(privatePath,'utf8'));
  const lo=dayStart?Date.parse(dayStart):0,hi=dayEnd?Date.parse(dayEnd):Infinity;
  if(!(lo<hi))throw Error('Invalid bounds');
  const seen=new Set();
  for(const {symbol,frame,bars} of rows){
    if(seen.has(symbol+'/'+frame))throw Error('Duplicate series');
    seen.add(symbol+'/'+frame);
    const market=symbol==='XAUUSDT'?'gold':['EURUSDUSDT','GBPUSDUSDT','USDJPYUSDT'].includes(symbol)?'fx':'crypto';
    add('Bybit',symbol,frame,market,bars.map(([at,open,high,low,close])=>({at,open,high,low,close})),lo,hi);
  }
}
const groups=new Map(),coverage=[];
for(const {group,symbol,market,frame,bars,from,to} of series){
  let proposals=0;
  for(let i=31;i<bars.length;i++){
    if(bars[i].at<from||bars[i].at>=to)continue;
    for(const idea of findPatterns(bars,i,frame,market)){
      proposals++;
      const future=bars.slice(i+1,i+1+holds[frame]);
      const key=[group,market,frame,idea.rule].join('/');
      if(!groups.has(key))groups.set(key,[]);
      groups.get(key).push({symbol,idea,future});
    }
  }
  coverage.push({group,symbol,frame,candles:bars.length,proposals});
}
const results={};
for(const [name,records] of groups){
  results[name]={};
  for(const mode of ['full','split','trail'])for(const stress of [false,true]){
    results[name][mode+(stress?'Stress':'')]=summarize(records.map(({symbol,idea,future})=>({symbol,...replay(idea,future,{mode,stress})})));
  }
}
console.log(JSON.stringify({version:1,coverage,results},null,2));
