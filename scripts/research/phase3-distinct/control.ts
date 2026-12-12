/** Export the unchanged native Gold H1 reference evaluator onto the restored matched data. */
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {evaluateReplacementReference} from '../../../supabase/functions/_shared/phase3-replacement-entries.ts';
import {scheduledBarClosed} from '../../../supabase/functions/_shared/conditional-market.ts';
import type {StrategyCandle,StrategyEvaluationContext} from '../../../supabase/functions/_shared/professional-strategies.ts';
const [dir,out]=process.argv.slice(2);if(!dir||!out)throw Error('CONTROL_USAGE');
const id='forex.custom-replacement-gold-rsi-h1-v1',W=300000,H=3600000;
const source:StrategyCandle[]=[];
for(let month=1;month<=8;month++){
 const stem=`${dir}/XAUUSD-5m-2025-${String(month).padStart(2,'0')}`,raw=readFileSync(stem+'.json');
 const m=JSON.parse(readFileSync(stem+'.manifest.json','utf8'));
 if(createHash('sha256').update(raw).digest('hex')!==m.rowsSha256)throw Error('CONTROL_SOURCE_HASH');
 source.push(...JSON.parse(raw.toString()));
}
const index=new Set(source.map(b=>Date.parse(b.open_time))),groups=new Map<number,StrategyCandle[]>();
for(const b of source){const k=Math.floor(Date.parse(b.open_time)/H)*H;if(!groups.has(k))groups.set(k,[]);groups.get(k)!.push(b);}
const bars:StrategyCandle[]=[];
for(const [at,rows] of groups){
 let complete=true;for(let t=at;t<at+H;t+=W)if(!index.has(t)&&!scheduledBarClosed('XAUUSD',t,W,'EXNESS_BROKER_BID_ASK')){complete=false;break;}
 if(complete)bars.push({...rows[0],timeframe:'1h',open_time:new Date(at).toISOString(),high:Math.max(...rows.map(r=>r.high)),low:Math.min(...rows.map(r=>r.low)),close:rows.at(-1)!.close,volume:rows.reduce((a,r)=>a+r.volume,0)});
}
const ny=new Intl.DateTimeFormat('en-GB',{timeZone:'America/New_York',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const events:any[]=[],rejections:Record<string,number>={};
for(let i=99;i<bars.length;i++){
 const at=Date.parse(bars[i].open_time)+H;
 const ctx={market:'forex',symbol:'XAUUSD',timeframe:'1h',candles:bars.slice(Math.max(0,i-119),i+1),evaluated_at:new Date(at).toISOString(),indicators:{}} as StrategyEvaluationContext;
 const r=evaluateReplacementReference(id,ctx);
 if(r.status!=='candidate'){rejections[r.rejection_reason]=(rejections[r.rejection_reason]??0)+1;continue;}
 const parts=Object.fromEntries(ny.formatToParts(at).map(x=>[x.type,x.value]));
 const hour=Number(parts.hour)+Number(parts.minute)/60;
 const untilRollover=(17-hour+24)%24;
 if(untilRollover<=6){rejections.DECLARED_HORIZON_CROSSES_ROLLOVER=(rejections.DECLARED_HORIZON_CROSSES_ROLLOVER??0)+1;continue;}
 events.push({configuration:id,symbol:'XAUUSD',at,side:r.direction==='buy'?1:-1,reference:r.entry_low,stop:r.stop_loss,target:r.tp2,deadline:at+6*H,feature:r.score_breakdown});
}
writeFileSync(out,JSON.stringify({id,events,rejections,sourceBars:source.length,completedHours:bars.length,
 limitations:['Unchanged native evaluator on newly matched previously used dates','Known six-hour horizon excludes a New York 17:00 rollover crossing','No strategy promotion or actual broker order']},null,2));
console.log(JSON.stringify({id,events:events.length,completedHours:bars.length,rejections}));
