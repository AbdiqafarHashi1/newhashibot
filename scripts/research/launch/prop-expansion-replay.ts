import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { expansionOffers, PROP_EXPANSION_IDS } from './prop-expansion-candidates.ts';
import { closedAggregate } from '../../../supabase/functions/_shared/regime-opportunities.ts';
import { replayPropCohort } from '../../../supabase/functions/_shared/historical-prop-campaign.ts';
import { PROP_STRATEGY_BUNDLES } from '../../../supabase/functions/_shared/prop-strategy-bundles.ts';
import { PROP_CURATED_STRATEGIES } from '../../../supabase/functions/_shared/strategy-placement-policy.ts';
import { authorizeHistoricalResearch } from '../../../supabase/functions/_shared/historical-research-authorization.ts';
import { watchedStrategyCatalog } from '../../../supabase/functions/_shared/watched-strategy-catalog.ts';
import { discoverWatchedStrategies } from '../../../supabase/functions/_shared/watched-strategy-discovery.ts';
import { createStrategyPlan } from '../../../supabase/functions/_shared/strategy-plan.ts';
import { calculateActiveIndicators } from '../../../supabase/functions/_shared/active-validation-runtime.ts';
import type {StrategyCandle,StrategyDefinition} from '../../../supabase/functions/_shared/professional-strategies.ts';
import type {ConditionalSetup} from '../../../supabase/functions/_shared/conditional-signal-service.ts';
import { watchWidth } from '../../../supabase/functions/_shared/conditional-contract.ts';
import type {HistoricalExecutionSpec} from '../../../supabase/functions/_shared/historical-account-ledger.ts';

