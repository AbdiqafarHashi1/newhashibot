import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import JSZip from 'jszip';
import { calculateActiveIndicators } from '../../supabase/functions/_shared/active-validation-runtime.ts';
import { consecutiveMarketBars } from '../../supabase/functions/_shared/conditional-market.ts';
import { watchWidth } from '../../supabase/functions/_shared/conditional-contract.ts';
import { executionEntryDefinitions } from '../../supabase/functions/_shared/execution-entry-strategies.ts';
import type { StrategyCandle } from '../../supabase/functions/_shared/professional-strategies.ts';

type Quote = StrategyCandle & { ask_open?:number; ask_high?:number; ask_low?:number; ask_close?:number };
type ResearchBar = { at:number;open:number;high:number;low:number;close:number;volume:number };
const retained = JSON.parse(readFileSync(process.argv[2], 'utf8')) as {from:number;until:number;markets:{symbol:string;bars:Record<string,ResearchBar[]>}[]};
const archiveDirectory = process.argv[3];
const archives: Record<string,string> = {};
if (archiveDirectory) {
 const native = new Map<string,ResearchBar[]>();
 for (const file of readdirSync(archiveDirectory).sort()) {
  const match = /^(BTCUSDT|ETHUSDT)-(5m|1d)-2026-(0[7-9]|1[01])\.zip$/.exec(file);
  if (!match) continue;
  const [,symbol,frame] = match;
  const blob = readFileSync(join(archiveDirectory,file));
  const digest = createHash('sha256').update(blob).digest('hex');
  const expected = readFileSync(join(archiveDirectory,file+'.CHECKSUM'),'utf8').trim().split(/\s+/)[0];
  if (digest !== expected) throw new Error(`Binance checksum mismatch for ${file}`);
  const archive = await JSZip.loadAsync(blob);
  const csv = archive.file(file.replace(/\.zip$/,'.csv'));
  if (!csv) throw new Error(`Missing candle CSV in ${file}`);
  const key = `${symbol}:${frame}`;
  const bars = native.get(key) ?? [];
  for (const line of (await csv.async('string')).trim().split(/\r?\n/)) {
   if (line.startsWith('open_time,')) continue;
   const [openAt,open,high,low,close,volume] = line.split(',').slice(0,6).map(Number);
   if (![openAt,open,high,low,close,volume].every(Number.isFinite)) throw new Error(`Invalid candle in ${file}`);
   bars.push({at:openAt+watchWidth(frame),open,high,low,close,volume});
  }
  native.set(key,bars);
  archives[file] = digest;
 }
 for (const market of retained.markets) {
  for (const frame of ['5m','1d']) {
   const bars = native.get(`${market.symbol}:${frame}`);
   if (bars?.length) market.bars[frame] = bars.sort((a,b)=>a.at-b.at);
  }
 }
}

function aggregate(rows: readonly Quote[], tf: string): Quote[] {
 const width=watchWidth(tf), m5=watchWidth('5m'), buckets=new Map<number,Quote[]>();
 for(const row of rows) {
  const start=Math.floor(Date.parse(row.open_time)/width)*width;
  const group=buckets.get(start)??[];group.push(row);buckets.set(start,group);
 }
 return [...buckets].flatMap(([start,group])=>{
  if(group.length!==width/m5||group.some((b,i)=>Date.parse(b.open_time)!==start+i*m5))return [];
  return [{...group[0],open_time:new Date(start).toISOString(),timeframe:tf,
   high:Math.max(...group.map(b=>b.high)),low:Math.min(...group.map(b=>b.low)),close:group.at(-1)!.close,
   volume:group.reduce((sum,b)=>sum+b.volume,0)}];
 });
}
function contiguous(rows: readonly Quote[], width: number) {
 let start=rows.length-1;
 while(start>0&&consecutiveMarketBars(rows[start].symbol,Date.parse(rows[start-1].open_time),
  Date.parse(rows[start].open_time),width,rows[start].source))start--;
 return rows.slice(Math.max(0,start));
}
const crypto = retained.markets.filter(m=>['BTCUSDT','ETHUSDT'].includes(m.symbol)).map(m=>({
 symbol:m.symbol,market:'crypto' as const,from:retained.from,until:retained.until,
 series:Object.fromEntries(Object.entries(m.bars).map(([tf,bars])=>[tf,bars.map(b=>({symbol:m.symbol,market_type:'crypto',
  timeframe:tf,source:tf==='5m'||(tf==='1d'&&archiveDirectory)?'BINANCE_USDM_ARCHIVE':'BINANCE_RETAINED_NATIVE_15M_AND_COMPLETE_AGGREGATES',instrument_type:'USDT_PERPETUAL',
  open_time:new Date(b.at-watchWidth(tf)).toISOString(),open:b.open,high:b.high,low:b.low,close:b.close,volume:b.volume}))])) as Record<string,Quote[]>,
}));
const forex = ['GBPUSD','USDJPY'].map(symbol=>{
 const raw=['02','03'].flatMap(month=>JSON.parse(gunzipSync(readFileSync(`docs/research/mission1-forex-20261203/data/${symbol}-5m-2026-${month}.json.gz`)).toString()) as Quote[]);
 return {symbol,market:'forex' as const,from:Date.parse('2026-02-01'),until:Date.parse('2026-04-01'),
  series:{'5m':raw,'15m':aggregate(raw,'15m'),'1h':aggregate(raw,'1h')} as Record<string,Quote[]>};
});

const results=[];
for(const d of executionEntryDefinitions()) {
 for(const symbol of d.config.allowed_symbols) {
  const m=[...crypto,...forex].find(x=>x.symbol===symbol),tf=d.config.allowed_timeframes[0];
  if(!m){results.push({strategy:d.id,symbol,status:'SOURCE_MISSING'});continue;}
  const higherTf=tf==='5m'?'15m':tf==='15m'?'1h':tf==='1h'?'4h':'1d';
  const bars=m.series[tf]??[], context=m.series[higherTf]??[];
  let checked=0, warm=0, candidates=0, contextCursor=0;
  for(let i=0;i<bars.length;i++){
   const at=Date.parse(bars[i].open_time)+watchWidth(tf);
   if(at<m.from||at>=m.until)continue;
   checked++;
   while(contextCursor<context.length&&Date.parse(context[contextCursor].open_time)+watchWidth(higherTf)<=at)contextCursor++;
   const rows=contiguous(bars.slice(Math.max(i-239,0),i+1),watchWidth(tf));
   const htf=contiguous(context.slice(Math.max(contextCursor-100,0),contextCursor),watchWidth(higherTf));
   if(rows.length<100||(tf!=='1d'&&htf.length<51))continue;
   warm++;
   const result=d.evaluate({symbol,market:m.market,timeframe:tf,evaluated_at:new Date(at).toISOString(),
    candles:rows,higher_timeframe_candles:htf,indicators:calculateActiveIndicators(rows)});
   if(result.status==='candidate')candidates++;
  }
  results.push({strategy:d.id,symbol,checked,warm,candidates,status:!checked?'SOURCE_MISSING':warm?'COVERED':'CONTIGUOUS_WARMUP_MISSING'});
 }
}
console.log(JSON.stringify({purpose:'Retained-source evaluator coverage before account/price/portfolio qualification',
 periods:{crypto:'2026-11-01 to 2026-11-27 UTC exclusive',forex:'2026-02-01 to 2026-04-01 UTC exclusive'},
 archives,results},null,2));
