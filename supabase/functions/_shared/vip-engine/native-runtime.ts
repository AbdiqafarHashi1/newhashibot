import { advanceNative,emptyNativeState,type NativeState,type NativeSeries } from './native-reference.ts';
import { nativeSignalCatalog,nativeSpec,NATIVE_VERSION } from './native-catalog.ts';
import { WIDTH,type Bar,type Timeframe } from './types.ts';
import { decodeNativeKline } from '../native-kline.ts';
import { createSignalForexReader, assertSignalForexStateSource, type SignalForexReader } from '../signal-forex-feed.ts';
import {createConfiguredSignalForexReader} from '../signal-forex-settings.ts';
import { consecutiveMarketBars } from '../conditional-market.ts';
import { readForexCalendar,captureForexCalendar } from './forex-calendar.ts';
import { forexChartCost } from './forex-reference-cost.ts';
import type { BatchArbitration,CandidateGate } from './unified-arbitration.ts';
import { scannerObservation } from '../scanner-observation.ts';

type Control={strategy_id:string;version:string;enabled_symbols:string[];publication_symbols:string[];shadow_enabled:boolean;publication_enabled:boolean;release_status:string};
type Mode='SHADOW'|'PUBLISH';
export type NativeRuntimeOptions={mode:Mode;crypto:boolean;forex:boolean;now?:number;fetcher?:typeof fetch;feedIdentity?:string;calendarUrl?:string;cryptoBudget?:number;arbitration?:BatchArbitration<BatchStats>;signalForexReader?:SignalForexReader};
export type BatchStats={symbols:number;candles:number;events:number;confirmed:number;errors:string[];occupied:string[]};
const step=WIDTH['5m'];
const venue='https://data-api.binance.vision/api/v3/klines';
const cache=new Map<string,NativeSeries>();
async function readSpot(symbol:string,frame:NativeSeries['frame'],at:number,limit:number,fetcher:typeof fetch):Promise<NativeSeries>{
  const width=WIDTH[frame],boundary=Math.floor(at/width)*width;
  const key=symbol+':'+frame+':'+boundary;
  const old=cache.get(key);if(old&&old.bars.length>=limit)return old;
  let end=boundary-1;let rows:Bar[]=[];
  for(let remaining=limit;remaining>0;remaining-=1000){
    const params=new URLSearchParams({symbol,interval:frame,endTime:String(end),limit:String(Math.min(remaining,1000))});
    const r=await fetcher(venue+'?'+params,{signal:AbortSignal.timeout(8000)});
    if(!r.ok)throw Error('NATIVE_SPOT_HTTP_'+r.status);
    const raw=await r.json();
    if(!Array.isArray(raw)||!raw.length)throw Error('NATIVE_SPOT_HISTORY_EMPTY');
    const page=raw.map((row:unknown[])=>{
      const b=decodeNativeKline(symbol,frame,row,'SPOT');
      const open=Date.parse(b.open_time);
      if(Number(row[6])!==open+width-1||open+width>boundary)throw Error('NATIVE_SPOT_BAR_CLOCK');
      return {at:open+width,open:b.open,high:b.high,low:b.low,close:b.close,volume:b.volume};
    });
    rows=[...page,...rows];end=page[0].at-width-1;
    if(raw.length<Math.min(remaining,1000))break;
  }
  if(rows.at(-1)?.at!==boundary||rows.some((b,i)=>i>0&&b.at<=rows[i-1].at))throw Error('NATIVE_SPOT_HISTORY_GAP');
  let nextOpen:number|undefined;
  if(at===boundary){
    const params=new URLSearchParams({symbol,interval:frame,startTime:String(boundary),limit:'1'});
    const r=await fetcher(venue+'?'+params,{signal:AbortSignal.timeout(8000)});
    if(r.ok){
      const raw=await r.json(),b=Array.isArray(raw)?raw[0]:undefined;
      if(Array.isArray(b)&&Number(b[0])===boundary&&Number(b[1])>0)nextOpen=Number(b[1]);
    }
  }
  const series={symbol,venue:'SPOT' as const,frame,bars:rows,nextOpen};
  if(cache.size>=180)cache.clear();cache.set(key,series);
  return series;
}
function toBar(b:{open_time:string;open:number;high:number;low:number;close:number;volume:number},frame:Timeframe):Bar{
  return {at:Date.parse(b.open_time)+WIDTH[frame],open:b.open,high:b.high,low:b.low,close:b.close,volume:b.volume};
}
async function readFx(db:any,symbol:string,frame:NativeSeries['frame'],at:number,options:NativeRuntimeOptions,limit=240):Promise<NativeSeries>{
  const r=await options.signalForexReader!.load(symbol,frame,limit);
  if(r.error)throw Error('NATIVE_FX_FEED_UNAVAILABLE');
  return {symbol,venue:'FX_BID',frame,bars:r.candles.map(b=>toBar(b,frame)).filter(b=>b.at<=at)};
}
async function pool<T>(rows:readonly T[],task:(row:T)=>Promise<void>){
  let i=0;await Promise.all(Array.from({length:Math.min(4,rows.length)},async()=>{while(i<rows.length)await task(rows[i++]);}));
}
export async function runNativeSignalBatch(db:any,options:NativeRuntimeOptions):Promise<BatchStats>{
  const now=options.now??Date.now(),at=Math.floor(now/step)*step;
  const out:BatchStats={symbols:0,candles:0,events:0,confirmed:0,errors:[],occupied:[]};
  const [saved,configuration,legacy]=await Promise.all([
    db.from('vip_native_signal_state').select('version,state').eq('mode',options.mode).single(),
    db.from('vip_signal_strategy_controls').select('strategy_id,version,enabled_symbols,publication_symbols,shadow_enabled,publication_enabled,release_status'),
    db.from(options.mode==='PUBLISH'?'vip_engine_state':'vip_engine_shadow_state').select('state').eq('id',1).single(),
  ]);
  if(saved.error||!saved.data||configuration.error||legacy.error){out.errors.push('NATIVE_SIGNAL_STATE_OR_CONTROLS_UNAVAILABLE');return out;}
  const previous:NativeState=saved.data.state?.positions?saved.data.state:emptyNativeState();
  const openForex=[...Object.values(previous.positions),...Object.values(previous.watches)].some(p=>!p.symbol.endsWith('USDT'));
  const forexOptions={now,fetcher:options.fetcher,feedIdentity:options.feedIdentity};
  const forexReader=options.signalForexReader??(options.forex||openForex?await createConfiguredSignalForexReader(db,forexOptions):createSignalForexReader(db,forexOptions));
  options={...options,signalForexReader:forexReader};
  assertSignalForexStateSource(previous,forexReader,openForex);
  out.occupied=[...new Set(Object.values(previous.positions).map(p=>p.symbol))];
  if(previous.at>=at)return out;
  const controls=(configuration.data??[]) as Control[];
  const budget=Number.isInteger(options.cryptoBudget)&&options.cryptoBudget!>=1?Math.min(options.cryptoBudget!,15):15;
  const scope=Object.values(nativeSignalCatalog).find(s=>s.venue==='SPOT')!.symbols.slice(0,budget);
  const allowed=(id:string,symbol:string)=>{
    const spec=nativeSpec(id);if(!spec?.symbols.includes(symbol))return false;
    if(spec.venue==='SPOT'?(!options.crypto||!scope.includes(symbol)):!options.forex)return false;
    return controls.some(c=>c.strategy_id===id&&c.version===NATIVE_VERSION&&c.enabled_symbols.includes(symbol)&&
      (options.mode==='SHADOW'?c.shadow_enabled&&c.release_status!=='REJECTED':
      c.publication_enabled&&c.release_status==='ELIGIBLE'&&c.publication_symbols.includes(symbol)));
  };
  const active=Object.values(previous.positions),watching=Object.values(previous.watches);
  const requests=new Map<string,{symbol:string;venue:NativeSeries['venue'];frame:NativeSeries['frame'];limit:number}>();
  const add=(symbol:string,venue:NativeSeries['venue'],frame:NativeSeries['frame'],limit=240)=>{
    const k=[venue,symbol,frame].join(':'),old=requests.get(k);
    requests.set(k,{symbol,venue,frame,limit:Math.max(limit,old?.limit??0)});
  };
  for(const p of active){const spec=nativeSpec(p.strategy);if(!spec)continue;add(p.symbol,spec.venue,'5m',Math.min(720,Math.max(240,Math.ceil((at-p.lastAt)/step)+2)));if(spec.source)add(p.symbol,spec.venue,spec.frame,Math.max(240,spec.warmup+8));}
  for(const p of watching){const spec=nativeSpec(p.strategy);if(spec)add(p.symbol,spec.venue,'5m');}
  for(const [id,spec] of Object.entries(nativeSignalCatalog))if(at%WIDTH[spec.frame]===0)for(const symbol of spec.symbols)if(allowed(id,symbol))
    { add(symbol,spec.venue,spec.frame,Math.max(240,spec.warmup+8));if(id==='FX-EXT-GOLD-MOMENTUM')add(symbol,'FX_BID','1h'); }
  if(!requests.size&&!active.length&&!watching.length)return out;
  const series:NativeSeries[]=[];
  await pool([...requests.values()],async({symbol,venue,frame,limit})=>{
    try{series.push(venue==='SPOT'?await readSpot(symbol,frame,at,limit,options.fetcher??fetch):await readFx(db,symbol,frame,at,options,limit));}
    catch(e){out.errors.push('NATIVE_DATA:'+symbol+':'+frame+':'+(e instanceof Error?e.message:'UNAVAILABLE'));}
  });
  if(options.arbitration?.observe)for(const s of series){
    const spot=s.venue==='SPOT';
    const observation=scannerObservation(s.symbol,spot?'vip_crypto':'vip_forex_gold',s.frame,s.bars,
      {source:spot?'BINANCE_SPOT_KLINES':'SIGNAL_FOREX_READER',provider:spot?'BINANCE':forexReader.provider,
       identity:spot?venue:forexReader.identity,url:spot?`${venue}?symbol=${encodeURIComponent(s.symbol)}&interval=${s.frame}`:null,
       priceBasis:spot?'Binance Spot completed-candle reference':forexReader.priceBasis??''},
      Object.entries(nativeSignalCatalog).filter(([id,spec])=>spec.venue===s.venue&&allowed(id,s.symbol)).map(([id])=>id),now);
    if(observation)options.arbitration.observe(observation);
  }
  const fx=[...requests.values()].some(r=>r.venue==='FX_BID');
  const calendar=fx?await readForexCalendar(db,at,Boolean(options.calendarUrl)).catch(()=>undefined):undefined;
  if(fx&&options.calendarUrl)await captureForexCalendar(db,options.calendarUrl,at,options.fetcher??fetch).catch(()=>false);
  const occupied=new Set<string>();
  const prior=legacy.data?.state??{};
  const canonical=(s:string)=>s==='1000PEPEUSDT'?'PEPEUSDT':s;
  for(const p of Object.values(prior.active??{}) as Array<{symbol:string;published:boolean;primaryDone:boolean}>)if(p.published&&!p.primaryDone)occupied.add(canonical(p.symbol));
  for(const sym of Object.keys(prior.spotTrend??{}))occupied.add(canonical(sym));
  const evaluate=(candidateGate?:CandidateGate)=>advanceNative(previous,{at,series,allows:allowed,occupied,candidateGate,reviewConditionals:options.arbitration?.reviewRequired,consumerCatalog:options.arbitration?.consumerCatalog,
    fxCalendarClear:symbol=>Boolean(calendar&&calendar.observedAt<=at&&at-calendar.observedAt<=1800000&&
      !calendar.events.some(e=>['USD','EUR','GBP',symbol.slice(0,3),symbol.slice(3)].includes(e.currency)&&Math.abs(e.at-at)<=1800000)),
    fxAdjacent:(symbol,prev,next)=>consecutiveMarketBars(symbol,prev-step,next-step,step),
    fxCost:(symbol,entry,exit,opened,closed)=>forexChartCost(symbol,entry,exit,opened,closed,()=>[]),maxNew:4});
  const finish=async(candidateGate?:CandidateGate):Promise<BatchStats>=>{
  const advanced=evaluate(candidateGate);
  const sourcedEvents=advanced.events.map(event=>event.symbol.endsWith('USDT')?{...event,price_basis:'Binance Spot reference',signal_feed:venue,signal_data_provider:'BINANCE'}:{...event,price_basis:forexReader.priceBasis??'Bid reference price',signal_feed:forexReader.identity,signal_data_provider:forexReader.provider});
  const r=await db.rpc('commit_native_vip_signal_batch',{p_mode:options.mode,p_version:saved.data.version,p_state:{...advanced.state,forexFeedIdentity:forexReader.identity},p_events:sourcedEvents,p_results:advanced.results});
  if(r.error||r.data!==true)throw Error('NATIVE_SIGNAL_BATCH_COMMIT_FAILED');
  out.symbols=new Set(series.map(s=>s.symbol)).size;out.candles=series.reduce((n,s)=>n+s.bars.length,0);
  out.events=advanced.events.length;out.confirmed=advanced.events.filter(e=>e.signal_status==='CONFIRMED').length;
  out.errors.push(...advanced.gaps);out.occupied=[...new Set(Object.values(advanced.state.positions).map(p=>p.symbol))];
  return out;
  };
  if(options.arbitration){
    const preview=evaluate(options.arbitration.collect);
    out.occupied=[...new Set(Object.values(preview.state.positions).map(p=>p.symbol))];
    options.arbitration.defer(finish);
    return out;
  }
  return finish();
}
