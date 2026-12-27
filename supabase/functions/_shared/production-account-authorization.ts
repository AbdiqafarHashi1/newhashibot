import {waitForOwnerDemoMonitor} from './owner-demo-monitor-wait.ts';
import {freshDemoObservation,sampleDemoBooks} from './demo-quote-refresh.ts';
import {aiDemoSignalMirrorScope} from './ai-demo-signal-mirror.ts';
import {AI_PERSONAL_DEMO_RISK_PROFILE} from './ai-personal-demo-risk.ts';
import {planAccountObjective,type AccountObjectiveCandidate} from './account-objective-planner.ts';
import {prepareAiExecutionAdmission,aiAdmissionReceipt,validateAiPersonalPosition} from './ai-execution-admission.ts';
import {aiManagementForOpportunity} from './ai-opportunity-contract.ts';
import {isAiExecutionSelected} from './ai-execution-account-policy.ts';
import {customCryptoProfile} from './crypto-custom-mode-v2.ts';
import {assertOwnerApprovedExecutionLineage,OWNER_APPROVED_AUTHORITY} from './owner-approved-release.ts';
import {isSourceBoundOwnerExecutionRelease} from './owner-approved-execution-catalog.ts';
import {assertOwnerForexTrialLineage} from './owner-forex-phase3-trial.ts';
import {assertOwnerForexExecutionQuote} from './owner-forex-native-quote.ts';
import {assertCurrentPhase3PropTerms} from './prop-dispatch-loss.ts';
import {customCryptoRule} from './crypto-custom-strategies.ts';
import {executionCandidateModeAllowed,phase3ExecutionEnvironmentAllowed} from './execution-entry-strategies.ts';
import {personalRiskProfile,loadSmartGrowthHistory} from './personal-growth-policy.ts';
import {loadProductEntryQuality} from './strategy-deployment-policy.ts';
import {loadHouseMoneyFacts} from './house-money-authority.ts';
import {approvedPropAccountProfile} from './prop-account-profile.ts';
import {isSourceBoundFtmoStaticRules,isSourceBoundPhase3PropRules} from './prop-program.ts';
import {assertPropServiceCapital} from './prop-service-limits.ts';
import {loadConfirmedEntry} from './confirmed-entry.ts';
import {prepareAutomaticBybitEvidence} from './automatic-bybit-policy-evidence.ts';
import {prepareAutomaticCryptoEvidence} from './automatic-crypto-policy-evidence.ts';
import {prepareAutomaticMt5Evidence} from './automatic-mt5-policy-evidence.ts';
import {assertMeasuredExecutionLineage} from './measured-execution-lineage.ts';
import {planFromAccountDecision} from './phase-d-execution-plan.ts';
import {pinnedClaimFromQualifiedSet,routeProductionEligibility} from './trading-domain/production-eligibility-router.ts';
import {evaluateAccountSignal,type AccountEvaluationInput,type AccountDecisionRecord} from './account-policy-authority.ts';
import {getExecutionBrain} from './runtime-orchestrator/registries.ts';
import {loadAccountPerformanceHistory} from './provider-outcome-history.ts';
import {assertCompleteProductionContext} from './observed-account-policy-evidence.ts';
import {reobserveDemoReservations} from './demo-reservation-refresh.ts';
import {reconcileAiReservationObservation} from './ai-reservation-runtime.ts';
/** IDs enter from the operator; every financial/policy fact is reloaded using service authority. */
export async function authorizeCanonicalAccountSignal(db:any,input:{customerId:string;accountId:string;signalId:string;idempotencyKey:string},now=new Date().toISOString(),options:{alternatives?:AccountObjectiveCandidate[];sourceQuote?:any;clock?:()=>number;refreshDemoQuote?:boolean}={}){
 return accountDecisionAttempt(db,input,now,options,true);
}

