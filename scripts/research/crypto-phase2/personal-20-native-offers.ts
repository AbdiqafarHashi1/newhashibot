import {readFileSync} from 'node:fs';
import {EXPANDED_GROWTH_20_ID,EXPANDED_GROWTH_20_SYMBOLS,expandedGrowthDefinitions} from '../../../supabase/functions/_shared/crypto-expanded-growth.ts';
import type {StrategyCandle,StrategyEvaluationContext} from '../../../supabase/functions/_shared/professional-strategies.ts';
const root=process.argv[2],{start,end,symbols}=JSON.parse(readFileSync(root+'/scope.json','utf8'));
if(JSON.stringify(symbols)!==JSON.stringify(EXPANDED_GROWTH_20_SYMBOLS))throw Error('EXACT_SCOPE_REQUIRED');
const F=14400000,Q=900000;
const def=expandedGrowthDefinitions().find(d=>d.id===EXPANDED_GROWTH_20_ID)!;
const offers:any[]=[],marketData:Record<string,any>={},hashes:Record<string,string>={};
function candle(s:string,r:number[]):StrategyCandle{return {symbol:s,market_type:'crypto',timeframe:'4h',open_time:new Date(r[0]).toISOString(),open:r[1],high:r[2],low:r[3],close:r[4],volume:r[5],quote_volume:r[7],source:'BINANCE_USDM_PUBLIC_API',instrument_type:'USDT_PERPETUAL'};}
for(const symbol of symbols){
 const {warm,rows,funding,hashes:h}=JSON.parse(readFileSync(root+'/'+symbol+'.json','utf8'));Object.assign(hashes,h);
 if(rows.length!==(end-start)/Q||rows.some((b:number[],i:number)=>b[0]!==start+i*Q))throw Error('NATIVE_GAP');
 marketData[symbol]={rows,funding};
 const history:StrategyCandle[]=warm.map((b:number[])=>candle(symbol,b));
 for(let i=0;i+16<=rows.length;i+=16){
  const group=rows.slice(i,i+16) as number[][],b=group[0],at=b[0]+F;
  if(b[0]%F)throw Error('H4_BOUNDARY');
  history.push(candle(symbol,[b[0],b[1],Math.max(...group.map(r=>r[2])),Math.min(...group.map(r=>r[3])),group[15][4],group.reduce((s,r)=>s+r[5],0),at-1,group.reduce((s,r)=>s+r[7],0)]));
  if(at>=end)continue;
  const ctx:StrategyEvaluationContext={symbol,market:'crypto',timeframe:'4h',candles:history.slice(-960),evaluated_at:new Date(at).toISOString(),indicators:{} as StrategyEvaluationContext['indicators']};
  const r=def.evaluate(ctx);
  if(r.status==='candidate')offers.push({id:[EXPANDED_GROWTH_20_ID,symbol,at,r.direction].join(':'),family:'PERSONAL_4H_PULLBACK',symbol,at,side:r.direction==='buy'?1:-1,reference:r.entry_low,stop:r.stop_loss,target:r.tp2,deadline:at+192*F,origin:EXPANDED_GROWTH_20_ID});
 }
}
console.log(JSON.stringify({scope:'exact_twenty_asset_H4_entry_15m_fill_proxy',start,end,symbols,hashes,marketData,offers:offers.sort((a,b)=>a.at-b.at||a.id.localeCompare(b.id))}));
