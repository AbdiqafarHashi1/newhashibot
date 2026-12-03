// Fixed-input, offline source generation. No scanner release or execution authority.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {watchedStrategyCatalog} from '../../../supabase/functions/_shared/watched-strategy-catalog.ts';
import {assertVipStrategy} from '../../../supabase/functions/_shared/vip-signal-policy.ts';
const id='crypto.launch-trend-pullback-48-1.5-5', start=Date.UTC(2025,8,1), width=14400000;
assertVipStrategy(id);
const def=watchedStrategyCatalog().find(d=>d.id===id);
if(!def)throw Error('missing frozen evaluator');
const bytes=readFileSync(process.argv[2]);
const raw=JSON.parse(bytes.toString());
if(!Array.isArray(raw)||raw.length!==965)throw Error('expected exactly 965 native 4h rows');
const rows=raw.map((r:any[],i:number)=>{
 const t=start+(i-960)*width;
 if(!Array.isArray(r)||r[0]!==t||r[6]!==t+width-1)throw Error('noncontiguous source candles');
 const values=[1,2,3,4,5,7].map(k=>typeof r[k]==='string' && r[k].trim()?Number(r[k]):NaN);
 if(!values.every(Number.isFinite))throw Error('invalid native candle');
 const [open,high,low,close,volume,quote_volume]=values;
 if(low<=0||low>Math.min(open,close)||high<Math.max(open,close)||volume<0||quote_volume<0)throw Error('invalid OHLCV');
 return {symbol:'BTCUSDT',market_type:'crypto' as const,timeframe:'4h',open_time:new Date(t).toISOString(),
  open,high,low,close,volume,quote_volume,source:'BINANCE_USDM_PUBLIC_API',instrument_type:'USDT_PERPETUAL' as const};
});
const decisions=Array.from({length:6},(_,i)=>{
 const at=start+i*width, result=def.evaluate({symbol:'BTCUSDT',market:'crypto',timeframe:'4h',candles:rows.slice(i,960+i),evaluated_at:new Date(at).toISOString()});
 if(result.status==='candidate' && (result.tp1!==result.tp2 || result.entry_low!==result.entry_high))throw Error('source geometry drift');
 return {at,side:result.status==='candidate'?result.direction:null,entry:result.entry_low,stop:result.stop_loss,target:result.tp2,reason:result.reason||result.rejection_reason};
});
console.log(JSON.stringify({id,symbol:'BTCUSDT',market:'binance-futures',klines_sha256:createHash('sha256').update(bytes).digest('hex'),decisions},null,2));
