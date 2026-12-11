/** Reuse pinned November USD-M development archive; broaden assets, not rules. */
import {readFileSync,readdirSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {evaluateLaunchFamily,LAUNCH_SYMBOLS} from '../../../supabase/functions/_shared/launch-strategy-families.ts';
import {evaluateMissionCrypto} from '../../../supabase/functions/_shared/mission1-crypto-candidates.ts';
import {evaluateVipExecutionScalp} from '../../../supabase/functions/_shared/crypto-vip-execution-entry.ts';
import type {StrategyCandle,StrategyEvaluationContext} from '../../../supabase/functions/_shared/professional-strategies.ts';
const root='docs/research/personal-edge-20261127',dir=root+'/data',start=1793491200000,end=1795737600000,Q=900000,F=14400000;
const digest=(b:Buffer)=>createHash('sha256').update(b).digest('hex');
if(digest(readFileSync(root+'/crypto-source-data.tar.gz'))!==JSON.parse(readFileSync(root+'/crypto-source-data.json','utf8')).sha256)throw Error('SOURCE_ARCHIVE_CHANGED');
const hashes:Record<string,string>={},names=readdirSync(dir);
function read(symbol:string,tf:string){
 const matches=names.filter(n=>n.startsWith(`klines-${symbol}-${tf}-`)&&n.endsWith('.json.gz'));
 if(matches.length!==1)throw Error('SOURCE_SCOPE:'+symbol+':'+tf);
 const n=matches[0],buf=readFileSync(dir+'/'+n),raw=gunzipSync(buf),rows=JSON.parse(raw.toString()) as number[][];
 const meta=JSON.parse(readFileSync(dir+'/'+n.replace('.json.gz','.manifest.json'),'utf8'));
 if(meta.source!=='BINANCE_USDM_PUBLIC_API'||meta.symbol!==symbol||meta.timeframe!==tf||meta.rows!==rows.length||digest(raw)!==meta.rows_sha256)throw Error('MANIFEST_SCOPE');
 hashes[n]=digest(buf);const width=tf==='4h'?F:tf==='5m'?300000:Q;
 if(rows.some((r,i)=>+r[6]!==+r[0]+width-1||+r[0]%width||i>0&&+r[0]-+rows[i-1][0]!==width||r.slice(1,6).some(x=>!Number.isFinite(+x))||+r[3]<=0||+r[2]<Math.max(+r[1],+r[4])||+r[3]>Math.min(+r[1],+r[4])||+r[5]<0))throw Error('INVALID_NATIVE_HISTORY');
 return rows;
}
function aggregate(rows:number[][],width:number,base:number){const count=width/base,out:number[][]=[];for(let i=0;i+count<=rows.length;i+=count){const b=rows.slice(i,i+count);if(+b[0][0]%width||b.some((r,j)=>+r[0]!==+b[0][0]+j*base))throw Error('AGGREGATION_GAP');out.push([+b[0][0],+b[0][1],Math.max(...b.map(r=>+r[2])),Math.min(...b.map(r=>+r[3])),+b.at(-1)![4],b.reduce((n,r)=>n+(+r[5]),0),+b.at(-1)![6],b.reduce((n,r)=>n+(+r[7]),0)]);}return out;}
const candle=(symbol:string,b:number[],tf:'4h'|'15m'):StrategyCandle=>({symbol,market_type:'crypto',timeframe:tf,open_time:new Date(+b[0]).toISOString(),open:+b[1],high:+b[2],low:+b[3],close:+b[4],volume:+b[5],quote_volume:+b[7],source:'BINANCE_USDM_PUBLIC_API',instrument_type:'USDT_PERPETUAL'});
const offers:any[]=[],marketData:Record<string,{rows:number[][];funding:any[]} >={};
for(const symbol of LAUNCH_SYMBOLS){
 const native=symbol==='DOGEUSDT'?aggregate(read(symbol,'5m'),Q,300000):read(symbol,'15m');
 const q=native.filter(r=>+r[0]>=start&&+r[0]<end);if(q.length!==(end-start)/Q||q.some((r,i)=>+r[0]!==start+i*Q))throw Error('PERIOD_GAP');
 const warm=read(symbol,'4h').filter(r=>+r[0]<start),f=[...warm,...aggregate(q,F,Q)];
 if(f.some((r,i)=>i>0&&+r[0]-+f[i-1][0]!==F))throw Error('WARMUP_GAP');
 const fundingName=`funding-${symbol}-rates-${start}-${end}.json.gz`,fundingRaw=readFileSync(dir+'/'+fundingName),fundingBytes=gunzipSync(fundingRaw),funding=JSON.parse(fundingBytes.toString());
 const fundingMeta=JSON.parse(readFileSync(dir+'/'+fundingName.replace('.json.gz','.manifest.json'),'utf8'));if(fundingMeta.source!=='BINANCE_USDM_PUBLIC_API'||fundingMeta.symbol!==symbol||fundingMeta.rows!==funding.length||fundingMeta.rows_sha256!==digest(fundingBytes))throw Error('FUNDING_MANIFEST_SCOPE');hashes[fundingName]=digest(fundingRaw);
 marketData[symbol]={rows:q,funding};
 const h4=f.map(b=>candle(symbol,b,'4h')),m15=native.map(b=>candle(symbol,b,'15m'));
 const add=(family:string,at:number,r:any,hold:number)=>{if(r.status!=='candidate')return;offers.push({id:[family,symbol,r.direction,at].join(':'),family,symbol,at,side:r.direction==='buy'?1:-1,reference:r.entry_low,stop:r.stop_loss,target:r.tp2,deadline:at+hold,origin:'frozen_rule_expanded_development'});};
 for(let j=143;j<h4.length;j++){const at=+f[j][0]+F;if(at<start||at>=end)continue;const ctx:StrategyEvaluationContext={symbol,market:'crypto',timeframe:'4h',candles:h4.slice(0,j+1),evaluated_at:new Date(at).toISOString(),indicators:{} as StrategyEvaluationContext['indicators']};add('PERSONAL_4H_PULLBACK',at,evaluateLaunchFamily(ctx,'trend_pullback',48,1.5,5),192*F);if(symbol==='SOLUSDT'&&j>=199)add('swing_continuation',at,evaluateMissionCrypto({...ctx,candles:ctx.candles.slice(-240)},'crypto.m1-swing-continuation-4h-v1'),144*3600000);}
 if(symbol==='SOLUSDT')for(let j=99;j<m15.length;j++){const at=+native[j][0]+Q;if(at<start||at>=end)continue;const ctx:StrategyEvaluationContext={symbol,market:'crypto',timeframe:'15m',candles:m15.slice(Math.max(0,j-239),j+1),evaluated_at:new Date(at).toISOString(),indicators:{} as StrategyEvaluationContext['indicators']};add('CR-EMA-SCALP',at,evaluateVipExecutionScalp(ctx),4*Q);}
}
console.log(JSON.stringify({scope:'ten_symbol_26_day_USDM_reused_development',start,end,hashes,symbols:LAUNCH_SYMBOLS,marketData,offers:offers.sort((a,b)=>a.at-b.at||a.id.localeCompare(b.id))}));
