import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {gunzipSync,gzipSync} from 'node:zlib';
import {runCanonicalHistoricalReplay,historicalCandleChecksum} from '../../../supabase/functions/_shared/canonical-historical-replay.ts';
import {buildCanonicalDemoBundle} from '../../../supabase/functions/_shared/canonical-demo-release.ts';
import {LAUNCH_CANONICAL_REVIEWS} from '../../../supabase/functions/_shared/launch-canonical-reviews.ts';
import {watchedStrategyCatalog} from '../../../supabase/functions/_shared/watched-strategy-catalog.ts';
import {CRYPTO_VIP_CONFIG_IDS} from '../../../supabase/functions/_shared/vip-signal-policy.ts';
import {TEN_ASSET_SYMBOLS} from '../../../supabase/functions/_shared/ten-asset-contract.ts';

const full=process.argv.includes('--full');
const start=Date.UTC(2026,10,1),end=Date.UTC(2026,10,full?27:3)-60000,W=14400000;
const steps=(end-start)/60000+1;
const base='docs/research/personal-edge-20261127/', archive=base+'crypto-source-data.tar.gz';
const archiveSha=createHash('sha256').update(readFileSync(archive)).digest('hex');
assert.equal(archiveSha,JSON.parse(readFileSync(base+'crypto-source-data.json')).sha256);
const source='BINANCE_USDM_PUBLIC_API',names=execFileSync('tar',['tzf',archive],{encoding:'utf8'}).split('\n');
const read=n=>JSON.parse(gunzipSync(execFileSync('tar',['xOzf',archive,n],{maxBuffer:2000000})));
const stamp=x=>new Date(x).toISOString(),add=(o,k)=>o[k]=(o[k]??0)+1;
const ids=CRYPTO_VIP_CONFIG_IDS.filter(id=>LAUNCH_CANONICAL_REVIEWS.some(x=>x.strategyId===id));
assert.equal(ids.length,3);
const bundle=buildCanonicalDemoBundle(ids,LAUNCH_CANONICAL_REVIEWS);
const definitions=watchedStrategyCatalog(bundle.strategies.map(x=>({strategy_name:x.strategyName,enabled:true})),bundle.strategies.map(x=>({id:'offline-fixture:'+x.strategyId,strategy_id:x.strategyId,state:'PROMOTED',immutable_configuration:x.configuration}))).filter(x=>ids.includes(x.id));
assert(definitions.every(x=>x.config.enabled&&x.config.allowed_timeframes.length===1&&x.config.allowed_timeframes[0]==='4h'));
const convert=(r,s,tf)=>({symbol:s,market_type:'crypto',timeframe:tf,source,instrument_type:'USDT_PERPETUAL',open_time:stamp(r[0]),open:+r[1],high:+r[2],low:+r[3],close:+r[4],volume:+r[5],quote_volume:+r[7],trade_count:+r[8],taker_buy_volume:+r[9],taker_buy_quote_volume:+r[10]});
function aggregate(rows,s,tf,width,step){
 const groups=new Map();
 for(const r of rows){const at=Date.parse(r.open_time),slot=Math.floor(at/width)*width;const g=groups.get(slot)??[];g.push(r);groups.set(slot,g);}
 return [...groups].flatMap(([slot,g])=>{
  if(g.length!==width/step||!g.every((r,i)=>Date.parse(r.open_time)===slot+i*step))return [];
  const sum=k=>g.reduce((acc,b)=>acc+b[k],0);
  return [{...g[0],symbol:s,timeframe:tf,high:Math.max(...g.map(b=>b.high)),low:Math.min(...g.map(b=>b.low)),close:g.at(-1).close,volume:sum('volume'),quote_volume:sum('quote_volume'),trade_count:sum('trade_count'),taker_buy_volume:sum('taker_buy_volume'),taker_buy_quote_volume:sum('taker_buy_quote_volume')}];
 });
}
const ds=async(s,tf,candles)=>({id:s+':'+tf,symbol:s,timeframe:tf,sha256:await historicalCandleChecksum(candles),provenance:{source,instrument:'PERPETUAL',limitations:['Trade candles, aggregated closed bars where noted; no executable quotes.']},candles});
const datasets=[];const coverage={};
for(const s of TEN_ASSET_SYMBOLS){
 const tf=s==='DOGEUSDT'?'5m':'15m',step=parseInt(tf,10)*60000;
 const warm=names.filter(n=>n.startsWith('klines-'+s+'-4h-')&&n.endsWith('-'+start+'.json.gz'));
 const nov=names.filter(n=>n.startsWith('klines-'+s+'-'+tf+'-')&&n.endsWith('-'+Date.UTC(2026,10,27)+'.json.gz'));
 assert.equal(nov.length,1);
 const novRows=read(nov[0]).filter(r=>r[0]>=start&&r[0]<end+60000).map(r=>convert(r,s,tf));
 assert.equal(novRows.length,(end+60000-start)/step);
 const warmRows=warm.flatMap(n=>read(n)).filter(r=>r[0]<start).map(r=>convert(r,s,'4h'));
 const four=[...warmRows,...aggregate(novRows,s,'4h',W,step)];
 coverage[s]={warmFour:warmRows.length,novemberFour:four.length-warmRows.length};
 datasets.push(await ds(s,'4h',four),await ds(s,'1d',aggregate(four,s,'1d',6*W,W)));
}
const out={start:stamp(start),endExclusive:stamp(end+60000),archiveSha,coverage,arms:{}};
for(const [key,symbols] of [['core',['BTCUSDT','ETHUSDT','SOLUSDT']],['ten',TEN_ASSET_SYMBOLS]]){
 const proposed=new Set(),raw=new Set(),decisions={},warnings={},rejected={};
 const r=await runCanonicalHistoricalReplay({start,end,maxSteps:steps,memoizeNoTrade:true,retainEvidence:false,definitions,
  datasets:datasets.filter(d=>symbols.includes(d.symbol)),checkpoint:async row=>{
   for(const o of row.observations){
    add(decisions,o.reason);
    if(o.evidence.raw_candidate)raw.add([o.strategy_id,o.symbol,o.evidence.source_close].join('|'));
    if(o.evidence.entry_decision?.kind&&o.evidence.entry_decision.kind!=='NO_TRADE')proposed.add(o.evidence.entry_decision.opportunityId);
   }
   for(const h of row.health)if(h.state!=='HEALTHY')add(warnings,String(h.error??h.state));
   for(const d of row.rejections)add(rejected,d.reason);
  }});
 assert.equal(r.status,'COMPLETED');assert.equal(r.checkpoint.cursor,steps);
 const states={},admittedBySymbol={};
 for(const {state:s} of r.checkpoint.store.records){add(states,s.status);add(admittedBySymbol,s.symbol);}
 const confirmed=r.checkpoint.store.events.filter(e=>e.confirmedSignalId!==null);
 if(process.argv.includes('--export-confirmed')){
  const first=new Map();for(const event of confirmed)if(!first.has(event.setupId))first.set(event.setupId,event);
  const rows=[...first].map(([id,event])=>{
   const s=r.checkpoint.store.records.find(x=>x.state.id===id).state;
   return {event,plan:s.origin.plan,entryDeadline:s.expiresAt,symbol:s.symbol,side:s.side,strategy:s.strategy};
  });
  const {writeFileSync}=await import('node:fs');
  writeFileSync('docs/research/crypto-vip-canonical-smoke/'+key+'-confirmed.json.gz',gzipSync(JSON.stringify(rows)+'\n'));
 }
 out.arms[key]={symbols,raw:raw.size,proposed:proposed.size,admitted:r.checkpoint.store.records.length,activated:new Set(confirmed.map(e=>e.setupId)).size,states,admittedBySymbol,decisions,warnings,rejected};
}
console.log(JSON.stringify(out,null,2));
