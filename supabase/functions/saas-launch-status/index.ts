import {loadSignalRuntimeSettings,resolveSignalRuntimeSettings,signalRuntimeEnvironment} from '../_shared/signal-runtime-settings.ts';
import {signalServiceEnvironment,SIGNAL_SERVICE_FIELDS} from '../_shared/signal-service-settings.ts';
import {paypalConfig} from '../_shared/paypal-adapter.ts';
import {COMMERCE_FIELDS,commerceEnvironment} from '../_shared/commerce-provider-settings.ts';
import {authorizeLaunchInspection,launchRuntimePresence} from '../_shared/launch-diagnostics.ts';
import {createClient} from 'npm:@supabase/supabase-js@2';
import {whopRuntimeConfig} from '../_shared/whop-runtime.ts';
const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,apikey,content-type,x-client-info','Access-Control-Allow-Methods':'POST,OPTIONS','Content-Type':'application/json','Cache-Control':'no-store'};
const reply=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers});
Deno.serve(async req=>{
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers});if(req.method!=='POST')return reply({error:'METHOD_NOT_ALLOWED'},405);
 const db=createClient(Deno.env.get('SUPABASE_URL')??'',Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')??'',{auth:{persistSession:false}}),token=(req.headers.get('Authorization')??'').replace(/^Bearer\s+/i,'');
 const authorization=await authorizeLaunchInspection(token,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')??'',{
  async userForToken(value){const {data,error}=await db.auth.getUser(value);return error?null:data.user;},
  async roleForUser(id){const {data,error}=await db.from('hashibot_profiles').select('role').eq('id',id).maybeSingle();return error?null:data?.role??null;},
 });
 if(!authorization.ok)return reply({error:authorization.error},authorization.status);
 const requests=[
  ['conditionalTracks',()=>db.rpc('conditional_service_overview')],
  ['strategyCoverage',()=>db.rpc('watched_strategy_coverage')],
  ['assetWatch',()=>db.from('conditional_asset_watch').select('symbol,timeframe,market,state,checked_at,last_closed_at,error').order('symbol').limit(80)],
  ['scanner',()=>db.from('scanner_config').select('is_enabled,min_signal_grade').eq('id',1).maybeSingle()],
  ['telegram',()=>db.from('telegram_audience_configuration').select('audience,enabled,bot_permission_verified_at,join_mode')],
  ['paymentConnections',()=>db.from('commerce_provider_configuration').select('provider,revision,verified_revision,verified_products,enabled,verified_at')],
  ['prices',()=>db.from('commerce_product_prices').select('product_code,provider,currency,amount_minor,configured,fixed_period_days').eq('active',true)],
  ['releases',()=>db.from('strategy_release_candidates').select('id,strategy_id,promoted_at').eq('state','PROMOTED')],
  ['workers',()=>db.from('phase_p_worker_control').select('stop_new_work,daily_job_limit,daily_slice_limit').maybeSingle()],
  ['recentWorkerEvidence',()=>db.from('portable_jobs').select('kind,status,heartbeat_at,safe_error').order('created_at',{ascending:false}).limit(5)],
  ['scannerRuns',()=>db.from('scanner_runs').select('id,started_at,status').order('started_at',{ascending:false}).limit(5)],
  ['publicationQueue',()=>db.from('canonical_reporting_operations').select('id,entity_type,destination,status,attempt_count,last_error,created_at').order('created_at',{ascending:false}).limit(30)],
  ['intelligence',()=>db.from('intelligence_events').select('event_id,event_type,status,created_at').order('created_at',{ascending:false}).limit(10)],
  ['paymentAttempts',()=>db.from('commerce_payment_attempts').select('id,provider,state,provider_state,reason_code,requested_at').order('requested_at',{ascending:false}).limit(30)],
  ['vipEntitlements',()=>db.from('phase_h_entitlements').select('id,state,valid_until').eq('product_code','VIP_SIGNALS').limit(100)],
  ['vipMembership',()=>db.from('telegram_memberships').select('audience,state,last_verified_at,safe_error').order('updated_at',{ascending:false}).limit(100)],
  ['conversionEvents',()=>db.from('phase_o_attribution_events').select('event_type,audience,occurred_at').order('occurred_at',{ascending:false}).limit(30)],
  ['accounts',()=>db.from('execution_accounts_safe').select('id,provider,environment,account_mode,phase_h_asset_class,policy_overrides,execution_enabled,phase_h_certification_status,runtime_control,provider_health,last_synchronized_at').order('created_at',{ascending:false}).limit(20)]
 ] as const;
 const checks=await Promise.all(requests.map(async([name,query])=>{try{const {data,error}=await query();return {name,state:error?'UNAVAILABLE':'LOADED',data:error?null:data}}catch{return{name,state:'UNAVAILABLE',data:null}}}));
 let paymentConfigurationState='LOADED',signalConfigurationState='LOADED';
 const signalKeys=new Set<string>(Object.values(SIGNAL_SERVICE_FIELDS).flat());
 let signalEnv:(key:string)=>string|undefined=key=>signalKeys.has(key)?undefined:Deno.env.get(key);
 try{signalEnv=await signalServiceEnvironment(db,key=>Deno.env.get(key));}catch{signalConfigurationState='UNAVAILABLE';}
 let signalRuntimeState='LOADED';
 const signalRuntime=await loadSignalRuntimeSettings(db,signalEnv).catch(()=>{signalRuntimeState='UNAVAILABLE';return resolveSignalRuntimeSettings(null,()=>undefined);});
 signalEnv=signalRuntimeEnvironment(signalRuntime,signalEnv);
 const paymentKeys=new Set<string>(Object.values(COMMERCE_FIELDS).flat());
 let get:(key:string)=>string|undefined=key=>paymentKeys.has(key)?undefined:signalEnv(key);
 try{get=await commerceEnvironment(db,signalEnv);}catch{paymentConfigurationState='UNAVAILABLE';}
 const configured=(names:string[])=>names.every(n=>Boolean(get(n))),whop=whopRuntimeConfig(get),paypal=paypalConfig(get);
 const promoted=checks.find(c=>c.name==='releases'),strategyCount=Array.isArray(promoted?.data)?promoted.data.length:0;
 return reply({release1:{salesState:get('RELEASE1_SALES_ENABLED')==='true'?'ACTIVATION_REQUESTED_VERIFICATION_REQUIRED':'DISABLED',strategyState:promoted?.state!=='LOADED'?'UNAVAILABLE':strategyCount?'MEASURED_RELEASE_RECORDED':'BLOCKED_NO_CERTIFIED_STRATEGY',promotedStrategies:strategyCount,analysisServiceEnabled:signalRuntimeState==='LOADED'&&signalRuntime.lane!=='OFF',analysisServiceVerified:Deno.env.get('RELEASE1_ANALYSIS_SERVICE_VERIFIED')==='true',scope:'SIGNALS_AND_ACCOUNT_EXECUTION',evidenceNote:'Loaded rows are recorded observations, not proof of current worker health. Queries are bounded.'},observedAt:new Date().toISOString(),checks,runtimeConfiguration:launchRuntimePresence(signalEnv),configuration:{signalRuntime:{state:signalRuntimeState,...signalRuntime},signalStore:{state:signalConfigurationState},paymentStore:{state:paymentConfigurationState},paypal:{credentialsPresent:Boolean(paypal),merchantIdPresent:Boolean(get('PAYPAL_MERCHANT_ID')),webhookIdPresent:Boolean(get('PAYPAL_WEBHOOK_ID')),businessApprovalConfirmed:paypal?.businessApproved??false,environment:paypal?.environment??'unconfigured',checkoutType:'STANDARD_HOSTED_ONE_OFF',cardAvailability:'PAYPAL_ELIGIBILITY_DEPENDENT',purchaseTestRequired:true},whop:{credentialsPresent:Boolean(whop),vipPlanPresent:Boolean(whop?.planIds.VIP_SIGNALS),executionPlanPresent:Boolean(whop?.planIds.FOUNDING_AUTO_EXECUTION),environment:whop?.environment??'unconfigured'},mpesa:{credentialsPresent:configured(['DARAJA_CONSUMER_KEY','DARAJA_CONSUMER_SECRET','DARAJA_SHORT_CODE','DARAJA_PASSKEY','DARAJA_CALLBACK_URL']),transactionType:get('DARAJA_TRANSACTION_TYPE')??'CustomerPayBillOnline',destinationPresent:Boolean(get('DARAJA_PARTY_B')),environment:get('DARAJA_ENVIRONMENT')??'sandbox'},telegram:{credentialsPresent:configured(['TELEGRAM_BOT_TOKEN','TELEGRAM_WEBHOOK_SECRET','TELEGRAM_WORKER_SECRET'])},customerCredentials:{vaultAdapter:(Deno.env.get('PHASE_H_SECRET_ADAPTER')??'SUPABASE_VAULT')==='SUPABASE_VAULT',verificationEnabled:Deno.env.get('PHASE_H_PROVIDER_VERIFICATION')!=='DISABLED'}},executionReadiness:'VERIFY_EACH_CONNECTED_ACCOUNT',certification:'CONFIGURATION_AND_RECORDED_EVIDENCE_ONLY'});
});
