import {readFile} from 'node:fs/promises';
import type {PGlite} from '@electric-sql/pglite';
import {createAiExecutionDatabase,owner} from './authority.database.fixtures.ts';
import {SOURCE_AT,iso,observation,opportunityResponse,opportunityConsumerOptions} from '../aiPolicy/aiOpportunity.fixtures.ts';
import {preProfileAiOpportunityEvidenceScope} from '../aiPolicy/aiOpportunity.database.fixtures.ts';
import {buildAiOpportunityInput,opportunityPlansFromResponse,aiOpportunityEvidenceScope,type AiOpportunityInput,type AiOpportunityPolicy} from '../../supabase/functions/_shared/ai-opportunity-generation.ts';
import {aiOpportunityHash,canonicalAiValue,type AiOpportunityPlan} from '../../supabase/functions/_shared/ai-opportunity-contract.ts';
import type {AiConsumerProfileId,AiProfileFrame} from '../../supabase/functions/_shared/ai-consumer-profiles.ts';
import {parseAiConsumerCatalog} from '../../supabase/functions/_shared/ai-consumer-catalog.ts';

export const profileMigration='20261214052337_ai_standard_profiles.sql';
export const profileEditingMigration='20261214064013_ai_coverage_paused_profile_editing.sql';
export const initialProfileNow=SOURCE_AT+10000;
export async function profileRow<T=any>(db:PGlite,sql:string,args:unknown[]=[]):Promise<T>{return(await db.query<T>(sql,args)).rows[0];}
export async function installPausedProfileEditing(db:PGlite){
 await db.exec((await readFile('supabase/migrations/'+profileEditingMigration,'utf8')).replace(/\b(?:clock_timestamp|now)\(\)/g,'fixture_ai_now()'));
}
export async function installStandardProfiles(db:PGlite,includeEditing=true){
 await db.exec((await readFile('supabase/migrations/'+profileMigration,'utf8')).replace(/\b(?:clock_timestamp|now)\(\)/g,'fixture_ai_now()'));
 if(includeEditing)await installPausedProfileEditing(db);
}
/** Actual current predecessor functions and actual new migration. Only the
 * provider/model transport and clock are fixtures; no hosted requests occur. */
