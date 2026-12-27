/**
 * Separate reference research. The Bybit app labels below describe a coverage
 * request only. They are never transformed into order symbols or price sources.
 */
import {scannerObservation} from '../../supabase/functions/_shared/scanner-observation.ts';
import {discoverStrategyCandidates,admitStrategyCandidate} from '../../supabase/functions/_shared/strategy-gpt-candidates.ts';
import {forexWeekendEntryAllowed} from '../../supabase/functions/_shared/forex-weekend-policy.ts';

import {focusTen,inFocus,instrumentName,entryHold,shortlisted} from '../../supabase/functions/_shared/vip-focus.ts';
export const requested=focusTen.map(s=>s+'.s');
type Cost={roundTripFeeBps:number;slippageBps:number;fundingBps:number;costEvidenceId:string};
type Config={feedId:string;account:string;token:string;costs:Record<string,Cost>;readAllowed:boolean};
type Product={name:string;type:string;displayPrecision:number};
type Finding={symbol:string;status:string;method?:string;side?:string;netR?:number;quoteAt?:number};
type Dependencies={read?:typeof fetch;clock?:()=>number;pause?:(ms:number)=>Promise<void>};
const supported=(x:Product)=>/^[A-Z]{3}_[A-Z]{3}$/.test(x?.name)&&
 (/^(XAU|XAG)_/.test(x.name)?(x.type==='METAL'||x.type==='CFD'):x.type==='CURRENCY');
