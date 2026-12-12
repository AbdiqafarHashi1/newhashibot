/** Independent Phase 3 broker-reference screen. No broker connection or release authority. */
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {phase3ForexRules,evaluatePhase3ExnessReference} from '../../../supabase/functions/_shared/execution-entry-strategies.ts';
import {brokerStrategyDefinitions} from '../../../supabase/functions/_shared/broker-strategy-families.ts';
import {PERSONAL_FOREX_STRATEGIES} from '../../../supabase/functions/_shared/strategy-deployment-policy.ts';
import {PROP_CURATED_STRATEGIES} from '../../../supabase/functions/_shared/strategy-placement-policy.ts';
import {continuousDiscoveryHistory,scheduledBarClosed} from '../../../supabase/functions/_shared/conditional-market.ts';
import {watchWidth} from '../../../supabase/functions/_shared/conditional-contract.ts';
import type {StrategyCandle,StrategyEvaluationContext} from '../../../supabase/functions/_shared/professional-strategies.ts';
type QuoteBar=StrategyCandle&{ask_open:number;ask_high:number;ask_low:number;ask_close:number};
type Trade={id:string;symbol:string;start:number;end:number;netR:number;maeR:number;costR:number};
const SRC='EXNESS_BROKER_BID_ASK', W=300000, MONTHS=['2026-09','2026-10'], TF=['5m','15m','1h','4h'] as const;
const [dir,symbol,out]=process.argv.slice(2);
if(!dir||!['EURUSD','GBPUSD','USDJPY','XAUUSD'].includes(symbol)||!out)throw Error('PHASE3_REFERENCE_USAGE');
const sha=(b:Buffer)=>createHash('sha256').update(b).digest('hex');
const ts=(r:StrategyCandle)=>Date.parse(r.open_time);
const sources:any[]=[],base:QuoteBar[]=[];
for(const month of MONTHS){
 const stem=dir+'/'+symbol+'-5m-'+month;
 const raw=readFileSync(stem+'.json'),m=JSON.parse(readFileSync(stem+'.manifest.json','utf8'));
 const rows=JSON.parse(raw.toString()) as QuoteBar[];
 const start=Date.parse(month+'-01T00:00:00Z'),end=new Date(start);end.setUTCMonth(end.getUTCMonth()+1);
 if(m.source!==SRC||m.symbol!==symbol||m.month!==month||m.rowsSha256!==sha(raw)||m.rows!==rows.length||rows.length<1000||!m.ticks||m.firstTick<start||m.lastTick>=+end)throw Error('BROKER_REFERENCE_MANIFEST_INVALID:'+month);
 for(const r of rows){if(r.source!==SRC||r.symbol!==symbol||r.timeframe!=='5m'||ts(r)<start||ts(r)>=+end||ts(r)%W!==0||!Number.isFinite(ts(r))||![r.open,r.high,r.low,r.close,r.volume,r.ask_open,r.ask_high,r.ask_low,r.ask_close].every(Number.isFinite)||r.volume<=0||r.low<=0||r.ask_open<r.open||r.ask_close<r.close||r.ask_low<r.low||r.ask_high<r.high||(base.length&&ts(r)<=ts(base.at(-1)!)))throw Error('BAD_REFERENCE_ROW:'+r.open_time);base.push(r);}
 sources.push({month,rows:rows.length,ticks:m.ticks,archiveSha256:m.archiveSha256,rowsSha256:m.rowsSha256});
}
const baseIndex=new Map(base.map((r,i)=>[ts(r),i]));
function aggregate(tf:typeof TF[number]):QuoteBar[]{
 if(tf==='5m')return base;
 const width=watchWidth(tf),buckets=new Map<number,QuoteBar[]>();
 for(const r of base){const k=Math.floor(ts(r)/width)*width;let v=buckets.get(k);if(!v)buckets.set(k,v=[]);v.push(r);}
 const result:QuoteBar[]=[];
 for(const [at,rs] of buckets){
  let complete=true;
  for(let k=at;k<at+width;k+=W)if(!baseIndex.has(k)&&!scheduledBarClosed(symbol,k,W,SRC)){complete=false;break;}
  if(!complete)continue;
  result.push({...rs[0],timeframe:tf,open_time:new Date(at).toISOString(),high:Math.max(...rs.map(r=>r.high)),low:Math.min(...rs.map(r=>r.low)),close:rs.at(-1)!.close,volume:rs.reduce((n,r)=>n+r.volume,0),ask_high:Math.max(...rs.map(r=>r.ask_high)),ask_low:Math.min(...rs.map(r=>r.ask_low)),ask_close:rs.at(-1)!.ask_close});
 }
 return result;
}
const bars=new Map(TF.map(tf=>[tf,aggregate(tf)]));
function upper(rows:QuoteBar[],at:number,width:number){let lo=0,hi=rows.length;while(lo<hi){const m=(lo+hi)>>1;if(ts(rows[m])+width<=at)lo=m+1;else hi=m;}return lo;}
const roundTripFee=(price:number)=>symbol==='XAUUSD'?.07:symbol==='USDJPY'?.00007*price:.00007;
const baseSlip=symbol==='XAUUSD'?.02:symbol==='USDJPY'?.002:.00002;
function settle(id:string,at:number,horizon:number,side:number,stop:number,target:number,scale:number,periodEnd:number):Trade|null{
 const i=baseIndex.get(at);if(i===undefined)return null;
 const slip=baseSlip*scale,entry=(side===1?base[i].ask_open:base[i].open)+side*slip;
 const distance=side*(entry-stop),fee=roundTripFee(entry)*scale;
 if(distance<=0||side*(target-entry)<=fee+slip)return null;
 const deadline=at+horizon;if(deadline>periodEnd)return null;
 let worst=0,exit=NaN,end=at;
 for(let j=i;j<base.length&&ts(base[j])<deadline;j++){
  const r=base[j],open=side===1?r.open:r.ask_open,lo=side===1?r.low:r.ask_high,hi=side===1?r.high:r.ask_low,close=side===1?r.close:r.ask_close;
  if(j>i&&ts(r)!==ts(base[j-1])+W)return null; // unresolved data/market gap is excluded, not invented
  const hitStop=side*(lo-stop)<=0,hitTarget=side*(hi-target)>=0;
  if(hitStop){exit=side*(open-stop)<0?open:stop;worst=Math.max(worst,side*(entry-exit));}
  else {worst=Math.max(worst,side*(entry-lo));if(hitTarget)exit=side*(open-target)>0?open:target;else if(ts(r)+W===deadline)exit=close;}
  end=ts(r)+W;if(Number.isFinite(exit))break;
 }
 if(!Number.isFinite(exit))return null;
 const risk=distance+slip+fee;
 return {id,symbol,start:at,end,netR:(side*(exit-entry)-slip-fee)/risk,maeR:(worst+slip+fee)/risk,costR:(fee+2*slip)/risk};
}
function metrics(trades:Trade[]){
 const netR=trades.reduce((a,t)=>a+t.netR,0),grossWin=trades.reduce((a,t)=>a+Math.max(0,t.netR),0),grossLoss=trades.reduce((a,t)=>a+Math.max(0,-t.netR),0);
 return {trades:trades.length,netR,winRate:trades.length?100*trades.filter(t=>t.netR>0).length/trades.length:null,profitFactor:grossLoss?grossWin/grossLoss:null,expectancyR:trades.length?netR/trades.length:null};
}
const results:any[]=[];
const old=brokerStrategyDefinitions().filter(d=>d.config.allowed_symbols.includes(symbol));
const candidates=[...phase3ForexRules().map(r=>({...r,prior:false,minimumHistory:120})),...old.map(d=>({id:d.id,label:d.id,tf:d.config.allowed_timeframes[0],symbols:d.config.allowed_symbols,hold:d.config.max_bars_in_trade,modes:[...(PERSONAL_FOREX_STRATEGIES as readonly string[]).includes(d.id)?['PERSONAL']:[],...(PROP_CURATED_STRATEGIES as readonly string[]).includes(d.id)?['PROP_EVALUATION','PROP_FUNDED']:[]],prior:true,minimumHistory:160}))];
for(const rule of candidates){
 if(!rule.symbols.includes(symbol))continue;
 const tf=rule.tf as typeof TF[number],higher=tf==='5m'?'15m':tf==='15m'?'1h':'4h',width=watchWidth(tf),hw=watchWidth(higher),rows=bars.get(tf)!,htf=bars.get(higher)!;
 for(const month of MONTHS)for(const costScale of [1,2]){
  const start=Date.parse(month+'-01T00:00:00Z'),endDate=new Date(start);endDate.setUTCMonth(endDate.getUTCMonth()+1);const end=+endDate;
  const trades:Trade[]=[],reasons:Record<string,number>={};let candidates=0,cycles=0,excluded=0,occupied=0,until=0;
  for(let i=99;i<rows.length;i++){
   const at=ts(rows[i])+width;if(at<start||at>=end)continue;cycles++;
   const h=upper(htf,at,hw),candles=continuousDiscoveryHistory(rows.slice(Math.max(0,i-rule.minimumHistory+1),i+1),width),higher_timeframe_candles=continuousDiscoveryHistory(htf.slice(Math.max(0,h-64),h),hw);
   const ctx={symbol,market:'forex',timeframe:tf,evaluated_at:new Date(at).toISOString(),candles,higher_timeframe_candles,indicators:{}} as StrategyEvaluationContext;
   const d=rule.prior?old.find(d=>d.id===rule.id)!.evaluate(ctx):evaluatePhase3ExnessReference(rule.id,ctx);
   if(d.status!=='candidate'){const reason=d.rejection_reason||'REJECTED';reasons[reason]=(reasons[reason]||0)+1;continue;}
   candidates++;if(at<until){occupied++;continue;}
   const trade=settle(rule.id,at,rule.hold*width,d.direction==='buy'?1:-1,d.stop_loss,d.tp2,costScale,end);
   if(!trade){excluded++;continue;}trades.push(trade);until=trade.end;
  }
  if(!cycles)throw Error('EMPTY_STRATEGY_WINDOW:'+rule.id+':'+month);
  const summary={id:rule.id,modes:rule.modes,prior:rule.prior,month,costScale,cycles,candidates,excluded,occupied,reasons,...metrics(trades)};
  results.push({...summary,ledger:trades});console.log(JSON.stringify(summary));
 }
}
if(results.length!==candidates.filter(c=>c.symbols.includes(symbol)).length*MONTHS.length*2)throw Error('INCOMPLETE_PHASE3_REFERENCE_MATRIX');
writeFileSync(out,JSON.stringify({symbol,sources,results,limitations:['Reference broker quote bars, not customer or prop firm execution','Next observed bar open, stop first when both levels touched, observed spread, scenario commission/slippage','Unresolved gaps and period-edge trades excluded and counted; this can bias results','September and October kept separate, no post-result selection; not a new sealed holdout','No swaps, economic calendar or order latency; not release or payout evidence']},null,2));