export async function createStandardProfileDatabase(install=true){
 const db=await createAiExecutionDatabase({now:iso(initialProfileNow)});
 try {
  // The execution harness has no legacy scanner. These actual scanner columns
  // provide its saved paused state; the profile editing SQL itself is unchanged.
  await db.exec('create table scanner_config(id integer primary key,is_enabled boolean not null);insert into scanner_config values(1,false)');
  for(const file of ['20261213140000_ai_native_ledger_archive.sql','20261213150000_execution_capacity_guards.sql','20261213151000_execution_storage_savings.sql','20261213152000_cft_bybit_programme.sql','20261213152500_ai_exchange_prop_day_evidence.sql'])
   await db.exec((await readFile('supabase/migrations/'+file,'utf8')).replace(/\b(?:clock_timestamp|now)\(\)/g,'fixture_ai_now()'));
  if(install)await installStandardProfiles(db);
  return db;
 }catch(error){await db.close();throw error;}
}
export async function setupProfileSource(db:PGlite,mode:'PUBLISH'|'SHADOW'='PUBLISH'){
 await db.exec("update phase_o_agent_configurations set enabled=true,monthly_budget_units=40000000;update ai_generation_model_prices set valid_until='2031-01-01';");
 await db.query("select save_ai_generation_budget($1,true,5000000,80000000,2000000,40000000,'2030-01-01T00:00:00Z','2030-01-31T00:00:00Z')",[owner]);
 const version=(await profileRow(db,'select version from ai_opportunity_program')).version;
 await db.query('select save_ai_opportunity_program($1,$2,$3)',[owner,version,JSON.stringify({mode,frames:['5m','15m','1h'],valid_until:iso(initialProfileNow+86400000),min_interval_seconds:60,timeout_ms:8000,max_output_tokens:512,free_sample_every:1})]);
}
export async function configuredProfileAccount(db:PGlite,options:{mode?:string;market?:'crypto'|'forex';symbols?:string[];running?:boolean}={}){
 const id=crypto.randomUUID(),market=options.market??'crypto',mode=options.mode??'PERSONAL';
 const policy={schema:'ai-execution-account/v1',source:'AI_ONLY',version:1,enabled:options.running!==false,market,
  objective:mode==='PERSONAL'?'PERSONAL_GROWTH':mode==='PROP_INSTANT'?'PROP_INSTANT':'PROP_TWO_STEP',harvest_mode:'PERCENT_TARGET',harvest_target_pct:5,
  asset_selection:options.symbols?{mode:'ALLOWLIST',symbols:options.symbols.map(symbol=>({market,symbol}))}:{mode:'INHERIT_SHARED'},source_mappings:[],personal_capital:null};
 const provider=market==='crypto'?'bybit':mode==='PERSONAL'?'MT5_PERSONAL':'MT5_PROP';
 await db.query("insert into connected_execution_accounts(id,customer_id,account_id,provider_account_identity,provider,environment,credential_ref,credentials_verified_at,policy_profile_id,policy_version,policy_preset,policy_overrides,account_mode,immutable_identity,enabled,execution_enabled,monitor_enabled,runtime_control,provider_health,last_synchronized_at) values($1::uuid,$2,$1::uuid::text,$1::uuid::text,$3,'demo','fixture-credential-reference',fixture_ai_now(),'account-policy','opaque-v7','BALANCED',$4,$5,$1::uuid::text,true,$6,true,$7,'healthy',fixture_ai_now())",
  [id,owner,provider,JSON.stringify({ai_execution:policy}),mode,options.running!==false,options.running===false?'PAUSE_NEW_ENTRIES':'START']);
 return id;
}
export async function prepareProfileInput(db:PGlite,options:{symbols?:string[];profileIds?:AiConsumerProfileId[];now?:number;legacyScope?:boolean;frame?:AiProfileFrame}={}){
 const symbols=options.symbols??['BTCUSDT'],profileIds=options.profileIds??['SIGNAL_CRYPTO'],now=options.now??initialProfileNow;
 const p=await profileRow<AiOpportunityPolicy>(db,'select * from ai_opportunity_program');
 const policy={...p,approved_at:new Date(p.approved_at!).toISOString(),valid_until:new Date(p.valid_until!).toISOString()};
 const consumerOptions=opportunityConsumerOptions(symbols,profileIds);
 if(!options.legacyScope){const profiles=(await profileRow(db,'select ai_consumer_profile_catalog() value')).value;consumerOptions.consumerCatalog=parseAiConsumerCatalog({revision:profiles[0]?.revision,profiles});}
 const input=await buildAiOpportunityInput(symbols.map(symbol=>observation(symbol,now,options.frame)),policy,now,{requested:symbols.length,failed:[],...consumerOptions});
 const source=options.legacyScope?preProfileAiOpportunityEvidenceScope(input):aiOpportunityEvidenceScope(input);
 const args=[await aiOpportunityHash(input),await aiOpportunityHash(source),JSON.stringify(input),canonicalAiValue(input),policy.version,canonicalAiValue(source)];
 return {input,source,args,begin:()=>profileRow(db,'select begin_ai_opportunity_generation($1,$2,$3,$4,$5,$6) result',args).then(x=>x.result)};
}
export async function completeProfileSource(db:PGlite,input:AiOpportunityInput,claim:any,options:{empty?:boolean;mutatePlan?:(plan:AiOpportunityPlan)=>void|Promise<void>}={}){
 const hash=await aiOpportunityHash(input);
 const reserved=(await profileRow(db,"select reserve_ai_generation($1,'ai_opportunity_generation','CONTENT_PROOF','MARKET_CONTEXT','openai','gpt-6.2-sol','deep',20000,512) result",['ai-opportunity:'+hash])).result;
 const response=await opportunityResponse(input,{generationId:reserved.generation_id});
 if(options.empty){const structured=response.structured as any;structured.classification='NO_OPPORTUNITY';structured.plans=[];response.text=JSON.stringify(structured);}
 await db.query("select settle_ai_generation($1,$2,'SUCCEEDED','gpt-6.2-sol','resp-fixture','req-fixture',100,250,350,0,0,0,500,null)",[reserved.generation_id,reserved.reservation_token]);
 const plans=await opportunityPlansFromResponse(input,response,Date.parse(input.asOf));
 for(const plan of plans)if(options.mutatePlan){await options.mutatePlan(plan);plan.provenance.planHash='';plan.provenance.planHash=await aiOpportunityHash(plan);}
 const items=plans.map(plan=>{const unsigned=structuredClone(plan);unsigned.provenance.planHash='';return{plan,canonical:canonicalAiValue(unsigned),source_canonical:canonicalAiValue(input.observations.find(o=>o.id===plan.source.observationId))};});
 const result=(await profileRow(db,'select finish_ai_opportunity_generation($1,$2,$3,$4,$5,null) result',[claim.run.id,claim.run.claim_token,reserved.generation_id,JSON.stringify(items),JSON.stringify(response)])).result;
 return {result,plans,response,items};
}
