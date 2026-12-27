import {freeIntelligenceSlot} from './professional-signal-program.ts';
/** Server-side subscriber controls. A saved permission never substitutes for source or room proof. */
export const TELEGRAM_CONTENT_KEYS = [
  'new_signals','conditional_setups','tp1','tp2','stop_loss','break_even','trailing_updates','management_updates',
  'expiry','cancellation','briefs','news','market_analysis','opportunity_watchlist','education','daily_recap',
  'promotions','tp1_images','result_images','admin_alerts',
] as const;
export type TelegramContentCategory = typeof TELEGRAM_CONTENT_KEYS[number];
export const TELEGRAM_POLICY_AUDIENCES = ['FREE','VIP_CRYPTO','VIP_FOREX_GOLD','ADMIN'] as const;
export type TelegramPolicyAudience = typeof TELEGRAM_POLICY_AUDIENCES[number];
export type TelegramPolicyDecision = {allowed:boolean;reason?:string;version?:number;discardedBefore?:string};
type RpcClient = {rpc:(name:string,args?:Record<string,unknown>)=>PromiseLike<{data:unknown;error:unknown}>};
const record=(value:unknown):value is Record<string,unknown> => !!value && typeof value==='object' && !Array.isArray(value);
function policyResult(data:unknown):TelegramPolicyDecision {
  if (!record(data) || typeof data.allowed!=='boolean') throw Error('TELEGRAM_CONTENT_POLICY_UNAVAILABLE');
  if(data.discarded_before!=null&&(typeof data.discarded_before!=='string'||!Number.isFinite(Date.parse(data.discarded_before))))throw Error('TELEGRAM_CONTENT_POLICY_UNAVAILABLE');
  return {allowed:data.allowed,...(typeof data.reason==='string'?{reason:data.reason}:{}),
    ...(Number.isSafeInteger(data.version)?{version:Number(data.version)}:{}),...(typeof data.discarded_before==='string'?{discardedBefore:data.discarded_before}:{})};
}
export async function checkTelegramContentPolicy(db:RpcClient,input:{audience:TelegramPolicyAudience;category:TelegramContentCategory}):Promise<TelegramPolicyDecision> {
  if(!TELEGRAM_POLICY_AUDIENCES.includes(input.audience)||!TELEGRAM_CONTENT_KEYS.includes(input.category))
    return {allowed:false,reason:'TELEGRAM_CONTENT_POLICY_INVALID'};
  let result;try{result=await db.rpc('check_telegram_content_policy',{p_audience:input.audience,p_category:input.category});}
  catch{throw Error('TELEGRAM_CONTENT_POLICY_UNAVAILABLE');}
  if(result.error)throw Error('TELEGRAM_CONTENT_POLICY_UNAVAILABLE');
  return policyResult(result.data);
}
export async function authorizeCanonicalTelegramDispatch(db:RpcClient,input:{identity:string;destination:string;chatId:string}):Promise<TelegramPolicyDecision>{
  let result;try{result=await db.rpc('authorize_canonical_telegram_dispatch',{
    p_identity:input.identity,p_destination:input.destination,p_chat_id:input.chatId,
  });}catch{throw Error('TELEGRAM_CONTENT_POLICY_UNAVAILABLE');}
  if(result.error)throw Error('TELEGRAM_CONTENT_POLICY_UNAVAILABLE');return policyResult(result.data);
}
export async function checkLegacyTelegramDispatch(db:RpcClient,chatId:string):Promise<TelegramPolicyDecision>{
  let r;try{r=await db.rpc('check_telegram_direct_dispatch',{p_chat_id:chatId});}catch{throw Error('TELEGRAM_CONTENT_POLICY_UNAVAILABLE');}
  if(r.error)throw Error('TELEGRAM_CONTENT_POLICY_UNAVAILABLE');return policyResult(r.data);
}
export function editorialContentCategory(type:string):TelegramContentCategory|null {
  if(['MORNING_BRIEF','SESSION_BRIEF'].includes(type))return 'briefs';
  if(type==='NEWS_DIGEST')return 'news';
  if(type==='MARKET_WRAP')return 'market_analysis';
  if(type==='WATCHLIST_UPDATE')return 'opportunity_watchlist';
  if(type==='EDUCATION')return 'education';
  if(['DAILY_RECAP','WEEKLY_RECAP','VERIFIED_RECAP'].includes(type))return 'daily_recap';
  if(['VIP_INVITATION','EXECUTION_INVITATION','PRODUCT_UPDATE','FEATURE_ANNOUNCEMENT'].includes(type))return 'promotions';
  if(['OPERATIONS_DIGEST','INCIDENT_SUMMARY'].includes(type))return 'admin_alerts';
  return null;
}
export function phaseOContentCategory(task:string):TelegramContentCategory|null {
  return ({MARKET_CONTEXT:'opportunity_watchlist',EDUCATION:'education',SIGNAL_RECAP:'daily_recap',
    OUTCOME_RECAP:'daily_recap',PROOF_CARD:'daily_recap',UPGRADE_POST:'promotions',SOCIAL_EXPORT:'promotions',
    CUSTOMER_GUIDANCE:'education'} as Record<string,TelegramContentCategory>)[task]??null;
}
export async function assertPhaseOTelegramContentAllowed(db:RpcClient,target:{platform:string;audience?:string;external_identity_ref?:string|null},task:string,createdAt?:string){
  if(target.platform==='MANUAL_EXPORT')return;
  if(target.platform!=='TELEGRAM')throw Error('TELEGRAM_CONTENT_DESTINATION_UNSUPPORTED');
  if(target.audience==='CUSTOMER'){
    if(!/^[1-9][0-9]{0,19}$/.test(target.external_identity_ref??''))throw Error('TELEGRAM_CUSTOMER_DM_REQUIRED');return;
  }
  const category=phaseOContentCategory(task);
  if(!category||!TELEGRAM_POLICY_AUDIENCES.includes(target.audience as TelegramPolicyAudience))throw Error('TELEGRAM_CONTENT_POLICY_INVALID');
  const decision=await checkTelegramContentPolicy(db,{audience:target.audience as TelegramPolicyAudience,category});
  if(!decision.allowed)throw Error(decision.reason??'TELEGRAM_CONTENT_POLICY_UNAVAILABLE');
  if(createdAt!==undefined){
    if(!Number.isFinite(Date.parse(createdAt)))throw Error('TELEGRAM_JOB_TIMESTAMP_REQUIRED');
    if(decision.discardedBefore&&Date.parse(createdAt)<=Date.parse(decision.discardedBefore))throw Error('TELEGRAM_CONTENT_DISCARDED_DURING_PAUSE');
  }
}
export function intelligenceContentCategory(kind:string):TelegramContentCategory|null {
  return ({morning_brief:'briefs',news_digest:'news',watchlist_pattern_update:'opportunity_watchlist',market_wrap:'market_analysis'} as Record<string,TelegramContentCategory>)[kind]??null;
}
/** Check the actual possible subscriber recipients before paying for their edition. */
export async function anyIntelligenceAudienceAllowed(db:RpcClient,market:'crypto'|'forex',kind:string,at=new Date()):Promise<boolean>{
  const category=intelligenceContentCategory(kind);if(!category)return false;
  // Scheduled market commentary is quiet. Friday status uses the dedicated
  // channel program and does not need a paid intelligence request.
  if(category!=='news')return false;
  const results=await Promise.all(([market==='crypto'?'VIP_CRYPTO':'VIP_FOREX_GOLD',...(freeIntelligenceSlot(market,kind,at)?['FREE']:[])] as TelegramPolicyAudience[])
    .map(audience=>checkTelegramContentPolicy(db,{audience,category})));
  return results.some(x=>x.allowed);
}
export async function generateIntelligenceWhenAllowed<T>(db:RpcClient,input:{market:'crypto'|'forex';kind:string;at:Date},generate:()=>Promise<T>):Promise<T|null>{
  if(!await anyIntelligenceAudienceAllowed(db,input.market,input.kind,input.at))return null;
  return generate();
}
const adminError=(error:unknown):Error=>{
  const message=record(error)&&typeof error.message==='string'?error.message:'';
  for(const code of ['TELEGRAM_CONTENT_POLICY_CHANGED_RELOAD_REQUIRED','TELEGRAM_CONTENT_POLICY_INVALID','ADMIN_AUTHORIZATION_REQUIRED'])
    if(message.includes(code))return Error(code);
  return Error('TELEGRAM_CONTENT_POLICY_UNAVAILABLE');
};
export async function readTelegramContentPolicy(db:RpcClient,actor:string){
  const r=await db.rpc('telegram_content_policy_overview',{p_actor:actor});if(r.error)throw adminError(r.error);
  if(!record(r.data)||r.data.state!=='OK'||!Array.isArray(r.data.policies))throw Error('TELEGRAM_CONTENT_POLICY_UNAVAILABLE');return r.data;
}
export async function saveTelegramContentPolicy(db:RpcClient,actor:string,body:Record<string,unknown>){
  const content=body.content;
  if(!TELEGRAM_POLICY_AUDIENCES.includes(body.audience as TelegramPolicyAudience)||!Number.isSafeInteger(body.expected_version)||Number(body.expected_version)<1||
    typeof body.enabled!=='boolean'||!record(content)||Object.keys(content).length!==TELEGRAM_CONTENT_KEYS.length||
    TELEGRAM_CONTENT_KEYS.some(key=>typeof content[key]!=='boolean')||body.audience!=='ADMIN'&&content.stop_loss!==false||
    !Number.isInteger(body.tp1_image_daily_cap)||Number(body.tp1_image_daily_cap)<0||Number(body.tp1_image_daily_cap)>3)
    throw Error('TELEGRAM_CONTENT_POLICY_INVALID');
  const r=await db.rpc('save_telegram_content_policy',{p_actor:actor,p_audience:body.audience,p_expected_version:body.expected_version,
    p_enabled:body.enabled,p_content:content,p_tp1_image_daily_cap:body.tp1_image_daily_cap});
  if(r.error)throw adminError(r.error);if(!record(r.data)||r.data.state!=='SAVED')throw Error('TELEGRAM_CONTENT_POLICY_UNAVAILABLE');return r.data;
}
