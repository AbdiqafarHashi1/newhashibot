import {isSignalTradFi} from './demo-tradfi.ts';
import {demoDepthWindow,demoMarginTarget} from './demo-depth.ts';
import {aiDemoSignalMirrorScope,type AiDemoSignalMirrorScope} from './ai-demo-signal-mirror.ts';
import {forexWeekendEntryAllowed} from './forex-weekend-policy.ts';
import {immutableAiManagement,aiManagementForOpportunity,aiTime,canonicalAiValue,validateAiOpportunityPlan,verifyAiOpportunityPlanHash,type AiOpportunityPlan} from './ai-opportunity-contract.ts';
import {validateAiOpportunityState} from './ai-opportunity-lifecycle.ts';
import {parseAiExecutionAccountPolicy,assertAiPolicyAccountScope,type AiExecutionAccountPolicy} from './ai-execution-account-policy.ts';
import {resolveAiAccountAssetEligibility,type AiAccountAssetEligibilityInput} from './ai-account-asset-eligibility.ts';
import {loadAiOpportunitySourceQuote} from './ai-opportunity-feed.ts';
import {deriveAccountObjectiveEvidence,type AccountObjectiveScope} from './account-objective-evidence.ts';
import {planAccountObjective,type AccountObjectiveCandidate,type AccountObjectivePlan} from './account-objective-planner.ts';
import {evaluatePersonalCapitalEnvelope,assessPersonalCapitalCandidate,type PersonalCapitalInput,type PersonalCapitalCandidate,type PersonalCapitalEnvelope} from './personal-capital-envelope.ts';
import type {AiCapitalConstraints,PositionPlan} from './account-execution-brain/types.ts';
import type {EligibilityDecision} from './trading-domain/production-eligibility-router.ts';
import {assessAiExecutionCapacity,resolveAiCapacityPolicy,type AiCapacityReceipt} from './ai-execution-capacity.ts';
import {aiConsumerProfileForAccount,aiConsumerProfilePlanReasons,type AiConsumerProfileId} from './ai-consumer-profiles.ts';
import {parseAiConsumerCatalog} from './ai-consumer-catalog.ts';
import {assessAiAPlusEntry,type AiEntryQualityReceipt} from './ai-entry-quality.ts';
import {testnetStrategyBook,demoReferenceLimit,binanceDemoReserveBps,type BinanceSampleReference} from './binance-demo-sampling.ts';
import {aiExecutionFundingReserveBps} from './ai-bybit-funding.ts';