async function accountDecisionAttempt(db:any,input:Parameters<typeof authorizeCanonicalAccountSignal>[1],now:string,
 options:NonNullable<Parameters<typeof authorizeCanonicalAccountSignal>[3]>,mayReload:boolean):Promise<any>{
 if(!input.customerId||!input.accountId||!input.signalId||!input.idempotencyKey||input.idempotencyKey.length>200)throw Error('AUTHORIZATION_IDENTIFIERS_REQUIRED');
 const loaded=await db.rpc('load_production_account_authorization_input',{p_customer_id:input.customerId,p_account_id:input.accountId,p_signal_id:input.signalId});if(loaded.error||!loaded.data)throw Error('ACCOUNT_AUTHORIZATION_INPUT_UNAVAILABLE');
 let x=loaded.data;
 // A queued sample must still have its server approval on the final read.
 if(options.refreshDemoQuote&&!aiDemoSignalMirrorScope(x.account,x.ai_demo_signal_mirror))
  throw Error('AI_DEMO_SIGNAL_MIRROR_SCOPE_REQUIRED');
 const aiSelected=isAiExecutionSelected(x.account);
 if(!mayReload&&(!aiSelected||x.ai_demo_signal_source_current!==true||x.signal?.status!=='active'
   ||!(Date.parse(x.signal.expires_at)>Date.parse(now))))throw Error('AI_DEMO_EVIDENCE_REFRESH_EXPIRED');
 if(aiSelected&&options.refreshDemoQuote)x=await reobserveDemoReservations(db,x,options.clock);
 let ai=aiSelected?await prepareAiExecutionAdmission(db,x,now,options):null;
 if(ai&&options.refreshDemoQuote&&!options.sourceQuote){
  const sampled=await sampleDemoBooks(x,ai,async(x,ai,budgetEnd)=>{
   if(!await freshDemoObservation(db,x,ai!,options.clock,undefined,undefined,budgetEnd)){
    console.warn('DEMO_NEW_FINANCIAL_OBSERVATION_REQUIRED');
    return null;
   }
   return ai!.demoSignalSampling!.provider==='BINANCE'?prepareAutomaticCryptoEvidence(db,x):prepareAutomaticBybitEvidence(db,x);
  },async()=>{
   const r=await db.rpc('load_production_account_authorization_input',{p_customer_id:input.customerId,p_account_id:input.accountId,p_signal_id:input.signalId});
   if(!r.error)return reobserveDemoReservations(db,r.data,options.clock);
  },next=>prepareAiExecutionAdmission(db,next,new Date((options.clock??Date.now)()).toISOString(),options),options.clock);
  x=sampled.current;
  ai=sampled.admission;
 }
 const account=x.account,signal=x.signal,provider=String(account.provider).toUpperCase() as AccountEvaluationInput['account']['provider'];
 let at=Date.parse(now);const observed=Date.parse(x.observed_at),context=x.context;
 if(ai){now=ai.evaluatedAt;at=Date.parse(now);}
 const ownerTrial=!aiSelected&&signal.source==='owner_trial'?assertOwnerForexTrialLineage(x,at):null;
 const ownerApproved=!aiSelected&&!ownerTrial&&x.strategy_plan?.provenance?.owner_approved_release_id?assertOwnerApprovedExecutionLineage(x):null;
 if(ownerApproved&&!isSourceBoundOwnerExecutionRelease(ownerApproved.release))throw Error('OWNER_APPROVED_SOURCE_CONFIGURATION_CHANGED');
 if(ownerTrial)assertOwnerForexExecutionQuote(x,at);
 if(!aiSelected&&!ownerTrial)await loadConfirmedEntry(db,signal,at);
 const reasons:string[]=[...(ai?.reasons??[])];
 if(ai?.capital&&context)context.ai_capital=ai.capital;
 if(!aiSelected&&account.policy_overrides?.owner_crypto_personal_trial)reasons.push('OWNER_NATIVE_TRIAL_USES_SEPARATE_AUTHORITY');
 if(!aiSelected&&account.policy_overrides?.owner_forex_phase3_trial&&!ownerTrial)reasons.push('OWNER_FOREX_TRIAL_USES_PRIVATE_AUTHORITY');
 if(!aiSelected&&!ownerApproved&&(customCryptoRule(signal.strategy_id)||customCryptoProfile(signal.strategy_id))&&!['demo','testnet'].includes(String(account.environment)))reasons.push('CUSTOM_CRYPTO_LIVE_NOT_CERTIFIED');
 if(!aiSelected&&!phase3ExecutionEnvironmentAllowed(signal.strategy_id,provider,String(account.environment)))reasons.push('PHASE3_FOREX_ACCOUNT_SCOPE_REQUIRED');
 if(!aiSelected&&!executionCandidateModeAllowed(signal.strategy_id,account.account_mode))reasons.push('STRATEGY_ACCOUNT_MODE_MISMATCH');
 if(provider==='MT5_PROP'&&account.policy_overrides?.approved_prop_rules?.schema_version!=='prop-account-rules/v2'&&(context?.prop_rules?.drawdown_model==='FTMO_2STEP_STATIC_INITIAL'||account.policy_overrides?.approved_prop_rules?.drawdown_model==='FTMO_2STEP_STATIC_INITIAL'))try{if(!isSourceBoundFtmoStaticRules(context?.prop_rules)||!isSourceBoundFtmoStaticRules(approvedPropAccountProfile(account)))throw Error('scope')}catch{reasons.push('CURRENT_APPROVED_STATIC_PROP_BASIS_REQUIRED')}

 if(provider==='MT5_PROP'&&account.policy_overrides?.approved_prop_rules?.schema_version==='prop-account-rules/v2'){try{assertCurrentPhase3PropTerms(account,context);if(!isSourceBoundPhase3PropRules(context?.prop_rules)||!isSourceBoundPhase3PropRules(approvedPropAccountProfile(account))||(!aiSelected&&context.prop_rules.provider_review_state!=='RESEARCH_ENTRY_CANDIDATE'))throw Error('scope')}catch{reasons.push('CURRENT_APPROVED_PHASE3_PROP_EVIDENCE_REQUIRED')}}
 if(!aiSelected&&provider==='MT5_PROP'&&['PROP_FUNDED','PROP_INSTANT'].includes(account.account_mode)){const g=await db.from('prop_profit_cycles').select('state').eq('execution_account_id',account.id).eq('customer_id',account.customer_id).order('cycle_number',{ascending:false}).limit(1).maybeSingle();if(g.error||!g.data||g.data.state!=='ACTIVE')reasons.push('PROP_PROFIT_CYCLE_PAUSED_OR_UNAVAILABLE')}
 if(provider==='MT5_PROP')try{assertPropServiceCapital(context?.total_drawdown?.initial_balance,x.contract?.account_currency)}catch(e){reasons.push(e instanceof Error?e.message:'PROP_SERVICE_CAPITAL_LIMIT_REQUIRED')}
 if(!x.entitlement?.expiresAt||!Number.isFinite(Date.parse(x.entitlement.expiresAt)))reasons.push('FINITE_EXECUTION_ACCESS_REQUIRED');
 if(aiSelected)x.eligibility=ai?.eligibility;
 else if(ownerTrial)x.eligibility=ownerTrial.eligibility;
 else if(ownerApproved)x.eligibility=ownerApproved.eligibility;
 else{
  try{assertMeasuredExecutionLineage(x)}catch(e){reasons.push(e instanceof Error?e.message:'MEASURED_EXECUTION_RELEASE_REQUIRED')}
  if(x.qualified_set&&x.provisioning?.state==='ACTIVE'&&x.provisioning.qualified_set_id===x.qualified_set.id&&x.provisioning.qualified_set_version===x.qualified_set.setVersion){x.eligibility=routeProductionEligibility({claim:pinnedClaimFromQualifiedSet({product:x.product,market:String(x.product).startsWith('FOREX')?'FOREX':'CRYPTO',set:x.qualified_set,strategyId:signal.strategy_id,strategyVersion:signal.strategy_version,symbol:signal.symbol,timeframe:signal.timeframe,requiredQualification:'FORWARD_VALIDATION_CANDIDATE',evaluatedParameters:x.strategy_plan?.provenance?.evaluated_parameters??{}}),qualifiedSet:x.qualified_set});}
 }
 if(!x.contract)reasons.push('OBSERVED_PROVIDER_CONTRACT_REQUIRED');
 if(context&&x.contract)context.provider_contract=x.contract;
 if(aiSelected?(!Number.isInteger(x.ai_evidence?.pendingEntryOrders)||x.ai_evidence.pendingEntryOrders!==0||!Number.isInteger(x.ai_evidence?.unrecognizedOrders)||x.ai_evidence.unrecognizedOrders!==0):(x.pending_orders===null||x.pending_orders===undefined||Number(x.pending_orders)>0))reasons.push('PENDING_ORDER_RECONCILIATION_REQUIRED');
 if(!Number.isFinite(at)||!Number.isFinite(observed)||observed>at||at-observed>60000)reasons.push('ACCOUNT_EVIDENCE_STALE');
 try{assertCompleteProductionContext(context,{customerId:input.customerId,accountId:input.accountId,provider,observedAt:x.observed_at},at)}catch{reasons.push('COMPLETE_ACCOUNT_CONTEXT_REQUIRED')}
 if(context&&(context.environment!==String(account.environment).toUpperCase()||context.account_type!==account.account_mode))reasons.push('ACCOUNT_CONTEXT_MODE_MISMATCH');
 if(x.policy?.policy_id!==account.policy_profile_id||x.policy?.policy_version!==account.policy_version||x.assignment?.policy_version!==account.policy_version)reasons.push('CURRENT_BRAIN_POLICY_REQUIRED');
 if(!x.eligibility||x.eligibility.decision!=='ELIGIBLE')reasons.push('CURRENT_STRATEGY_AUTHORITY_REQUIRED');
 if(!Number.isFinite(Date.parse(signal.expires_at))||Date.parse(signal.expires_at)<=at)reasons.push('CANONICAL_SIGNAL_EXPIRED');
 if(signal.status!=='active')reasons.push('CANONICAL_SIGNAL_NOT_ADMITTED');
 if(provider.startsWith('MT5')?(x.connection?.state!=='CONNECTED'||x.connection?.capabilities?.trading!==true):(x.connection?.state!=='VERIFIED'||x.connection?.capabilities?.verified!==true||x.connection?.capabilities?.trading!==true||x.connection?.capabilities?.withdrawal!==false))reasons.push('CURRENT_PROVIDER_CAPABILITIES_REQUIRED');
 if(!aiSelected&&!ownerTrial&&account.account_mode==='PERSONAL'&&!await loadProductEntryQuality(db,signal))reasons.push('PRODUCT_ENTRY_QUALITY_REQUIRED');
 const sp=x.strategy_plan;if(!sp||sp.identity?.strategy_id!==signal.strategy_id||sp.identity?.strategy_version!==signal.strategy_version||sp.market_context?.symbol!==signal.symbol||sp.decision?.action!==String(signal.direction).toUpperCase()||sp.risk_proposal?.initial_stop!==Number(signal.stop_loss)||sp.risk_proposal?.tp1!==Number(signal.tp1)||sp.risk_proposal?.tp2!==Number(signal.tp2)||Date.parse(sp.entry_plan?.expires_at)<=at||!Number.isFinite(Date.parse(sp.entry_plan?.expires_at)))reasons.push('CANONICAL_STRATEGY_PLAN_REQUIRED');
 const ownership={id:account.id,immutableIdentity:account.immutable_identity,customerId:account.customer_id,provider,accountType:account.account_mode,active:account.enabled===true,executionEnabled:account.execution_enabled===true,runtimeControl:account.runtime_control,policyProfileId:account.policy_profile_id,policyVersion:account.policy_version};
 let performance;const config={preset:account.policy_preset,...account.policy_overrides?.policy_configuration};
 let ownerTrialRiskCeiling:number|undefined;
 if(aiSelected){
  ownerTrialRiskCeiling=ai?.objective?.authorizedRiskPct;
  // The explicit capital approval owns profit reinvestment for AI accounts; do not stack a legacy multiplier.
  delete config.houseMoney;if(ai?.demoSignalSampling){delete config.lossResponse;delete config.allowedSessions;}config.personalRiskProfile='STANDARD';config.allowedStrategies=[signal.strategy_id];config.allowedSymbols=[signal.symbol];
  if(ai?.capital&&context){config.riskPerTradePct=Math.min(Number(config.riskPerTradePct??x.policy?.max_risk_per_trade_pct),ai.capital.maximumRiskAmount/context.balance*100);config.maxConcurrentPositions=Math.min(Number(config.maxConcurrentPositions??x.policy?.max_open_positions_total),ai.capital.maximumPositions);}
 }
 if(ownerTrial||ownerApproved){
  const preference=Number(x.assignment?.risk_preference??x.policy?.max_risk_per_trade_pct),grant=x.live_authorization;
  const liveCap=account.environment==='live'&&typeof grant?.maximum_risk_pct==='number'&&Number.isFinite(grant.maximum_risk_pct)&&grant.maximum_risk_pct>0?grant.maximum_risk_pct:Infinity;
  ownerTrialRiskCeiling=Math.min(ownerTrial?.riskPct??Number(x.policy?.max_risk_per_trade_pct),preference,liveCap);
  if(!Number.isFinite(ownerTrialRiskCeiling)||ownerTrialRiskCeiling<=0)reasons.push('CURRENT_ACCOUNT_RISK_PREFERENCE_REQUIRED');
  config.riskPerTradePct=Math.min(Number(config.riskPerTradePct??x.policy?.max_risk_per_trade_pct),ownerTrialRiskCeiling);
  if(ownerTrial)config.allowedStrategies=[signal.strategy_id];
  if(account.environment==='live'&&grant?.revoked_at!=null)reasons.push('LIVE_ENVIRONMENT_FORBIDDEN');
 }
 if(config.lossResponse||config.houseMoney){try{performance=await loadAccountPerformanceHistory(db,{customerId:input.customerId,accountId:input.accountId,provider,asOf:now})}catch{reasons.push('COMPLETE_PROVIDER_HISTORY_REQUIRED')}}
 let forwardHistoryEvidence;if(personalRiskProfile(config.personalRiskProfile)==='SMART_GROWTH')forwardHistoryEvidence=await loadSmartGrowthHistory(db,input.customerId,input.accountId,provider,now);
 let houseMoneyFacts;if(config.houseMoney==='house-money/v1'){houseMoneyFacts=await loadHouseMoneyFacts(db,x,now);}
 let decision:AccountDecisionRecord;
 if(!reasons.length){decision=evaluateAccountSignal({...(ai?.demoSignalSampling?{demoSignalSampling:ai.demoSignalSampling}:{}),...(aiSelected&&account.policy_overrides?.ai_execution?.risk_profile===AI_PERSONAL_DEMO_RISK_PROFILE?{aiPersonalDemoRiskPolicy:account.policy_overrides.ai_execution}:{}),admissionRiskCeilingPct:ownerTrialRiskCeiling,liveAuthorization:x.live_authorization,signal:{signal_id:signal.id,symbol:signal.symbol,market_type:signal.market_type,direction:String(signal.direction).toUpperCase() as 'BUY'|'SELL',entry_price:ai?.observedEntry||Number(signal.entry_low),...(ai?.plan?{ai_management:aiManagementForOpportunity(ai.plan),ai_market:ai.plan.market}:{}),stop_loss:Number(signal.stop_loss),tp1:Number(signal.tp1),tp2:signal.tp2===null?null:Number(signal.tp2),confidence_score:Number(signal.confidence_score),grade:signal.grade,strategy_id:signal.strategy_id,timeframe:signal.timeframe,created_at:signal.created_at},account:ownership,context,basePolicy:x.policy,configuration:config,entitlement:x.entitlement,product:x.product,eligibility:x.eligibility,evaluatedAt:now,houseMoneyFacts,forwardHistoryEvidence,performanceEvidence:performance,duplicateSignalForAccount:x.duplicate===true,activeSymbolConflict:x.active_symbol_conflict===true});}
 else{decision={authorityVersion:'account-policy-authority/v1',decisionId:'pending',customerId:input.customerId,accountId:input.accountId,immutableAccountIdentity:ownership.immutableIdentity,signalId:signal.id,decision:'BLOCK',reasonCodes:reasons,authorizedRiskPct:0,brainFamily:account.account_mode==='PERSONAL'?'PERSONAL':'PROP',brainProvider:provider,brainVersion:getExecutionBrain(provider).brain_version,policyProfileId:account.policy_profile_id,policyVersion:account.policy_version,configuration:config,evaluatedAt:now,executionIntent:null};}
 if(ai){
  if(decision.executionIntent)try{validateAiPersonalPosition(ai,x,decision.executionIntent.positionPlan as any,at)}catch(e){decision={...decision,decision:'BLOCK',authorizedRiskPct:0,executionIntent:null,reasonCodes:[...decision.reasonCodes,e instanceof Error?e.message:'AI_PERSONAL_CAPITAL_REJECTED']};}
  decision={...decision,aiAdmission:aiAdmissionReceipt(ai)};
 }
 if(ownerTrial)decision={...decision,reasonCodes:[...decision.reasonCodes,'OWNER_AUTHORIZED_FORWARD_TRIAL']};
 if(ownerApproved)decision={...decision,reasonCodes:[...decision.reasonCodes,OWNER_APPROVED_AUTHORITY]};
 // Production uses a full content fingerprint rather than the pure evaluator's short fixture ID.
 const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify({input,evidence:x.evidence_hash,decision,forwardHistoryEvidence})));const fingerprint=Array.from(new Uint8Array(digest)).map(x=>x.toString(16).padStart(2,'0')).join('');decision={...decision,decisionId:`decision_${fingerprint}`,executionIntent:decision.executionIntent?{...decision.executionIntent,intentId:`intent_${fingerprint}`}:null};
 let plan=null;if(decision.executionIntent){try{plan=planFromAccountDecision(decision,x,x.strategy_plan,signal.arbitrator_decision??{});if(plan?.status!=='PLANNED')throw Error('ROUTING_REJECTED')}catch{decision={...decision,decision:'BLOCK',authorizedRiskPct:0,executionIntent:null,reasonCodes:[...decision.reasonCodes,'EXECUTION_PLAN_UNAVAILABLE']};plan=null}}
 if(houseMoneyFacts&&'equity_phase' in decision){const saved=await db.rpc('persist_house_money_decision',{p_customer:input.customerId,p_account:input.accountId,p_observed:houseMoneyFacts.observedAt,p_decision:{equity_phase:decision.equity_phase,base_risk_pct:decision.base_risk_pct,applied_risk_pct:decision.applied_risk_pct,block_reason:decision.block_reason}});if(saved.error)throw Error('HOUSE_MONEY_DECISION_NOT_PERSISTED');}
 const persisted=await db.rpc('commit_production_account_authorization',{p_customer_id:input.customerId,p_account_id:input.accountId,p_signal_id:input.signalId,p_idempotency_key:input.idempotencyKey,p_evidence_hash:x.evidence_hash,p_decision:decision,p_execution_plan:plan});
 // A server-side exception rolls the transaction back. Rebuild the entire
 // decision once under the original key. A timeout or lost reply is ambiguous.
 if(mayReload&&options.refreshDemoQuote&&aiSelected&&x.ai_demo_signal_source_current===true&&
    persisted.error?.code==='P0001'&&persisted.error.message==='ACCOUNT_EVIDENCE_CHANGED'&&persisted.data==null){
  const again=(options.clock??Date.now)();
  if(again>=at&&again+1000<Date.parse(signal.expires_at))
   return accountDecisionAttempt(db,input,new Date(again).toISOString(),options,false);
 }
 if(persisted.error||!persisted.data)throw Error(`ACCOUNT_AUTHORIZATION_NOT_PERSISTED:${persisted.error?.message??'missing result'}`);return persisted.data;
}

