/** Phase 3 independent sequential challenge study, using immutable prior reference receipts.
 * No trading authority. Risk profiles fixed before this run; no optimization on the test windows.
 */
import {readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {phase3PropReview,PHASE3_PROP_PROGRAMS,type Phase3Program,type Phase3Stage,type Phase3Evidence} from '../../../supabase/functions/_shared/phase3-prop-programs.ts';
type Trade={id:string;symbol:string;start:number;end:number;netR:number;maeR:number;costR:number};
type Row={id:string;month:string;costScale:number;ledger:Trade[];trades:number};
type Program='FTMO_TWO_STEP'|'FUNDEDNEXT_STELLAR_TWO_STEP';
const DAY=86400000,START=Date.parse('2026-06-01T00:00:00Z'),END=Date.parse('2026-12-01T00:00:00Z');
const [dir,out]=process.argv.slice(2);if(!dir||!out)throw Error('SEQUENTIAL_USAGE');
function files(dir:string):string[]{return readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?files(join(dir,e.name)):e.name.endsWith('.json')?[join(dir,e.name)]:[])}
const data=files(dir).map(f=>JSON.parse(readFileSync(f,'utf8'))).filter(x=>['EURUSD','XAUUSD'].includes(x.symbol)&&Array.isArray(x.results));
if(data.length!==2||!['EURUSD','XAUUSD'].every(s=>data.some(x=>x.symbol===s)))throw Error('REFERENCE_ARTIFACT_SCOPE');
const rows:Row[]=data.flatMap(x=>x.results);
if(rows.length!==36||rows.some(r=>r.ledger.length!==r.trades||r.ledger.some(t=>t.id!==r.id||!Number.isFinite(t.netR)||!Number.isFinite(t.maeR)||t.maeR<0||t.end<=t.start||t.start<START||t.end>END)))throw Error('REFERENCE_LEDGER_INCOMPLETE');
const gold='forex.custom-replacement-gold-rsi-h1-v1',rosters=['GOLD_ONLY','GOLD_AND_EURUSD'] as const;
const policies=[{name:'BASE',p1:.75,p2:.5},{name:'BOUNDED_SPRINT',p1:1,p2:.75}];
const programs:Program[]=['FTMO_TWO_STEP','FUNDEDNEXT_STELLAR_TWO_STEP'];
function phase(program:Program,stage:'PHASE_1'|'PHASE_2',ledger:Trade[],start:number,deadline:number,riskPct:number){
 const initial=10000,clock=new Intl.DateTimeFormat('en-CA',{timeZone:program==='FTMO_TWO_STEP'?'Europe/Prague':'UTC',year:'numeric',month:'2-digit',day:'2-digit'});
 const dayAt=(t:number)=>clock.format(t);
 let balance=initial,peak=initial,maxDD=0,day='',dayOpen=initial,until=start,closed=0,locked=false,breach=false,passAt:number|null=null;
 const days=new Set<string>();let profitByDay=new Map<string,number>();
 const review=(at:number)=>phase3PropReview({program,stage,initial,balance,equity:balance,dayOpenBalance:dayOpen,highestBookedBalance:peak,cycleStartBalance:initial,netCycleProfit:balance-initial,bestDayProfit:Math.max(0,...profitByDay.values()),quickStrikeProfit:0,profitableDaysAtOnePct:[...profitByDay.values()].filter(v=>v>=100).length,tradingDays:days.size,elapsedDays:Math.floor((at-start)/DAY),openRisk:0,openPositions:0,pendingOrders:0,observedAt:at,now:at,contractVerified:true,historyComplete:true,providerAccountId:'scenario',accountId:'scenario',automationPermitted:true,providerBreach:breach,rewardOption:'TIMED',repeatCycle:false,eodConfirmed:false,newsClear:true,providerRewardEligible:false} satisfies Phase3Evidence);
 for(const t of ledger){
  if(t.start<start||t.start<until||t.end>deadline)continue;
  const d=dayAt(t.start);if(dayAt(t.end-1)!==d)continue;
  if(d!==day){day=d;dayOpen=balance;locked=false;}
  if(locked)continue;
  const p=review(t.start);
  if(p.state==='PHASE_REVIEW'){passAt=t.start;break;}
  if(p.state==='BREACH_OR_FLOOR_LOCK'){breach=true;break;}
  if(p.state!=='RESEARCH_ENTRY_CANDIDATE')continue;
  const floor=Math.max(peak*.92,dayOpen-200,p.maximumFloor??0,p.dailyFloor??0);
  const risk=Math.min(balance*riskPct/100,p.riskHeadroom,balance-floor-50);
  if(risk<5)continue;
  const adverse=balance-risk*t.maeR;maxDD=Math.max(maxDD,(peak-adverse)/peak*100);
  if(adverse<=floor){balance=adverse;breach=true;break;}
  const net=risk*t.netR;balance+=net;peak=Math.max(peak,balance);maxDD=Math.max(maxDD,(peak-balance)/peak*100);
  until=t.end;closed++;days.add(d);profitByDay.set(d,(profitByDay.get(d)??0)+net);
  if(balance<=floor){breach=true;break;}
  if(balance<=dayOpen-200)locked=true;
  if(review(t.end).state==='PHASE_REVIEW'){passAt=t.end;break;}
 }
 return {passAt,breach,closed,days:days.size,netReturnPct:(balance/initial-1)*100,maxDD};
}
const result:any[]=[];
for(const roster of rosters)for(const costScale of [1,2])for(const program of programs)for(const policy of policies){
 const ledger=rows.filter(r=>r.costScale===costScale&&(roster==='GOLD_AND_EURUSD'||r.id===gold)).flatMap(r=>r.ledger).sort((a,b)=>a.start-b.start||a.symbol.localeCompare(b.symbol)||a.id.localeCompare(b.id));
 for(const windowDays of [30,90]){
  const attempts=[];
  for(let start=START;start+windowDays*DAY<=END;start+=7*DAY){
   const deadline=start+windowDays*DAY,p1=phase(program,'PHASE_1',ledger,start,deadline,policy.p1);
   // Fresh phase account; exclude same-date transition; actual firm issue latency unknown.
   const next=p1.passAt===null?null:(Math.floor(p1.passAt/DAY)+1)*DAY;
   const p2=next===null||next>=deadline?null:phase(program,'PHASE_2',ledger,next,deadline,policy.p2);
   const days=p2?.passAt==null?null:(p2.passAt-start)/DAY;
   attempts.push({start:new Date(start).toISOString(),windowDays,p1,p2,fullPass:days!==null,days,breach:p1.breach||p2?.breach===true});
  }
  const passed=attempts.filter(x=>x.fullPass),phase1=attempts.filter(x=>x.p1.passAt!==null),times=passed.map(x=>x.days!).sort((a,b)=>a-b);
  const summary={roster,costScale,program,policy:policy.name,windowDays,attempts:attempts.length,phase1Passes:phase1.length,fullPasses:passed.length,fullPassPct:attempts.length?100*passed.length/attempts.length:null,breaches:attempts.filter(x=>x.breach).length,medianCompletionDays:times.length?times[Math.floor(times.length/2)]:null,maxSampledDrawdownPct:Math.max(0,...attempts.flatMap(x=>[x.p1.maxDD,x.p2?.maxDD??0]))};
  result.push({...summary,details:attempts});console.log(JSON.stringify(summary));
 }
}
writeFileSync(out,JSON.stringify({result,sourceRun:48928815256,limitations:['Overlapping weekly starts, not independent statistical samples','Only observed reference trade ledger, no connected broker fills or true prop history','Stage 2 uses a new starting balance and one-day transition assumption','No simulated same-day reset-crossing positions; no payout, exact firm permissions, commission schedule or news verification','Provider floors plus stricter internal peak and daily guards; historical scenario only','Bounded sprint is a fixed test, not authorization to risk more']},null,2));
