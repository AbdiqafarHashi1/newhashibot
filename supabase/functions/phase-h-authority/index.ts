import {ownerPersonalChoices,validateOwnerPersonalTrial} from '../_shared/owner-crypto-personal-trial.ts';
import {ownerApprovedExecutionReleaseIds} from '../_shared/owner-approved-execution-catalog.ts';
import {ownerApprovedAvailability} from '../_shared/owner-approved-release.ts';
import {validateOwnerForexTrial} from '../_shared/owner-forex-phase3-trial.ts';
import {refreshPhase3PropCycleReview} from '../_shared/phase3-prop-runtime.ts';
import {previewCryptoDemo} from '../_shared/crypto-custom-demo-preview.ts';
import {buildCell47AccountSelection} from '../_shared/prop-account-profile.ts';
import {CFT_BYBIT_PROGRAM,buildCftBybitProgramSetup} from '../_shared/crypto-prop-program-binding.ts';
import {validateDemoPropSelection} from '../_shared/cell47-demo-engine-selection.ts';
import {HYRO_INSTANT_PRESET,isHyroInstantRules} from '../_shared/hyro-instant-program.ts';
import {refreshHyroInstantReview} from '../_shared/hyro-instant-evidence.ts';
import {CRYPTO_AGGRESSIVE_PULLBACK,personalCryptoAggressiveDemoLimits} from '../_shared/personal-crypto-aggressive-demo.ts';
import {watchedStrategyCatalog} from '../_shared/watched-strategy-catalog.ts';
import {saveGoldTurboConfig,loadGoldTurboStatus} from '../_shared/gold-turbo-admin.ts';
import {personalRiskProfile,loadSmartGrowthHistory} from '../_shared/personal-growth-policy.ts';
import {defaultTierStrategies} from '../_shared/execution-tier-presets.ts';
import {customerTradingActionAllowed} from '../_shared/customer-trading-access.ts';
import {validateExecutionSetupRequest,executionSetupDraft,executionSetupPreferences} from '../_shared/execution-setup-request.ts';
import {configurePropDraftStage} from '../_shared/prop-draft-stage.ts';
import {installReviewedDemoBundle} from '../_shared/canonical-demo-activation.ts';
import {buildCanonicalDemoBundle} from '../_shared/canonical-demo-release.ts';
import {EXECUTION_CANONICAL_REVIEWS} from '../_shared/execution-canonical-reviews.ts';
import {enabledScannerEntryReleases,executionCandidateModeAllowed,executionStrategyChoices,isExecutionCandidateSelection,selectableEntryReleases,validateExecutionStrategySelection} from '../_shared/execution-strategy-selection.ts';
import {validateAdminAccountControls} from '../_shared/admin-account-controls.ts';
import {loadAccountOperationsDetail} from '../_shared/account-operations-detail.ts';
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import {onboardingAccountPolicy} from "../_shared/onboarding-policy.ts";
import {executionDraftRoute,onboardingBrain,validateBrainPreferences,validateOnboardingDraft} from "../_shared/onboarding-input.ts";
import {verifyAndPersistCustomerCredential} from "../_shared/phase-n-customer-credentials.ts";

