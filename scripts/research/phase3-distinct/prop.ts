/** Fixed books under the existing corrected provider review. Conditional research only. */
import {readFileSync,writeFileSync} from 'node:fs';
import {gunzipSync,gzipSync} from 'node:zlib';
import {phase3PropReview,type Phase3Evidence,type Phase3Program} from '../../../supabase/functions/_shared/phase3-prop-programs.ts';
import {FTMO_RESET,FUNDEDNEXT_RESET_SCENARIOS,resetDayKey,nextResetAt,knownHorizonAdmission,simulateSequentialPhase,type ResetScenario,type SequentialTrade} from '../phase3/sequential-shortlist-model.ts';
const [dir]=process.argv.slice(2);if(!dir)throw Error('PROP_STUDY_DIRECTORY_REQUIRED');
const data=JSON.parse(gunzipSync(readFileSync(dir+'/priced-candidates.json.gz')).toString());
const manifest=JSON.parse(readFileSync(dir+'/frozen-portfolios.json','utf8'));
const CONTROL='forex.custom-replacement-gold-rsi-h1-v1',DAY=86400000,START=Date.parse('2025-02-03T00:00:00Z'),END=Date.parse('2025-09-01T00:00:00Z');
const programs:Phase3Program[]=['FTMO_TWO_STEP','FUNDEDNEXT_STELLAR_TWO_STEP'];
const resets=(p:Phase3Program)=>p.startsWith('FTMO')?[FTMO_RESET]:FUNDEDNEXT_RESET_SCENARIOS;
function input(book:any,cost:string){
 const rows:any[]=book.strategies.flatMap((id:string)=>data[cost+':0'].trades[id]??[]).filter((t:any)=>t.start>=START&&t.deadline<=END).sort((a:any,b:any)=>a.start-b.start||(a.configuration===CONTROL?-1:b.configuration===CONTROL?1:a.configuration.localeCompare(b.configuration)));
 // A one-slot book resolves simultaneous choices causally using its declared priority.
 const unique=rows.filter((t,i)=>i===0||rows[i-1].start!==t.start);
 const sourceGaps=unique.filter(t=>t.status!=='CLOSED');
 const maxHoldMsById=Object.fromEntries(unique.map(t=>[t.candidate_id,t.deadline-t.start]));
 const ledger:SequentialTrade[]=unique.filter(t=>t.status==='CLOSED').map(t=>({id:t.candidate_id,symbol:t.symbol,start:t.start,end:t.end,netR:t.netR,maeR:t.maeR_bar_bound,costR:(t.commission_per_lot+t.total_slippage_per_lot)/t.risk_per_lot}));
 return {unique,sourceGaps,maxHoldMsById,ledger};
}
function evidence(program:Phase3Program,stage:Phase3Evidence['stage'],s:any,at:number,start:number,extra:any={}):Phase3Evidence{
 const initial=10000;
 return {program,stage,initial,balance:s.balance,equity:s.balance,dayOpenBalance:s.dayOpenBalance,highestBookedBalance:s.peakBalance,
  cycleStartBalance:initial,netCycleProfit:s.balance-initial,grossPositiveCycleProfit:s.grossPositiveCycleProfit,bestDayProfit:s.bestDayProfit,
  quickStrikeProfit:0,profitableDaysAtOnePct:s.profitableDaysAtOnePct,tradingDays:s.tradingDays,elapsedDays:Math.floor((at-start)/DAY),
  openRisk:0,openPositions:0,pendingOrders:0,observedAt:at,now:at,contractVerified:true,historyComplete:true,
  providerAccountId:'explicit-research-scenario',accountId:'explicit-research-scenario',automationPermitted:true,automationPlatform:'MT5',accountSizeUsd:initial,eaEntitlementVerified:true,
  providerBreach:s.modeledBookedFirmBreach,rewardOption:'TIMED',repeatCycle:false,eodConfirmed:true,newsClear:true,providerRewardEligible:false,harvestRequested:false,...extra};
}
const sequential:any[]=[];
for(const book of manifest.books)for(const cost of ['ordinary','adverse'])for(const program of programs)for(const reset of resets(program))for(const riskPct of [.25,.5]){
 const source=input(book,cost);
 for(const windowDays of [30,90]){
  const attempts=[];
  for(let start=START;start+windowDays*DAY<=END;start+=7*DAY){
   const deadline=start+windowDays*DAY;
   const phase=(stage:'PHASE_1'|'PHASE_2',at:number)=>simulateSequentialPhase(source.ledger,{initial:10000,start:at,deadline,riskPct,reset,maxHoldMsById:source.maxHoldMsById,review:(s,t)=>phase3PropReview(evidence(program,stage,s,t,at))});
   const p1=phase('PHASE_1',start),next=p1.passAt===null?null:nextResetAt(p1.passAt,reset);
   const p2=next===null||next>=deadline?null:phase('PHASE_2',next);
   const completed=p2?.passAt??null;
   const unresolved=source.sourceGaps.filter(t=>t.start>=start&&t.start<(completed??deadline));
   attempts.push({start:new Date(start).toISOString(),deadline:new Date(deadline).toISOString(),p1,p2,
    provisionalBookedCompletion:completed!==null,fullModeledCompletion:completed!==null&&unresolved.length===0,
    unresolvedSourceCandidates:unresolved.length,completionDays:completed===null?null:(completed-start)/DAY,
    firmBreach:p1.modeledBookedFirmBreach||p2?.modeledBookedFirmBreach===true,internalStop:p1.internalPeakStop||p2?.internalPeakStop===true,
    stressFloor:p1.stressFirmFloorCross||p2?.stressFirmFloorCross===true});
  }
  const done=attempts.filter(a=>a.fullModeledCompletion),times=done.map(a=>a.completionDays!).sort((a,b)=>a-b);
  sequential.push({book:book.id,cost,program,resetScenario:reset.id,resetDescription:reset.description,riskPct,windowDays,
   attempts:attempts.length,phase1Passes:attempts.filter(a=>a.p1.passAt!==null).length,fullCompletions:done.length,
   completionPct:100*done.length/attempts.length,under30Days:done.filter(a=>a.completionDays!<=30).length,
   medianCompletionDays:times.length?times[Math.floor(times.length/2)]:null,
   firmBreaches:attempts.filter(a=>a.firmBreach).length,internalStops:attempts.filter(a=>a.internalStop).length,
   unresolvedSourceAttempts:attempts.filter(a=>a.unresolvedSourceCandidates>0).length,stressFloorAttempts:attempts.filter(a=>a.stressFloor).length,details:attempts});
 }
 console.log(JSON.stringify({propBook:book.id,cost,program,reset:reset.id,riskPct,finished:true}));
}

