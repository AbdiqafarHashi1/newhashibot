import {assertAiPolicyAccountScope,parseAiExecutionAccountPolicy} from './ai-execution-account-policy.ts';
import {AI_SPOT_IDENTITY,AI_SPOT_BASIS} from './ai-opportunity-feed.ts';
import {createSignalForexReader} from './signal-forex-feed.ts';
import {createConfiguredSignalForexReader} from './signal-forex-settings.ts';
import type {PersonalCapitalApproval} from './personal-capital-envelope.ts';
import {loadAiConsumerCatalog} from './ai-consumer-catalog.ts';
import {readCurrentAiBaseline} from './ai-baseline-refresh.ts';
import {AI_PERSONAL_DEMO_RISK_PROFILE,buildAiPersonalDemoCapitalLimits} from './ai-personal-demo-risk.ts';
const uuid=(x:unknown)=>typeof x==='string'&&/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(x);
const num=(x:unknown,min:number,max:number)=>typeof x==='number'&&Number.isFinite(x)&&x>=min&&x<=max;
/** Limits are operator choices. The baseline, scope, actor and timestamps are server-owned. */
export function validateAiCapitalLimits(value:unknown):Omit<PersonalCapitalApproval,'scope'|'approvalId'|'approvedBy'|'approvedAt'|'baselineId'|'baselineAt'|'baselineCashBalanceAmount'>{
 const p=value as Record<string,number>;
 if(!p||typeof p!=='object'||Array.isArray(p))throw Error('PERSONAL_CAPITAL_LIMITS_REQUIRED');
 const bounds:Record<string,[number,number]>={approvedPrincipalAmount:[.01,1e9],riskPerTradePct:[.01,5],profitReinvestmentFraction:[0,1],maximumTradingCapitalAmount:[.01,1e9],hardPerTradeRiskAmount:[.01,1e8],hardPortfolioRiskAmount:[.01,1e8],hardDailyLossAmount:[.01,1e8],maximumMarginUtilizationPct:[1,100],minimumFreeMarginReservePct:[0,100],maximumCryptoLeverage:[1,1000],maximumGrossExposureMultiple:[.01,100],maximumConcurrentPositions:[1,20]};
 if(Object.entries(bounds).some(([k,[min,max]])=>!num(p[k],min,max))||!Number.isInteger(p.maximumConcurrentPositions)||p.hardPerTradeRiskAmount>p.hardPortfolioRiskAmount||p.maximumTradingCapitalAmount<p.approvedPrincipalAmount||p.maximumMarginUtilizationPct+p.minimumFreeMarginReservePct>100)throw Error('PERSONAL_CAPITAL_LIMITS_INVALID');
 for(const key of ['maximumPortfolioRiskPct','maximumDailyLossPct'])if(p[key]!==undefined&&!num(p[key],.01,100))throw Error('PERSONAL_CAPITAL_LIMITS_INVALID');
 return Object.fromEntries([...Object.keys(bounds),...['maximumPortfolioRiskPct','maximumDailyLossPct'].filter(k=>p[k]!==undefined)].map(k=>[k,p[k]])) as ReturnType<typeof validateAiCapitalLimits>;
}
function safeError(error:any,fallback:string){const message=String(error?.message??'');return /^(?:AI_|ACCOUNT_|CURRENT_|KNOWN_|OWNED_|PERSONAL_|PROVIDER_|REVIEWED_|ADMIN_)[A-Z_]+$/.test(message)?message:fallback;}
/** phase-o-agents authenticates and checks administrator status before this handler.
 * Every mutating RPC repeats actor/ownership/CAS checks. No provider orders are sent. */