const base=process.argv[2], gold=process.argv[3], out=process.argv[4];
const strictM1=process.argv.includes('--strict-m1');
const fundedSizing=process.argv.includes('--funded-sizing');
const fundedExit=process.argv.includes('--funded-exit');
if((fundedSizing||fundedExit)&&strictM1)throw Error('USE_OBSERVED_M5_FOR_FUNDED_COMPARISON');
if(fundedSizing&&fundedExit)throw Error('CHOOSE_ONE_FUNDED_COMPARISON');
if(!base||!gold||!out) throw Error('SOURCE_DIRECTORIES_AND_RECEIPT_REQUIRED');
const start=Date.parse('2026-09-08'),end=Date.parse('2026-11-01'),dated=new Date(end).toISOString();
const symbols=['GBPUSD','USDJPY','XAUUSD','XAGUSD','US30'];
const hash=(body:Buffer)=>createHash('sha256').update(body).digest('hex');
const source=[];
const bySymbol=new Map<string,StrategyCandle[]>();
function nativeFive(rows:readonly StrategyCandle[]):StrategyCandle[]{
 if(strictM1) return closedAggregate(rows,5,dated);
 const out:StrategyCandle[]=[];
 let active:StrategyCandle|undefined;
 for(const row of rows){
  const at=Date.parse(row.open_time), open=Math.floor(at/300000)*300000;
  if(at===open){
   active={...row,timeframe:'5m'};
   out.push(active);
  }else if(active&&Date.parse(active.open_time)===open){
   active.high=Math.max(active.high,row.high);
   active.low=Math.min(active.low,row.low);
   active.close=row.close;
   active.volume+=row.volume;
   active.ask_high=Math.max(active.ask_high!,row.ask_high!);
   active.ask_low=Math.min(active.ask_low!,row.ask_low!);
   active.ask_close=row.ask_close;
  }
 }
 return out;
}
const byTime=new Map<number,StrategyCandle[]>();
for(const symbol of symbols){
 const path=symbol==='XAUUSD'?gold:base;
 const rows:StrategyCandle[]=[];
 for(const month of ['2026-09','2026-10']){
  const stem=path+'/'+symbol+'-1m-'+month;
  const body=readFileSync(stem+'.json'), manifest=JSON.parse(readFileSync(stem+'.manifest.json','utf8'));
  if(manifest.rowsSha256!==hash(body)||manifest.symbol!==symbol||manifest.month!==month||manifest.source!=='EXNESS_BROKER_BID_ASK') throw Error('UNVERIFIED_SOURCE:'+stem);
  const series=JSON.parse(body.toString()) as StrategyCandle[];
  if(series.length!==manifest.rows||series.some((b,i)=>b.symbol!==symbol||b.timeframe!=='1m'||b.source!==manifest.source||
    (i>0&&Date.parse(b.open_time)<=Date.parse(series[i-1].open_time)))) throw Error('INVALID_SOURCE_ROWS:'+stem);
  source.push(manifest);
  rows.push(...series);
 }
 const native=nativeFive(rows);
 bySymbol.set(symbol,native);
 for(const b of native){
  const at=Date.parse(b.open_time),quotes=byTime.get(at)??[];
  quotes.push(b);
  byTime.set(at,quotes);
 }
}
const baselineIds=new Set<string>(PROP_STRATEGY_BUNDLES.ALL_TESTED.ids);
const definitions=await authorizeHistoricalResearch(watchedStrategyCatalog().filter(d=>baselineIds.has(d.id)),'prop-expansion-sep-oct');
const legacy:{at:number;setup:ConditionalSetup}[]=[];
const legacyDecisions:Record<string,number>={};
for(const symbol of symbols.slice(0,3)){
 const rows=bySymbol.get(symbol)!;
 const frames={ '15m':closedAggregate(rows,15,dated), '1h':closedAggregate(rows,60,dated),'4h':closedAggregate(rows,240,dated)};
 for(const tf of ['15m','1h'] as const){
  const series=frames[tf],context=frames[tf==='15m'?'1h':'4h'];
  const selected=definitions.filter(d=>d.config.allowed_symbols.includes(symbol)&&d.config.allowed_timeframes.includes(tf));
  if(!selected.length)continue;
  let j=0;
  for(let i=99;i<series.length;i++){
   const at=Date.parse(series[i].open_time)+watchWidth(tf);
   if(at<start||at>=end)continue;
   const h=tf==='15m'?3600000:14400000;
   while(j<context.length&&Date.parse(context[j].open_time)+h<=at)j++;
   const r=discoverWatchedStrategies({definitions:selected,symbol,tf,rows:series.slice(Math.max(0,i-239),i+1),now:at,
    higher:context.slice(Math.max(0,j-100),j)});
   for(const x of r.observations)legacyDecisions[x.reason]=(legacyDecisions[x.reason]??0)+1;
   for(const s of r.setups)if(s.status==='ACTIVE'&&s.entryDecision?.authorizationScope==='RESEARCH')legacy.push({at,setup:s});
  }
 }
}
const gold15=closedAggregate(bySymbol.get('XAUUSD')!,15,dated);
const silver15=closedAggregate(bySymbol.get('XAGUSD')!,15,dated);
const dow15=closedAggregate(bySymbol.get('US30')!,15,dated);
const candidateHistory=new Map([['XAUUSD',gold15],['XAGUSD',silver15],['US30',dow15]]);
const fresh=expansionOffers(gold15,silver15,dow15)
 .filter(({bar})=>{const at=Date.parse(bar.open_time)+900000;return at>=start&&at<end;})
 .map(offer=>{
  const {id,bar,side,stop,target,hold}=offer, at=Date.parse(bar.open_time)+900000, now=new Date(at).toISOString();
  const direction=side===1?'buy':'sell', score=80, rr=(target-bar.close)/(bar.close-stop);
  const d:StrategyDefinition={id,legacyName:id,version:'1.0.0',market:'forex',lifecycle:'RESEARCH',publicationMode:'SHADOW',certification:'RESEARCH',
    config:{strategy_name:id,enabled:false,min_score:75,min_rr:1.2,max_bars_in_trade:hold,allowed_symbols:[bar.symbol],allowed_timeframes:['15m'],params:{}},
    evaluate:()=>{throw Error('RESEARCH_SETUP_ONLY');}};
  const legacyResult={status:'candidate' as const,direction:direction as 'buy'|'sell',entry_low:bar.close,entry_high:bar.close,
    stop_loss:stop,tp1:target,tp2:target,risk_reward:rr,confidence_score:score,grade:'A',reason:id,rejection_reason:'',score_breakdown:{}};
  const full=candidateHistory.get(bar.symbol)!;
  const index=full.indexOf(bar);
  const candles=full.slice(Math.max(0,index-99),index+1);
  const plan=createStrategyPlan(d,{symbol:bar.symbol,market:'forex',timeframe:'15m',evaluated_at:now,candles,indicators:calculateActiveIndicators(candles)},legacyResult);
  const setupId=[id,bar.symbol,now,direction].join(':');
  const setup:ConditionalSetup={id:setupId,strategy:id,variant:id,symbol:bar.symbol,market:'forex',timeframe:'15m',track:'INTRADAY',side:direction,
   policy:'prop-expansion-research',sourceClose:now,source:bar.source,trigger:bar.close,fill:bar.close,fillAt:now,stop,tp1:target,tp2:target,
   expiresAt:new Date(at+90000).toISOString(),holdBars:hold,score,reason:id,status:'ACTIVE',version:1,lastBar:bar.open_time,
   origin:{configuration:d.config,version:d.version,plan,thesis:{family:'TREND',boundary:stop,minimumVolumeRatio:0,maximumRangeAtr:3,sessions:[],higherRequired:false,maximumCostR:.4}},
   management:{partialFraction:0,breakEvenAfterTp1:false,maximumChaseR:.25},
   entryDecision:{schema:'entry-decision/v1',kind:'IMMEDIATE_CONFIRMED',opportunityId:setupId,strategyVersion:d.version,
    evaluatedAt:now,dataClose:now,reasons:[],netRewardRisk:rr,authorizationScope:'RESEARCH',confirmation:'COMPLETE',executionEligible:false}};
  return {at,setup};
 });