export async function assertAiExecutionLineage(x:any,now=Date.now()):Promise<{policy:AiExecutionAccountPolicy;plan:AiOpportunityPlan}> {
 const policy=parseAiExecutionAccountPolicy(x?.account?.policy_overrides?.ai_execution);assertAiPolicyAccountScope(policy,x.account);
 const row=x.ai_opportunity,plan=row?.plan;validateAiOpportunityPlan(plan);validateAiOpportunityState(plan,row?.state);
 const mirror=aiDemoSignalMirrorScope(x.account,x.ai_demo_signal_mirror,now);
 if(!forexWeekendEntryAllowed(plan.market,now,plan.symbol))throw Error('AI_FOREX_WEEKEND_CLOSED');
 if(mirror&&x.ai_demo_signal_source_current!==true||plan.origin==='STRATEGY_GPT'&&!mirror)throw Error('AI_STRATEGY_GPT_SIGNAL_ONLY');
 if(!await verifyAiOpportunityPlanHash(plan)||row.id!==plan.id||row.plan_hash!==plan.provenance.planHash||row.policy_version!==plan.policyVersion||x.admission!=='AI_ORIGIN'||x.signal?.source!=='ai_origin'||x.signal.id!==plan.id||x.signal.status!=='active'||row.status!=='ACTIVE'||row.state.status!=='ACTIVE'||row.mode!=='PUBLISH'||x.ai_entry_current!==true||!policy.enabled||
  (policy.market!==plan.market&&!(mirror?.provider==='BINANCE'&&mirror.environment==='TESTNET'&&isSignalTradFi(plan))
   &&!(x.account.account_mode==='PERSONAL'&&String(x.account.provider).toUpperCase()==='BYBIT'&&plan.source.source==='BYBIT_LINEAR_KLINES')))throw Error('CURRENT_AI_ORIGIN_ENTRY_REQUIRED');
 const program=x.ai_program,approved=aiTime(program?.approved_at),validUntil=aiTime(program?.valid_until);
 if(program?.mode!=='PUBLISH'||program?.version!==plan.policyVersion||typeof program?.approved_by!=='string'||!program.approved_by.trim()||!Number.isFinite(approved)||approved>now||!Number.isFinite(validUntil)||validUntil<=now)throw Error('CURRENT_AI_SOURCE_PROGRAM_REQUIRED');
 if(plan.decision&&(x.signal.symbol!==plan.sourceSymbol||x.strategy_plan?.market_context?.symbol!==plan.sourceSymbol))
  throw Error('AI_NATIVE_SIGNAL_SYMBOL_MISMATCH');
 const mapping=x.strategy_plan?.provenance?.ai_origin?.priceMapping,rate=mapping?.rate??1;
 const close=(a:number,b:number)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=Math.max(1,Math.abs(a),Math.abs(b))*1e-12;
 immutableAiManagement({strategy_plan:x.strategy_plan,ai_management:aiManagementForOpportunity(plan)});
 if(mapping&&(!fresh(mapping.observedAt,now)||mapping.tickSize!==x.contract?.tick_size||mapping.executionCurrency!==x.ai_evidence?.quote?.quoteCurrency))throw Error('AI_PRICE_MAPPING_STALE_OR_CHANGED');
 const observed=aiTime(row.state.entryObservedAt),expiry=aiTime(x.signal.expires_at);
 if(plan.decision&&(now>=aiTime(plan.decision.rankExpiresAt)||row.state.holdReason||row.state.tp1Reached))throw Error('AI_COMPARISON_EXPIRED');
 if(!Number.isFinite(now)||observed>now||now>=Math.min(observed+90000,expiry,aiTime(plan.expiresAt))||!Number.isFinite(expiry)||!close(x.signal.entry_low,row.state.entryPrice*rate)||!close(x.signal.entry_high,row.state.entryPrice*rate)||x.signal.stop_loss!==x.strategy_plan.risk_proposal.initial_stop||x.signal.tp1!==x.strategy_plan.risk_proposal.tp1||x.signal.tp2!==x.strategy_plan.risk_proposal.tp2)throw Error('AI_ENTRY_REFERENCE_EXPIRED_OR_CHANGED');
 const sp=x.strategy_plan,source=sp?.evidence?.strategy_specific?.ai_origin;
 if(sp?.provenance?.ai_origin?.opportunityId!==plan.id||sp?.provenance?.ai_origin?.planHash!==plan.provenance.planHash||sp?.provenance?.ai_origin?.sourcePolicyVersion!==plan.policyVersion||canonicalAiValue(source?.plan)!==canonicalAiValue(plan)||canonicalAiValue(source?.management)!==canonicalAiValue(plan.management))throw Error('AI_EXECUTION_SOURCE_PLAN_CHANGED');
 return {policy,plan};
}
const finite=(v:any)=>typeof v==='number'&&Number.isFinite(v);
const positive=(v:any)=>finite(v)&&v>0;
const fresh=(v:any,now:number,max=30000)=>Number.isFinite(aiTime(v))&&aiTime(v)<=now&&now-aiTime(v)<=max;
const gcd=(a:number,b:number):number=>b===0?a:gcd(b,a%b);
/** Exact quantity grid for the whole exit plan; never rounds up a child's risk. */
export function aiExitQuantityMultiplier(plan:AiOpportunityPlan):number {
 if(plan.management.kind==='FULL_TARGET')return 1;
 const denom=1000000,n=plan.management.tp1Fraction*denom;
 if(Math.abs(n-Math.round(n))>1e-8)throw Error('AI_EXIT_FRACTION_NOT_EXECUTABLE');
 return denom/gcd(Math.round(n),denom);
}
export interface AiExecutionAdmission {
 policy:AiExecutionAccountPolicy|null;plan:AiOpportunityPlan|null;scope:AccountObjectiveScope|null;
 reasons:string[];eligibility:EligibilityDecision|null;objective:AccountObjectivePlan|null;
 assetEligibility:ReturnType<typeof resolveAiAccountAssetEligibility>|null;
 capital:AiCapitalConstraints|null;personalCapital:PersonalCapitalEnvelope|null;
 capacity:AiCapacityReceipt|null;
 profileSuitability:{profileId:AiConsumerProfileId|null;revision:number|null;eligible:boolean;reasonCodes:string[]}|null;
 personalInput:PersonalCapitalInput|null;candidate:PersonalCapitalCandidate|null;
 cost:any;minimumQuantity:number;observedEntry:number;
 evaluatedAt:string;
 demoSignalSampling?:AiDemoSignalMirrorScope;
 binanceReference?:BinanceSampleReference;
 entryQuality?:AiEntryQualityReceipt;
 objectiveCandidate?:AccountObjectiveCandidate;objectiveEvidence?:ReturnType<typeof deriveAccountObjectiveEvidence>;
}
/** Bound server evidence -> account objective -> sole Capital Manager constraints. No order is sent here. */
export async function prepareAiExecutionAdmission(db:any,x:any,nowIso=new Date().toISOString(),options:{sourceQuote?:any;alternatives?:AccountObjectiveCandidate[];clock?:()=>number}={}):Promise<AiExecutionAdmission>{
 const out:AiExecutionAdmission={policy:null,plan:null,scope:null,reasons:[],eligibility:null,objective:null,assetEligibility:null,capital:null,personalCapital:null,capacity:null,profileSuitability:null,personalInput:null,candidate:null,cost:null,minimumQuantity:0,observedEntry:0,evaluatedAt:nowIso},clock=options.clock??Date.now;
 let now=aiTime(nowIso);
 try{
  // The database load can also outlive the caller's initial timestamp.
  const loadedAt=clock();if(!Number.isFinite(now)||!Number.isFinite(loadedAt)||loadedAt<now)throw Error('AI_TRUSTED_RECEIPT_CLOCK_REQUIRED');
  now=loadedAt;nowIso=new Date(now).toISOString();out.evaluatedAt=nowIso;
  const {policy,plan}=await assertAiExecutionLineage(x,now);out.policy=policy;out.plan=plan;
  const mirror=aiDemoSignalMirrorScope(x.account,x.ai_demo_signal_mirror,now);if(mirror)out.demoSignalSampling=mirror;
  const c=x.context,spec=x.contract,raw=x.ai_evidence,provider=String(x.account.provider).toUpperCase();
  if(!c||!spec||!raw?.objective)throw Error('AI_ACCOUNT_PROVIDER_EVIDENCE_REQUIRED');
  const scope:AccountObjectiveScope={accountId:x.account.id,customerId:x.account.customer_id,provider:provider as any,providerAccountIdentity:x.account.provider_account_identity??x.account.account_id,environment:String(x.account.environment).toUpperCase() as any,market:policy.market,accountMode:x.account.account_mode,accountCurrency:spec.account_currency??spec.quote_currency,accountPolicyVersion:x.account.policy_version,aiSourceVersion:policy.version};out.scope=scope;
  const capacityPolicy=resolveAiCapacityPolicy(x.policy,{preset:x.account.policy_preset,...x.account.policy_overrides?.policy_configuration});
  const capacityInput={accountId:scope.accountId,customerId:scope.customerId,provider:scope.provider,providerEvidenceId:x.provider_evidence_id,symbol:plan.decision?plan.sourceSymbol:plan.symbol,providerSymbol:x.capabilities?.provider_symbol,management:plan.management,context:c,policy:capacityPolicy,reservations:x.ai_reservations};
  let capacity=assessAiExecutionCapacity(capacityInput);
  if(mirror){
   const maximum=capacity.openPhysicalPositions+capacity.reservedPhysicalPositions+1;
   const riskPct=c.exposure.total_open_risk_pct+capacity.reservedRiskAmount/c.balance*100+Number(policy.personal_capital?.riskPerTradePct??0)+1;
   capacityInput.policy={...capacityPolicy,baseMaximum:maximum,presetMaximum:maximum,configuredMaximum:maximum,maximumPositions:maximum,portfolioRiskPct:riskPct,correlatedRiskPct:riskPct};
   capacity=assessAiExecutionCapacity(capacityInput);
   capacity.reasonCodes=capacity.reasonCodes.filter(r=>r!=='CORRELATION_EVIDENCE_UNAVAILABLE');
  }
  out.capacity=capacity;
  const reserved={risk:capacity.reservedRiskAmount,margin:capacity.reservedMarginAmount,notional:capacity.reservedNotionalAmount,count:capacity.reservedPhysicalPositions},objectiveInput=structuredClone(raw.objective);
  objectiveInput.scope=scope;objectiveInput.policy=policy;objectiveInput.context=c;
  if(objectiveInput.risk){objectiveInput.risk.pendingRiskAmount+=reserved.risk;objectiveInput.risk.availablePositionSlots=Math.min(Math.max(0,objectiveInput.risk.availablePositionSlots-reserved.count),capacity.availablePhysicalPositions);objectiveInput.risk.maximumPortfolioRiskAmount=Math.min(objectiveInput.risk.maximumPortfolioRiskAmount,c.balance*capacity.portfolioRiskPct/100);}
  const quote=raw.quote,cost=raw.cost&&{...raw.cost};
  if(!quote||!cost||!fresh(quote.observedAt,now)||!fresh(cost.observedAt,now)||!positive(quote.price)||!positive(quote.bid)||!positive(quote.ask)||quote.ask<quote.bid||!finite(cost.costPerQuantity)||cost.costPerQuantity<0||!cost.receiptId||!cost.marginEvidenceId)throw Error('AI_CURRENT_QUOTES_AND_COSTS_REQUIRED');
  out.cost=cost;
  const sourceQuote=options.sourceQuote??await loadAiOpportunitySourceQuote(db,plan,now,{clock});
  const receivedAt=clock();if(!Number.isFinite(receivedAt)||receivedAt<now)throw Error('AI_TRUSTED_RECEIPT_CLOCK_REQUIRED');
  now=receivedAt;nowIso=new Date(now).toISOString();out.evaluatedAt=nowIso;
  // Recheck every entry/freshness boundary after network acquisition. Slow
  // reads cannot revive a window or extend provider, source or cost evidence.
  await assertAiExecutionLineage(x,now);
  if(!fresh(x.observed_at,now,60000)||!fresh(quote.observedAt,now)||!fresh(cost.observedAt,now))throw Error('AI_CURRENT_QUOTES_AND_COSTS_REQUIRED');
  // The signal ceiling bounds funding; only evidenced settlements in its
  // holding window are charged. Recheck after the source-quote network read.
  const binanceMirror=mirror?.provider==='BINANCE'&&provider==='BINANCE'&&scope.environment==='TESTNET';
  if(binanceMirror&&(!plan.decision||(plan.market!=='crypto'&&!isSignalTradFi(plan))||plan.symbol!==plan.sourceSymbol||quote.identity!=='BINANCE:testnet:'+plan.sourceSymbol+':USDT_PERPETUAL'||quote.priceBasis!=='BID_ASK'||spec.symbol!==plan.sourceSymbol||x.capabilities?.provider_symbol!==plan.sourceSymbol))throw Error('AI_BINANCE_MIRROR_INSTRUMENT_REQUIRED');
  if(binanceMirror)cost.costPerQuantity+=quote.ask*binanceDemoReserveBps(plan,cost,now)/10000;
  else if(plan.decision)cost.costPerQuantity+=(plan.origin==='STRATEGY_GPT'?quote.ask:quote.price)*aiExecutionFundingReserveBps(plan,cost,now)/10000;
  const sampledEvidence=(e:ReturnType<typeof deriveAccountObjectiveEvidence>)=>mirror&&e.state==='VERIFIED'?{...e,evidence:{...e.evidence,providerBreach:false,availablePositionSlots:1,riskHeadroomAmount:Math.min(c.balance*Number(policy.personal_capital?.riskPerTradePct??0)/100,Number(policy.personal_capital?.hardPerTradeRiskAmount??0))}}:e;
  let evidence=sampledEvidence(deriveAccountObjectiveEvidence(objectiveInput,nowIso));
  // Every account in the current mode uses the same canonical trading brief.
  // This is a new-entry suitability check; existing source levels and position
  // management are never rewritten to fit another mode after generation.
  const catalog=parseAiConsumerCatalog(x.consumer_profile_catalog);
  const profile=mirror?catalog.profiles.find(p=>p.id===(plan.market==='crypto'?'SIGNAL_CRYPTO':'SIGNAL_FOREX')):aiConsumerProfileForAccount(scope.accountMode,plan.market,catalog);
  const profileReasons=mirror?(x.ai_demo_signal_source_current===true&&profile&&plan.consumerProfile?.revision===catalog.revision&&plan.consumerProfile.profileIds.includes(profile.id)?[]:['AI_DEMO_SIGNAL_SOURCE_REQUIRED']):profile?aiConsumerProfilePlanReasons(plan,profile.id,catalog):['AI_ACCOUNT_STANDARD_PROFILE_REQUIRED'];
  out.profileSuitability={profileId:profile?.id??null,revision:profile?.revision??null,eligible:profileReasons.length===0,reasonCodes:profileReasons};
  out.reasons.push(...profileReasons);
  let sourceBridge=policy.source_mappings.find(m=>m.sourceProvider===plan.source.provider&&m.sourceIdentity===plan.source.identity&&m.sourcePriceBasis===plan.source.priceBasis&&m.sourceInstrumentType===plan.source.instrumentType&&m.sourceSymbol===plan.sourceSymbol&&m.executionProvider===provider&&m.providerSymbol===x.capabilities.provider_symbol)??null;
  if(plan.decision){
   const testnetBook=binanceMirror&&testnetStrategyBook(plan,quote.bid,quote.ask);
   const tooWide=(!testnetBook||isSignalTradFi(plan))&&(quote.ask-quote.bid)/quote.bid*10000>plan.decision.maxSpreadBps;
   if(mirror&&isSignalTradFi(plan)&&(!plan.collaboration||quote.ask<quote.bid||(plan.side==='buy'?quote.ask:quote.bid)<plan.collaboration.entryLow||(plan.side==='buy'?quote.ask:quote.bid)>plan.collaboration.entryHigh))throw Error('AI_STRATEGY_GPT_ENTRY_RANGE_INVALID');
   if(mirror&&tooWide)throw Error('AI_DEMO_SPREAD_LIMIT');
   if(plan.decision.schema!=='bybit-decision/v1'||(provider!=='BYBIT'&&!binanceMirror)||quote.instrumentType!=='USDT_PERPETUAL'||quote.quoteCurrency!=='USDT'||
      tooWide||plan.track==='SWING'&&(scope.accountMode!=='PERSONAL'||x.ai_program?.swing_enabled!==true))
    throw Error('AI_BYBIT_EXECUTION_INELIGIBLE');
   // Bound approved demos by the published entry interval and any stricter configured mapping.
   if(binanceMirror){
    sourceBridge={sourceProvider:'BYBIT',sourceIdentity:plan.source.identity,sourcePriceBasis:plan.source.priceBasis,sourceInstrumentType:'USDT_PERPETUAL',
      executionProvider:'BINANCE',executionIdentity:quote.identity,executionPriceBasis:'BID_ASK',executionInstrumentType:'USDT_PERPETUAL',
      sourceCurrency:'USDT',executionCurrency:'USDT',sourceSymbol:plan.sourceSymbol,providerSymbol:plan.sourceSymbol,maximumBasisBps:Math.min(demoReferenceLimit(plan),sourceBridge?.maximumBasisBps??50)};
    out.binanceReference={price:sourceQuote.price,observedAt:sourceQuote.observedAt,expiresAt:sourceQuote.expiresAt,maximumBasisBps:sourceBridge.maximumBasisBps};
    if(plan.collaboration&&!testnetBook)throw Error('AI_BINANCE_MIRROR_PRICE_RANGE');
   }
   // Exact same contract only. The public and account environments still
   // require independent fresh quotes and a bounded basis comparison.
   if(!sourceBridge&&x.capabilities?.provider_symbol===plan.sourceSymbol&&quote.identity==='BYBIT:'+x.account.environment+':'+plan.sourceSymbol+':USDT_PERPETUAL'&&quote.priceBasis==='BID_ASK'){
    sourceBridge={sourceProvider:'BYBIT',sourceIdentity:plan.source.identity,sourcePriceBasis:plan.source.priceBasis,sourceInstrumentType:'USDT_PERPETUAL',
      executionProvider:'BYBIT',executionIdentity:quote.identity,executionPriceBasis:quote.priceBasis,executionInstrumentType:'USDT_PERPETUAL',
      sourceCurrency:'USDT',executionCurrency:'USDT',sourceSymbol:plan.sourceSymbol,providerSymbol:plan.sourceSymbol,maximumBasisBps:mirror?demoReferenceLimit(plan):5};
   }
  }
  const g=x.ai_program,roster=x.ai_roster;
  if(!g||!Array.isArray(roster))throw Error('AI_PROGRAM_ROSTER_REQUIRED');
  const supported=provider.startsWith('MT5')?raw.management?.schema==='ai-execution-management/v1'&&raw.management?.version==='1':true;
  if(plan.origin!=='AI_ORIGIN'&&!mirror)throw Error('AI_STRATEGY_GPT_SIGNAL_ONLY');
  const management=aiManagementForOpportunity(plan),quoteCurrency=quote.quoteCurrency;
  const input:AiAccountAssetEligibilityInput={purpose:'NEW_ENTRY',candidate:{...plan,origin:plan.origin},ownerWatched:roster.filter((r:any)=>r.enabled).map((r:any)=>({market:r.market,symbol:r.symbol})),
   program:{mode:g.mode==='PUBLISH'?'ACTIVE':g.mode,valid_until:g.valid_until,crypto_symbols:roster.filter((r:any)=>r.enabled&&r.market==='crypto').map((r:any)=>r.symbol),forex_symbols:roster.filter((r:any)=>r.enabled&&r.market==='forex').map((r:any)=>r.symbol),scalp_enabled:g.scalp_enabled===true,intraday_enabled:g.intraday_enabled===true,swing_enabled:g.swing_enabled===true,timeframes:g.frames,assets:roster.filter((r:any)=>r.enabled).map((r:any)=>({market:r.market.toUpperCase(),symbol:r.symbol,source_symbol:r.source_symbol,source:r.source??(r.symbol===plan.symbol&&r.market===plan.market?plan.source.source:''),feed_state:r.symbol===plan.symbol&&sourceQuote?'CONFIGURED':'UNAVAILABLE'}))},
   account:{...(mirror?{demoSignalSampling:mirror}:{}),executionAccountId:scope.accountId,customerId:scope.customerId,provider:scope.provider,environment:scope.environment,accountPolicyVersion:scope.accountPolicyVersion,source:'AI_ONLY',enabled:policy.enabled,assetSelection:policy.asset_selection,executionSourceMapping:sourceBridge},
   providerReceipt:{schema:'ai-provider-asset-support/v1',receiptId:x.provider_evidence_id,executionAccountId:scope.accountId,customerId:scope.customerId,provider:scope.provider,environment:scope.environment,accountPolicyVersion:scope.accountPolicyVersion,market:plan.market,symbol:plan.symbol,observedAt:x.observed_at,expiresAt:new Date(Date.parse(x.observed_at)+60000).toISOString(),verified:true,supported:spec.symbol===plan.symbol,source:plan.source,sourceSymbol:plan.sourceSymbol,providerSymbol:x.capabilities.provider_symbol,executionInstrumentType:quote.instrumentType,rulesAllowed:evidence.state==='VERIFIED'?evidence.evidence.providerEntryAllowed:null,quoteComparison:{sourceCurrency:sourceQuote.quoteCurrency,executionCurrency:quoteCurrency,executionIdentity:quote.identity,executionPriceBasis:quote.priceBasis},management:supported?(provider.startsWith('MT5')?{kinds:raw.management.kinds,breakEven:raw.management.breakEven,maximumHoldingSeconds:raw.management.maximumHoldingSeconds}:{kinds:['FULL_TARGET','TP1_THEN_RUNNER'],breakEven:true,maximumHoldingSeconds:plan.track==='SWING'&&(provider==='BYBIT'||binanceMirror)?259200:86400}):null},
   quotes:{source:sourceQuote,execution:{provider,identity:quote.identity,symbol:x.capabilities.provider_symbol,instrumentType:quote.instrumentType,priceBasis:quote.priceBasis,quoteCurrency,price:quote.price,observedAt:quote.observedAt,expiresAt:new Date(Date.parse(quote.observedAt)+30000).toISOString(),executionAccountId:scope.accountId,customerId:scope.customerId,environment:scope.environment},conversion:raw.quoteConversion??null},now,freshness:{providerMaxAgeMs:60000,quoteMaxAgeMs:30000,quoteMaxSkewMs:30000}};
  out.assetEligibility=resolveAiAccountAssetEligibility(input);
  if(!out.assetEligibility.eligible)out.reasons.push(...out.assetEligibility.reasons);
  const mapping=x.strategy_plan.provenance.ai_origin.priceMapping,rate=mapping?.rate??1;
  if(sourceQuote.quoteCurrency!==quote.quoteCurrency&&(!mapping||mapping.rate!==raw.quoteConversion?.rate||mapping.evidenceId!==raw.quoteConversion?.sourceReference))throw Error('AI_PRICE_CURRENCY_MAPPING_REQUIRED');
  const price=plan.side==='buy'?quote.ask:quote.bid,reference=x.signal.entry_low,slDistance=Math.abs(price-x.signal.stop_loss),sign=plan.side==='buy'?1:-1;
  if(sign*(price-x.signal.stop_loss)<=0||sign*(x.signal.tp1-price)<=0||Math.abs(price-reference)>Math.abs(reference-x.signal.stop_loss)*plan.entry.maxChaseR)throw Error('AI_PROVIDER_ENTRY_CHASE_BOUND');out.observedEntry=price;
  if(mirror?.provider==='BYBIT'&&plan.collaboration&&(price<plan.collaboration.entryLow||price>plan.collaboration.entryHigh))
   throw Error('AI_BYBIT_MIRROR_PRICE_RANGE');
  // Source levels remain immutable. A price-domain mapping permits comparison, never target rewriting.
  const riskPerPriceUnit=spec.kind==='MT5'?spec.tick_value_account_currency/spec.tick_size:spec.contract_multiplier*(spec.quote_to_account_conversion??(spec.account_currency===spec.quote_currency?1:NaN));
  if(!positive(riskPerPriceUnit))throw Error('AI_PROVIDER_VALUATION_REQUIRED');
  const ladder=mirror&&spec.kind==='CRYPTO'?demoDepthWindow(plan,mirror.provider,quote.demoDepth,quote.bid,quote.ask,now):null;
  if(ladder)cost.costPerQuantity+=ladder.slippage*riskPerPriceUnit;
  const perQuantity=slDistance*riskPerPriceUnit+cost.costPerQuantity,step=(spec.kind==='MT5'?spec.lot_step:spec.quantity_step)*aiExitQuantityMultiplier(plan),minQty=spec.kind==='MT5'?spec.minimum_lot:spec.minimum_quantity,notionalPerQuantity=price*(spec.kind==='MT5'?spec.contract_size:spec.contract_multiplier)*(spec.quote_to_account_conversion??(spec.account_currency===spec.quote_currency?1:NaN));
  const minEntryNotional=spec.kind==='MT5'?0:spec.minimum_notional*(spec.quote_to_account_conversion??1),minExit=Number(cost.minimumClosingQuantity),minExitNotional=Number(cost.minimumClosingNotionalAmount);
  if(!positive(step)||!positive(notionalPerQuantity)||![minExit,minExitNotional].every(n=>finite(n)&&n>=0))throw Error('AI_WHOLE_PLAN_PROVIDER_MINIMUMS_REQUIRED');
  if(policy.quality_profile==='A_PLUS_V1'&&!mirror){
   out.entryQuality=assessAiAPlusEntry({plan,entryPrice:price,stopPrice:x.signal.stop_loss,tp1Price:x.signal.tp1,tp2Price:x.signal.tp2,
    bid:quote.bid,ask:quote.ask,sourceToExecutionRate:rate,riskPerPriceUnit,costPerQuantity:cost.costPerQuantity});
   out.reasons.push(...out.entryQuality.reasonCodes);
  }
  const fractions=plan.management.kind==='FULL_TARGET'?[1]:[plan.management.tp1Fraction,1-plan.management.tp1Fraction];
  const minimum=Math.ceil(Math.max(minQty,minEntryNotional/notionalPerQuantity,...fractions.map(f=>Math.max(minExit,minExitNotional/notionalPerQuantity)/f))/step-1e-10)*step;out.minimumQuantity=minimum;
  let riskAmount=Math.min(c.balance*Number(x.assignment?.risk_preference??x.policy?.max_risk_per_trade_pct)/100,Number(evidence.state==='VERIFIED'?evidence.evidence.riskHeadroomAmount:0));
  let maxMargin=c.free_margin-reserved.margin,maxNotional=spec.kind==='CRYPTO'?spec.maximum_notional*(spec.quote_to_account_conversion??1):c.balance*Number(x.policy.max_leverage_allowed),maxPositions=capacity.maximumPositions,maxLeverage=Math.min(x.policy.max_leverage_allowed,spec.maximum_leverage);
  if(mirror&&spec.kind==='CRYPTO')maxLeverage=Math.min(maxLeverage,cost.bracketMaximumLeverage);
  if(mirror&&spec.kind==='CRYPTO'&&(plan.market==='crypto'||isSignalTradFi(plan))){
   // A synchronized ladder bounds the complete intended market order.
   // A single ticker alone cannot establish deeper liquidity.
   const depth=plan.side==='buy'?quote.askSize:quote.bidSize;
   if(!positive(depth)||!positive(minimum)||(ladder?.size??depth)<minimum)throw Error('AI_DEMO_NATIVE_BOOK_DEPTH_INSUFFICIENT');
   const available=ladder?.size??depth;
   maxNotional=Math.min(maxNotional,available*notionalPerQuantity);
  }
  if(scope.accountMode==='PERSONAL'){
   if(!policy.personal_capital||!raw.personalCapital)throw Error('AI_PERSONAL_CAPITAL_BASELINE_REQUIRED');
   const pc=structuredClone(raw.personalCapital) as PersonalCapitalInput;pc.approval=policy.personal_capital;if(mirror)pc.demoSignalSampling=mirror;
   pc.snapshot.pendingRiskAmount+=reserved.risk;pc.snapshot.reservedMarginAmount+=reserved.margin;pc.snapshot.reservedNotionalAmount+=reserved.notional;pc.snapshot.activeOrReservedPositionCount+=reserved.count;
   pc.snapshot.supportedMaximumPositions=Math.min(pc.snapshot.supportedMaximumPositions,capacity.maximumPositions);
   out.personalInput=pc;out.personalCapital=evaluatePersonalCapitalEnvelope(pc,now);const b=out.personalCapital.budget;
   if(!b)throw Error(out.personalCapital.reasonCodes.join(',')||'AI_PERSONAL_CAPITAL_WAIT');
   riskAmount=Math.min(riskAmount,b.newEntryRiskAmount);maxMargin=Math.min(maxMargin,b.newEntryMarginBudgetAmount);maxNotional=Math.min(maxNotional,b.newEntryNotionalBudgetAmount);maxPositions=Math.min(maxPositions,b.maximumConcurrentPositions);maxLeverage=Math.min(maxLeverage,b.maximumCryptoLeverage);
   capacity=assessAiExecutionCapacity({...capacityInput,personalMaximumPositions:b.maximumConcurrentPositions});if(mirror)capacity.reasonCodes=capacity.reasonCodes.filter(r=>r!=='CORRELATION_EVIDENCE_UNAVAILABLE');out.capacity=capacity;
   objectiveInput.risk.availablePositionSlots=Math.min(objectiveInput.risk.availablePositionSlots,capacity.availablePhysicalPositions);evidence=sampledEvidence(deriveAccountObjectiveEvidence(objectiveInput,nowIso));
  }
  if(mirror&&spec.kind==='CRYPTO'){
   // Only the two explicitly enrolled owner sandboxes. Size initial margin
   // separately from loss at the stop, fees, and native pending reservations.
   const free=Math.min(c.free_margin-reserved.margin,maxMargin);
   if(!positive(free))throw Error('AI_DEMO_FREE_MARGIN_REQUIRED');
   const leverage=5;
   if(maxLeverage<leverage||!positive(cost.minimumLeverage)||!positive(cost.leverageStep)||
      cost.minimumLeverage>leverage||Math.abs((leverage-cost.minimumLeverage)/cost.leverageStep-
       Math.round((leverage-cost.minimumLeverage)/cost.leverageStep))>1e-8)
    throw Error('AI_DEMO_FIVE_X_UNAVAILABLE');
   maxLeverage=leverage;
   // Keep the cost reserve outside initial margin. Existing affordability,
   // whole-lot, bracket, liquidity and protection checks can only reduce size.
   const margin=demoMarginTarget(free,binanceMirror?quote.demoUsdcReference:0);
   maxNotional=Math.min(maxNotional,margin*leverage);
   if(minimum*notionalPerQuantity>margin*leverage+1e-9)
    throw Error('AI_DEMO_MARGIN_BELOW_WHOLE_PLAN_MINIMUM');
  }
  out.reasons.push(...capacity.reasonCodes);
  const candidate:AccountObjectiveCandidate={...(mirror?{demoSignalSampling:mirror}:{}),signalId:x.signal.id,plan,lifecycleState:x.ai_opportunity.status,scope,accountSnapshotId:raw.objective.snapshotId,providerEvidenceId:x.provider_evidence_id,costEvidenceId:cost.receiptId,observedAt:cost.observedAt,assetEligible:out.assetEligibility.eligible,assetReasonCodes:out.assetEligibility.reasons,preflight:{eligible:out.reasons.length===0,reasonCodes:[...new Set(out.reasons)]},entryPrice:price/rate,proposedRiskAmount:riskAmount,minimumRiskAmount:minimum*perQuantity,costRiskFraction:cost.costPerQuantity/perQuantity,correlatedOpenRiskAmount:capacity.correlatedOpenRiskAmount,correlatedRiskLimitAmount:c.balance*capacity.correlatedRiskPct/100,personalCapital:out.personalCapital};
  out.objectiveCandidate=candidate;out.objectiveEvidence=evidence;
  const batch=await planAccountObjective({scope,policy,evidence,candidates:[candidate,...(options.alternatives??[])],now:nowIso});out.objective=batch.decisions.find(d=>d.opportunityId===plan.id)??null;
  if(!out.objective||!['TAKE','REDUCE'].includes(out.objective.decision))out.reasons.push(...(out.objective?.reasonCodes??['AI_ACCOUNT_OBJECTIVE_WAIT']));
  out.capital={opportunityId:plan.id,planHash:plan.provenance.planHash,maximumRiskAmount:out.objective?.authorizedRiskAmount??0,maximumMarginAmount:maxMargin,maximumNotionalAmount:maxNotional,maximumPositions:maxPositions,reservedPositionSlots:capacity.reservedPhysicalPositions,pendingExposure:capacity.pendingExposure,costPerQuantity:cost.costPerQuantity,quantityStepMultiplier:aiExitQuantityMultiplier(plan),maximumLeverage:maxLeverage,minimumLeverage:provider.startsWith('MT5')?c.leverage:cost.minimumLeverage,leverageStep:provider.startsWith('MT5')?1:cost.leverageStep,...(provider.startsWith('MT5')?{providerMarginPerQuantity:cost.providerCalculatedMarginPerQuantity}:{})};
  out.eligibility={version:'ai-origin-admission/v1',decision:out.reasons.length?'INELIGIBLE':'ELIGIBLE',reasonCodes:out.reasons,product:x.product,market:plan.market==='crypto'?'CRYPTO':'FOREX',qualifiedSetId:null,qualifiedSetVersion:null,configId:plan.id,configVersion:plan.provenance.planHash,pinnedStrategyParameters:null,signalPolicyVersion:String(plan.policyVersion)};
 }catch(e){out.reasons.push(e instanceof Error?e.message:'AI_EXECUTION_EVIDENCE_REQUIRED');}
 return out;
}

