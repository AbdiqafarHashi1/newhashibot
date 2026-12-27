// Independent, offline rules arithmetic only. No trade ideas, sizing or order transport.
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
export type Mark={
 // Broker server day and seconds since server midnight. All amounts in USD cents,
 // inclusive of commissions, financing and other costs. Include rollover marks.
 day:string;second:number;balance:number;floating:number;flat:boolean;opened:boolean;
};
export type Study={model:'TRIAL'|'STELLAR_TWO_STEP';asOfDay:string;cycleEnd?:string;
 phases:{marks:Mark[]}[]};
const date=(s:string)=>{
 const ms=Date.parse(s+'T00:00:00Z');
 if(!/^\d{4}-\d{2}-\d{2}$/.test(s)||!Number.isSafeInteger(ms)||new Date(ms).toISOString().slice(0,10)!==s)
  throw Error('SERVER_DATE_REQUIRED');
 return ms/86400000;
};
export function study(x:Study){
 const trial=x.model==='TRIAL',asOf=date(x.asOfDay),phases=trial?1:2,minimum=trial?3:5;
 if((!trial&&x.model!=='STELLAR_TWO_STEP')||!Array.isArray(x.phases)||!x.phases.length||x.phases.length>phases||
  (!trial&&x.cycleEnd!==undefined))throw Error('WRONG_MODEL_OR_PHASE');
 const initial=2500000,limit=125000,floor=2250000;
 let previous=-1;
 const result=[];
 for(const [n,{marks}] of x.phases.entries()){
  if(!Array.isArray(marks)||!marks.length)throw Error('EMPTY_PHASE');
  if(n>0&&result[n-1].status!=='TARGET_OBSERVED')throw Error('FIRST_PHASE_INCOMPLETE');
  const target=trial||n===1?125000:200000;
  const days=new Set<number>();
  const cycleEnd=x.cycleEnd===undefined?Infinity:date(x.cycleEnd);
  let midnight=initial,balance=initial,lastDay=-1,flat=true;
  let first=Infinity,minDaily=Infinity,minStatic=Infinity,limitHit=false;
  for(const [i,m] of marks.entries()){
   const day=date(m.day),key=day*86400+m.second;
   if(day>asOf||!Number.isSafeInteger(m.second)||m.second<0||m.second>=86400||key<=previous||
     ![m.balance,m.floating,m.balance+m.floating].every(Number.isSafeInteger)||
     typeof m.opened!=='boolean'||typeof m.flat!=='boolean'||(m.flat&&m.floating!==0))throw Error('INVALID_MARK');
   if(!i&&(m.balance!==initial||!m.flat||m.opened))throw Error('FRESH_START_REQUIRED');
   if(day!==lastDay){
    if(!flat&&(day!==lastDay+1||m.second!==0||m.balance!==balance||m.opened||m.flat))throw Error('ROLLOVER_MARK_REQUIRED');
    midnight=balance;
   }
   if(flat&&!m.opened&&(!m.flat||m.balance!==balance))throw Error('UNACCOUNTED_TRADE');
   if(m.opened){days.add(day);first=Math.min(day,first);}
   const equity=m.balance+m.floating;
   minDaily=Math.min(minDaily,equity-(midnight-limit));
   minStatic=Math.min(minStatic,equity-floor);
   if(Math.min(minDaily,minStatic)<=0)limitHit=true;
   flat=m.flat;balance=m.balance;lastDay=day;previous=key;
  }
  if(!flat&&lastDay!==asOf)throw Error('ROLLOVER_MARK_REQUIRED');
  const end=trial?Math.min(cycleEnd,first+13):Infinity;
  const reached=flat&&balance>=initial+target&&days.size>=minimum&&lastDay<=end;
  const status=limitHit?'LIMIT_TOUCHED':reached?'TARGET_OBSERVED':asOf>end?'EXPIRED':
    Math.min(minDaily,minStatic)<=25000?'NEAR_LIMIT':'INCOMPLETE';
  result.push({phase:n+1,status,targetUSD:target/100,netClosedUSD:(balance-initial)/100,flat,
   days:days.size,minimum,minimumDailyRoomUSD:minDaily/100,minimumTotalRoomUSD:minStatic/100,
   finalDay:Number.isFinite(end)?new Date(end*86400000).toISOString().slice(0,10):null});
 }
 return {scope:'OFFLINE_MARKS_ONLY',model:x.model,phases,result,allTargetsObserved:
    result.length===phases&&result.every(r=>r.status==='TARGET_OBSERVED')};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const input:Study=JSON.parse(readFileSync(process.argv[2],'utf8'));
 console.log(JSON.stringify(study(input),null,2));
}
