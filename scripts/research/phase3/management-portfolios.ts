/** Portfolio-level, one-slot account scenarios from complete reference-screen receipts.
 * Account permissions are explicit synthetic assumptions, never provider proof.
 * Legacy monthly diagnostics: retain the documented reset/MAE limitations;
 * use the corrected sequential study for challenge comparisons.
 */
import {readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {PHASE3_PROP_PROGRAMS,phase3PropReview,type Phase3Program,type Phase3Stage,type Phase3Evidence} from '../../../supabase/functions/_shared/phase3-prop-programs.ts';
type Trade={id:string;symbol:string;start:number;end:number;netR:number;maeR:number;costR:number};
type Row={id:string;modes:string[];prior:boolean;month:string;costScale:number;exitStyle:string;ledger:Trade[];trades:number};
type Profile={name:string;mode:string;risk:number;daily:number;total:number;target?:number;program?:Phase3Program;stage?:Phase3Stage};
const profiles:Profile[]=[
 {name:'PERSONAL_STANDARD',mode:'PERSONAL',risk:.5,daily:2,total:10},
 {name:'PERSONAL_AGGRESSIVE',mode:'PERSONAL',risk:1,daily:4,total:20},
 {name:'PERSONAL_GROWTH_1_5',mode:'PERSONAL',risk:1.5,daily:4,total:20},
 {name:'PERSONAL_GROWTH_2',mode:'PERSONAL',risk:2,daily:4,total:20},
 ...(['FTMO_TWO_STEP','FUNDEDNEXT_STELLAR_TWO_STEP'] as const).flatMap(program=>[
  {name:program+'_PHASE_1',mode:'PROP_EVALUATION',program,stage:'PHASE_1' as const,risk:.75,daily:2,total:8},
  {name:program+'_PHASE_2',mode:'PROP_EVALUATION',program,stage:'PHASE_2' as const,risk:.5,daily:2,total:8},
  {name:program+'_FUNDED',mode:'PROP_FUNDED',program,stage:'FUNDED' as const,risk:.5,daily:2,total:8,target:5},
 ]),
 ...(['FTMO_INSTANT','FUNDEDNEXT_STELLAR_INSTANT'] as const).map(program=>({name:program,mode:'PROP_INSTANT',program,stage:'INSTANT' as const,risk:.35,daily:1,total:5,target:3}))
];
function findFiles(dir:string):string[]{return readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?findFiles(join(dir,e.name)):e.name.endsWith('.json')?[join(dir,e.name)]:[])}
const [dir,out]=process.argv.slice(2);if(!dir||!out)throw Error('PORTFOLIO_USAGE');
const files=findFiles(dir),data=files.map(f=>JSON.parse(readFileSync(f,'utf8'))).filter(r=>Array.isArray(r.results));
if(data.length!==2||new Set(data.map(r=>r.symbol)).size!==2||!['EURUSD','XAUUSD'].every(s=>data.some(r=>r.symbol===s)))throw Error('INCOMPLETE_SHORTLIST_RECEIPTS');
const rows:Row[]=data.flatMap(r=>r.results);
for(const r of rows)if(r.ledger.length!==r.trades||r.ledger.some(t=>t.id!==r.id||!Number.isFinite(t.netR)||!Number.isFinite(t.maeR)||t.maeR<0||t.end<=t.start))throw Error('INVALID_TRADE_LEDGER');
function account(profile:Profile,ledger:Trade[],month:string){
 const initial=10000;let balance=initial,peak=initial,maxDD=0,until=0,day='',dayOpen=initial,firstTrade=0,stageStart=Date.parse(month+'-01T00:00:00Z'),blockedOverlap=0,blockedDaily=0,blockedCrossReset=0,blockedProvider=0,blockedRisk=0,executed=0,wins=0,grossWin=0,grossLoss=0,targetAt:number|null=null,breach=false,stopped=false;
 const traded=new Set<string>(),dayProfit=new Map<string,number>(),dayLocks=new Set<string>();
 const clock=new Intl.DateTimeFormat('en-CA',{timeZone:profile.program?.startsWith('FTMO')?'Europe/Prague':'UTC',year:'numeric',month:'2-digit',day:'2-digit'});
 const d=(at:number)=>clock.format(at);
 const review=(at:number)=>profile.program&&profile.stage?phase3PropReview({program:profile.program,stage:profile.stage,initial,balance,equity:balance,dayOpenBalance:dayOpen,highestBookedBalance:peak,cycleStartBalance:initial,netCycleProfit:balance-initial,grossPositiveCycleProfit:grossWin,bestDayProfit:Math.max(0,...dayProfit.values()),quickStrikeProfit:0,profitableDaysAtOnePct:[...dayProfit.values()].filter(p=>p>=initial*.01).length,tradingDays:traded.size,elapsedDays:Math.floor((at-(firstTrade||stageStart))/86400000),openRisk:0,openPositions:0,pendingOrders:0,observedAt:at,now:at,contractVerified:true,historyComplete:true,providerAccountId:'historical-scenario',accountId:'historical-scenario',automationPermitted:true,automationPlatform:'MT5',accountSizeUsd:initial,eaEntitlementVerified:true,providerBreach:breach,rewardOption:'TIMED',repeatCycle:false,eodConfirmed:false,newsClear:true,providerRewardEligible:false} satisfies Phase3Evidence):null;
 // Simultaneous proposals use frozen ordering, not outcome or later price movement.
 for(const t of [...ledger].sort((a,b)=>a.start-b.start||a.symbol.localeCompare(b.symbol)||a.id.localeCompare(b.id))){
  if(stopped||breach)break;
  if(t.start<until){blockedOverlap++;continue;}
  const key=d(t.start);if(d(t.start+6*3600000-1)!==key){blockedCrossReset++;continue;}
  if(key!==day){day=key;dayOpen=balance;}
  if(dayLocks.has(key)){blockedDaily++;continue;}
  const p=review(t.start);
  if(p&&p.state!=='RESEARCH_ENTRY_CANDIDATE'){blockedProvider++;if(p.state==='PHASE_REVIEW'){targetAt=t.start;stopped=true;}else if(p.state==='BREACH_OR_FLOOR_LOCK'){breach=true;}continue;}
  const floor=Math.max(peak*(1-profile.total/100),p?.maximumFloor??0,p?.dailyFloor??0,dayOpen-initial*profile.daily/100);
  const available=balance-floor-initial*.005;
  const risk=Math.min(balance*profile.risk/100,available,p?.riskHeadroom??Infinity);
  if(risk<initial*.0005){blockedRisk++;continue;}
  if(!firstTrade)firstTrade=t.start;traded.add(key);until=t.end;
  const adverse=balance-risk*t.maeR;
  maxDD=Math.max(maxDD,100*(peak-adverse)/peak);
  if(adverse<=floor){breach=true;balance=adverse;break;}
  const pnl=risk*t.netR;balance+=pnl;peak=Math.max(peak,balance);maxDD=Math.max(maxDD,100*(peak-balance)/peak);
  executed++;if(pnl>0){wins++;grossWin+=pnl;}else grossLoss-=pnl;
  dayProfit.set(key,(dayProfit.get(key)??0)+pnl);
  if(balance<=floor){breach=true;break;}
  if(balance<=dayOpen-initial*profile.daily/100)dayLocks.add(key);
  const after=review(t.end);
  if(after?.state==='PHASE_REVIEW'||profile.target!==undefined&&(balance-initial)/initial*100>=profile.target){targetAt=t.end;stopped=true;}
 }
 return {name:profile.name,month,trades:executed,netReturnPct:100*(balance/initial-1),maxDrawdownPct:maxDD,winRatePct:executed?100*wins/executed:null,profitFactor:grossLoss?grossWin/grossLoss:null,blockedOverlap,blockedDaily,blockedCrossReset,blockedProvider,blockedRisk,modeledFloorBreach:breach,objectiveReached:targetAt!==null,daysToObjective:targetAt===null?null:(targetAt-stageStart)/86400000,tradingDays:traded.size,providerPayoutVerified:false};
}
const results:any[]=[];
for(const month of ['2026-06','2026-07','2026-08','2026-09','2026-10','2026-11'])for(const costScale of [1,2])for(const exitStyle of ['BASE','BE','PARTIAL_BE','PARTIAL_TRAIL'])for(const profile of profiles){
 const eligible=rows.filter(r=>r.month===month&&r.costScale===costScale&&r.exitStyle===exitStyle&&r.modes.includes(profile.mode));
 // Compare original and new portfolios independently; never select a winner on the same period.
 for(const roster of ['GOLD_RSI_ONLY','GOLD_PLUS_EURUSD'] as const){
  const picked=eligible.filter(r=>roster==='GOLD_PLUS_EURUSD'||r.id==='forex.custom-replacement-gold-rsi-h1-v1');
  if(!picked.length)continue;
  const result={...account(profile,picked.flatMap(r=>r.ledger),month),roster,costScale,exitStyle,strategies:[...new Set(picked.map(r=>r.id))]};results.push(result);console.log(JSON.stringify(result));
 }
}
writeFileSync(out,JSON.stringify({results,limitations:['One open position across assets; pre-entry six-hour reset-crossing restriction; no broker margin, latency, swaps or live eligibility','All balances are independent monthly scenarios; phase 1 and phase 2 do not constitute an actual sequential challenge pass','FTMO reset Europe/Prague; FundedNext reset modeled UTC only, actual broker timezone unverified','5m bar exit timing cannot verify Quick Strike or news restrictions; clear-news and zero-Quick-Strike assumptions are simulation only','Modeled floor breaches include stricter internal peak/daily guards; not firm breach certificates','Payouts never asserted; account history and contract flags are synthetic scenario inputs','Existing/new combined comparison is research only, not production selection']},null,2));