const step=900000;
export async function watchPractice(config:Config,opt:Dependencies={}){
 if(config.readAllowed!==true||!config.token?.trim()||!/^[-0-9]{4,48}$/.test(config.account)||
    !/^[A-Za-z0-9_.-]{1,60}$/.test(config.feedId))throw Error('PRACTICE_FEED_REQUIRED');
 const read=opt.read??fetch,clock=opt.clock??Date.now,pause=opt.pause??(ms=>new Promise<void>(done=>setTimeout(done,ms)));
 const base='https://api-fxpractice.oanda.com/v3/accounts/'+config.account;
 const start=clock(),close=Math.floor(start/step)*step;
 const identity='oanda:practice:'+config.feedId,source={source:'SIGNAL_FOREX_READER' as const,provider:'oanda',identity,
   priceBasis:'OANDA practice bid · reference price',url:null};
 let calls=0;
 async function get(path:string){
  if(++calls>256||clock()-start>=240000)throw Error('PASS_BUDGET');
  if(calls>1)await pause(550);
  const response=await read(base+path,{method:'GET',redirect:'error',headers:{Authorization:'Bearer '+config.token,
   'Accept-Datetime-Format':'RFC3339'},signal:AbortSignal.timeout(8000)});
  if(!response.ok)throw Error('PRACTICE_READ_FAILED');
  return response.json();
 }
 const result:Finding[]=[];
 const raw=await get('/instruments');
 if(!Array.isArray(raw?.instruments))throw Error('CATALOG_REQUIRED');
 const catalog:Product[]=raw.instruments.filter((p:Product)=>supported(p)&&inFocus(instrumentName(p.name)));
 if(!catalog.length||new Set(catalog.map(p=>p.name)).size!==catalog.length)throw Error('CATALOG_INVALID');
 // First collect completed bars. A slow catalogue must never age an early
 // quote while the remaining charts load. Fetch prices in small batches last.
 const charts=new Map<string,NonNullable<ReturnType<typeof scannerObservation>>>();
 for(const {name,type,displayPrecision} of catalog){
  const sym=name.replace('_',''),hold=(status:string)=>result.push({symbol:name,status});
  if(!forexWeekendEntryAllowed('forex',clock(),/^XA[UG]/.test(sym)?'XAUUSD':sym)){hold('WEEKEND');continue;}
  if(!Number.isInteger(displayPrecision)||displayPrecision<0||displayPrecision>10){hold('TICK_REQUIRED');continue;}
  try{
   const b=await get('/instruments/'+name+'/candles?granularity=M15&price=B&count=61&smooth=false');
   if(b?.instrument!==name||b?.granularity!=='M15'||!Array.isArray(b?.candles))throw Error();
   const bars=b.candles.filter((c:any)=>c.complete===true).map((c:any)=>({
    at:Date.parse(c.time)+step,open:Number(c.bid.o),high:Number(c.bid.h),low:Number(c.bid.l),close:Number(c.bid.c),volume:c.volume
   }));
   if(bars.length<32||bars.at(-1)?.at!==close||bars.slice(-32).some((b:any,i:number)=>b.at!==close-(31-i)*step))throw Error();
   const o=scannerObservation(sym,'vip_forex_gold','15m',bars,source,[],start);
   if(!o)throw Error();
   charts.set(name,o);
  }catch{hold('HISTORY_UNAVAILABLE');}
 }
 const names=[...charts.keys()];
 for(let i=0;i<names.length;i+=25){
  const group=names.slice(i,i+25);
  let prices:any[];
  try{
   prices=(await get('/pricing?'+new URLSearchParams({instruments:group.join(','),includeHomeConversions:'false'}))).prices;
   if(!Array.isArray(prices))throw Error();
  }catch{for(const symbol of group)result.push({symbol,status:'PRICING_UNAVAILABLE'});continue;}
  for(const symbol of group){
   const now=clock(),o=charts.get(symbol)!,p=catalog.find(c=>c.name===symbol)!;
   const hold=(status:string)=>result.push({symbol,status});
   const hits=prices.filter(q=>q?.instrument===symbol),q=hits[0];
   if(hits.length!==1||q.status!=='tradeable'||q.tradeable===false||
     !forexWeekendEntryAllowed('forex',now,p.type==='METAL'?'XAUUSD':o.symbol)){hold('CLOSED_OR_UNKNOWN');continue;}
   const observedAt=Date.parse(q.time),bid=Number(q.bids?.[0]?.price),ask=Number(q.asks?.[0]?.price);
   if(![observedAt,bid,ask].every(Number.isFinite)||bid<=0||ask<bid||observedAt<close||observedAt>now||
      now-observedAt>=15000||now-close>=300000){hold('INVALID_OR_STALE');continue;}
   const cost=config.costs?.[symbol];
   if(!cost||typeof cost.costEvidenceId!=='string'||!cost.costEvidenceId.trim()||
     ![cost.roundTripFeeBps,cost.slippageBps,cost.fundingBps].every(v=>Number.isFinite(v)&&v>=0&&v<=1000)){
    hold('EXPLICIT_COSTS_REQUIRED');continue;
   }
   const scan=discoverStrategyCandidates(o,{now,tracks:['INTRADAY'],rankedVip:true});
   if(!scan.candidates.length){hold(scan.diagnostics.find(d=>d.status==='HELD')?.reason??'NO_SETUP');continue;}
   for(const c of scan.candidates){
    const a=admitStrategyCandidate(c,{sourceSymbol:o.sourceSymbol,provider:source.provider,identity,priceBasis:source.priceBasis,
     observedAt,bid,ask,tickSize:10**-p.displayPrecision},{...cost,spreadReserveFraction:c.side==='buy'?0:1,
     minimumNetRewardR:1,maximumSpreadBps:10,maximumAdverseAtr:.5,quoteMaxAgeMs:15000},now);
    result.push({symbol,method:c.strategyId,side:c.side,quoteAt:observedAt,netR:a.netRewardR??undefined,
     status:!a.eligible?a.reasons.join(','):!shortlisted('forex',c.sourceSymbol,c.strategyId,c.timeframe)?'RESEARCH_ONLY':
       entryHold(c,o.bars,a.entryPrice!,a.netRewardR!)??'PAPER_CANDIDATE'});
   }
  }
 }
 const matched=requested.filter(s=>catalog.some(p=>p.name.replace('_','')===s.slice(0,-2)));
 return {mode:'RESEARCH_ONLY',identity,close,requestedLabels:requested.length,comparableNames:matched.length,
   unmatched:requested.filter(s=>!matched.includes(s)),catalogCount:catalog.length,
   reviewed:charts.size,calls,findings:result.sort((a,b)=>(b.netR??-Infinity)-(a.netR??-Infinity))};
}