export function aiAdmissionReceipt(a:AiExecutionAdmission){return {schema:'ai-execution-admission/v1',...(a.demoSignalSampling?{demoSignalSampling:a.demoSignalSampling}:{}),opportunityId:a.plan?.id,planHash:a.plan?.provenance.planHash,sourceVersion:a.policy?.version,assetEligibility:a.assetEligibility,profileSuitability:a.profileSuitability,...(a.entryQuality?{entryQuality:a.entryQuality}:{}),objective:a.objective,capital:a.capital,capacity:a.capacity,personalCapital:a.personalCapital};}

/** Independently checks the sized whole-plan proposal against the Personal capital envelope. */
export function validateAiPersonalPosition(a:AiExecutionAdmission,x:any,p:PositionPlan,now=Date.now()){
 if(a.scope?.accountMode!=='PERSONAL')return;
 if(!a.personalInput||!a.plan||!a.personalCapital?.budget||!a.cost)throw Error('AI_PERSONAL_CAPITAL_EVIDENCE_REQUIRED');
 const spec=x.contract,plan=a.plan,cost=a.cost,unit=p.expected_notional/p.quantity,riskUnit=p.expected_risk_amount/p.quantity;
 const quantityEvidence=(quantity:number)=>({quantity,notionalAmount:quantity*unit,riskAmountIncludingCosts:quantity*riskUnit,children:(plan.management.kind==='FULL_TARGET'?[{role:'FULL_TARGET' as const,fraction:1}]:[{role:'TP1' as const,fraction:plan.management.tp1Fraction},{role:'TP2' as const,fraction:1-plan.management.tp1Fraction}]).map(c=>({role:c.role,quantity:quantity*c.fraction,notionalAmount:quantity*unit*c.fraction}))});
 const candidate:PersonalCapitalCandidate={scope:a.personalInput.scope,accountSnapshotId:a.personalInput.snapshot.snapshotId,opportunityId:plan.id,planHash:plan.provenance.planHash,observedAt:cost.observedAt,contractEvidenceId:x.provider_evidence_id,costEvidenceId:cost.receiptId,minimumExecutableEvidenceId:x.provider_evidence_id,management:plan.management,quantityStep:spec.kind==='MT5'?spec.lot_step:spec.quantity_step,minimumEntryQuantity:spec.kind==='MT5'?spec.minimum_lot:spec.minimum_quantity,maximumQuantity:spec.kind==='MT5'?spec.maximum_lot:spec.maximum_quantity,minimumEntryNotionalAmount:spec.kind==='MT5'?0:spec.minimum_notional*(spec.quote_to_account_conversion??1),minimumClosingQuantity:cost.minimumClosingQuantity,minimumClosingNotionalAmount:cost.minimumClosingNotionalAmount,minimumExecutable:quantityEvidence(a.minimumQuantity),proposed:a.demoSignalSampling?{...quantityEvidence(p.quantity),notionalAmount:p.expected_notional}:quantityEvidence(p.quantity),costReserveAmount:p.cost_reserve_amount??0,margin:spec.kind==='MT5'?{kind:'MT5_PRECONFIGURED',providerCalculatedMarginAmount:cost.providerCalculatedMarginPerQuantity*p.quantity,evidenceId:cost.marginEvidenceId}:{kind:'LINEAR_CRYPTO',mode:spec.leverage_mode,minimumLeverage:cost.minimumLeverage,maximumLeverage:spec.maximum_leverage,leverageStep:cost.leverageStep,bracketMaximumLeverage:cost.bracketMaximumLeverage,bracketMaximumNotionalAmount:cost.bracketMaximumNotionalAmount,evidenceId:cost.marginEvidenceId}};
 const assessed=assessPersonalCapitalCandidate(a.personalInput,candidate,now);a.candidate=candidate;a.personalCapital=assessed;
 if(assessed.status!=='PROPOSED'||!assessed.candidate?.minimumRiskAffordable)throw Error(assessed.reasonCodes.join(',')||'AI_PERSONAL_CAPITAL_CANDIDATE_REJECTED');
 if(a.demoSignalSampling&&assessed.candidate.selectedLeverage!==p.leverage)throw Error('AI_DEMO_LEVERAGE_PROPOSAL_MISMATCH');
}
