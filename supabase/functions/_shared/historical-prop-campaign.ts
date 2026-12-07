import {HistoricalAccountLedger,type HistoricalExecutionSpec,type HistoricalQuote} from './historical-account-ledger.ts';
import {HistoricalPropObserver} from './historical-prop-observer.ts';
import {historicalAccountScenario} from './historical-account-scenario.ts';
import {historicalAccountMetrics} from './historical-account-metrics.ts';
import {ftmoSwingProfile,ftmoSwingAccountRules,FTMO_SWING_PROGRAM} from './prop-program.ts';
import type {ConditionalSetup} from './conditional-signal-service.ts';
import type {StrategyCandle} from './professional-strategies.ts';
export interface PropCampaignInput {
 historicalStudy?:{staticBasis:boolean;openRiskPct:1.5|2|3;dailyCapPct:4|4.5;totalCapPct:8|9;adaptive?:boolean;phaseBanking?:boolean};includeLedgerTrace?:boolean;
 evaluationMinimumDays?:4|5;leverageCeiling?:5|10|30;challengeTargetPct?:8|10;fundedProfitTargetPct?:1|2|5;firstRewardWaitDays?:14|21;inspectPayout?:boolean;bundleId?:string;strategyIds?:readonly string[];maximumPositions?:1|2|3;initialPhase?:'CHALLENGE'|'FUNDED';capital:number;riskPct:number;fundedRiskPct:number;start:number;end:number;costScale:number;phaseDelayHours:number;
 signals:readonly {at:number;setup:ConditionalSetup}[];bars:ReadonlyMap<number,readonly StrategyCandle[]>;specs:readonly HistoricalExecutionSpec[];
}
/** Replays the frozen canonical arbitration stream through independent real account Brains.
 * No resampling of profitable trades, fabricated daily P&L, or external trading effects. */
