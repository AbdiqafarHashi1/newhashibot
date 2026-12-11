import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {CRYPTO_MODE_PROFILES,evaluateCryptoModeEntries} from '../../../supabase/functions/_shared/crypto-mode-entries.ts';
import type {StrategyCandle,StrategyEvaluationContext} from '../../../supabase/functions/_shared/professional-strategies.ts';
const original=JSON.parse(readFileSync(process.argv[2],'utf8'));
const {start,end}=original,step=900000,root='docs/research/mission1-qualification-b-20261202/data';
for(const symbol of ['BTCUSDT','ETHUSDT','SOLUSDT']){
 const raw=JSON.parse(gunzipSync(readFileSync(root+'/klines-'+symbol+'-15m-'+start+'-'+end+'.json.gz')).toString()) as number[][];
 const rows:StrategyCandle[]=raw.map(b=>({symbol,market_type:'crypto',timeframe:'15m',open_time:new Date(+b[0]).toISOString(),open:+b[1],high:+b[2],low:+b[3],close:+b[4],volume:+b[5],source:'BINANCE_USDM_PUBLIC_API',instrument_type:'USDT_PERPETUAL'}));
 for(let i=199;i<rows.length-1;i++){
  const at=Date.parse(rows[i].open_time)+step;
  const ctx:StrategyEvaluationContext={symbol,market:'crypto',timeframe:'15m',candles:rows.slice(Math.max(0,i-239),i+1),evaluated_at:new Date(at).toISOString(),indicators:{} as StrategyEvaluationContext['indicators']};
  const evaluated=evaluateCryptoModeEntries(ctx);for(const p of CRYPTO_MODE_PROFILES){const r=evaluated.get(p.id)!;if(r.status!=='candidate')continue;
   original.offers.push({id:[p.id,symbol,r.direction,at].join(':'),family:p.id,symbol,at,side:r.direction==='buy'?1:-1,reference:r.entry_low,stop:r.stop_loss,target:r.tp1,deadline:at+p.hold*step,origin:'mode-specific-frozen-v1'});
  }
 }
}
console.log(JSON.stringify(original));