const headers={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"Content-Type, Authorization, Apikey, Idempotency-Key, X-Client-Info, X-Supabase-Client-Platform, X-Supabase-Client-Platform-Version, X-Supabase-Client-Runtime, X-Supabase-Client-Runtime-Version, X-Retry-Count, Traceparent, Tracestate, Baggage","Content-Type":"application/json"};
const reply=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers});
// Compatibility safe code: SECRET_ADAPTER_NOT_CONFIGURED is now reported as the more precise secure-verification configuration blocker.
const forbidden=/api.?secret|api.?key|password|passphrase|private.?key|access.?token|pairing.?secret/i;
const safeText=(value:unknown,max=2000)=>{const text=String(value??"").slice(0,max);if(forbidden.test(text))throw new Error("SENSITIVE_CONTENT_REJECTED");return text};
const brain=onboardingBrain;

Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers}); if(req.method!=="POST")return reply({state:"BLOCKED",reason:"METHOD_NOT_ALLOWED"},405);
 const service=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false}});
 const token=(req.headers.get("Authorization")??"").replace(/^Bearer\s+/i,"");const {data:{user}}=await service.auth.getUser(token);if(!user)return reply({state:"BLOCKED",reason:"AUTHENTICATION_REQUIRED"},401);
 let body:Record<string,unknown>;try{body=await req.json()}catch{return reply({state:"BLOCKED",reason:"INVALID_JSON"},400)} const action=String(body.action??"");
 const {data:actorProfile,error:actorError}=await service.from('hashibot_profiles').select('role').eq('id',user.id).maybeSingle();
 if(actorError||!actorProfile)return reply({state:'BLOCKED',reason:'HASHIBOT_ACCOUNT_REQUIRED'},403);
 if(actorError||!customerTradingActionAllowed(actorProfile?.role,action))return reply({state:'BLOCKED',reason:'CUSTOMER_TRADING_VIEW_ONLY'},403);
 const subjectId=actorProfile?.role==='admin'&&body.customer_id?String(body.customer_id):user.id;
 const audit=async(type:string,account?:string,meta:Record<string,unknown>={})=>{await service.from("phase_h_audit_events").insert({customer_id:subjectId,execution_account_id:account||null,actor_id:user.id,event_type:type,safe_metadata:meta})};
 const owns=async(account:string)=>{const {data}=await service.from("connected_execution_accounts").select("id,provider,environment,account_mode").eq("id",account).eq("customer_id",subjectId).maybeSingle();return data};
 const refreshProviderReport=async(accountId:string)=>{const {data:a,error}=await service.from('connected_execution_accounts').select('account_id,provider').eq('id',accountId).eq('customer_id',subjectId).maybeSingle();if(error||!a)throw Error('ACCOUNT_OWNERSHIP_REQUIRED');if(String(a.provider).toUpperCase().startsWith('MT5'))return 'BRIDGE_PUSH';try{const role=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;const r=await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/${String(a.provider).toLowerCase()==='binance'?'binance-testnet-monitor':'bybit-testnet-monitor'}`,{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${role}`,apikey:role},body:JSON.stringify({source:'customer_account_refresh',customer_id:subjectId,account_id:a.account_id}),signal:AbortSignal.timeout(12000)});return r.ok?'REQUESTED':'PENDING'}catch{return 'PENDING'}};
 try{
  if(['configure_hyro_instant_program','hyro_instant_status','record_hyro_instant_day_equity','confirm_hyro_instant_reward','reset_hyro_instant_after_withdrawal'].includes(action)){
   if(action!=='hyro_instant_status'&&actorProfile?.role!=='admin')return reply({state:'BLOCKED',reason:'ADMIN_REQUIRED'},403);
   const accountId=String(body.execution_account_id??'');
   const {data:account,error:accountError}=await service.from('connected_execution_accounts').select('*').eq('id',accountId).eq('customer_id',subjectId).maybeSingle();
   if(accountError||!account)return reply({state:'BLOCKED',reason:'ACCOUNT_OWNERSHIP_REQUIRED'},403);
   if(action==='configure_hyro_instant_program'){
    const balance=Number(body.initial_balance),issued=Date.parse(String(body.issued_at??''));
    if(!Number.isFinite(issued)||issued>Date.now())return reply({state:'BLOCKED',reason:'HYRO_CONTRACT_ISSUE_TIME_REQUIRED'},422);
    const rules=buildCell47AccountSelection(account,HYRO_INSTANT_PRESET,'FUNDED',balance,body.strategies,user.id,false,{actorAuthorized:true});
    const binding={initial_balance:balance,currency:'USDT',issued_at:new Date(issued).toISOString(),
     contract_reference:safeText(body.contract_reference,500),contract_verified:body.contract_verified===true,
     automation_permission_reference:safeText(body.automation_permission_reference,500),automation_permission_verified:body.automation_permission_verified===true};
    const saved=await service.rpc('configure_hyro_instant_program',{p_actor:user.id,p_account:accountId,p_rules:rules,p_binding:binding});
    if(saved.error)return reply({state:'BLOCKED',reason:saved.error.message},409);
    await audit('HYRO_INSTANT_PROGRAM_CONFIGURED',accountId,{program:HYRO_INSTANT_PRESET});
    return reply({state:'SAVED',data:saved.data});
   }
   if(!isHyroInstantRules(account.policy_overrides?.approved_prop_rules))return reply({state:'BLOCKED',reason:'HYRO_SOURCE_PROGRAM_REQUIRED'},409);
   if(action==='hyro_instant_status')return reply({state:'LOADED',data:await refreshHyroInstantReview(service,account)});
   let operation:string,args:Record<string,unknown>;
   const reference=safeText(body.reference,500).trim();
   if(!reference)return reply({state:'BLOCKED',reason:'PROVIDER_REVIEW_REFERENCE_REQUIRED'},422);
   if(action==='record_hyro_instant_day_equity'){
    const day=String(body.provider_day??''),equity=Number(body.equity);
    if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(equity)||equity<=0)return reply({state:'BLOCKED',reason:'HYRO_VERIFIED_DAY_EQUITY_REQUIRED'},422);
    operation='record_hyro_instant_day_equity';args={p_actor:user.id,p_account:accountId,p_day:day,p_equity:equity,p_reference:reference};
   }else if(action==='confirm_hyro_instant_reward'){
    if(typeof body.eligible!=='boolean')return reply({state:'BLOCKED',reason:'PROVIDER_REVIEW_RESULT_REQUIRED'},422);
    operation='confirm_hyro_instant_reward';args={p_actor:user.id,p_account:accountId,p_cycle:String(body.cycle_id??''),p_reference:reference,p_eligible:body.eligible};
   }else{
    const ids=body.transaction_ids;
    if(!Array.isArray(ids)||ids.length<1||ids.length>50||ids.some(x=>typeof x!=='string'||!x.trim()||x.length>200)||new Set(ids).size!==ids.length)return reply({state:'BLOCKED',reason:'HYRO_SIGNED_WITHDRAWAL_TRANSACTIONS_REQUIRED'},422);
    operation='reset_hyro_instant_after_withdrawal';args={p_actor:user.id,p_account:accountId,p_cycle:String(body.cycle_id??''),p_reference:reference,p_transaction_ids:ids};
   }
   const saved=await service.rpc(operation,args);if(saved.error)return reply({state:'BLOCKED',reason:saved.error.message},409);
   await audit(action.toUpperCase(),accountId,{cycle_id:String(body.cycle_id??'')});
   return reply({state:'RECORDED',data:saved.data});
  }
  if(action==='configure_owner_forex_phase3_trial'||action==='owner_forex_trial_status'||action==='revoke_owner_forex_phase3_trial'){
   if(actorProfile?.role!=='admin')return reply({state:'BLOCKED',reason:'OWNER_FOREX_ADMIN_ACCOUNT_REQUIRED'},403);
   const accountId=String(body.execution_account_id??'');
   const {data:account,error}=await service.from('connected_execution_accounts').select('*').eq('id',accountId).eq('customer_id',user.id).maybeSingle();
   if(error||!account)return reply({state:'BLOCKED',reason:'ACCOUNT_OWNERSHIP_REQUIRED'},403);
   if(action==='revoke_owner_forex_phase3_trial'){
    const revoked=await service.rpc('revoke_owner_forex_phase3_trial',{p_actor:user.id,p_account:accountId});
    if(revoked.error)return reply({state:'BLOCKED',reason:revoked.error.message},409);
    return reply({state:'REVOKED',data:revoked.data});
   }
   if(action==='owner_forex_trial_status'){
    const observed=await service.from('phase_h_audit_events').select('created_at,safe_metadata').eq('customer_id',user.id).eq('execution_account_id',accountId).eq('event_type','OWNER_FOREX_TRIAL_SCAN_STATUS').order('created_at',{ascending:false}).limit(1).maybeSingle();
    if(observed.error)return reply({state:'BLOCKED',reason:'OWNER_FOREX_TRIAL_STATUS_UNAVAILABLE'},503);
    const permit=await service.rpc('owner_forex_phase3_trial_permitted',{p_account:accountId});
    return reply({state:'LOADED',data:{...(observed.data??{}),permitted:!permit.error&&permit.data===true,...(permit.error?{permission_reason:'OWNER_FOREX_TRIAL_AUTHORITY_UNAVAILABLE'}:{})}});
   }
   if(typeof body.valid_days!=='number'||!Number.isInteger(body.valid_days)||body.valid_days<1||body.valid_days>30)return reply({state:'BLOCKED',reason:'OWNER_FOREX_TRIAL_FINITE_EXPIRY_REQUIRED'},422);
   const now=Date.now(),profile=validateOwnerForexTrial(account,{id:user.id,role:actorProfile.role},body.strategies,body.risk_pct,new Date(now+body.valid_days*86400000).toISOString(),now);
   const saved=await service.rpc('configure_owner_forex_phase3_trial',{p_actor:user.id,p_account:accountId,p_profile:profile});
   if(saved.error)return reply({state:'BLOCKED',reason:saved.error.message},409);
   return reply({state:'SAVED',data:saved.data});
  }
  if(action==='record_prop_reward_confirmation'){
   const accountId=String(body.execution_account_id??'');
   if(!await owns(accountId))return reply({state:'BLOCKED',reason:'ACCOUNT_OWNERSHIP_REQUIRED'},403);
   if(typeof body.eligible!=='boolean'||!String(body.reference??'').trim()||!Number.isSafeInteger(Number(body.snapshot_id)))return reply({state:'BLOCKED',reason:'PROVIDER_REVIEW_REFERENCE_REQUIRED'},422);
   const {data,error}=await service.rpc('record_phase3_prop_reward_confirmation',{p_actor:user.id,p_account:accountId,p_cycle:String(body.cycle_id??''),p_snapshot:Number(body.snapshot_id),p_reference:safeText(body.reference,500),p_eligible:body.eligible});
   if(error)return reply({state:'BLOCKED',reason:error.message},409);
   await refreshPhase3PropCycleReview(service,subjectId,accountId);
   await audit('PROP_PROVIDER_REWARD_REVIEW_RECORDED',accountId,{cycle_id:String(body.cycle_id??''),eligible:body.eligible});
   return reply({state:'RECORDED',data});
  }
  if(action==='admin_gold_turbo_config'||action==='admin_gold_turbo_status'){
   if(actorProfile?.role!=='admin')return reply({state:'BLOCKED',reason:'ADMIN_REQUIRED'},403);
   const customer=String(body.customer_id??''),account=String(body.execution_account_id??'');
   try {
    if(action==='admin_gold_turbo_config')return reply({state:'SAVED',data:await saveGoldTurboConfig(service,{id:user.id,role:actorProfile.role},customer,account,body.expected_configuration,body.configuration)});
    const r=await service.from('connected_execution_accounts').select('*').eq('id',account).eq('customer_id',customer).maybeSingle();
    if(r.error||!r.data)return reply({state:'BLOCKED',reason:'ACCOUNT_OWNERSHIP_REQUIRED'},403);
    return reply({state:'LOADED',data:await loadGoldTurboStatus(service,r.data)});
   } catch(e){const code=e instanceof Error?e.message:'';return reply({state:'BLOCKED',reason:/^(TURBO_|ADMIN_REQUIRED|ACCOUNT_OWNERSHIP_REQUIRED)/.test(code)?code:'TURBO_OPERATION_FAILED'},409);}
  }
  if(action==='activate_all_cost_positive'||action==='activate_growth_product_engines'){if(actorProfile?.role!=='admin')return reply({state:'BLOCKED',reason:'ADMIN_REQUIRED'},403);const {data,error}=await service.rpc('activate_growth_product_engines',{p_actor:user.id});if(error)throw error;return reply(data);}
  if(action==='install_tested_demo_strategies'){
   const {data:profile,error:roleError}=await service.from('hashibot_profiles').select('role').eq('id',user.id).maybeSingle();if(roleError||profile?.role!=='admin')return reply({state:'BLOCKED',reason:'ADMIN_REQUIRED'},403);
   const bundle=buildCanonicalDemoBundle(body.strategies,EXECUTION_CANONICAL_REVIEWS);return reply(await installReviewedDemoBundle(service,user.id,bundle));
  }
  if(action==='refresh_account_data'){if(!await owns(String(body.execution_account_id??'')))return reply({state:'BLOCKED',reason:'ACCOUNT_OWNERSHIP_REQUIRED'},403);return reply({state:await refreshProviderReport(String(body.execution_account_id))})}
  if(action==='account_strategy_availability'){
   const id=String(body.execution_account_id??'');if(!await owns(id))return reply({state:'BLOCKED',reason:'ACCOUNT_OWNERSHIP_REQUIRED'},403);
   const {data:a,error:accountError}=await service.from('connected_execution_accounts').select('provider,environment,account_mode,policy_overrides,runtime_control,execution_enabled').eq('id',id).eq('customer_id',subjectId).maybeSingle();
   if(accountError||!a)return reply({state:'BLOCKED',reason:'ACCOUNT_AVAILABILITY_UNAVAILABLE'},409);
   const {data:rows,error}=await service.from('owner_approved_strategy_releases').select('*').eq('state','APPROVED');
   if(error)return reply({state:'BLOCKED',reason:'OWNER_APPROVED_RELEASE_INVENTORY_UNAVAILABLE'},409);
   const ids=ownerApprovedExecutionReleaseIds(String(a.provider),String(a.environment),String(a.account_mode),rows??[]);
   return reply({state:'LOADED',data:{selected:a.policy_overrides?.policy_configuration?.allowedStrategies??[],runtimeControl:a.runtime_control,executionEnabled:a.execution_enabled===true,available:(rows??[]).filter((r:any)=>ids.includes(r.strategy_id)).map((r:any)=>({strategyId:r.strategy_id,...ownerApprovedAvailability(r)}))}});
  }
  if(action==="load_onboarding"){const {data,error}=await service.from("customer_onboarding_sessions").select("preferences,stage,status,updated_at").eq("customer_id",subjectId).order("updated_at",{ascending:false}).limit(1).maybeSingle();if(error)return reply({state:"READY_FOR_CONFIGURATION",reason:"PHASE_H_SCHEMA_UNAVAILABLE"},503);return reply({state:data?"DRAFT":"NOT_STARTED",data:{session:data?{...(data.preferences as object),stage:data.stage}:null}})}
  if(action==="save_onboarding"){const d=validateOnboardingDraft(body.draft),key=String(body.idempotency_key??"");if(!key||!d)return reply({state:"BLOCKED",reason:"IDEMPOTENCY_KEY_REQUIRED"},400);const provider=String(d.provider),mode=String(d.mode),asset=String(d.asset);if(d.access==="AUTO"&&!brain(provider,mode)||provider==="MT5"&&asset!=="FOREX"||provider!=="MT5"&&asset!=="CRYPTO")return reply({state:"BLOCKED",reason:"UNSUPPORTED_PROVIDER_MODE"},422);const row={customer_id:subjectId,idempotency_key:key,stage:Number(d.stage)||0,status:"IN_PROGRESS",package_code:String(d.packageCode??"FREE_SIGNALS"),preferences:d,updated_at:new Date().toISOString()};const {data,error}=await service.from("customer_onboarding_sessions").upsert(row,{onConflict:"customer_id,idempotency_key"}).select("stage,updated_at").single();if(error)return reply({state:"READY_FOR_CONFIGURATION",reason:"DURABLE_PERSISTENCE_UNAVAILABLE"},503);await audit("ONBOARDING_STEP_SAVED",undefined,{stage:row.stage});return reply({state:"SAVED",data,version:new Date(data.updated_at).getTime()})}
  if(action==='authorize_live_account'){
   const target=String(body.execution_account_id??'');
   const {data:account,error:readError}=await service.from('connected_execution_accounts').select('policy_overrides').eq('id',target).eq('customer_id',user.id).maybeSingle();
   if(readError||!account)return reply({state:'BLOCKED',reason:'ACCOUNT_OWNERSHIP_REQUIRED'},403);
   const {data,error}=account.policy_overrides?.owner_crypto_personal_trial
    ?await service.rpc('authorize_owner_crypto_personal_live',{p_actor:user.id,p_account:target,p_demo:String(body.demo_account_id??''),p_max_equity:body.maximum_equity,p_max_risk:body.maximum_risk_pct,p_confirmation:String(body.confirmation??'')})
    :await service.rpc('authorize_customer_live_account_with_evidence',{p_actor:user.id,p_account:target,p_demo_account:String(body.demo_account_id??''),p_maximum_equity:body.maximum_equity,p_maximum_risk_pct:body.maximum_risk_pct,p_confirmation:String(body.confirmation??''),p_certification_run_id:body.certification_run_id?String(body.certification_run_id):null});
   if(error)return reply({state:'BLOCKED',reason:error.message},409);return reply({state:'AUTHORIZED',data});
  }
  if(action==='revoke_live_permission'){
   const{data,error}=await service.rpc('revoke_customer_live_permission',{p_actor:user.id,p_account:String(body.execution_account_id??'')});
   if(error)return reply({state:'BLOCKED',reason:error.message},409);return reply({state:'REVOKED',data});
  }
  if(action==='grant_owner_demo_access'){
   const{data,error}=await service.rpc('grant_owner_demo_access',{p_actor:user.id,p_account:String(body.execution_account_id??'')});
   if(error)return reply({state:'BLOCKED',reason:error.message},409);return reply({state:'GRANTED',data});
  }
  if(action==='set_account_control'){
   const account=String(body.execution_account_id??''),{data:a,error:readError}=await service.from('connected_execution_accounts').select('id,customer_id').eq('id',account).maybeSingle();
   if(readError||!a)return reply({state:'BLOCKED',reason:'ACCOUNT_OWNERSHIP_REQUIRED'},403);
   if(a.customer_id!==user.id){const{data:p}=await service.from('hashibot_profiles').select('role').eq('id',user.id).maybeSingle();if(p?.role!=='admin')return reply({state:'BLOCKED',reason:'ACCOUNT_OWNERSHIP_REQUIRED'},403)}
   const {data,error}=await service.rpc('set_customer_account_runtime',{p_actor_id:user.id,p_customer_id:a.customer_id,p_account_id:a.id,p_control:String(body.control??'')});
   if(error)return reply({state:'BLOCKED',reason:error.message},409);return reply({state:'RECORDED',data});
  }
  if(action==="recommend_brain"){const p=brain(String(body.provider),String(body.mode));return p?reply({state:"RECOMMENDED",data:{family:p[0],version:p[1],max_risk:p[2],strategies:p[3]}}):reply({state:"BLOCKED",reason:"UNSUPPORTED_PROVIDER_MODE"},422)}
  if(action==="complete_onboarding"){const {data:session,error:readError}=await service.from("customer_onboarding_sessions").select("id,preferences").eq("customer_id",subjectId).order("updated_at",{ascending:false}).limit(1).maybeSingle();if(readError)throw readError;if(!session||session.preferences?.access!=="SIGNALS")return reply({state:"BLOCKED",reason:"SIGNAL_ONBOARDING_REQUIRED"},409);const {error}=await service.from("customer_onboarding_sessions").update({status:"COMPLETE",completed_at:new Date().toISOString()}).eq("id",session.id).eq("customer_id",subjectId);if(error)throw error;return reply({state:"COMPLETE"})}
  if(action==='prepare_execution_setup'){
   let draft;try{draft=executionSetupDraft(body.preferences);}catch{return reply({state:'BLOCKED',reason:'INVALID_SETUP_PREFERENCES'},422);}
   const {preferences,initialPolicy}=draft;
   const key=String(body.idempotency_key??'');
   if(!key||key.length>160)return reply({state:'BLOCKED',reason:'IDEMPOTENCY_KEY_REQUIRED'},422);
   if(body.request_id!==undefined&&(typeof body.request_id!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.request_id)))return reply({state:'BLOCKED',reason:'SETUP_REQUEST_REQUIRED'},422);
   const {data,error}=await service.rpc('prepare_hashibot_execution_setup',{p_actor:user.id,p_customer:subjectId,p_preferences:preferences,p_idempotency_key:key,p_request:body.request_id??null,p_initial_policy:initialPolicy});
   if(error)return reply({state:'BLOCKED',reason:/^(HASHIBOT_|ACCOUNT_|OWNED_|MATCHING_SETUP_|SETUP_|NEW_PAUSED_|APPROVED_INITIAL_|AI_ONLY_|IDEMPOTENCY_|INVALID_SETUP_|OWNER_DEMO_|EXISTING_COMMERCIAL_)/.test(error.message)?error.message:'ACCOUNT_SETUP_PREPARATION_FAILED'},409);
   return reply({state:'DRAFT',data},data?.reused?200:201);
  }
  if(action==='prepare_internal_demo_prop'){
   const id=String(body.execution_account_id??'');
   if(subjectId!==user.id)return reply({state:'BLOCKED',reason:'INTERNAL_DEMO_OWN_ACCOUNT_REQUIRED'},403);
   const {data:a,error:readError}=await service.from('connected_execution_accounts').select('id,customer_id,provider,account_mode').eq('id',id).eq('customer_id',user.id).maybeSingle();
   if(readError||!a)return reply({state:'BLOCKED',reason:'ACCOUNT_OWNERSHIP_REQUIRED'},403);
   if(!Number.isSafeInteger(body.expected_version))return reply({state:'BLOCKED',reason:'AI_ACCOUNT_POLICY_VERSION_CONFLICT'},422);
   const base=a.provider==='MT5_PROP'?onboardingAccountPolicy(a.provider,a.account_mode):null;
   const {data,error}=await service.rpc('prepare_internal_demo_prop_rehearsal',{p_actor:user.id,p_account:id,p_expected_version:body.expected_version,p_base_policy:base});
   if(error)return reply({state:'BLOCKED',reason:/^(INTERNAL_DEMO_|CURRENT_|OWNED_|ACCOUNT_|AI_|HASHIBOT_)/.test(error.message)?error.message:'INTERNAL_DEMO_SETUP_FAILED'},409);
   return reply(data);
  }
  if(action==='initialize_account_policy'){
   const account=String(body.execution_account_id??'');
   const {data:a,error:readError}=await service.from('connected_execution_accounts').select('id,customer_id,provider,account_mode,phase_h_asset_class').eq('id',account).eq('customer_id',subjectId).maybeSingle();
   if(readError||!a)return reply({state:'BLOCKED',reason:'ACCOUNT_OWNERSHIP_REQUIRED'},403);
   if(a.account_mode!=='PERSONAL'&&(a.provider!=='MT5_PROP'||a.phase_h_asset_class==='CRYPTO'))return reply({state:'BLOCKED',reason:'ACCOUNT_PROGRAM_REVIEW_REQUIRED'},409);
   const initialPolicy=onboardingAccountPolicy(a.provider,a.account_mode);
   const {data,error}=await service.rpc('initialize_hashibot_execution_policy',{p_actor:user.id,p_customer:subjectId,p_account:account,p_initial_policy:initialPolicy});
   if(error)return reply({state:'BLOCKED',reason:/^(HASHIBOT_|ACCOUNT_|OWNED_|APPROVED_INITIAL_|AI_ONLY_)/.test(error.message)?error.message:'ACCOUNT_POLICY_INITIALIZATION_FAILED'},409);
   return reply({state:'ASSIGNED',data});
  }
  if(action==='execution_setup_status'){
   const account=String(body.execution_account_id??'');
   const {data:a,error}=await service.from('connected_execution_accounts').select('id,customer_id,policy_overrides,execution_enabled').eq('id',account).eq('customer_id',subjectId).maybeSingle();
   if(error||!a)return reply({state:'BLOCKED',reason:'ACCOUNT_OWNERSHIP_REQUIRED'},403);
   const preferences=executionSetupPreferences(a.policy_overrides?.requested_execution_setup);
   if(!preferences)return reply({state:'BLOCKED',reason:'SAVED_SETUP_SELECTION_REQUIRED'},409);
   const connection=await service.from('provider_connections_safe').select('state').eq('execution_account_id',account).eq('customer_id',subjectId).maybeSingle();
   if(connection.error)return reply({state:'BLOCKED',reason:'PROVIDER_CONNECTION_UNAVAILABLE'},503);
   return reply({state:'LOADED',data:{execution_account_id:a.id,customer_id:a.customer_id,requested_preferences:preferences,connection_state:connection.data?.state??'NOT_STARTED',execution_enabled:a.execution_enabled}});
  }
  if(action==="create_account_draft"){
   const {provider,mode,environment,propPhase,propProgram}=executionDraftRoute(body);
   const key=String(body.idempotency_key??"");
   if(!key||key.length>200)return reply({state:"BLOCKED",reason:"IDEMPOTENCY_KEY_REQUIRED"},422);
   const {data,error}=await service.rpc("create_customer_execution_account",{p_environment:environment,p_customer_id:subjectId,p_provider:provider,p_mode:mode,p_label:safeText(body.display_label||`${provider} setup`,80),p_idempotency_key:key});
   if(error)throw error;
   if(propPhase)await configurePropDraftStage(service,subjectId,String(data.execution_account_id),propPhase,propProgram);
   return reply({state:"DRAFT",data},201);
  }
  if(action==='admin_apply_crypto_aggressive_demo'||action==='admin_apply_tier_preset'||action==='admin_account_strategies'||action==='admin_account_policy'||action==='admin_assign_brain'||action==='admin_account_detail'||action==='admin_account_controls'||action==='admin_strategy_choices'||action==='admin_crypto_demo_preview'){
   const {data:profile,error:roleError}=await service.from('hashibot_profiles').select('role').eq('id',user.id).maybeSingle();
   if(roleError||profile?.role!=='admin')return reply({state:'BLOCKED',reason:'ADMIN_REQUIRED'},403);
   const customer=String(body.customer_id??''),account=String(body.execution_account_id??'');
   const {data:a,error:accountError}=await service.from('connected_execution_accounts').select('*').eq('id',account).eq('customer_id',customer).maybeSingle();
   if(accountError||!a)return reply({state:'BLOCKED',reason:'ACCOUNT_OWNERSHIP_REQUIRED'},403);
   if(action==='admin_crypto_demo_preview'){
    try{return reply({state:'PREVIEW',data:await previewCryptoDemo(a,body)});}catch(e){return reply({state:'BLOCKED',reason:e instanceof Error?e.message:'CRYPTO_DEMO_PREVIEW_FAILED'},409);}
   }
   if(action==='admin_apply_crypto_aggressive_demo'){
    const limits=personalCryptoAggressiveDemoLimits(String(a.provider),String(a.environment),String(a.account_mode));
    if(!limits)return reply({state:'BLOCKED',reason:'CRYPTO_AGGRESSIVE_DEMO_ACCOUNT_REQUIRED'},409);
    const definition=watchedStrategyCatalog().find(d=>d.id===CRYPTO_AGGRESSIVE_PULLBACK)!;
    const [configs,releases,approvals]=await Promise.all([
     service.from('strategy_configs').select('*').eq('strategy_name',definition.legacyName),
     service.from('strategy_release_candidates').select('*').eq('strategy_id',definition.id).eq('state','PROMOTED'),
     service.from('owner_approved_strategy_releases').select('*').eq('strategy_id',definition.id).eq('state','APPROVED'),
    ]);
    const ownerAuthorized=ownerApprovedExecutionReleaseIds(String(a.provider),String(a.environment),String(a.account_mode),approvals.data??[]).includes(definition.id);
    const watched=watchedStrategyCatalog(configs.data??[],releases.data??[],undefined,approvals.data??[]).find(d=>d.id===definition.id);
    if(configs.error||releases.error||approvals.error||!watched?.config.enabled||
       (!watched.config.config_source?.startsWith('measured_release:')&&!ownerAuthorized)||
       !watched.config.allowed_timeframes?.includes('4h')||
       !limits.allowedSymbols.every(symbol=>watched.config.allowed_symbols?.includes(symbol)))
     return reply({state:'BLOCKED',reason:'CURRENT_STRATEGY_AUTHORITY_REQUIRED'},409);
    if(a.policy_overrides?.owner_crypto_personal_trial||a.policy_overrides?.owner_forex_phase3_trial)return reply({state:'BLOCKED',reason:'REPLACE_PRIVATE_TRIAL_WITH_APPROVED_STRATEGIES_FIRST'},409);
    const current=a.policy_overrides?.policy_configuration;
    // Explicit application restores this preset's 2% ceiling even after a manually lowered Growth setting.
    const draft={...a,policy_overrides:{...a.policy_overrides,policy_configuration:{...current,personalRiskProfile:'STANDARD'}}};
    const checked=validateAdminAccountControls(draft,{limits:{...limits,houseMoney:'house-money/v1'}},{actorRole:profile.role});
    const {data,error}=await service.rpc('admin_apply_crypto_aggressive_demo',{
     p_actor:user.id,p_customer:customer,p_account:account,p_policy_version:a.policy_version,
     p_expected_configuration:current??null,p_configuration:checked.configuration,
    });
    if(error)throw error;
    return reply({state:'SAVED',data});
   }
   if(action==='admin_strategy_choices'||action==='admin_account_strategies'||action==='admin_apply_tier_preset'){
    const provider=String(a.provider),environment=String(a.environment),mode=String(a.account_mode);
    const {data:ownerReleases,error:ownerReleaseError}=await service.from('owner_approved_strategy_releases').select('*').eq('state','APPROVED');
    if(ownerReleaseError)return reply({state:'BLOCKED',reason:'OWNER_APPROVED_RELEASE_INVENTORY_UNAVAILABLE'},409);
    const ownerApprovedIds=ownerApprovedExecutionReleaseIds(provider,environment,mode,ownerReleases??[]);
    if(action==='admin_apply_tier_preset'){
     const strategies=validateExecutionStrategySelection(provider,environment,defaultTierStrategies(provider,environment,mode,ownerApprovedIds),[],ownerApprovedIds);
     const {data,error}=await service.rpc('admin_set_owner_approved_strategies',{p_actor:user.id,p_customer:customer,p_account:account,p_expected:body.expected_strategies??[],p_strategies:strategies,p_replace_private_trial:body.replace_private_trial===true});if(error)throw error;return reply({state:'SAVED',data});
    }
    const ownerTrial=user.id===a.customer_id&&provider.toUpperCase()==='BYBIT'&&['demo','live'].includes(environment)&&mode==='PERSONAL';
    if(action==='admin_account_strategies'&&body.owner_trial===true){
     const trial=validateOwnerPersonalTrial(a,user.id,body.strategies,body.risk_pct);
     const {data,error}=await service.rpc('configure_owner_crypto_personal_trial',{p_actor:user.id,p_account:a.id,p_lineup:trial.strategy_lineup,p_risk:trial.risk_pct});
     if(error)return reply({state:'BLOCKED',reason:error.message},409);
     return reply({state:'SAVED',data});
    }
    const privateProfile=!!(a.policy_overrides?.owner_crypto_personal_trial||a.policy_overrides?.owner_forex_phase3_trial);
    if(action==='admin_account_strategies'&&privateProfile&&body.replace_private_trial!==true)return reply({state:'BLOCKED',reason:'PRIVATE_TRIAL_REPLACEMENT_CONFIRMATION_REQUIRED'},409);

    const rawIds=action==='admin_account_strategies'&&Array.isArray(body.strategies)?body.strategies:[];
    const needsRelease=action==='admin_strategy_choices'||environment==='live'||rawIds.some((id:unknown)=>typeof id==='string'&&isExecutionCandidateSelection(id));
    let releasedIds:string[]=[];
    if(needsRelease){
     const {data,error}=await service.from('strategy_release_candidates')
      .select('strategy_id,state,release_kind,immutable_configuration').eq('state','PROMOTED');
     if(error)return reply({state:'BLOCKED',reason:'CURRENT_MEASURED_EXECUTION_RELEASE_REQUIRED'},409);
     releasedIds=selectableEntryReleases(data??[],environment).filter(id=>executionCandidateModeAllowed(id,mode));
     const candidateIds=releasedIds.filter(isExecutionCandidateSelection);
     if(candidateIds.length){
      const {data:configs,error:configError}=await service.from('strategy_configs')
       .select('strategy_name,enabled').in('strategy_name',candidateIds).eq('enabled',true);
      if(configError)return reply({state:'BLOCKED',reason:'EXECUTION_SCANNER_CONFIGURATION_UNAVAILABLE'},409);
      const enabled=new Set(enabledScannerEntryReleases(candidateIds,configs??[]));
      releasedIds=releasedIds.filter(id=>!isExecutionCandidateSelection(id)||enabled.has(id));
     }
    }
    if(action==='admin_strategy_choices')return reply({state:'LOADED',
     data:executionStrategyChoices(provider,environment,releasedIds,ownerApprovedIds).filter(c=>executionCandidateModeAllowed(c.id,mode)),
     released_ids:releasedIds,owner_approved_ids:ownerApprovedIds,availability:(ownerReleases??[]).filter((r:any)=>ownerApprovedIds.includes(r.strategy_id)).map((r:any)=>({strategyId:r.strategy_id,...ownerApprovedAvailability(r)})),owner_trial_choices:ownerTrial?ownerPersonalChoices().map(x=>({id:x.id,label:x.label,market:'CRYPTO',demoOnly:false})):[],owner_trial_available:ownerTrial});
    const strategies=validateExecutionStrategySelection(provider,environment,body.strategies,releasedIds,ownerApprovedIds);
    if(strategies.some(id=>!executionCandidateModeAllowed(id,mode)))
     return reply({state:'BLOCKED',reason:'STRATEGY_ACCOUNT_MODE_MISMATCH'},409);
    if(strategies.some(id=>isExecutionCandidateSelection(id)&&!releasedIds.includes(id)&&!ownerApprovedIds.includes(id)))
     return reply({state:'BLOCKED',reason:'CURRENT_STRATEGY_AUTHORITY_REQUIRED'},409);
    const ownerSelection=strategies.every(id=>ownerApprovedIds.includes(id));
    if(privateProfile&&!ownerSelection)return reply({state:'BLOCKED',reason:'CURRENT_OWNER_APPROVED_SELECTION_REQUIRED'},409);
    const {data,error}=await service.rpc(ownerSelection?'admin_set_owner_approved_strategies':'admin_set_account_strategies',{p_actor:user.id,p_customer:customer,p_account:account,p_expected:body.expected_strategies??[],p_strategies:strategies,...(ownerSelection?{p_replace_private_trial:body.replace_private_trial===true}:{})});
    if(error)throw error;
    return reply({state:'SAVED',data});
   }
   if(action==='admin_account_controls'&&Object.hasOwn(body,'firm_profile')){
    if(body.firm_profile===CFT_BYBIT_PROGRAM){
     if(!Number.isSafeInteger(body.expected_ai_version)||(body.expected_ai_version as number)<1)return reply({state:'BLOCKED',reason:'AI_ACCOUNT_POLICY_VERSION_CONFLICT'},409);
     const setup=buildCftBybitProgramSetup(a,body.account_stage,body.stage_starting_balance);
     const {data,error}=await service.rpc('admin_set_ai_exchange_prop_program',{p_actor:user.id,p_customer:customer,p_account:account,p_expected_version:body.expected_ai_version,p_setup:setup});
     if(error)return reply({state:'BLOCKED',reason:error.message},409);
     return reply({state:'SAVED',data});
    }
    const instant=body.demo_product==='INSTANT';
    const selectionAuthority={actorAuthorized:profile.role==='admin'};
    const base=buildCell47AccountSelection(a,body.firm_profile,body.account_stage,body.stage_starting_balance,instant?undefined:body.strategy_lineup,user.id,false,selectionAuthority);
    const picked=instant?validateDemoPropSelection(a,base,body.strategy_lineup,true,user.id,selectionAuthority):base;
    const {data,error}=await service.rpc('admin_set_cell47_account_controls',{p_actor:user.id,p_customer:customer,p_account:account,p_rules:picked});
    if(error)return reply({state:'BLOCKED',reason:error.message},409);
    return reply({state:'SAVED',data});
   }
   if(action==='admin_account_controls'){const now=new Date().toISOString(),selected=personalRiskProfile((body.limits as {personalRiskProfile?:unknown}|undefined)?.personalRiskProfile??a.policy_overrides?.policy_configuration?.personalRiskProfile),history=selected==='SMART_GROWTH'?await loadSmartGrowthHistory(service,customer,account,String(a.provider),now):undefined;const checked=validateAdminAccountControls(a,body,{actorRole:profile.role,forwardHistory:history,evaluatedAt:now});const {data,error}=await service.rpc('admin_set_account_controls',{p_actor:user.id,p_customer:customer,p_account:account,p_configuration:checked.configuration,p_prop_rules:checked.propRules});if(error)throw error;return reply({state:'SAVED',data});}
   if(action==='admin_account_detail')return reply({state:'LOADED',data:await loadAccountOperationsDetail(service,customer,account)});
   if(action==='admin_account_policy'){
    const {data,error}=await service.from('account_brain_assignments').select('id,brain_family,policy_version,risk_preference,strategy_permissions').eq('customer_id',customer).eq('execution_account_id',account).is('superseded_at',null).maybeSingle();
    if(error)throw error;return reply({state:data?'ASSIGNED':'NOT_ASSIGNED',data:data?{assignmentId:data.id,family:data.brain_family,version:data.policy_version,risk:Number(data.risk_preference),strategies:data.strategy_permissions}:null});
   }
   const validated=validateBrainPreferences(String(a.provider).startsWith('MT5')?'MT5':String(a.provider).toUpperCase(),String(a.account_mode).startsWith('PROP')?'PROP':'PERSONAL',body.risk,body.strategies);
   const {data,error}=await service.rpc('admin_assign_customer_account_brain',{p_actor_id:user.id,p_customer_id:customer,p_account_id:account,p_risk:validated.risk,p_strategies:validated.strategies,p_idempotency_key:String(body.idempotency_key??''),p_policy:onboardingAccountPolicy(String(a.provider),String(a.account_mode))});
   if(error)throw error;return reply({state:'ASSIGNED',data});
  }
  if(action==="assign_brain"){const account=String(body.execution_account_id),a=await owns(account);if(!a)return reply({state:"BLOCKED",reason:"ACCOUNT_OWNERSHIP_REQUIRED"},403);const validated=validateBrainPreferences(String(a.provider).toLowerCase().startsWith("mt5")?"MT5":String(a.provider).toUpperCase(),String(a.account_mode).startsWith("PROP")?"PROP":"PERSONAL",body.risk,body.strategies);const key=String(body.idempotency_key??"");if(!key||key.length>300)return reply({state:"BLOCKED",reason:"IDEMPOTENCY_KEY_REQUIRED"},422);const{data,error}=await service.rpc("assign_customer_account_brain",{p_customer_id:subjectId,p_account_id:account,p_risk:validated.risk,p_strategies:validated.strategies,p_idempotency_key:key,p_policy:onboardingAccountPolicy(String(a.provider),String(a.account_mode))});if(error)throw error;return reply({state:"ASSIGNED",data})}
  if(action==='account_detail'){const account=String(body.execution_account_id??'');if(!await owns(account))return reply({state:'BLOCKED',reason:'ACCOUNT_OWNERSHIP_REQUIRED'},403);return reply({state:'LOADED',data:await loadAccountOperationsDetail(service,subjectId,account)})}
  if(action==="account_policy"){const account=String(body.execution_account_id),a=await owns(account);if(!a)return reply({state:"BLOCKED",reason:"ACCOUNT_OWNERSHIP_REQUIRED"},403);const{data,error}=await service.from("account_brain_assignments").select("id,brain_family,policy_version,risk_preference,strategy_permissions").eq("customer_id",subjectId).eq("execution_account_id",account).is("superseded_at",null).maybeSingle();if(error)throw error;return reply({state:data?"ASSIGNED":"NOT_ASSIGNED",data:data?{assignmentId:data.id,family:data.brain_family,version:data.policy_version,risk:Number(data.risk_preference),strategies:data.strategy_permissions}:null})}
  if(action==="acknowledge_risk"){const account=body.execution_account_id?String(body.execution_account_id):null;if(account&&!await owns(account))return reply({state:"BLOCKED",reason:"ACCOUNT_OWNERSHIP_REQUIRED"},403);const {error}=await service.from("risk_acknowledgements").upsert({customer_id:subjectId,execution_account_id:account,version:String(body.version??"2026.09")},{onConflict:"customer_id,execution_account_id,version"});if(error)throw error;return reply({state:"ACKNOWLEDGED"})}
  if(["create_pairing","pairing_status","revoke_pairing","rotate_credentials","revoke_credentials","refresh_readiness"].includes(action)){const account=String(body.execution_account_id),a=await owns(account);if(!a)return reply({state:"BLOCKED",reason:"ACCOUNT_OWNERSHIP_REQUIRED"},403);if(action==="create_pairing"){if(!String(a.provider).toLowerCase().startsWith("mt5")||!["demo","live"].includes(String(a.environment)))return reply({state:"BLOCKED",reason:"MT5_DEMO_REQUIRED"},422);const raw=String(crypto.getRandomValues(new Uint32Array(1))[0]).padStart(10,"0").slice(0,10),hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(raw)))).map(x=>x.toString(16).padStart(2,"0")).join("");const {data:c}=await service.from("provider_connections").select("id").eq("execution_account_id",account).eq("customer_id",subjectId).maybeSingle();if(!c)return reply({state:"READY_FOR_CONFIGURATION",reason:"PROVIDER_CONNECTION_DRAFT_REQUIRED"},409);await service.from("hashibridge_pairing_codes").update({revoked_at:new Date().toISOString()}).eq("execution_account_id",account).is("used_at",null);const expires=new Date(Date.now()+10*60_000).toISOString();const {error}=await service.from("hashibridge_pairing_codes").insert({customer_id:subjectId,execution_account_id:account,connection_id:c.id,code_hash:hash,expires_at:expires});if(error)throw error;await audit("PAIRING_CODE_CREATED",account,{expires_at:expires});return reply({state:"AWAITING_PAIRING",data:{code:raw,expires_at:expires}})}if(action==="revoke_pairing"){await service.from("hashibridge_pairing_codes").update({revoked_at:new Date().toISOString()}).eq("execution_account_id",account).is("used_at",null);await service.from("provider_connections").update({state:"DISCONNECTED",bridge_identity:null,last_heartbeat_at:null,safe_error_code:"PAIRING_REVOKED",updated_at:new Date().toISOString()}).eq("execution_account_id",account).eq("customer_id",subjectId);await service.from("connected_execution_accounts").update({execution_enabled:false,provider_health:"not_configured",last_error:"PAIRING_REVOKED"}).eq("id",account).eq("customer_id",subjectId);await audit("PAIRING_REVOKED",account);return reply({state:"REVOKED"})}if(action==="revoke_credentials"&&!String(a.provider).toLowerCase().startsWith("mt5")){const{error}=await service.rpc("revoke_phase_n_customer_credentials",{p_customer_id:subjectId,p_account_id:account});if(error)throw error;await audit("CRYPTO_CREDENTIAL_REVOKED",account,{provider:String(a.provider).toUpperCase()});return reply({state:"DISCONNECTED"})}if(action==="pairing_status"){const {data}=await service.from("provider_connections_safe").select("state,bridge_version,last_heartbeat_at,safe_error_code").eq("execution_account_id",account).maybeSingle();return reply({state:String(data?.state??"NOT_STARTED"),data:data??{}})}if(action==="refresh_readiness"){const {data}=await service.from("execution_readiness_projections").select("state,reasons,required_action,calculated_at").eq("execution_account_id",account).maybeSingle();return reply({state:String(data?.state??"DRAFT"),data:data??{reasons:["READINESS_NOT_CALCULATED"]}})}await service.from("provider_connections").update({state:action==="revoke_credentials"?"DISCONNECTED":"ROTATION_REQUIRED",secret_reference:null,updated_at:new Date().toISOString()}).eq("execution_account_id",account).eq("customer_id",subjectId);await audit(action.toUpperCase(),account);return reply({state:action==="revoke_credentials"?"DISCONNECTED":"ROTATION_REQUIRED"})}
  if(action==="submit_credentials"){const account=String(body.execution_account_id),a=await owns(account),provider=String(body.provider);if(!a||String(a.provider).toUpperCase()!==provider)return reply({state:"BLOCKED",reason:"ACCOUNT_OWNERSHIP_REQUIRED"},403);if(!["BINANCE","BYBIT"].includes(provider))return reply({state:"BLOCKED",reason:"SANDBOX_ENVIRONMENT_REQUIRED"},422);if((Deno.env.get("PHASE_H_SECRET_ADAPTER")??"SUPABASE_VAULT")!=="SUPABASE_VAULT"||Deno.env.get("PHASE_H_PROVIDER_VERIFICATION")==="DISABLED")return reply({state:"READY_FOR_CONFIGURATION",reason:"SECURE_CREDENTIAL_VERIFICATION_NOT_CONFIGURED"},503);const credentials=body.credentials as Record<string,unknown>;const result=await verifyAndPersistCustomerCredential({customerId:subjectId,accountId:account,provider:provider.toLowerCase() as "binance"|"bybit",environment:String(a.environment),credential:{apiKey:String(credentials?.apiKey??""),apiSecret:String(credentials?.apiSecret??""),allowDemoWriteProbe:body.allow_demo_write_probe===true},store:{async knownBinding(){const [{data:bindingAccount},{data:connection}]=await Promise.all([service.from('connected_execution_accounts').select('provider_account_identity,credentials_verified_at').eq('id',account).eq('customer_id',subjectId).maybeSingle(),service.from('provider_connections').select('capabilities').eq('execution_account_id',account).eq('customer_id',subjectId).maybeSingle()]);return bindingAccount?.credentials_verified_at&&connection?.capabilities?.credential_fingerprint?{identity:bindingAccount.provider_account_identity,fingerprint:connection.capabilities.credential_fingerprint,kind:connection.capabilities.identity_kind??'NATIVE_ACCOUNT'}:null},async persist(i){const{data,error}=await service.rpc("store_phase_n_customer_credentials",{p_customer_id:i.customerId,p_account_id:i.accountId,p_provider:i.provider,p_secret_json:i.secretJson,p_identity:i.verification.discovered_account_identity,p_capabilities:{trading:i.verification.trading_permission,withdrawal:i.verification.withdrawal_permission,verified:i.verification.connection_verified,identity_kind:i.verification.identity_kind??'NATIVE_ACCOUNT',credential_fingerprint:i.verification.credential_fingerprint??null,native_account_uid:i.verification.native_account_uid??null}});if(error)throw error;return String(data)}}});await audit("CRYPTO_CREDENTIAL_CONNECTED",account,{provider});return reply({state:"CONNECTED",data:{...result,report_refresh:await refreshProviderReport(account)}})}
  if(action==="create_support_request"){const account=String(body.execution_account_id??""),authorized=account?await owns(account):null;if(!authorized)return reply({state:"BLOCKED",reason:"VERIFIED_EXECUTION_ENTITLEMENT_REQUIRED"},403);const {data:binding}=await service.from("execution_entitlement_bindings").select("id").eq("execution_account_id",account).eq("customer_id",subjectId).eq("state","ACTIVE").maybeSingle();if(!binding)return reply({state:"BLOCKED",reason:"VERIFIED_EXECUTION_ENTITLEMENT_REQUIRED"},403);const {data,error}=await service.from("assisted_setup_requests").insert({customer_id:subjectId,execution_account_id:account,provider:String(body.provider),setup_stage:safeText(body.setup_stage,80),issue_category:String(body.issue_category),customer_message:safeText(body.customer_message),preferred_contact_time:safeText(body.preferred_contact_time,100),authorized_support_access:Boolean(body.authorized_support_access)}).select("id,support_state").single();if(error)throw error;await audit("ASSISTED_SETUP_REQUESTED",account,{issue_category:body.issue_category});return reply({state:"OPEN",data},201)}
  if(action==="request_additional_account"){
   let preferences;try{preferences=validateExecutionSetupRequest(body.preferences);}catch{return reply({state:'BLOCKED',reason:'INVALID_SETUP_PREFERENCES'},422);}
   const {data,error}=await service.rpc('request_hashibot_execution_setup',{p_customer:subjectId,p_preferences:preferences});
   if(error)throw error;
   return reply({state:data.state,data},data.reused?200:201);
  }
  return reply({state:"BLOCKED",reason:"UNSUPPORTED_ACTION"},400);
 }catch(error){console.error("phase_h_authority_safe_failure",action);const code=error instanceof Error?error.message:"";const safe=["SENSITIVE_CONTENT_REJECTED","WITHDRAWAL_PERMISSION_REJECTED","TRADING_PERMISSION_REQUIRED","PROVIDER_VERIFICATION_FAILED","UNSAFE_PREFERENCE","INVALID_ONBOARDING_PREFERENCES","UNSUPPORTED_PROVIDER_MODE","INVALID_ACCOUNT_STRATEGY_SELECTION","provider_environment_mismatch","PROP_ACCOUNT_REQUIRED","PROP_SETUP_PHASE_REQUIRED","CUSTOMER_PROVIDER_IDENTITY_UNVERIFIED","EMPTY_DEDICATED_DEMO_ACCOUNT_REQUIRED","DEMO_WRITE_PERMISSION_CONFIRMATION_REQUIRED","PROVIDER_IDENTITY_CHANGED_CREATE_SEPARATE_ACCOUNT","ACCOUNT_MUST_BE_CONFIRMED_FLAT"].includes(code)?code:"SAFE_AUTHORITY_ERROR";return reply({state:"BLOCKED",reason:safe},400)}
});