const specs:HistoricalExecutionSpec[]=symbols.map(symbol=>{
 const shape:Record<string,[number,number,number]>={GBPUSD:[100000,.00001,3.5],USDJPY:[100000,.001,3.5],XAUUSD:[100,.01,3.5],XAGUSD:[5000,.001,3.5],US30:[1,.1,.15]};
 const [contractSize,tickSize,commissionPerQuantityPerSide]=shape[symbol];
 return {symbol,contractSize,tickSize,commissionPerQuantityPerSide,quantityStep:symbol==='US30'?1:.01,minimumQuantity:symbol==='US30'?1:.01,minimumNotional:0,
  leverage:30,feeBpsPerSide:0,spreadBps:0,slippageBps:.5,minimumStopDistance:tickSize*2,allowShort:true,
  provenance:{kind:'DOCUMENTED_ASSUMPTION',source:'Exness reference bid/ask with declared research scenario only',limitations:['Firm-specific contract and observed fills require independent verification']}};
});
function rankings(signals:readonly {at:number;setup:ConditionalSetup}[]){
 const riskScore=(x:{at:number;setup:ConditionalSetup})=>{
  const {at,setup:s}=x,quote=byTime.get(at)?.find(b=>b.symbol===s.symbol),sign=s.side==='buy'?1:-1;
  if(!quote||quote.ask_open===undefined)return -Infinity;
  const entry=sign===1?quote.ask_open:quote.open, risk=sign*(entry-s.stop);
  const spec=specs.find(p=>p.symbol===s.symbol)!;
  const conversion=s.symbol==='USDJPY'?1/entry:1;
  const cost=2*spec.commissionPerQuantityPerSide!/(spec.contractSize*conversion)+2*entry*spec.slippageBps/10000;
  return risk>0?(sign*(s.tp2-entry)-cost)/(risk+cost):-Infinity;
 };
 return [...signals].sort((a,b)=>a.at-b.at||riskScore(b)-riskScore(a)||a.setup.id.localeCompare(b.setup.id));
}

const configs:Record<string, readonly string[]>={current:PROP_CURATED_STRATEGIES,historical:PROP_STRATEGY_BUNDLES.ALL_TESTED.ids,
 ...Object.fromEntries(Object.entries(PROP_EXPANSION_IDS).map(([name,id])=>[name,[id]])),
 expansion:Object.values(PROP_EXPANSION_IDS),currentPlus:[...PROP_CURATED_STRATEGIES,...Object.values(PROP_EXPANSION_IDS)],
 historicalPlus:[...PROP_STRATEGY_BUNDLES.ALL_TESTED.ids,...Object.values(PROP_EXPANSION_IDS)],
 goldMomentum15:['gold.native-momentum-15-48-2-5'],
 goldMomentum60:['gold.native-momentum-60-24-2-5'],
 goldBand:['gold.native-band-reentry-15-48-3-5']};
