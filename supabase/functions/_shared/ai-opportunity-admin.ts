import {parseAiOpportunitySourceUse} from './ai-source-use.ts';
import {aiObject,aiTime,canonicalAiValue} from './ai-opportunity-contract.ts';
import {getAiConsumerProfile} from './ai-consumer-profiles.ts';
import {loadAiConsumerCatalog} from './ai-consumer-catalog.ts';
import {parseAiConsumerProfileEditState,validateAiConsumerProfileChanges,applyAiConsumerProfileChanges} from './ai-consumer-profile-editing.ts';
import {loadAiConsumerDemand} from './ai-consumer-demand.ts';
async function withProfiles(db:any,value:any){
 try{
  const catalog=await assertProfileCatalog(db);
  const demand=await loadAiConsumerDemand(db,value.program,value.roster,catalog);
  let comparison=null;
  if(typeof value.program?.strategy_gpt_enabled==='boolean')try{
   const report=await db.rpc('strategy_gpt_comparison_summary',{});
   if(!report.error&&report.data?.schema==='strategy-gpt-comparison-summary/v1')comparison=report.data;
  }catch{/* A reporting outage must not disable pause or source controls. */}
  return {...value,profile_ready:true,profile_reason:null,profile_revision:catalog.revision,standard_profiles:catalog.profiles,consumer_demand:demand,strategy_comparison:comparison};
 }catch(error){
  // Keep the existing emergency pause usable during a partial deployment.
  return {...value,profile_ready:false,profile_reason:error instanceof Error?error.message:'AI_CONSUMER_PROFILE_DEPLOYMENT_REQUIRED',profile_revision:null,standard_profiles:[],consumer_demand:null};
 }
}
async function assertProfileCatalog(db:any){
 try{return await loadAiConsumerCatalog(db);}catch{throw Error('AI_CONSUMER_PROFILE_DEPLOYMENT_REQUIRED');}
}
async function editState(db:any){
 const r=await db.rpc('ai_consumer_profile_edit_state');
 if(r.error||!r.data)throw Error('AI_CONSUMER_PROFILE_EDIT_STATE_UNAVAILABLE');
 return parseAiConsumerProfileEditState(r.data);
}
/** The Edge caller authenticates admin first; the save RPC repeats database role and version checks. */
export async function handleAiOpportunityAdminAction(db:any,actorId:string,body:Record<string,unknown>):Promise<unknown>{
 if(body.action==='SAVE_STRATEGY_GPT_CONFIGURATION'){
  if(!Number.isSafeInteger(body.expected_version)||Number(body.expected_version)<1||typeof body.enabled!=='boolean')throw Error('STRATEGY_GPT_CONFIGURATION_INVALID');
  const r=await db.rpc('save_strategy_gpt_configuration',{p_actor:actorId,p_expected_version:body.expected_version,p_enabled:body.enabled,p_forex_costs:body.forex_costs??null});
  if(r.error||!r.data)throw Error('STRATEGY_GPT_CONFIGURATION_SAVE_FAILED');
  return {state:'SAVED',...r.data};
 }
 if(body.action==='AI_CONSUMER_PROFILE_EDIT_STATE')return editState(db);
 if(body.action==='SAVE_AI_CONSUMER_PROFILE'){
  if(!Number.isSafeInteger(body.expected_revision)||Number(body.expected_revision)<1)throw Error('AI_CONSUMER_PROFILE_REVISION_CONFLICT');
  const current=await editState(db),catalog={revision:current.revision,profiles:current.catalog};
  if(current.revision!==body.expected_revision)throw Error('AI_CONSUMER_PROFILE_REVISION_CONFLICT');
  const profile=getAiConsumerProfile(body.profile_id,catalog);
  if(!profile)throw Error('AI_CONSUMER_PROFILE_CHANGES_INVALID');
  const changes=validateAiConsumerProfileChanges(body.changes,profile.id,catalog);
  if(!current.editable)throw Error('AI_CONSUMER_PROFILE_PAUSE_REQUIRED');
  const changed=canonicalAiValue(applyAiConsumerProfileChanges(catalog,profile.id,changes,current.revision))!==canonicalAiValue(catalog);
  // The RPC repeats these checks under its database lock. A fresh read here is
  // explanatory only; the UI and this preflight do not grant save authority.
  const saved=await db.rpc('save_ai_consumer_profile',{p_actor:actorId,p_expected_revision:current.revision,p_profile_id:profile.id,p_changes:changes});
  if(saved.error){const code=String(saved.error.message??'');throw Error(/^(?:AI_(?:CONSUMER_PROFILE|PROFILE)_[A-Z_]+|ADMIN_AUTHORIZATION_REQUIRED)$/.test(code)?code:'AI_CONSUMER_PROFILE_SAVE_UNAVAILABLE');}
  const result=parseAiConsumerProfileEditState(saved.data),expected=applyAiConsumerProfileChanges(catalog,profile.id,changes,current.revision+(changed?1:0));
  if(result.state!==(changed?'SAVED':'UNCHANGED')||canonicalAiValue({revision:result.revision,profiles:result.catalog})!==canonicalAiValue(expected))throw Error('AI_CONSUMER_PROFILE_SAVE_UNCONFIRMED');
  return result;
 }
 if(body.action==='AI_OPPORTUNITY_OVERVIEW'){
  const r=await db.rpc('ai_opportunity_overview');if(r.error||!r.data)throw Error('AI_OPPORTUNITY_OVERVIEW_UNAVAILABLE');return withProfiles(db,r.data);
 }
 if(body.action!=='SAVE_AI_OPPORTUNITY_PROGRAM')throw Error('UNKNOWN_AI_OPPORTUNITY_ACTION');
 const p=body.program,now=Date.now();
 const keys=['source_use','mode','enabled_markets','frames','scalp_enabled','intraday_enabled','max_symbols_per_pass','max_plans_per_run','daily_generation_limit','min_interval_seconds','timeout_ms','max_output_tokens','free_sample_every','valid_until'];
 const bounds:Record<string,[number,number]>={max_symbols_per_pass:[1,16],max_plans_per_run:[1,6],daily_generation_limit:[1,192],min_interval_seconds:[60,86400],timeout_ms:[1000,60000],max_output_tokens:[512,8192],free_sample_every:[1,20]};
 if(!Number.isSafeInteger(body.expected_version)||Number(body.expected_version)<1||!aiObject(p)||Object.keys(p).some(k=>!keys.includes(k))||!['OFF','SHADOW','PUBLISH'].includes(p.mode)
  ||typeof p.scalp_enabled!=='boolean'||typeof p.intraday_enabled!=='boolean'||(p.mode!=='OFF'&&!(p.scalp_enabled||p.intraday_enabled))
  ||!Array.isArray(p.enabled_markets)||!p.enabled_markets.length||p.enabled_markets.length>2||new Set(p.enabled_markets).size!==p.enabled_markets.length||p.enabled_markets.some((m:unknown)=>!['crypto','forex'].includes(String(m)))
  ||!Array.isArray(p.frames)||!p.frames.length||p.frames.length>3||new Set(p.frames).size!==p.frames.length||p.frames.some((f:unknown)=>!['5m','15m','1h'].includes(String(f)))
  ||(p.mode!=='OFF'&&!p.intraday_enabled&&!p.frames.some((f:string)=>f!=='1h'))||Object.entries(bounds).some(([k,[lo,hi]])=>!Number.isSafeInteger(p[k])||p[k]<lo||p[k]>hi))throw Error('AI_OPPORTUNITY_PROGRAM_INVALID');
 const sourceUse=parseAiOpportunitySourceUse(p.source_use);
 if(sourceUse.kind==='PRIVATE_OWNER_DEMO'&&(p.enabled_markets.length!==1||p.enabled_markets[0]!=='crypto'))throw Error('AI_OPPORTUNITY_PROGRAM_INVALID');
 if(p.mode!=='OFF'&&(!Number.isFinite(aiTime(p.valid_until))||aiTime(p.valid_until)<=now||aiTime(p.valid_until)>now+30*86400000))throw Error('AI_OPPORTUNITY_APPROVAL_EXPIRY_REQUIRED');
 const roster=body.roster??null;
 if(roster!==null&&(!Array.isArray(roster)||!roster.length||roster.length>40||roster.some(r=>!aiObject(r)||Object.keys(r).sort().join(',')!=='enabled,market,source_symbol,symbol'||!['crypto','forex'].includes(r.market)||!/^[A-Z0-9]{3,24}$/.test(r.symbol)||!/^[A-Za-z0-9_.-]{3,40}$/.test(r.source_symbol)||typeof r.enabled!=='boolean')||new Set(roster.map(r=>r.market+':'+r.symbol)).size!==roster.length))throw Error('AI_OPPORTUNITY_ROSTER_INVALID');
 if(p.mode!=='OFF')await assertProfileCatalog(db);
 const r=await db.rpc('save_ai_opportunity_program',{p_actor:actorId,p_expected_version:body.expected_version,p_program:{...p,valid_until:p.mode==='OFF'?null:p.valid_until},p_roster:roster});
 if(r.error){const code=String(r.error.message??'');throw Error(/^(?:AI_(?:OPPORTUNITY|PRIVATE_OWNER_DEMO)_[A-Z_]+|ADMIN_AUTHORIZATION_REQUIRED)$/.test(code)?code:'AI_OPPORTUNITY_SAVE_UNAVAILABLE');}
 if(!r.data?.program||!Array.isArray(r.data.roster))throw Error('AI_OPPORTUNITY_SAVE_UNCONFIRMED');return {state:'SAVED',...await withProfiles(db,r.data)};
}
