import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {evaluateLaunchFamily} from '../../../supabase/functions/_shared/launch-strategy-families.ts';
import {evaluateMissionCrypto} from '../../../supabase/functions/_shared/mission1-crypto-candidates.ts';
import {evaluateFundingUnwind,FUNDING_UNWIND_ID} from '../../../supabase/functions/_shared/crypto-funding-unwind.ts';
import {classifyEntryRegime,entryRegimeRejection} from '../../../supabase/functions/_shared/entry-regime.ts';
import type {StrategyCandle,StrategyEvaluationContext,LegacyStrategyResult} from '../../../supabase/functions/_shared/professional-strategies.ts';
const input=readFileSync('.tmp/qualification-b-input.json'),data=JSON.parse(input.toString()),signals:any[]=[],rejections:Record<string,number>={};
const ids=['crypto.launch-trend-pullback-48-1.5-5','crypto.m1-swing-continuation-4h-v1'];
const normalize=(symbol:string,tf:string):StrategyCandle[]=>data.frames[symbol][tf].map((r:any)=>({symbol,market_type:'crypto',timeframe:tf,open_time:new Date(r.t).toISOString(),open:r.o,high:r.h,low:r.l,close:r.c,volume:r.v,quote_volume:r.qv,source:'BINANCE_USDM_PUBLIC_API',instrument_type:'USDT_PERPETUAL'}));
function save(id:string,symbol:string,tf:string,at:number,result:LegacyStrategyResult,hold:number,regimeAllowed=true,regime='UNCLASSIFIED') {
 if(result.status!=='candidate'){const key=id+':'+result.rejection_reason;rejections[key]=(rejections[key]??0)+1;return;}
 signals.push({strategy_id:id,symbol,timeframe:tf,at,side:result.direction==='buy'?1:-1,reference:result.entry_low,stop:result.stop_loss,tp1:result.tp1,target:result.tp2,maximum_hold_ms:hold*(tf==='4h'?14400000:900000),partial_fraction:0,regime_allowed:regimeAllowed,regime,features:result.score_breakdown});
}
for(const symbol of Object.keys(data.frames)) {
 const rows=normalize(symbol,'4h');
 for(let i=199;i<rows.length;i++) {
  const at=Date.parse(rows[i].open_time)+14400000;if(at<data.start||at>=data.end)continue;
  const prefix=rows.slice(0,i+1),ctx={symbol,market:'crypto',timeframe:'4h',candles:prefix,evaluated_at:new Date(at).toISOString()} as StrategyEvaluationContext;
  const regime=classifyEntryRegime(prefix);
  const primary=evaluateLaunchFamily(ctx,'trend_pullback',48,1.5,5),cont=evaluateMissionCrypto(ctx,ids[1] as any);
  for(const [index,result,hold] of [[0,primary,192],[1,cont,36]] as const)save(ids[index],symbol,'4h',at,result,hold,!entryRegimeRejection(index===0?'TREND':'BREAKOUT',result.direction==='buy'?'buy':'sell',regime),regime.state);
 }
 const small=normalize(symbol,'15m'),seen=new Set<number>();
 for(let i=63;i<small.length;i++) {
  const at=Date.parse(small[i].open_time)+900000;if(at<data.start||at>=data.end)continue;
  const result=evaluateFundingUnwind({symbol,market:'crypto',timeframe:'15m',candles:small.slice(Math.max(0,i-239),i+1),evaluated_at:new Date(at).toISOString()} as StrategyEvaluationContext,data.funding[symbol]);
  if(result.status==='candidate') {const event=Number(result.score_breakdown.funding_time);if(seen.has(event))continue;seen.add(event);}
  save(FUNDING_UNWIND_ID,symbol,'15m',at,result,6);
 }
}
writeFileSync('.tmp/qualification-b-signals.json',JSON.stringify({input_sha256:createHash('sha256').update(input).digest('hex'),signals,rejections}));
console.log(JSON.stringify({counts:signals.reduce((a,s)=>(a[s.strategy_id]=(a[s.strategy_id]??0)+1,a),{}),rejections}));
