import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {evaluateMissionCrypto,MISSION_CRYPTO_CONFIGS} from '../../../supabase/functions/_shared/mission1-crypto-candidates.ts';
import {LAUNCH_SYMBOLS} from '../../../supabase/functions/_shared/launch-strategy-families.ts';
import type {StrategyCandle,StrategyEvaluationContext} from '../../../supabase/functions/_shared/professional-strategies.ts';
const input=readFileSync('.tmp/mission1-crypto-input.json'),data=JSON.parse(input.toString());
const width:Record<string,number>={'15m':900000,'4h':14400000};
const frames:Record<string,Record<string,StrategyCandle[]>>={};
for(const symbol of LAUNCH_SYMBOLS){frames[symbol]={};for(const tf of ['15m','4h']) {
  // DOGE's retained native 5m needs complete 15m aggregation, supplied by the Python input adapter.
  frames[symbol][tf]=(data.frames[symbol][tf]??[]).map((r:any)=>({symbol,market_type:'crypto',timeframe:tf,open_time:new Date(r.t).toISOString(),open:r.o,high:r.h,low:r.l,close:r.c,volume:r.v,quote_volume:r.qv,source:'BINANCE_USDM_PUBLIC_API',instrument_type:'USDT_PERPETUAL'}));
}}
const signals:any[]=[],rejected:Record<string,number>={},counts:Record<string,number>={};
for(const config of MISSION_CRYPTO_CONFIGS)for(const symbol of LAUNCH_SYMBOLS) {
 const rows=frames[symbol][config.timeframe];
 for(let i=199;i<rows.length;i++) {
  const at=Date.parse(rows[i].open_time)+width[config.timeframe];if(at<data.start||at>=data.end)continue;
  const peers:Record<string,StrategyCandle[]>={};
  if(config.id.includes('relative'))for(const other of LAUNCH_SYMBOLS)peers[other]=frames[other]['4h'].filter(r=>Date.parse(r.open_time)+14400000<=at).slice(-200);
  const result=evaluateMissionCrypto({symbol,market:'crypto',timeframe:config.timeframe,candles:rows.slice(i-199,i+1),evaluated_at:new Date(at).toISOString()} as StrategyEvaluationContext,config.id,peers);
  if(result.status!=='candidate'){const key=config.id+':'+result.rejection_reason;rejected[key]=(rejected[key]??0)+1;continue;}
  signals.push({strategy_id:config.id,symbol,timeframe:config.timeframe,at,side:result.direction==='buy'?1:-1,reference:result.entry_low,stop:result.stop_loss,tp1:result.tp1,target:result.tp2,maximum_hold_ms:config.hold*width[config.timeframe],partial_fraction:0,entry_model:result.reason,features:result.score_breakdown});counts[config.id]=(counts[config.id]??0)+1;
 }
}
mkdirSync('.tmp',{recursive:true});writeFileSync('.tmp/mission1-crypto-signals.json',JSON.stringify({input_sha256:createHash('sha256').update(input).digest('hex'),configs:MISSION_CRYPTO_CONFIGS,counts,rejected,signals}));console.log(JSON.stringify({counts,rejected}));