const signals=rankings([...legacy,...fresh]), rows=[];
if(fundedSizing||fundedExit){
 const targetId='gold.native-momentum-60-24-2-5';
 const variants=[];
 const matrix=fundedSizing?[{risk:.25,targetR:null},{risk:.5,targetR:null},{risk:1,targetR:null}]
   :[{risk:.5,targetR:null},{risk:.5,targetR:1},{risk:.5,targetR:2}];
 for(const [startAt,stopAt] of [['2026-09-08','2026-10-01'],['2026-10-01','2026-10-31']]){
  for(const {risk,targetR} of matrix){
   const variantSignals=signals.filter(s=>s.setup.strategy===targetId).map(s=>{
    if(targetR===null)return s;
    const plan=s.setup, direction=plan.side==='buy'?1:-1;
    const target=plan.trigger+direction*targetR*Math.abs(plan.trigger-plan.stop);
    if(!(target>0))throw Error('INVALID_HISTORICAL_EXIT_TARGET');
    return {at:s.at,setup:{...plan,tp1:target,tp2:target,
     management:{partialFraction:0,breakEvenAfterTp1:false,maximumChaseR:plan.management?.maximumChaseR??.25}}};
   });
   const r=replayPropCohort({bundleId:fundedSizing?'gold-h1-funded-sizing':'gold-h1-funded-exit',strategyIds:[targetId],
     initialPhase:'FUNDED',capital:25000,maximumPositions:2,riskPct:risk,fundedRiskPct:risk,
     costScale:1.5,phaseDelayHours:24,start:Date.parse(startAt),end:Date.parse(stopAt),
     signals:variantSignals,bars:byTime,specs,fundedProfitTargetPct:5});
   const metrics=r.currentAccount;
   variants.push({start:startAt,endExclusive:stopAt,risk,...(fundedExit?{targetR}:{}),historicalOnly:true,
     entries:metrics.authorizedEntries,closed:metrics.closedTrades,open:metrics.openPositions,
     netMarkedPct:metrics.netReturnPct,balancePct:(metrics.endingBalance/25000-1)*100,
     closedTradeNetPct:metrics.realizedNet/25000*100,
     drawdownPct:metrics.maximumDrawdownPct,profitFactor:metrics.profitFactor,
     profitTargetHit:r.fundedObjective?.reachedAt!=null,failed:r.state.status==='FAILED',
     costs:metrics.costs,
     rejections:metrics.rejectionReasons});
  }
 }
 writeFileSync(out,JSON.stringify({schema:fundedSizing?'prop-funded-sizing-v1':'prop-funded-exit-v1',strategy:targetId,
  source,costMultiplier:1.5,historicalOnly:true,variants},null,2)+'\n');
 process.exit(0);
}

for(const [name,ids] of Object.entries(configs)){
 for(const cost of [1,1.5]){
  for(const date of ['2026-09-08','2026-09-22','2026-10-01']){
   const claim=(initialPhase:'CHALLENGE'|'FUNDED')=>{
    const begin=Date.parse(date), until=initialPhase==='FUNDED'?
      (date==='2026-09-08'?Date.parse('2026-10-01'):begin+30*86400000):end;
    const r=replayPropCohort({bundleId:name,strategyIds:ids,initialPhase,capital:25000,maximumPositions:2,
      riskPct:.5,fundedRiskPct:.25,costScale:cost,phaseDelayHours:24,start:begin,end:until,signals,bars:byTime,specs,
      ...(initialPhase==='FUNDED'?{fundedProfitTargetPct:5 as const}:{})});
    const funded=r.state.fundedAt;
    return {name,date,initialPhase,cost,phase:r.currentPhase,status:r.state.status,
      fundedDays: initialPhase==='CHALLENGE'&&funded!==null?(funded-begin)/86400000:null,
      phase1Completed:initialPhase==='CHALLENGE'&&r.phaseResults.some(x=>x.phase==='CHALLENGE'),
      phaseResults:r.phaseResults.map(x=>({phase:x.phase,days:(x.end-begin)/86400000,entries:x.metrics.authorizedEntries})),
      closingMetrics:r.currentAccount,hit5Pct:r.fundedObjective?.reachedAt!==null&&r.fundedObjective?.reachedAt!==undefined};
   };
   rows.push(claim('CHALLENGE'));
   if(date==='2026-10-01'||(date==='2026-09-08'&&['goldMomentum15','goldMomentum60','goldBand'].includes(name)))rows.push(claim('FUNDED'));
  }
  console.log(name,cost,'complete');
 }
}
const counts:Record<string,number>={};
for(const {setup} of signals)counts[setup.strategy]=(counts[setup.strategy]??0)+1;
writeFileSync(out,JSON.stringify({schema:'prop-expansion/v1',priceAggregation:strictM1?'STRICT_M1_DIAGNOSTIC':'OBSERVED_M5_FIRST_MINUTE_REQUIRED',source,counts,legacyDecisions,specs,configs,rows},null,2)+'\n');
