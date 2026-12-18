import {readFile,writeFile} from 'node:fs/promises';
import {scannerObservation} from '../supabase/functions/_shared/scanner-observation.ts';
import {discoverStrategyCandidates} from '../supabase/functions/_shared/strategy-gpt-candidates.ts';
import {BYBIT_SOURCE,BYBIT_BASIS,BYBIT_IDENTITY,nativeMarket} from '../supabase/functions/_shared/bybit-opportunity-market.ts';
import {aiOpportunityHash} from '../supabase/functions/_shared/ai-opportunity-contract.ts';

// Read-only causal smoke replay of an explicit saved public candle snapshot.
// No historical quotes are invented and no candidate is labelled a live signal.
const [inputPath,outputPath]=process.argv.slice(2);
if(!inputPath||!outputPath)throw Error('Usage: replay-strategy-gpt-discovery.ts input.json output.json');
const snapshot=JSON.parse(await readFile(inputPath,'utf8'));
const counts:Record<string,{observations:number;patterns:number;passesOptimisticCostNecessaryCondition:number;families:Record<string,number>;firstClose:number;lastClose:number}>={};
for(const [key,value] of Object.entries(snapshot) as [string,{open:number;rows:string[][]}][]){
 const [venue,symbol,frame]=key.split(':'),width=({'5m':300000,'15m':900000} as Record<string,number>)[frame];
 if(venue!=='BYBIT'||!width||!nativeMarket(symbol))continue;
 const bars=value.rows.map(r=>({at:Number(r[0])+width,open:Number(r[1]),high:Number(r[2]),low:Number(r[3]),close:Number(r[4]),volume:Number(r[5])})).filter(b=>b.at<=value.open).sort((a,b)=>a.at-b.at);
 const market=nativeMarket(symbol)!,bucket=market+':'+frame;
 const count=counts[bucket]??={observations:0,patterns:0,passesOptimisticCostNecessaryCondition:0,families:{},firstClose:Infinity,lastClose:0};
 for(let i=31;i<bars.length;i++){
  const now=bars[i].at,o=scannerObservation(symbol,market==='crypto'?'vip_crypto':'vip_forex_gold',frame as '5m'|'15m',bars.slice(0,i+1),
   {source:BYBIT_SOURCE,provider:'BYBIT',identity:BYBIT_IDENTITY,url:BYBIT_IDENTITY,priceBasis:BYBIT_BASIS},[],now);
  if(!o)continue;count.observations++;count.firstClose=Math.min(count.firstClose,now);count.lastClose=Math.max(count.lastClose,now);
  for(const c of discoverStrategyCandidates(o,{now,tracks:['SCALP','INTRADAY']}).candidates){
   count.patterns++;count.families[c.strategyId]=(count.families[c.strategyId]??0)+1;
   // Necessary only: zero spread/funding and the observed close are optimistic.
   // Real quotes, GPT review, depth, drift, quotas and delivery remain untested.
   const direction=c.side==='buy'?1:-1,cost=c.referenceEntry*0.0016;
   if((direction*(c.tp1-c.referenceEntry)-cost)/(direction*(c.referenceEntry-c.stop)+cost)>=1)count.passesOptimisticCostNecessaryCondition++;
  }
 }
}
const output={schema:'strategy-gpt-smoke-replay/v1',snapshotHash:await aiOpportunityHash(snapshot),counts,
 scope:'Read-only causal pattern smoke replay; saved cache windows can differ by symbol. No retuning.',
 performanceEstablished:false,liveSignalFrequencyEstablished:false,
 exclusions:['No historical spread or depth available','No matched cached GPT assessment','No account fills or simulated returns','Cost-only count is an optimistic necessary condition, not admission']};
await writeFile(outputPath,JSON.stringify(output,null,2)+'\n');
console.log(JSON.stringify(output,null,2));