export function replayPropCohort(i:PropCampaignInput){
 if(i.strategyIds&&(!i.strategyIds.length||new Set(i.strategyIds).size!==i.strategyIds.length))throw Error('EXACT_PROP_STRATEGY_SELECTION_REQUIRED');
 if(i.maximumPositions!==undefined&&![1,2,3].includes(i.maximumPositions))throw Error('PROP_POSITION_VARIANT_REQUIRED');
 if(i.initialPhase!==undefined&&!['CHALLENGE','FUNDED'].includes(i.initialPhase))throw Error('PROP_INITIAL_PHASE_REQUIRED');
 if(![i.capital,i.riskPct,i.fundedRiskPct,i.start,i.end,i.costScale,i.phaseDelayHours].every(Number.isFinite)||i.capital<=0||i.riskPct<=0||i.riskPct>(i.historicalStudy?2:1)||i.fundedRiskPct<=0||i.fundedRiskPct>(i.historicalStudy?2:1)||i.costScale<1||i.costScale>3||i.phaseDelayHours<0||i.phaseDelayHours>168||i.end<=i.start)throw Error('BOUNDED_PROP_COHORT_REQUIRED');
 if(i.historicalStudy&&(![1.5,2,3].includes(i.historicalStudy.openRiskPct)||![4,4.5].includes(i.historicalStudy.dailyCapPct)||![8,9].includes(i.historicalStudy.totalCapPct)||typeof i.historicalStudy.staticBasis!=='boolean'))throw Error('BOUNDED_PROP_STUDY_REQUIRED');
 if(i.leverageCeiling!==undefined&&!(i.historicalStudy?[5,10,30]:[5,10]).includes(i.leverageCeiling))throw Error('PROP_LEVERAGE_VARIANT_REQUIRED');
 if(i.challengeTargetPct!==undefined&&![8,10].includes(i.challengeTargetPct)||i.fundedProfitTargetPct!==undefined&&![1,2,5].includes(i.fundedProfitTargetPct))throw Error('PROP_OBJECTIVE_REQUIRED');
 if(i.firstRewardWaitDays!==undefined&&![14,21].includes(i.firstRewardWaitDays))throw Error('PROP_FIRST_REWARD_WAIT_REQUIRED');
 if(i.evaluationMinimumDays!==undefined&&![4,5].includes(i.evaluationMinimumDays))throw Error('MINIMUM_TRADING_DAY_PROFILE_REQUIRED');
 const profile=ftmoSwingProfile();if(i.evaluationMinimumDays===5){profile.phases[0].minimumTradingDays=5;profile.phases[1].minimumTradingDays=5;profile.profileVersion+='-five-entry-day-research';}if(i.challengeTargetPct===8){profile.firmId='GENERIC_8_5_RESEARCH';profile.profileVersion+='-8pct-research';profile.phases[0].profitTargetPct=8;}if(i.initialPhase==='FUNDED')profile.phases=[profile.phases[2]];const rules=ftmoSwingAccountRules(i.capital),specs=i.specs.map(s=>({...s,commissionPerQuantityPerSide:s.commissionPerQuantityPerSide===undefined?undefined:s.commissionPerQuantityPerSide*i.costScale,feeBpsPerSide:s.feeBpsPerSide*i.costScale,slippageBps:s.slippageBps*i.costScale}));
 const makeLedger=()=>new HistoricalAccountLedger({purpose:'HISTORICAL_RESEARCH',initialCapital:i.capital,timezone:'Europe/Prague',dailyLossPct:5,overallLossPct:10,drawdown:'STATIC',dailyBasis:'INITIAL_BALANCE',stopOutMarginRatio:50,propContextModel:i.historicalStudy?.staticBasis?'HISTORICAL_STATIC_INITIAL_BALANCE':'CONSERVATIVE_OBSERVED_HIGH_WATER'},specs);
 let ledger=makeLedger(),cursor=0,entries=0,phaseStart=i.start,lastQuotes:HistoricalQuote[]=[],lastObserved=i.start,phaseBanked=false,lastEntryDay='';
 const dayFormatter=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Prague',year:'numeric',month:'2-digit',day:'2-digit'}),bankingAudit={bankEvents:0,reducedEntries:0,skippedSameDay:0};
 const observer=new HistoricalPropObserver(profile,i.capital,i.start,{calendarComplete:false,holdingRestrictionsVerified:true});
 const signals=new Map<number,ConditionalSetup[]>();for(const s of i.signals){if(i.strategyIds&&!i.strategyIds.includes(s.setup.strategy))continue;if(s.at<i.start||s.at>=i.end)continue;const a=signals.get(s.at)??[];a.push(s.setup);signals.set(s.at,a);}
 const phases:any[]=[],fundedDaily:Record<string,{balance:number;equity:number;entries:number}>={},phaseResetDelayMs=i.phaseDelayHours*3600000;
 const terminal=()=>['FAILED','EXPIRED','INSUFFICIENT_RULE_EVIDENCE'].includes(observer.progress().status);
 const payout={firstFundedEntryAt:null as number|null,firstRequestCandidate:null as null|{at:number;grossProfit:number;daysAfterFirstTrade:number},checkpoints:[] as {days:number;at:number;grossRealizedProfit:number;flat:boolean}[]};
 const feed=()=>{for(const point of ledger.observationsAfter(cursor)){observer.observe({...point,openPositions:point.openPositions!,newEntries:point.entries!-entries},false);entries=point.entries!;if(i.inspectPayout&&observer.progress().status==='FUNDED'){if(point.entries!>0&&payout.firstFundedEntryAt===null)payout.firstFundedEntryAt=point.at;if(payout.firstFundedEntryAt!==null){const days=(point.at-payout.firstFundedEntryAt)/86400000,profit=point.balance-i.capital;if(days>=(i.firstRewardWaitDays??14)&&point.openPositions===0&&profit>=20&&payout.firstRequestCandidate===null)payout.firstRequestCandidate={at:point.at,grossProfit:profit,daysAfterFirstTrade:days};for(const d of [30,60,90,120,150,180])if(days>=d&&!payout.checkpoints.some(c=>c.days===d))payout.checkpoints.push({days:d,at:point.at,grossRealizedProfit:profit,flat:point.openPositions===0});}}}cursor=ledger.observationCount();};
 const template=(s:ConditionalSetup,q:HistoricalQuote,spec:HistoricalExecutionSpec)=>{
  const progress=observer.progress(),funded=progress.status==='FUNDED',phase=profile.phases[progress.phase];
  const requested=(funded?i.fundedRiskPct:i.riskPct)*(i.historicalStudy?.adaptive&&ledger.summary().equity<i.capital*.98?.5:1);
  const reserve=phase.profitTargetPct===null?0:Math.max(0,(ledger.summary().balance/i.capital-1)*100-phase.profitTargetPct);
  const completionRisk=phaseBanked&&!funded?Math.min(requested,.1,Math.max(.01,reserve/Math.max(2,phase.minimumTradingDays-progress.tradingDays+1))):requested;
  const base=historicalAccountScenario({purpose:'HISTORICAL_RESEARCH',provider:'MT5_PROP',phase:funded?'FUNDED':'CHALLENGE',capital:i.capital,riskPct:completionRisk,accountId:`prop:${i.bundleId??'ALL'}:${i.initialPhase??'CHALLENGE'}:${i.capital}:${i.start}:${i.riskPct}:${i.fundedRiskPct}:${i.costScale}:${i.maximumPositions??2}:${observer.progress().phase}`})(s,q,spec);
  return {...base,configuration:{...base.configuration,...(i.historicalStudy?{historicalPropStudy:'SIZING_AND_STATIC_20261113' as const,historicalStaticBasis:i.historicalStudy.staticBasis,maxOpenRiskPct:i.historicalStudy.openRiskPct,maxDailyDrawdownPct:i.historicalStudy.dailyCapPct,maxTotalDrawdownPct:i.historicalStudy.totalCapPct}:{}),maxLeverage:i.leverageCeiling??5,maxConcurrentPositions:i.maximumPositions??2,allowedStrategies:i.strategyIds?[...i.strategyIds]:base.configuration.allowedStrategies},context:{...base.context,prop_rules:{...base.context.prop_rules!,program_id:FTMO_SWING_PROGRAM,daily_loss_cap_pct:rules.daily_loss_cap_pct,total_trailing_drawdown_cap_pct:rules.total_loss_cap_pct,min_trading_days:funded?0:i.evaluationMinimumDays??4,current_trading_days:observer.progress().tradingDays,news_trading_allowed:true,weekend_holding_allowed:true}}};
 };
 const resetIfPassed=(at:number)=>{
  const state=observer.progress();if(state.status!=='AWAITING_PHASE_RESET')return false;
  phases.push({phase:profile.phases[state.phase].id,start:phaseStart,end:at,...(i.includeLedgerTrace?{trace:ledger.snapshot()}:{}),metrics:historicalAccountMetrics(ledger.snapshot(),i.capital,phaseStart,at+1)});
  phaseStart=at+Math.max(1,phaseResetDelayMs);observer.resetForNextPhase(phaseStart,state.resetToken!,{balance:i.capital,equity:i.capital,openPositions:0});ledger=makeLedger();cursor=0;entries=0;phaseBanked=false;lastEntryDay='';return true;
 };
 let fundedTargetAt:number|null=null;
 const closeFundedTarget=(at:number,quotes:HistoricalQuote[])=>{if(!i.fundedProfitTargetPct||observer.progress().status!=='FUNDED')return false;let liquidation=ledger.summary().balance;for(const p of ledger.openPositionSnapshot()){const q=quotes.find(q=>q.symbol===p.symbol),spec=specs.find(s=>s.symbol===p.symbol)!;if(!q)return false;const raw=(p.side===1?q.bid:q.ask)*(1-p.side*spec.slippageBps/10000),price=(p.side===1?Math.floor(raw/spec.tickSize+1e-8):Math.ceil(raw/spec.tickSize-1e-8))*spec.tickSize;liquidation+=(price-p.entry)*p.side*p.quantity*spec.contractSize*p.conversion-(spec.commissionPerQuantityPerSide!==undefined?p.quantity*spec.commissionPerQuantityPerSide:p.quantity*price*spec.contractSize*p.conversion*spec.feeBpsPerSide/10000);}if(liquidation<i.capital*(1+i.fundedProfitTargetPct/100))return false;if(ledger.summary().openPositions>0){ledger.closeResearchPhase(quotes,at);feed()}if(ledger.summary().balance+1e-7<i.capital*(1+i.fundedProfitTargetPct/100))return false;fundedTargetAt=at;return true;};
 const closeTarget=(at:number,quotes:HistoricalQuote[])=>{
  const state=observer.progress(),phase=profile.phases[state.phase],s=ledger.summary();
  if(!phaseBanked&&i.historicalStudy?.phaseBanking===true&&phase.profitTargetPct!==null&&state.tradingDays<phase.minimumTradingDays&&s.balance>=i.capital*(1+(phase.profitTargetPct+.25)/100)){phaseBanked=true;bankingAudit.bankEvents++;}
  const banking=!phaseBanked&&i.historicalStudy?.phaseBanking===true&&phase.profitTargetPct!==null&&state.tradingDays<phase.minimumTradingDays&&s.equity>=i.capital*(1+(phase.profitTargetPct+.25)/100);
  if(phase.profitTargetPct!==null&&(banking||state.tradingDays>=phase.minimumTradingDays&&s.equity>=i.capital*(1+phase.profitTargetPct/100))&&s.openPositions>0&&ledger.openPositionSnapshot().every(p=>quotes.some(q=>q.symbol===p.symbol))){ledger.closeResearchPhase(quotes,at);feed();if(banking&&ledger.summary().balance>=i.capital*(1+(phase.profitTargetPct+.1)/100)) {phaseBanked=true;bankingAudit.bankEvents++;}}
 };
 for(let at=i.start;at<=i.end;at+=300000){
  if(at<phaseStart)continue;if(terminal())break;
  const opening=at<i.end?(i.bars.get(at)??[]):[],closed=i.bars.get(at-300000)??[];
  const conversion=(b:StrategyCandle,price:number)=>['USDJPY','USDCAD'].includes(b.symbol)?1/price:1;
  const active=ledger.summary().openPositions>0,hasSignals=signals.has(at);
  if(!opening.length){
   // An observed bar can close immediately before a provider outage or market break.
   // Preserve its lifecycle without inventing an opening quote for the next bar.
   if(active&&closed.length){
    ledger.observeClosedBars(closed,at,Object.fromEntries(closed.map(b=>[b.symbol,conversion(b,b.close)])));
    lastObserved=at;lastQuotes=[];
    feed();if(terminal())break;if(resetIfPassed(at))continue;
    if(observer.progress().status==='FUNDED'){
     const summary=ledger.summary();
     fundedDaily[new Date(at-1).toISOString().slice(0,10)]={balance:summary.balance,equity:summary.equity,entries:summary.entries};
    }
   }
   continue;
  }
  const quotes=opening.map(b=>({symbol:b.symbol,at,bid:b.open,ask:b.ask_open!,conversion:conversion(b,b.open)}));
  if(quotes.some(q=>!Number.isFinite(q.ask)||q.ask<q.bid))throw Error('OBSERVED_NATIVE_QUOTES_REQUIRED');
  lastQuotes=quotes;lastObserved=at;
  // Flat unchanged accounts need no duplicate 5-minute equity observations.
  if(!active&&!hasSignals)continue;
  if(active&&closed.length)ledger.observeClosedBars(closed,at,Object.fromEntries(closed.map(b=>[b.symbol,conversion(b,b.close)])));
  ledger.observeQuotes(quotes,at);
  if(at%86400000===79200000)ledger.financing(at,`carry:${at}`,Object.fromEntries(ledger.openPositionSnapshot().map(p=>[p.symbol,.0001*i.costScale*p.side])));
  feed();if(terminal())break;if(closeFundedTarget(at,quotes))break;
  closeTarget(at,quotes);if(terminal())break;if(resetIfPassed(at))continue;
  for(const s of signals.get(at)??[]){
   const quote=quotes.find(q=>q.symbol===s.symbol),spec=specs.find(p=>p.symbol===s.symbol);if(!quote||!spec)continue;
   const day=dayFormatter.format(at);if(phaseBanked&&lastEntryDay===day){bankingAudit.skippedSameDay++;continue;}
   const beforeEntries=ledger.summary().entries;ledger.enter(s,quote,template(s,quote,spec));if(ledger.summary().entries>beforeEntries){lastEntryDay=day;if(phaseBanked)bankingAudit.reducedEntries++;}feed();if(terminal())break;
  }
  if(terminal())break;if(closeFundedTarget(at,quotes))break;closeTarget(at,quotes);if(terminal())break;if(resetIfPassed(at))continue;
  if(observer.progress().status==='FUNDED'){const summary=ledger.summary();fundedDaily[new Date(at).toISOString().slice(0,10)]={balance:summary.balance,equity:summary.equity,entries:summary.entries};}
 }
 // Censor at the last observed evidence and never reuse an older quote after a bar-close-only event.
 if(!terminal()&&lastObserved>=phaseStart&&lastQuotes.length){ledger.observeQuotes(lastQuotes,lastObserved);feed();}
 const state=observer.snapshot(),metrics=historicalAccountMetrics(ledger.snapshot(),i.capital,phaseStart,Math.max(phaseStart+1,lastObserved+1));
 return {...(i.includeLedgerTrace?{trace:ledger.snapshot()}:{}),...(i.historicalStudy?.phaseBanking?{bankingAudit}:{}),historicalStudy:i.historicalStudy??null,bundleId:i.bundleId??'ALL_TESTED',maximumPositions:i.maximumPositions??2,initialPhase:i.initialPhase??'CHALLENGE',capital:i.capital,riskPct:i.riskPct,fundedRiskPct:i.fundedRiskPct,costScale:i.costScale,start:i.start,end:i.end,phaseDelayHours:i.phaseDelayHours,state,...(i.fundedProfitTargetPct?{fundedObjective:{targetPct:i.fundedProfitTargetPct,reachedAt:fundedTargetAt,positionsFlat:ledger.summary().openPositions===0}}:{}),...(i.inspectPayout?{payoutAnalysis:payout}:{}),survival:observer.survival(),phaseResults:phases,currentPhase:profile.phases[state.phase].id,currentAccount:metrics,fundedDaily,limitations:['Frozen canonical scanner/arbitration stream; account admission is recomputed per cohort','Overlapping start dates are correlated scenarios, not independent success probabilities','Exness reference bid/ask with scenario contracts/commission/slippage/carry, not FTMO fills','Conservative simultaneous OHLC adverse equity bound; no observed tick path','No real payout, account activation or firm approval; no profit-shuffle resampling']};
}