function cycles(book:any,cost:string,program:Phase3Program,reset:ResetScenario,riskPct:number){
 const source=input(book,cost),initial=10000,instant=program.endsWith('INSTANT'),stage=instant?'INSTANT':'FUNDED';
 let balance=initial,peak=initial,dayOpen=initial,day='',cycleStart=initial,cycleAt=START,until=START;
 let cycleFloor:number|undefined,cycleHigh=initial,repeat=false,internalPeak=initial,maxDD=0,gross=0,closed=0;
 let halt:string|null=null,objectiveReached=false,objectiveAt:number|null=null,modeledBookedFirmBreach=false;
 let hypotheticalCash=0;const outcomes:any[]=[],daily=new Map<string,number>(),days=new Set<string>(),blocked:Record<string,number>={};
 const block=(reason:string)=>{blocked[reason]=(blocked[reason]??0)+1;};
 function review(at:number){return phase3PropReview(evidence(program,stage,{balance,dayOpenBalance:dayOpen,peakBalance:peak,grossPositiveCycleProfit:gross,bestDayProfit:Math.max(0,...daily.values()),profitableDaysAtOnePct:[...daily.values()].filter(x=>x>=initial*.01).length,tradingDays:days.size,modeledBookedFirmBreach},at,cycleAt,
  {cycleStartBalance:cycleStart,netCycleProfit:balance-cycleStart,repeatCycle:repeat,instantCycleStartFloor:cycleFloor,instantCycleHighestBookedBalance:cycleHigh}));}
 function transition(at:number){
  const p=review(at);
  if(p.state==='BREACH_OR_FLOOR_LOCK'){halt='BOOKED_FIRM_FLOOR';modeledBookedFirmBreach=true;return p;}
  if(p.objectiveReached&&!objectiveReached){objectiveReached=true;objectiveAt=at;}
  if(objectiveReached&&p.providerRewardConditionsMet){
   const profit=balance-cycleStart,floor=p.maximumFloor??initial*.9;
   const debit=Math.min(profit,Math.max(0,balance-floor-initial*.01));
   if(debit<=0){halt='WITHDRAWAL_CUSHION_REVIEW';return p;}
   outcomes.push({cycle:outcomes.length+1,cycleStart:new Date(cycleAt).toISOString(),objectiveAt:new Date(objectiveAt!).toISOString(),conditionsAt:new Date(at).toISOString(),profit,debit,hypotheticalTraderCash:debit*.8,floorBeforeDebit:floor,balanceBeforeDebit:balance,balanceAfterDebit:balance-debit,providerConfirmed:false});
   hypotheticalCash+=debit*.8;balance-=debit;cycleStart=balance;cycleAt=at;cycleFloor=floor;cycleHigh=balance;repeat=true;
   gross=0;daily.clear();days.clear();objectiveReached=false;objectiveAt=null;internalPeak=balance;dayOpen=balance;
   return review(at);
  }
  return p;
 }
 for(const t of source.unique){
  if(halt||t.start<until)continue;
  const horizon=t.deadline-t.start;
  if(!knownHorizonAdmission(t.start,START,END,horizon,reset)){block('reset_or_end_horizon');continue;}
  const d=resetDayKey(t.start,reset);if(d!==day){day=d;dayOpen=balance;}
  const p=transition(t.start);if(halt)break;
  if(p.state!=='RESEARCH_ENTRY_CANDIDATE'){block(p.state);continue;}
  const firmFloor=Math.max(p.maximumFloor??-Infinity,p.dailyFloor??-Infinity);
  const internalFloor=Math.max(internalPeak*.92,dayOpen-initial*.02);
  const risk=Math.min(balance*riskPct/100,p.riskHeadroom,balance-Math.max(firmFloor,internalFloor)-initial*.005);
  if(risk<initial*.0005){block('insufficient_bounded_risk');continue;}
  if(t.status!=='CLOSED'){halt='UNRESOLVED_QUOTE_PATH';break;}
  const pnl=risk*t.netR;balance+=pnl;peak=Math.max(peak,balance);cycleHigh=Math.max(cycleHigh,balance);internalPeak=Math.max(internalPeak,balance);maxDD=Math.max(maxDD,100*(internalPeak-balance)/internalPeak);
  closed++;gross+=Math.max(0,pnl);days.add(d);daily.set(d,(daily.get(d)??0)+pnl);until=t.end;
  if(balance<=firmFloor){modeledBookedFirmBreach=true;halt='BOOKED_FIRM_FLOOR';break;}
  if(balance<=internalPeak*.92){halt='INTERNAL_PEAK_STOP';break;}
  transition(t.end);
 }
 const last=halt?review(Math.max(START,until)):transition(END-1);
 return {book:book.id,cost,program,resetScenario:reset.id,resetDescription:reset.description,riskPct,
  stage,closedTrades:closed,endingBalance:balance,retainedReturnPct:100*(balance/initial-1),maximumBookedDrawdownPct:maxDD,
  completedHypotheticalCycles:outcomes.length,objectiveReachedCurrentCycle:objectiveReached,objectiveAt,
  finalState:last.state,finalReviewReasons:last.reviewReasons,halt,modeledBookedFirmBreach,
  hypotheticalTraderCash:hypotheticalCash,actualProviderPayouts:0,actualProviderConfirmation:false,
  blocked,outcomes};
}
const payout:any[]=[];
for(const book of manifest.books)for(const cost of ['ordinary','adverse'])for(const program of [...programs,'FTMO_INSTANT','FUNDEDNEXT_STELLAR_INSTANT'] as Phase3Program[])for(const reset of resets(program))for(const risk of program.endsWith('INSTANT')?[.15,.25]:[.25,.5])payout.push(cycles(book,cost,program,reset,risk));
const limitations=['Previously used source blocks and overlapping weekly starts; no independent holdout','Single-slot R account, not native lot/margin or continuous tick-equity certification','Source gaps remain visible; provisional passes with relevant gaps are not full modeled completions','FTMO Prague DST, separate fixed GMT+2/GMT+3 FundedNext sensitivities; not a certified seasonal broker calendar','Known maximum horizons decide reset/deadline admission; whole-trade MAE is diagnostic only','Phase 2 resets account balance/history at next modeled reset; actual issue delay unknown','Provider/news/EA conditions are explicit hypothetical assumptions. No actual payout or authorization','Continuous cycle debits retain 1% initial capital above floor, carry booked floors and assume provider confirmation only for a separately labeled sensitivity'];
writeFileSync(dir+'/prop-portfolios.json.gz',gzipSync(JSON.stringify({schema:'phase3-distinct-prop/v1',booksHash:manifest.booksHash,sequential,payout,limitations}),{level:9}));
console.log(JSON.stringify({sequentialRows:sequential.length,payoutRows:payout.length,maximum30DayCompletions:Math.max(...sequential.filter(r=>r.windowDays===30).map(r=>r.fullCompletions)),maximum90DayCompletions:Math.max(...sequential.filter(r=>r.windowDays===90).map(r=>r.fullCompletions)),maximumHypotheticalPayouts:Math.max(...payout.map(r=>r.completedHypotheticalCycles))}));
