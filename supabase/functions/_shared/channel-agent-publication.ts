import {checkTelegramContentPolicy,editorialContentCategory} from './telegram-content-policy.ts';
import { validateEditorialPublication, type EditorialContentType, type EditorialPublication } from './telegram-product.ts';
import type { AgentTask } from './phase-o-agents.ts';
import { resolveHubChat, type HubAudience } from './telegram-hub.ts';

const taskContent: Record<AgentTask, EditorialContentType> = {
 MARKET_CONTEXT:'WATCHLIST_UPDATE', EDUCATION:'EDUCATION', SIGNAL_RECAP:'DAILY_RECAP',
 OUTCOME_RECAP:'VERIFIED_RECAP', PROOF_CARD:'VERIFIED_RECAP', UPGRADE_POST:'VIP_INVITATION',
 SOCIAL_EXPORT:'PRODUCT_UPDATE', CUSTOMER_GUIDANCE:'EDUCATION',
};

/** Approved Phase-O text goes through the same durable cooldown queue as news.
 * Queued is not delivered: the agent receives acceptance only after Telegram truth exists. */
export async function queueApprovedChannelText(db:any,input:{identity:string;text:string;audience:string;draftId:string;approvedAt:string;task:AgentTask;expectedChatId?:string|null}){
 const destination:Record<string,string>={FREE:'free',VIP_CRYPTO:'vip_crypto',VIP_FOREX_GOLD:'vip_forex_gold'};
 const channel=destination[input.audience];if(!channel)throw Error('CHANNEL_AGENT_AUDIENCE_REQUIRED');
 const now=input.approvedAt;if(!Number.isFinite(Date.parse(now)))return {kind:'permanent' as const,reason:'BOUND_APPROVAL_TIMESTAMP_REQUIRED'};
 const contentType=taskContent[input.task];
 if(!contentType)return {kind:'permanent' as const,reason:'CHANNEL_CONTENT_TASK_REQUIRED'};
 const category=editorialContentCategory(contentType);if(!category)return {kind:'permanent' as const,reason:'TELEGRAM_CONTENT_SOURCE_UNCLASSIFIED'};
 let permission;try{permission=await checkTelegramContentPolicy(db,{audience:input.audience as HubAudience,category});}catch{return {kind:'permanent' as const,reason:'TELEGRAM_CONTENT_POLICY_UNAVAILABLE'};}
 if(!permission.allowed)return {kind:'permanent' as const,reason:permission.reason??'TELEGRAM_CONTENT_POLICY_UNAVAILABLE'};
 // Standing product/education approvals can recur after the first six hours.
 // Keep their original approval timestamp and recheck the bound approval at
 // delivery. Time-sensitive market/recap copy must still expire.
 const evergreen=['EDUCATION','VIP_INVITATION','PRODUCT_UPDATE','FEATURE_ANNOUNCEMENT'].includes(contentType);
 const editorial:EditorialPublication={content_id:input.identity,content_type:contentType,audience:channel==='free'?'free':'vip',title:'HashiBot channel update',sections:[{body:input.text}],source_type:'HUMAN_APPROVED',source_ids:[input.draftId],generated_at:now,...(evergreen?{}:{expires_at:new Date(Date.parse(now)+6*3600000).toISOString()}),market_scope:channel==='vip_crypto'?['crypto']:channel==='vip_forex_gold'?['forex','gold']:['all'],evidence_class:'RESEARCH',author_type:'ADMIN',requires_approval:true,approval_state:'APPROVED',compliance_state:'APPROVED',dedupe_key:input.identity};
 const valid=validateEditorialPublication(editorial);
 if(!valid.valid)return {kind:'permanent' as const,reason:valid.reason??'CHANNEL_CONTENT_INVALID'};
 // A separately verified campaign destination must not silently become another
 // channel just because both records carry the same audience label.
 if(input.expectedChatId){
  let chat:string;try{chat=await resolveHubChat(db,input.audience as HubAudience)}catch{return {kind:'retry' as const,reason:'CHANNEL_DESTINATION_LOOKUP_UNAVAILABLE',retryAfterMs:120000};}
  if(!chat)return {kind:'retry' as const,reason:'CHANNEL_DESTINATION_NOT_READY',retryAfterMs:120000};
  if(chat!==input.expectedChatId)return {kind:'permanent' as const,reason:'CHANNEL_DESTINATION_MISMATCH'};
 }
 const r=await db.rpc('enqueue_canonical_lifecycle_event',{p_event_key:input.identity,p_event_type:'EDITORIAL',p_event_version:1,p_signal_id:null,p_execution_id:null,p_customer_id:null,p_account_id:null,p_occurred_at:now,p_payload:{editorial},p_destinations:[channel]});
 if(r.error||typeof r.data!=='string')return {kind:'retry' as const,reason:'CHANNEL_CONTENT_QUEUE_UNAVAILABLE',retryAfterMs:120000};
 const work=await db.from('signal_publication_work').select('id,status').eq('entity_type','lifecycle_event').eq('entity_id',r.data).eq('destination',channel).eq('event_type','EDITORIAL').maybeSingle();
 if(work.error)return {kind:'retry' as const,reason:'CHANNEL_CONTENT_RECEIPT_UNAVAILABLE',retryAfterMs:120000};
 if(work.data?.status==='suppressed')return {kind:'permanent' as const,reason:'CHANNEL_CONTENT_SUPPRESSED'};
 if(work.data?.status!=='sent')return {kind:'retry' as const,reason:'CHANNEL_CONTENT_SCHEDULED',retryAfterMs:120000};
 const receipt=await db.from('canonical_telegram_delivery_parts').select('telegram_message_id').eq('publication_work_id',work.data.id).eq('state','DELIVERED').order('message_part').limit(1).maybeSingle();
 if(receipt.error||!receipt.data?.telegram_message_id)return {kind:'retry' as const,reason:'CHANNEL_CONTENT_RECEIPT_UNAVAILABLE',retryAfterMs:120000};
 return {kind:'accepted' as const,messageId:String(receipt.data.telegram_message_id)};
}
