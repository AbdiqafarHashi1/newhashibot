import {immutableAiManagement} from './ai-opportunity-contract.ts';
import {adminDemoMirror} from './admin-demo-signal-mirror.ts';
import {isAiExecutionSelected} from './ai-execution-account-policy.ts';
import {propEntryMarketPermissions} from './account-execution-brain/mt5-prop-brain.ts';
import {livePermissionRiskCeiling} from './live-permission-policy.ts';
import {revalidateCurrentPropDispatch} from './prop-dispatch-loss.ts';
import {assertOwnerForexTrialLineage} from './owner-forex-phase3-trial.ts';
import {assertOwnerForexExecutionQuote} from './owner-forex-native-quote.ts';
import {stableFingerprint} from './strategy-plan.ts';
import {assertCompleteProductionContext} from './observed-account-policy-evidence.ts';
import {assertMeasuredExecutionLineage} from './measured-execution-lineage.ts';
import {assertOwnerApprovedExecutionLineage} from './owner-approved-release.ts';
import {isSourceBoundOwnerExecutionRelease} from './owner-approved-execution-catalog.ts';
import type {AdoptionTruth} from './professional-execution-adoption.ts';
import type {ExecutionPlan} from './professional-execution-planning.ts';
/** Revalidate persisted Phase-D artifacts against current, scoped provider evidence; never echo fingerprints without checking their source. */
export function currentAccountAdoptionTruth(x:any,plan:Readonly<ExecutionPlan>,now=Date.now()):AdoptionTruth & Record<string,unknown>{
 const a=x.account,c=x.context,route=plan.routing;
 if(!a||!route||a.id!==route.account_id||a.customer_id!==plan.risk_decision.account.customer_id||a.policy_version!==plan.risk_decision.authorized_envelope?.policy_version||a.policy_profile_id!==plan.risk_decision.authorized_envelope?.policy_id||a.enabled!==true||a.execution_enabled!==true||!['START','RESUME'].includes(a.runtime_control))throw Error('CURRENT_EXECUTION_ACCOUNT_REQUIRED');
 assertCompleteProductionContext(c,{customerId:a.customer_id,accountId:a.id,provider:String(a.provider).toUpperCase(),observedAt:x.observed_at},now);
 const aiSelected=isAiExecutionSelected(a),aiManagement=immutableAiManagement(plan);
 if(aiSelected){const proof=x.ai_admission;if(!aiManagement||!proof||proof.schema!=='ai-execution-admission/v1'||proof.opportunityId!==aiManagement.opportunityId||proof.planHash!==aiManagement.planHash||proof.sourceVersion!==a.policy_overrides.ai_execution.version||proof.assetEligibility?.eligible!==true||!['TAKE','REDUCE'].includes(proof.objective?.decision)||Date.parse(proof.objective.expiresAt)<=now||x.ai_entry_current!==true||stableFingerprint(plan.strategy_plan)!==stableFingerprint(x.strategy_plan))throw Error('CURRENT_AI_ACCOUNT_ADMISSION_REQUIRED');}
 // The caller has reloaded private scope and regenerated the admission against
 // current native evidence. A stored/expired sampling receipt is not permission
 // to bypass current account stops, even if its plan was previously authorized.
 const mirror=x.admin_demo_mirror!=null||x.ai_admission?.demoMirror!=null?adminDemoMirror(x,now):null;
 if(x.admin_demo_mirror!=null||x.ai_admission?.demoMirror!=null){
  const proof=x.ai_admission,observed=Date.parse(proof?.objective?.observedAt),expiry=Date.parse(proof?.objective?.expiresAt);
  if(!aiSelected||!mirror||stableFingerprint(mirror)!==stableFingerprint(proof?.demoMirror)||x.admin_demo_source_admitted!==true||
   !Number.isFinite(observed)||observed>now||now-observed>30000||!Number.isFinite(expiry)||expiry<=now)
   throw Error('CURRENT_ADMIN_DEMO_MIRROR_ADMISSION_REQUIRED');
 }
 const ownerTrial=!aiSelected&&x.signal?.source==='owner_trial'?assertOwnerForexTrialLineage(x,now):null;
 const ownerApproved=!aiSelected&&!ownerTrial&&x.strategy_plan?.provenance?.owner_approved_release_id?assertOwnerApprovedExecutionLineage(x):null;
 if(ownerTrial){
  assertOwnerForexExecutionQuote(x,now);
  const assignmentRisk=Number(x.assignment?.risk_preference??x.policy?.max_risk_per_trade_pct);
  if(!Number.isFinite(assignmentRisk)||assignmentRisk<=0||stableFingerprint(plan.strategy_plan)!==stableFingerprint(x.strategy_plan)||Number(plan.risk_decision.authorized_envelope?.authorized_risk_percent)>Math.min(ownerTrial.riskPct,assignmentRisk))throw Error('CURRENT_OWNER_TRIAL_PLAN_REQUIRED');
 }else if(ownerApproved){
  const assignmentRisk=Number(x.assignment?.risk_preference);
  if(!isSourceBoundOwnerExecutionRelease(ownerApproved.release)||!Number.isFinite(assignmentRisk)||assignmentRisk<=0||stableFingerprint(plan.strategy_plan)!==stableFingerprint(x.strategy_plan)||Number(plan.risk_decision.authorized_envelope?.authorized_risk_percent)>assignmentRisk)throw Error('CURRENT_OWNER_APPROVED_PLAN_REQUIRED');
 }else if(!aiSelected){if(a.policy_overrides?.owner_forex_phase3_trial)throw Error('OWNER_FOREX_TRIAL_USES_PRIVATE_AUTHORITY');assertMeasuredExecutionLineage(x);}
 if(x.signal.id!==x.decision_signal_id&&x.decision_signal_id)throw Error('ADOPTION_SIGNAL_MISMATCH');
 if(x.signal.status!=='active'||!Number.isFinite(Date.parse(x.signal.expires_at))||Date.parse(x.signal.expires_at)<=now||x.entitlement?.state!=='ACTIVE'||!Number.isFinite(Date.parse(x.entitlement.expiresAt))||Date.parse(x.entitlement.expiresAt)<=now)throw Error('CURRENT_SIGNAL_AND_ACCESS_REQUIRED');
 if(String(a.environment).toUpperCase()!==route.environment||c.environment!==route.environment||String(a.provider).toUpperCase()!==plan.provider)throw Error('CURRENT_PROVIDER_ENVIRONMENT_REQUIRED');
 const routing=aiManagement?{...x.routing_policy,tp1_quantity_fraction:aiManagement.kind==='FULL_TARGET'?0:aiManagement.tp1Fraction,tp2_quantity_fraction:aiManagement.kind==='FULL_TARGET'?1:1-aiManagement.tp1Fraction}:x.routing_policy;
 if(stableFingerprint({provider:plan.provider,environment:route.environment,account_id:a.id,symbol:x.capabilities?.provider_symbol,policy:routing,capabilities:x.capabilities,contract:stableFingerprint(x.contract),...(aiManagement?{ai_management:aiManagement}:{})})!==plan.routing_fingerprint)throw Error('OBSERVED_ROUTING_DRIFT');
 if(stableFingerprint(x.contract)!==plan.capital_allocation_plan.diagnostics.contract_fingerprint||stableFingerprint(x.capabilities)!==plan.capability_fingerprint)throw Error('OBSERVED_CONTRACT_OR_CAPABILITY_DRIFT');
 if(x.assignment?.policy_version!==a.policy_version||(!aiSelected&&!ownerTrial&&!ownerApproved&&(x.provisioning?.state!=='ACTIVE'||x.provisioning.qualified_set_version!==x.qualified_set?.setVersion)))throw Error('CURRENT_ACCOUNT_POLICY_REQUIRED');
 if(!Number.isInteger(x.pending_orders)||x.pending_orders<0)throw Error('CURRENT_ORDER_EVIDENCE_REQUIRED');
 if(route.environment==='LIVE'){const p=x.live_authorization;if(!p||p.execution_account_id!==a.id||p.customer_id!==a.customer_id||p.revoked_at||!Number.isFinite(Date.parse(p.expires_at))||Date.parse(p.expires_at)<=now||!Number.isFinite(Number(p.maximum_equity))||c.equity>Number(p.maximum_equity)||Number(plan.risk_decision.authorized_envelope?.authorized_risk_percent)>Number(p.maximum_risk_pct)||!Number.isFinite(Number(p.maximum_risk_pct))||Number(p.maximum_risk_pct)>livePermissionRiskCeiling(a.account_mode,p.consent_version))throw Error('CURRENT_LIVE_PERMISSION_REQUIRED');}
 const conn=x.connection;if(!conn||!['CONNECTED','VERIFIED'].includes(conn.state)||conn.capabilities?.trading!==true||(!plan.provider.startsWith('MT5')&&(conn.capabilities?.verified!==true||conn.capabilities?.withdrawal!==false)))throw Error('CURRENT_TRADING_CAPABILITY_REQUIRED');
 const propPermissions=plan.provider==='MT5_PROP'?(aiSelected?propEntryMarketPermissions(c,x.policy):revalidateCurrentPropDispatch(a,c,x.policy)):null;
 const entryOrders=aiSelected?Number(x.ai_evidence?.pendingEntryOrders):x.pending_orders,unknownOrders=aiSelected?Number(x.ai_evidence?.unrecognizedOrders):0;
 if(!Number.isInteger(entryOrders)||entryOrders<0||!Number.isInteger(unknownOrders)||unknownOrders!==0)throw Error('CURRENT_AI_ORDER_CLASSIFICATION_REQUIRED');
 if(!c.runtime_health.is_healthy||(!mirror&&(c.daily_drawdown.is_violated||c.total_drawdown.is_violated)))throw Error('CURRENT_ACCOUNT_LOCK');
 return {open_positions:c.open_positions,pending_orders:entryOrders,live_permission_verified:route.environment==='LIVE',observed_at:x.observed_at,freshness:'KNOWN',provider_health:String(a.provider_health).toUpperCase() as 'HEALTHY',account_health:'HEALTHY',provider:plan.provider,environment:route.environment,account_id:a.id,customer_id:a.customer_id,execution_mode:route.execution_mode,canonical_symbol:route.canonical_symbol,provider_symbol:route.provider_symbol,contract_fingerprint:stableFingerprint(x.contract),capability_fingerprint:stableFingerprint(x.capabilities),routing_fingerprint:plan.routing_fingerprint,execution_fingerprint:plan.execution_fingerprint,available_margin:c.free_margin,conflicting_position:(!aiSelected&&!plan.provider.startsWith('MT5')&&c.open_positions.length>0)||x.active_symbol_conflict===true,conflicting_open_entry:entryOrders>0,active_client_ids:[],configuration_change_safe:(aiSelected?x.active_symbol_conflict!==true:c.open_positions.length===0)&&entryOrders===0,provider_operational:a.enabled===true&&a.monitor_enabled===true,execution_scope_key:x.execution_scope_key??'',execution_instance_id:x.execution_instance_id??null,credential_ref:x.credential_ref??null,execution_product:x.product,
 ...(propPermissions?{prop:{account_mode:'MT5_PROP' as const,stage:a.account_mode,policy_version:a.policy_version,...propPermissions}}:{})};
}
