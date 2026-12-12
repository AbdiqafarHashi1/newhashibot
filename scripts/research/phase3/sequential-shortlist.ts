/** Phase 3 sequential challenge sensitivity study, reusing immutable reference receipts.
 * No trading authority or independent holdout claim. Risk profiles remain fixed.
 */
import {readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {phase3PropReview,type Phase3Evidence} from '../../../supabase/functions/_shared/phase3-prop-programs.ts';
import {REPLACEMENT_RULES} from '../../../supabase/functions/_shared/phase3-replacement-entries.ts';
import {FTMO_RESET,FUNDEDNEXT_RESET_SCENARIOS,nextResetAt,simulateSequentialPhase,type ResetScenario,type SequentialTrade as Trade} from './sequential-shortlist-model.ts';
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
// Import the actual frozen entry definitions instead of assuming an exit horizon
// from the historical outcome. A strategy revision requires a new receipt scope.
if(REPLACEMENT_RULES.length!==3||REPLACEMENT_RULES.some(r=>r.tf!=='1h'||r.hold!==6)||rows.some(r=>!REPLACEMENT_RULES.some(rule=>rule.id===r.id)))throw Error('SHORTLIST_HORIZON_SCOPE_CHANGED');
const maxHoldMsById=Object.fromEntries(REPLACEMENT_RULES.map(r=>[r.id,r.hold*3600000]));
function phase(program:Program,stage:'PHASE_1'|'PHASE_2',ledger:Trade[],start:number,deadline:number,riskPct:number,reset:ResetScenario){
 const initial=10000;
 return simulateSequentialPhase(ledger,{initial,start,deadline,riskPct,reset,maxHoldMsById,review:(s,at)=>phase3PropReview({
  program,stage,initial,balance:s.balance,equity:s.balance,dayOpenBalance:s.dayOpenBalance,highestBookedBalance:s.peakBalance,
  cycleStartBalance:initial,netCycleProfit:s.balance-initial,grossPositiveCycleProfit:s.grossPositiveCycleProfit,bestDayProfit:s.bestDayProfit,
  quickStrikeProfit:0,profitableDaysAtOnePct:s.profitableDaysAtOnePct,tradingDays:s.tradingDays,elapsedDays:Math.floor((at-start)/DAY),
  openRisk:0,openPositions:0,pendingOrders:0,observedAt:at,now:at,contractVerified:true,historyComplete:true,
  providerAccountId:'historical-scenario',accountId:'historical-scenario',automationPermitted:true,automationPlatform:'MT5',accountSizeUsd:initial,eaEntitlementVerified:true,
  providerBreach:s.modeledBookedFirmBreach,rewardOption:'TIMED',repeatCycle:false,eodConfirmed:false,newsClear:true,providerRewardEligible:false,harvestRequested:false,
 } satisfies Phase3Evidence)});
}
const result:any[]=[];
for(const roster of rosters)for(const costScale of [1,2])for(const program of programs)for(const reset of program==='FTMO_TWO_STEP'?[FTMO_RESET]:FUNDEDNEXT_RESET_SCENARIOS)for(const policy of policies){
 const ledger=rows.filter(r=>r.costScale===costScale&&(roster==='GOLD_AND_EURUSD'||r.id===gold)).flatMap(r=>r.ledger).sort((a,b)=>a.start-b.start||a.symbol.localeCompare(b.symbol)||a.id.localeCompare(b.id));
 for(const windowDays of [30,90]){
  const attempts=[];
  for(let start=START;start+windowDays*DAY<=END;start+=7*DAY){
   const deadline=start+windowDays*DAY,p1=phase(program,'PHASE_1',ledger,start,deadline,policy.p1,reset);
   // New balance and history at the next modeled reset; actual account-issue delay is unknown.
   const next=p1.passAt===null?null:nextResetAt(p1.passAt,reset);
   const p2=next===null||next>=deadline?null:phase(program,'PHASE_2',ledger,next,deadline,policy.p2,reset);
   const days=p2?.passAt==null?null:(p2.passAt-start)/DAY;
   attempts.push({start:new Date(start).toISOString(),windowDays,p1,p2,modeledBalanceFullPass:days!==null,days,
    modeledBookedFirmBreach:p1.modeledBookedFirmBreach||p2?.modeledBookedFirmBreach===true,
    internalPeakStop:p1.internalPeakStop||p2?.internalPeakStop===true,
    stressFirmFloorCross:p1.stressFirmFloorCross||p2?.stressFirmFloorCross===true,
    stressInternalFloorCross:p1.stressInternalFloorCross||p2?.stressInternalFloorCross===true});
  }
  const passed=attempts.filter(x=>x.modeledBalanceFullPass),phase1=attempts.filter(x=>x.p1.passAt!==null),times=passed.map(x=>x.days!).sort((a,b)=>a-b);
  const summary={roster,costScale,program,resetScenario:reset.id,resetDescription:reset.description,policy:policy.name,windowDays,attempts:attempts.length,
   modeledBalancePhase1Passes:phase1.length,modeledBalanceFullPasses:passed.length,modeledBalanceFullPassPct:attempts.length?100*passed.length/attempts.length:null,
   modeledPassesWithoutStressFloorCross:passed.filter(x=>!x.stressFirmFloorCross&&!x.stressInternalFloorCross).length,
   modeledBookedFirmBreaches:attempts.filter(x=>x.modeledBookedFirmBreach).length,internalPeakStops:attempts.filter(x=>x.internalPeakStop).length,
   stressFirmFloorCrosses:attempts.filter(x=>x.stressFirmFloorCross).length,stressInternalFloorCrosses:attempts.filter(x=>x.stressInternalFloorCross).length,
   medianModeledCompletionDays:times.length?times[Math.floor(times.length/2)]:null,
   maxClosedBalanceDrawdownPct:Math.max(0,...attempts.flatMap(x=>[x.p1.maxClosedBalanceDrawdownPct,x.p2?.maxClosedBalanceDrawdownPct??0])),
   maxStressDrawdownPct:Math.max(0,...attempts.flatMap(x=>[x.p1.maxStressDrawdownPct,x.p2?.maxStressDrawdownPct??0])),providerBreachVerified:false};
  result.push({...summary,details:attempts});console.log(JSON.stringify(summary));
 }
}
writeFileSync(out,JSON.stringify({schema:'phase3-sequential/v2',result,sourceRun:48928815256,maxHoldMsById,
 assumptions:{automationPlatform:'MT5',accountSizeUsd:10000,eaEntitlementVerified:true,newsClear:true,providerHistoryVerified:false,actualProviderPermissionsVerified:false},
 limitations:['Reused development/transfer receipts and overlapping weekly starts; not independent statistical samples or a new holdout',
 'Admission uses the declared six-hour maximum hold, never the eventual exit day; positions near reset or deadline are conservatively excluded before entry',
 'Source trade ledgers already omit some gaps and month-edge positions; this repair cannot recover missing source trades',
 'FundedNext fixed GMT+2 and GMT+3 are separate sensitivity cases; neither is a verified seasonal broker-server calendar and they must not be pooled',
 'Whole-trade MAE is an entry-referenced stress diagnostic from the prior booked peak, not full floating-equity peak-to-trough drawdown; it never changes entry, cash balance or exits. Tick-level paths and protective-close fills are absent',
 'Modeled balance passes can coexist with stress-floor crossings; absence of a booked-floor breach does not establish intraday provider survival',
 'Internal peak stops, internal daily locks, modeled booked firm-floor breaches and stress diagnostics are separate; no actual provider breach is certified',
 'Stage 2 resets capital and account history at the next scenario reset; actual firm account-issue latency is unknown',
 'Only reference broker trades; no real fills, swaps, actual lot/margin rules, payout, verified news/EA entitlements or authenticated provider history',
 'Cost scale doubles modeled commission/slippage, while retaining observed spreads. Bounded sprint is a comparison, not authorization to risk more']},null,2));

