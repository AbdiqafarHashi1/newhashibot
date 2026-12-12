/** Pure, single-slot ledger model. Whole-trade MAE is diagnostic only: it
 * cannot provide a chronological equity path or a protective-close fill. */
export type SequentialTrade={id:string;symbol:string;start:number;end:number;netR:number;maeR:number;costR:number};
export type ResetScenario={id:string;description:string;timeZone?:string;fixedOffsetMinutes?:number};
export const FTMO_RESET:ResetScenario={id:'FTMO_PRAGUE',description:'Europe/Prague calendar, including DST',timeZone:'Europe/Prague'};
export const FUNDEDNEXT_RESET_SCENARIOS:readonly ResetScenario[]=[
 {id:'FUNDEDNEXT_FIXED_GMT_PLUS_2',description:'Fixed GMT+2 sensitivity; not a verified seasonal broker calendar',fixedOffsetMinutes:120},
 {id:'FUNDEDNEXT_FIXED_GMT_PLUS_3',description:'Fixed GMT+3 sensitivity; not a verified seasonal broker calendar',fixedOffsetMinutes:180},
];
const HOUR=3600000;
export function resetDayKey(at:number,reset:ResetScenario){
 if(!Number.isFinite(at)||(reset.timeZone===undefined)===(reset.fixedOffsetMinutes===undefined))throw Error('RESET_SCENARIO_REQUIRED');
 if(reset.fixedOffsetMinutes!==undefined){if(!Number.isFinite(reset.fixedOffsetMinutes))throw Error('INVALID_RESET_OFFSET');return new Date(at+reset.fixedOffsetMinutes*60000).toISOString().slice(0,10);}
 const parts=new Intl.DateTimeFormat('en-CA',{timeZone:reset.timeZone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(at);
 const fields=Object.fromEntries(parts.map(p=>[p.type,p.value]));return `${fields.year}-${fields.month}-${fields.day}`;
}
/** Only information known before entry is accepted by this function. */
export function knownHorizonAdmission(at:number,start:number,deadline:number,maxHoldMs:number,reset:ResetScenario){
 if(![at,start,deadline,maxHoldMs].every(Number.isFinite)||maxHoldMs<=0||deadline<=start)throw Error('INVALID_ADMISSION_WINDOW');
 if(at<start||at+maxHoldMs>deadline)return false;
 return resetDayKey(at,reset)===resetDayKey(at+maxHoldMs-1,reset);
}
export function nextResetAt(at:number,reset:ResetScenario){
 const day=resetDayKey(at,reset);let lo=at,hi=at+27*HOUR;
 while(hi-lo>1){const mid=Math.floor((lo+hi)/2);if(resetDayKey(mid,reset)===day)lo=mid;else hi=mid;}
 return hi;
}
export type PhaseSnapshot={balance:number;peakBalance:number;dayOpenBalance:number;tradingDays:number;bestDayProfit:number;profitableDaysAtOnePct:number;grossPositiveCycleProfit:number;modeledBookedFirmBreach:boolean};
export type PhaseReview={state:string;riskHeadroom:number;maximumFloor:number|null;dailyFloor:number|null};
export type PhaseModelOptions={initial:number;start:number;deadline:number;riskPct:number;reset:ResetScenario;maxHoldMsById:Readonly<Record<string,number>>;review:(snapshot:PhaseSnapshot,at:number)=>PhaseReview};
export function simulateSequentialPhase(ledger:readonly SequentialTrade[],o:PhaseModelOptions){
 if(![o.initial,o.start,o.deadline,o.riskPct].every(Number.isFinite)||o.initial<=0||o.deadline<=o.start||o.riskPct<=0)throw Error('INVALID_PHASE_OPTIONS');
 const {initial}=o;
 let balance=initial,peak=initial,day='',dayOpen=initial,until=o.start,closed=0,locked=false,passAt:number|null=null;
 let modeledBookedFirmBreach=false,internalPeakStop=false,stressInternalFloorCross=false,stressFirmFloorCross=false;
 let maxClosedBalanceDrawdownPct=0,maxStressDrawdownPct=0,grossPositiveCycleProfit=0;
 let blockedReset=0,blockedHorizon=0,blockedOverlap=0,blockedRisk=0,blockedProvider=0;
 const days=new Set<string>(),dailyLocks=new Set<string>(),profitByDay=new Map<string,number>();
 const review=(at:number)=>o.review({balance,peakBalance:peak,dayOpenBalance:dayOpen,tradingDays:days.size,bestDayProfit:Math.max(0,...profitByDay.values()),profitableDaysAtOnePct:[...profitByDay.values()].filter(v=>v>=initial*.01).length,grossPositiveCycleProfit,modeledBookedFirmBreach},at);
 for(const t of [...ledger].sort((a,b)=>a.start-b.start||a.symbol.localeCompare(b.symbol)||a.id.localeCompare(b.id))){
  const horizon=o.maxHoldMsById[t.id];
  if(!Number.isFinite(horizon)||horizon<=0||![t.start,t.end,t.netR,t.maeR,t.costR].every(Number.isFinite)||t.maeR<0||t.end<=t.start||t.end>t.start+horizon)throw Error('INVALID_SEQUENTIAL_TRADE');
  if(t.start<o.start)continue;
  if(t.start<until){blockedOverlap++;continue;}
  // Do not admit a trade based on whether its eventual exit beat a reset or deadline.
  if(t.start+horizon>o.deadline){blockedHorizon++;continue;}
  if(!knownHorizonAdmission(t.start,o.start,o.deadline,horizon,o.reset)){blockedReset++;continue;}
  const d=resetDayKey(t.start,o.reset);
  if(d!==day){day=d;dayOpen=balance;locked=false;}
  if(locked)continue;
  const p=review(t.start);
  if(p.state==='PHASE_REVIEW'){passAt=t.start;break;}
  if(p.state==='BREACH_OR_FLOOR_LOCK'){modeledBookedFirmBreach=true;break;}
  if(p.state!=='RESEARCH_ENTRY_CANDIDATE'){blockedProvider++;continue;}
  const firmFloor=Math.max(p.maximumFloor??-Infinity,p.dailyFloor??-Infinity);
  const internalPeakFloor=peak*.92,internalDailyFloor=dayOpen-initial*.02;
  const floor=Math.max(internalPeakFloor,internalDailyFloor,firmFloor);
  const risk=Math.min(balance*o.riskPct/100,p.riskHeadroom,balance-floor-initial*.005);
  if(!Number.isFinite(risk)||risk<initial*.0005){blockedRisk++;continue;}
  // Full-trade MAE cannot set balance, invent an exit, or determine future admission.
  const adverse=balance-risk*t.maeR;
  maxStressDrawdownPct=Math.max(maxStressDrawdownPct,100*(peak-adverse)/peak);
  stressInternalFloorCross ||= adverse<=Math.max(internalPeakFloor,internalDailyFloor);
  stressFirmFloorCross ||= adverse<=firmFloor;
  const pnl=risk*t.netR;balance+=pnl;grossPositiveCycleProfit+=Math.max(0,pnl);
  peak=Math.max(peak,balance);maxClosedBalanceDrawdownPct=Math.max(maxClosedBalanceDrawdownPct,100*(peak-balance)/peak);
  until=t.end;closed++;days.add(d);profitByDay.set(d,(profitByDay.get(d)??0)+pnl);
  // These are ledger-close observations, not tick-level provider breach certificates.
  if(balance<=firmFloor){modeledBookedFirmBreach=true;break;}
  if(balance<=internalPeakFloor){internalPeakStop=true;break;}
  if(balance<=internalDailyFloor){locked=true;dailyLocks.add(d);}
  if(review(t.end).state==='PHASE_REVIEW'){passAt=t.end;break;}
 }
 return {passAt,closed,days:days.size,netReturnPct:100*(balance/initial-1),maxClosedBalanceDrawdownPct,maxStressDrawdownPct,stressInternalFloorCross,stressFirmFloorCross,modeledBookedFirmBreach,internalPeakStop,internalDailyLockDays:dailyLocks.size,grossPositiveCycleProfit,blockedReset,blockedHorizon,blockedOverlap,blockedRisk,blockedProvider,providerBreachVerified:false as const};
}
