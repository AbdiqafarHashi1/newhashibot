/** Frequency-only scanner of native source entry conditions, not a performance backtest.
 * Input JSON: { "series": [{ "symbol":"ETHUSDT","venue":"SPOT","frame":"5m","bars":[{"at":...,"open":...,"high":...,"low":...,"close":...,"volume":...}]}] }.
 * Supply verified closed, contiguous candles and use no final holdout dates.
 */
import { readFileSync } from 'node:fs';
import { externalSpotRules,publishedSpotDecisions,type ExternalSpotId } from '../../../supabase/functions/_shared/vip-engine/published-spot-rules.ts';
import { goldStochasticSource,yenLondonSource } from '../../../supabase/functions/_shared/vip-engine/published-fx-rules.ts';
import type { Bar } from '../../../supabase/functions/_shared/vip-engine/types.ts';

type Series={symbol:string;venue:'SPOT'|'MT5';frame:string;bars:Bar[]};
const input=JSON.parse(readFileSync(process.argv[2],'utf8')) as {series:Series[]};
if(!Array.isArray(input.series))throw Error('SERIES_REQUIRED');
const date=(at:number)=>new Date(at+3*3600000).toISOString().slice(0,10);
const rows:Array<{strategy:string;symbol:string;at:number;channel:string}>=[];
const coverage:Array<{symbol:string;frame:string;venue:string;bars:number;first:string|null;last:string|null}>=[];
for(const s of input.series){
  const b=s.bars;
  coverage.push({symbol:s.symbol,frame:s.frame,venue:s.venue,bars:b.length,first:b.length?date(b[0].at):null,last:b.length?date(b[b.length-1].at):null});
  if(s.venue==='SPOT')for(const [id,spec] of Object.entries(externalSpotRules)){
    if(s.frame!==spec.frame)continue;
    let prior=false;
    for(const d of publishedSpotDecisions(id as ExternalSpotId,b)){
      if(d.enter&&!prior)rows.push({strategy:id,symbol:s.symbol,at:d.at,channel:'Crypto VIP'});
      prior=d.enter;
    }
  }
  if(s.venue==='MT5'&&s.frame==='15m'&&['XAUUSD','USDJPY'].includes(s.symbol)){
    let last:number|undefined;
    const evaluate=s.symbol==='XAUUSD'?goldStochasticSource:yenLondonSource;
    for(let i=0;i<b.length;i++){
      // Rolling bounded window; no future bar. Warmup differences must be assessed before production.
      const window=b.slice(Math.max(0,i-239),i+1);
      const plan=evaluate(s.symbol,window,last);
      if(plan){last=plan.at;rows.push({strategy:s.symbol==='XAUUSD'?'Gold stochastic':'USDJPY London',symbol:s.symbol,at:plan.at,channel:'Forex & Gold VIP'});}
    }
  }
}
const grouped:Record<string,number>={},unique=new Set<string>();
for(const r of rows){
  const k=[r.channel,r.strategy,r.symbol].join(' / ');grouped[k]=(grouped[k]??0)+1;
  unique.add([r.channel,r.symbol,r.at].join('/'));
}
const byDay:Record<string,number>={};
for(const id of unique){
  const [channel,,at]=id.split('/'),k=channel+' '+date(Number(at));byDay[k]=(byDay[k]??0)+1;
}
console.log(JSON.stringify({kind:'RAW_SOURCE_ENTRY_CONDITIONS_NOT_PUBLISHED_SIGNALS',coverage,grouped,uniqueAtSymbol:unique.size,byDay,
  warning:'No live occupancy, native exit replay, subscriber delivery or release approval is implied. Uncovered days and missing instruments are not measured.'},null,2));
