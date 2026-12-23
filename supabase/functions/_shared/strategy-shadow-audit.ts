// Diagnostics only. No account data, policy change, activation or confidence score.
import type {AiConsumerCatalog} from './ai-consumer-profiles.ts';
import type {PaperRow} from './strategy-prospects.ts';
import {aiNewOpportunityHorizonAllowed} from './ai-consumer-profiles.ts';
import {BYBIT_IDENTITY} from './bybit-opportunity-market.ts';
const tracks={'5m':'SCALP','15m':'INTRADAY','1h':'SWING'} as const;
const horizons={'5m':12,'15m':16,'1h':48};
const seconds={'5m':3600,'15m':14400,'1h':172800};
type Counts={seen:number;trackLimited:number;holdLimited:number;optInRequired:number;inHorizon:number};
export function auditPaperModes(rows:PaperRow[],catalog:AiConsumerCatalog,baseline:PaperRow[]){
 const modes:Record<string,Counts>={};
 for(const p of catalog.profiles)modes[p.id]={seen:0,trackLimited:0,holdLimited:0,optInRequired:0,inHorizon:0};
 const key=(r:PaperRow)=>[r.feed,r.symbol,r.frame,r.bar_ms].join('/');
 const originals=new Set(baseline.map(key)),seen=new Set<string>();
 let shared=0,duplicates=0;
 for(const r of rows){
  if(seen.has(key(r))){duplicates++;continue;}
  seen.add(key(r));
  if(originals.has(key(r)))shared++;
  const tr=tracks[r.frame];
  for(const p of catalog.profiles){
   if(p.market!==(r.variant==='crypto'?'crypto':'forex'))continue;
   const m=modes[p.id];m.seen++;
   if(!aiNewOpportunityHorizonAllowed(tr,r.frame,horizons[r.frame])){m.holdLimited++;continue;}
   if(tr==='SWING'){
    if(!['PERSONAL','SIGNAL'].includes(p.mode)||r.feed!==BYBIT_IDENTITY)m.trackLimited++;
    else m.optInRequired++;
   }else if(!p.allowedTracks.includes(tr))m.trackLimited++;
   else if((p.maximumHoldingSeconds[tr]??0)<seconds[r.frame])m.holdLimited++;
   else m.inHorizon++;
  }
 }
 return {schema:'paper-mode-coverage/v1',revision:catalog.revision,modes,shared,duplicates,
  distinctCharts:seen.size,newCharts:seen.size-shared} as const;
}