export async function handleAiExecutionAdminAction(db:any,actor:string,body:Record<string,any>){
 if(!uuid(actor)||!uuid(body.customer_id)||!uuid(body.execution_account_id))throw Error('ACCOUNT_SCOPE_REQUIRED');
 const baselineAction=body.action==='AI_EXECUTION_BASELINE_PREVIEW'||body.action==='CONFIRM_AI_EXECUTION_BASELINE';
 const account=await db.from('connected_execution_accounts').select('id,customer_id,provider,provider_account_identity,account_id,environment,account_mode,policy_version,policy_overrides,runtime_control,execution_enabled,provider_health,last_synchronized_at'+(baselineAction?',execution_instance_id,credential_ref,enabled,monitor_enabled,credentials_verified_at,launch_archived_at':'')).eq('id',body.execution_account_id).eq('customer_id',body.customer_id).maybeSingle();
 if(account.error||!account.data)throw Error('ACCOUNT_OWNERSHIP_REQUIRED');const a=account.data;
 const policy=parseAiExecutionAccountPolicy(a.policy_overrides?.ai_execution);
 if(body.action==='AI_EXECUTION_OVERVIEW'){
  const [roster,reviews,proofs,cycles,catalog,sampling]=await Promise.all([
   db.from('ai_opportunity_roster').select('market,symbol,source_symbol,enabled,position').order('position'),
   db.from('ai_account_objective_reviews').select('id,signal_id,review,observed_at').eq('customer_id',a.customer_id).eq('execution_account_id',a.id).order('observed_at',{ascending:false}).limit(15),
   db.from('account_policy_evidence').select('id,symbol,observed_at,capabilities,ai_evidence').eq('customer_id',a.customer_id).eq('execution_account_id',a.id).order('observed_at',{ascending:false}).limit(200),
   db.from('prop_profit_cycles').select('id,cycle_number,state,baseline_balance,target_pct,program_id,program_version,baseline_observed_at,provider_review,provider_reward_confirmation').eq('customer_id',a.customer_id).eq('execution_account_id',a.id).order('cycle_number',{ascending:false}).limit(1),
   loadAiConsumerCatalog(db).catch(()=>null),
   db.rpc('admin_ai_demo_signal_mirror_status',{p_actor:actor,p_account:a.id}),
  ]);
  if(roster.error||reviews.error||proofs.error||cycles.error||sampling.error)throw Error('AI_ACCOUNT_OVERVIEW_UNAVAILABLE');
  const forex=policy.market==='forex'?await createConfiguredSignalForexReader(db):createSignalForexReader(db),seen=new Set<string>(),proposals:any[]=[];
  for(const proof of proofs.data??[]){
   const r=roster.data?.find((r:any)=>r.market===policy.market&&r.symbol===proof.symbol),q=proof.ai_evidence?.quote,providerSymbol=proof.capabilities?.provider_symbol;
   if(!r||!q||!providerSymbol||seen.has(r.symbol)||(r.market==='forex'&&forex.configurationError))continue;seen.add(r.symbol);
   proposals.push({sourceProvider:r.market==='crypto'?'BINANCE':forex.provider,sourceIdentity:r.market==='crypto'?AI_SPOT_IDENTITY:forex.identity,sourcePriceBasis:r.market==='crypto'?AI_SPOT_BASIS:forex.priceBasis,sourceInstrumentType:r.market==='crypto'?'SPOT':'FOREX_CFD',executionProvider:String(a.provider).toUpperCase(),executionIdentity:q.identity,executionPriceBasis:q.priceBasis,executionInstrumentType:q.instrumentType,sourceCurrency:r.market==='crypto'?'USDT':r.symbol.slice(-3),executionCurrency:q.quoteCurrency,sourceSymbol:r.source_symbol,providerSymbol,maximumBasisBps:20});
  }
  return {state:'LOADED',account:a,policy,demo_signal_sampling:sampling.data,roster:roster.data,reviews:reviews.data,cycle:cycles.data?.[0]??null,mapping_proposals:proposals,consumer_profile_catalog:catalog,evidence:proofs.data?.[0]?{observed_at:proofs.data[0].observed_at,unavailable_reasons:proofs.data[0].ai_evidence?.unavailableReasons??[]}:null};
 }
 if(body.action==='AI_EXECUTION_BASELINE_PREVIEW'){
  return {state:'LOADED',snapshot:await readCurrentAiBaseline(db,a)};
 }
 if(!Number.isSafeInteger(body.expected_version)||body.expected_version!==policy.version)throw Error('AI_ACCOUNT_POLICY_VERSION_CONFLICT');
 if(body.action==='CONFIGURE_AI_DEMO_SIGNAL_MIRROR'){
  if(typeof body.enabled!=='boolean'||typeof body.reference!=='string')throw Error('AI_DEMO_SIGNAL_MIRROR_REFERENCE_REQUIRED');
  const r=await db.rpc('configure_ai_demo_signal_mirror',{p_actor:actor,p_account:a.id,p_enabled:body.enabled,p_expected_ai_version:policy.version,p_reference:body.reference});
  if(r.error||!r.data)throw Error(safeError(r.error,'AI_DEMO_SIGNAL_MIRROR_SAVE_UNAVAILABLE'));return{state:'SAVED',...r.data};
 }
 if(body.action==='SAVE_AI_EXECUTION_POLICY'){
  const next=parseAiExecutionAccountPolicy(body.policy);assertAiPolicyAccountScope(next,a);
  if(next.version!==policy.version+1)throw Error('AI_ACCOUNT_POLICY_VERSION_CONFLICT');
  if(JSON.stringify(next.personal_capital)!==JSON.stringify(policy.personal_capital))throw Error('AI_CAPITAL_BASELINE_SETUP_REQUIRED');
  if((next.risk_profile??'STANDARD')!==(policy.risk_profile??'STANDARD'))throw Error('AI_CAPITAL_BASELINE_SETUP_REQUIRED');
  if(next.program_terms){
   if(next.program_terms.accountId!==a.id||next.program_terms.customerId!==a.customer_id||next.program_terms.policyVersion!==a.policy_version)throw Error('AI_ACCOUNT_OFFICIAL_PROGRAM_SCOPE_REQUIRED');
   next.program_terms.verifiedBy=actor;next.program_terms.verifiedAt=new Date().toISOString();
  }
  const r=await db.rpc('admin_set_ai_execution_controls',{p_actor:actor,p_customer:a.customer_id,p_account:a.id,p_expected_version:policy.version,p_policy:next});
  if(r.error||!r.data)throw Error(safeError(r.error,'AI_ACCOUNT_POLICY_SAVE_UNAVAILABLE'));return {state:'SAVED',...r.data};
 }
 if(body.action==='CONFIRM_AI_EXECUTION_BASELINE'){
  const setup=body.setup;
  if(!setup||setup.reviewed!==true||typeof setup.reference!=='string'||!setup.reference.trim()||setup.reference.length>1000||setup.baseline_credit_amount!==undefined&&!num(setup.baseline_credit_amount,0,1e9))throw Error('REVIEWED_PROVIDER_BASELINE_REFERENCE_REQUIRED');
  const riskProfile=setup.risk_profile??policy.risk_profile??'STANDARD';
  if(!['STANDARD',AI_PERSONAL_DEMO_RISK_PROFILE].includes(riskProfile))throw Error('AI_ACCOUNT_RISK_PROFILE_INVALID');
  const demoVenue=String(a.provider).toUpperCase()==='BYBIT'&&a.environment==='demo'||String(a.provider).toUpperCase()==='BINANCE'&&a.environment==='testnet'&&a.customer_id===actor;
  if(riskProfile===AI_PERSONAL_DEMO_RISK_PROFILE&&(a.account_mode!=='PERSONAL'||!demoVenue||policy.source!=='AI_ONLY'||policy.market!=='crypto'))throw Error('AI_ACCOUNT_RISK_PROFILE_SCOPE_REQUIRED');
  const personalCapital=a.account_mode==='PERSONAL'?validateAiCapitalLimits(setup.personal_capital):null;
  if(riskProfile===AI_PERSONAL_DEMO_RISK_PROFILE){
   const expected=buildAiPersonalDemoCapitalLimits(personalCapital!.approvedPrincipalAmount,personalCapital!.maximumTradingCapitalAmount);
   if(Object.entries(expected).some(([key,value])=>(personalCapital as Record<string,unknown>)[key]!==value))throw Error('AI_ACCOUNT_RISK_PROFILE_LIMITS_REQUIRED');
  }
  const clean={reviewed:true,reference:setup.reference.trim(),baseline_credit_amount:setup.baseline_credit_amount,new_cycle:setup.new_cycle===true,...(a.account_mode==='PERSONAL'?{personal_capital:personalCapital,risk_profile:riskProfile}:{phase:setup.phase,program_id:setup.program_id,program_version:setup.program_version})};
  // Reviewing the capital draft can outlast a monitor interval. Obtain a new
  // native observation before the existing transactional confirmation checks.
  await readCurrentAiBaseline(db,a);
  const r=await db.rpc('admin_confirm_ai_execution_baseline',{p_actor:actor,p_customer:a.customer_id,p_account:a.id,p_expected_version:policy.version,p_setup:clean});
  if(r.error||!r.data)throw Error(safeError(r.error,'AI_ACCOUNT_BASELINE_SAVE_UNAVAILABLE'));return r.data;
 }
 throw Error('AI_ACCOUNT_ACTION_UNKNOWN');
}