/** One selected opportunity per account snapshot; subsequent entries reload provider truth and reservations. */
export async function drainProductionAccountAuthorizations(db:any,limit=25,refresh?: (account:any)=>Promise<void>,onApproved?:()=>Promise<void>){
 if(!Number.isInteger(limit)||limit<1||limit>100)throw Error('AUTHORIZATION_BATCH_BOUND');
 const queued=await db.rpc('enqueue_production_account_authorizations');if(queued.error)throw Error('ACCOUNT_AUTHORIZATION_ENQUEUE_FAILED');
 const pending=await db.from('account_signal_authorization_jobs').select('*').eq('state','PENDING').order('updated_at').order('id').limit(limit);if(pending.error||!Array.isArray(pending.data))throw Error('ACCOUNT_AUTHORIZATION_JOBS_UNAVAILABLE');
 // Each account ranks its own full batch. One slow provider must not
 // delay unrelated accounts. Within an account, keep the original FIFO
 // order and reload reservations between entries.
 const byAccount=new Map<string,any[]>();
 for(const job of pending.data){
  const queue=byAccount.get(job.execution_account_id)??[];
  queue.push(job);byAccount.set(job.execution_account_id,queue);
 }
 const processAccount=async(jobs:any[])=>{
  const results:any[]=[],refreshed=new Set<string>(),groups=new Map<string,{job:any;admission:Awaited<ReturnType<typeof prepareAiExecutionAdmission>>}[]>();
  const mark=async(job:any,fields:any)=>{const saved=await db.from('account_signal_authorization_jobs').update({...fields,updated_at:new Date().toISOString()}).eq('id',job.id).eq('state','PENDING');if(saved.error)throw Error('ACCOUNT_AUTHORIZATION_JOB_NOT_PERSISTED')};
  const authorize=async(job:any,alternatives:AccountObjectiveCandidate[]=[],refreshDemoQuote=false)=>{
   const decision=await authorizeCanonicalAccountSignal(db,{customerId:job.customer_id,accountId:job.execution_account_id,signalId:job.signal_id,idempotencyKey:`job:${job.id}`},new Date().toISOString(),{alternatives,refreshDemoQuote});
   // The FIFO claim considers every earlier RECORDED/PENDING row. A durable
   // refusal has no dispatchable artifact and must not strand later entries.
   const blocked=refreshDemoQuote&&decision.decision==='BLOCK';
   await mark(job,{state:'RECORDED',decision_id:decision.id,...(blocked?
    {dispatch_state:'FAILED',last_error:decision.reason_codes?.join(',')||'ACCOUNT_DECISION_BLOCKED'}:{last_error:null})});
   results.push({id:job.id,decision:decision.decision});
   // After persistence, a dispatch failure must never turn the recorded
   // decision back into a retriable authorization.
   if(onApproved&&['ALLOW','REDUCE'].includes(decision.decision)){
    try{await onApproved();}catch{console.warn('CLAIMED_DISPATCH_RECONCILIATION_REQUIRED');}
   }
  };
  for(const job of jobs){try{
   const source=await db.rpc('load_production_account_authorization_input',{p_customer_id:job.customer_id,p_account_id:job.execution_account_id,p_signal_id:job.signal_id});if(source.error||!source.data)throw Error('ACCOUNT_AUTHORIZATION_INPUT_UNAVAILABLE');
   if(Date.parse(source.data.signal.expires_at)<=Date.now()||!['waiting','active'].includes(source.data.signal.status)){await mark(job,{state:'RECORDED',dispatch_state:'EXPIRED',last_error:job.last_error&&job.last_error!=='WAITING_FOR_CONFIRMATION'?job.last_error:'SIGNAL_NO_LONGER_EXECUTABLE'});results.push({id:job.id,state:'SIGNAL_NO_LONGER_EXECUTABLE'});continue;}
   if(source.data.signal.status==='waiting'){await mark(job,{last_error:'WAITING_FOR_CONFIRMATION'});continue;}
   const mirror=aiDemoSignalMirrorScope(source.data.account,source.data.ai_demo_signal_mirror);
   const age=Date.now()-Date.parse(source.data.account?.last_synchronized_at);
   // Reuse only the existing monitor freshness window. currentEntryTracking
   // checks for intervening sends and requires a newer observation if needed.
   const current=mirror&&source.data.ai_demo_signal_source_current===true&&
    source.data.account.provider_health==='healthy'&&age>=0&&age<20000;
   if(refresh&&!current&&(!refreshed.has(job.execution_account_id)||mirror)){
    try{await refresh(source.data.account);}
    catch(error){
     await waitForOwnerDemoMonitor(db,source.data,error);
     if(!(Date.parse(source.data.signal.expires_at)>Date.now()))throw Error('AI_ENTRY_NO_LONGER_ADMISSIBLE');
    }
    refreshed.add(job.execution_account_id);
   }
   await prepareAutomaticMt5Evidence(db,source.data);await prepareAutomaticCryptoEvidence(db,source.data);await prepareAutomaticBybitEvidence(db,source.data);
   if(!isAiExecutionSelected(source.data.account)){await authorize(job);continue;}
   const reconcile=await db.rpc('reconcile_ai_execution_reservations',{p_customer:job.customer_id,p_account:job.execution_account_id});if(reconcile.error)throw Error('AI_RESERVATION_RECONCILIATION_REQUIRED');
   await reconcileAiReservationObservation(db,{customerId:job.customer_id,accountId:job.execution_account_id,signalId:job.signal_id});
   // The authorizer itself reloads the full input after reconciliation.
   if(mirror&&source.data.ai_demo_signal_source_current===true){await authorize(job,[],true);continue;}
   const fresh=await db.rpc('load_production_account_authorization_input',{p_customer_id:job.customer_id,p_account_id:job.execution_account_id,p_signal_id:job.signal_id});if(fresh.error||!fresh.data)throw Error('CURRENT_AI_ACCOUNT_EVIDENCE_REQUIRED');
   // Demo sampling reviews every fresh signal separately; each authorization
   // reloads native evidence and prior reservations before allocating margin.
   if(aiDemoSignalMirrorScope(fresh.data.account,fresh.data.ai_demo_signal_mirror)){await authorize(job,[],true);continue;}
   const admission=await prepareAiExecutionAdmission(db,fresh.data);
   const group=groups.get(job.execution_account_id)??[];group.push({job,admission});groups.set(job.execution_account_id,group);
  }catch(error){const code=error instanceof Error?error.message:'AUTHORIZATION_FAILED';await mark(job,{last_error:code});results.push({id:job.id,error:code})}}
  for(const group of groups.values()){
   const ready=group.filter(g=>g.admission.objectiveCandidate&&g.admission.scope&&g.admission.policy&&g.admission.objectiveEvidence);
   const first=ready[0]?.admission;
   if(!first){for(const g of group){await mark(g.job,{last_error:g.admission.reasons.join(',')||'AI_ACCOUNT_EVIDENCE_WAIT'});results.push({id:g.job.id,state:'WAIT',reasons:g.admission.reasons})}continue;}
   const candidates=ready.map(g=>g.admission.objectiveCandidate!);
   const batch=await planAccountObjective({scope:first.scope!,policy:first.policy!,evidence:first.objectiveEvidence!,candidates,now:new Date().toISOString()});
   const reviewRows=batch.decisions.map(review=>({customer_id:review.customerId,execution_account_id:review.accountId,signal_id:review.signalId,source_version:review.aiSourceVersion,review,observed_at:review.observedAt}));
   if(reviewRows.length){const saved=await db.from('ai_account_objective_reviews').insert(reviewRows);if(saved.error)throw Error('AI_OBJECTIVE_REVIEW_NOT_PERSISTED');}
   for(const g of group){
    const selected=g.admission.plan?.id===batch.selectedOpportunityId;
    try{if(selected)await authorize(g.job,candidates.filter(c=>c.plan.id!==batch.selectedOpportunityId));
     else{const review=batch.decisions.find(r=>r.signalId===g.job.signal_id);const reasons=review?.reasonCodes??g.admission.reasons;await mark(g.job,{last_error:reasons.join(',')||'AI_ACCOUNT_OBJECTIVE_WAIT'});results.push({id:g.job.id,state:review?.decision??'WAIT',reasons})}
    }catch(error){const reason=error instanceof Error?error.message:'AI_ACCOUNT_AUTHORIZATION_FAILED';await mark(g.job,{last_error:reason});results.push({id:g.job.id,error:reason})}
   }
  }
  return results;
 };
 const queues=[...byAccount.values()],completed:any[][]=[];
 let cursor=0;
 const worker=async()=>{
  while(cursor<queues.length){
   const index=cursor++;
   completed[index]=await processAccount(queues[index]);
  }
 };
 const workers=await Promise.allSettled(Array.from({length:Math.min(4,queues.length)},worker));
 for(const w of workers)if(w.status==='rejected')throw w.reason;
 return completed.flat();
}
