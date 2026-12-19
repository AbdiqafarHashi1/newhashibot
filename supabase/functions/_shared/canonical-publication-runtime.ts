import {loadSignalRuntimeSettings,resolveSignalRuntimeSettings,signalPublicationHold} from './signal-runtime-settings.ts';
import {canonicalTelegramReply,canonicalTelegramEditAllowed} from './telegram-reply-target.ts';
import {signalBotToken} from './signal-service-settings.ts';
import { conditionalMessage, type ConditionalSetup } from './conditional-signal-service.ts';
import { subscriberPriceBasis } from './subscriber-delivery.ts';
import { renderNativeSignal,type NativeEvent } from './vip-engine/native-reference.ts';
import { nativeSpec,NATIVE_VERSION } from './vip-engine/native-catalog.ts';
import { forexVipReleaseEligible } from './forex-vip-releases.ts';
import { FOREX_UNIVERSE } from './vip-engine/forex-universe.ts';
import { renderFreeConditionalSample, renderFreeVipSample } from './vip-engine/free-preview.ts';
import { renderSpotTrend, type SpotEvent } from './vip-engine/spot-trend.ts';
import { renderVipLifecycle } from './vip-engine/narration.ts';
import { WIDTH, type LifecycleEvent } from './vip-engine/types.ts';
import {loadProductEntryQuality,productEntryQuality} from './strategy-deployment-policy.ts';
import {VIP_CONFIG_IDS,CRYPTO_VIP_SOURCE_POLICY,assertVipStrategy,removeRawWinRates} from './vip-signal-policy.ts';
import {subscriberCopySafe,subscriberDiagnosticsSafe,escapeSubscriberHtml,subscriberPrice,subscriberSymbol,subscriberSourceLabel,subscriberDisplayTime} from './subscriber-copy.ts';
import {resolveHubChat} from './telegram-hub.ts';
import {authorizeCanonicalTelegramDispatch,checkTelegramContentPolicy} from './telegram-content-policy.ts';
import {validateEditorialPublication,renderEditorialPublication,renderCanonicalVipSignal} from "./telegram-product.ts";
import {loadPublishableSignal} from "./signal-publication-guard.ts";
import {processCanonicalPublicationBatch,type CanonicalPublicationTruth,type PublicationClaim,type PublicationStore,type PublicationTransport,type SendResult} from "./canonical-publication-worker.ts";
import {channelRegistry} from "./telegram-registry.ts";
import {classifyDeliveryError} from "./telegram-router.ts";
import {renderTelegramTemplate,splitMessageSafely} from "./telegram-templates.ts";
import {renderAiOpportunity} from './ai-opportunity-publication.ts';
import {canonicalAiValue,verifyAiOpportunityPlanHash} from './ai-opportunity-contract.ts';
import {updatePublishedWatchStatus} from './telegram-watch-status.ts';
import {isSubscriberAudience,isTerminalStopOutcome} from './telegram-stop-outcome-policy.ts';

const safeTransportError=(error:unknown)=>String(error instanceof Error?error.message:error).replace(/https?:\/\/\S+/g,"[redacted]").replace(/bot[0-9]+:[A-Za-z0-9_-]+/g,"bot[redacted]").slice(0,300);
const rowClaim=(r:any):PublicationClaim=>({id:r.id,entityType:r.entity_type,entityId:r.entity_id,eventType:r.event_type,eventVersion:Number(r.event_version),destination:r.destination,customerId:r.customer_id,attemptCount:Number(r.attempt_count),leaseToken:r.lease_token});
export class SupabasePublicationStore implements PublicationStore{
 private readonly watchStatusWorkIds=new Set<string>();
 constructor(private db:any,private runtime=resolveSignalRuntimeSettings(null)){}
 private get signalMode(){return this.runtime.lane;}
 private productLane(c:PublicationClaim){return ['SHADOW','PUBLISH'].includes(this.signalMode??'') &&
   ['vip','vip_crypto','vip_forex_gold','free'].includes(c.destination);}
 private async parentReceived(eventKey:string,destination:PublicationClaim['destination']):Promise<boolean>{
   const work=await this.db.from('signal_publication_work').select('id').eq('event_key',eventKey)
     .eq('destination',destination).eq('status','sent').limit(1).maybeSingle();
   if(work.error)throw work.error;
   if(!work.data)return false;
   const receipt=await this.db.rpc('vip_first_part_received',{p_work:work.data.id});
   if(receipt.error)throw receipt.error;
   return receipt.data===true;
 }

 private async deferEditorial(c:PublicationClaim,nextAttemptAt:string){
  const deferred=await this.db.rpc('defer_editorial_publication_work',{p_work_id:c.id,p_lease_token:c.leaseToken,p_next_attempt_at:nextAttemptAt});
  if(deferred.error)throw deferred.error;
 }
 async claim(i:{workerId:string;limit:number;leaseSeconds:number;maxAttempts:number}){
  const {data,error}=await this.db.rpc("claim_signal_publication_work",{p_worker:i.workerId,p_limit:i.limit,p_lease_seconds:i.leaseSeconds,p_max_attempts:i.maxAttempts});
  if(error)throw error;
  const ready:PublicationClaim[]=[];
  for(const row of data??[]){
   if(row.status==='suppressed')continue; // The SQL claim gate terminates muted old queues.
   const c=rowClaim(row);
   if(c.eventType==='EDITORIAL'&&['free','vip','vip_crypto','vip_forex_gold'].includes(c.destination)){
    const truth=await this.loadTruth(c);
    if(truth?.payload?._publication_hold){await this.finishClaim({claim:c,state:'SUPPRESSED',reason:String(truth.payload._publication_hold)});continue;}
    if(truth?.payload?._editorial_policy_wait){await this.deferEditorial(c,String(truth.payload._editorial_policy_wait));continue;}
    const checked=truth?.payload?.editorial?validateEditorialPublication(truth.payload.editorial as any):{valid:false};
    if(!checked.valid){await this.finishClaim({claim:c,state:'SUPPRESSED',reason:'EDITORIAL_STALE_OR_INVALID'});continue;}
    const r=await this.db.rpc('reserve_editorial_channel_slot',{p_work:c.id,p_lease:c.leaseToken});
    if(r.error)throw r.error;
    if(r.data?.allowed!==true){
     if(r.data?.terminal===true)await this.finishClaim({claim:c,state:'SUPPRESSED',reason:String(r.data.reason??'EDITORIAL_POLICY_HELD')});
     else await this.deferEditorial(c,r.data?.next_attempt_at??new Date(Date.now()+7200000).toISOString());
     continue;
    }
   }
   ready.push(c);
  }
  return ready;
 }
 async loadTruth(c:PublicationClaim):Promise<CanonicalPublicationTruth|null>{
  if(c.entityType==="signal"){const {data,error}=await this.db.from("signals").select("*").eq("id",c.entityId).maybeSingle();if(error)throw error;if(!data)return null;if(this.productLane(c)&&['SIGNAL_QUALIFIED','SIGNAL_ACTIVATED'].includes(c.eventType))
    data._publication_hold='VERSIONED_SIGNAL_MODE_ENTRY_REQUIRED';if(['vip','vip_crypto','vip_forex_gold'].includes(c.destination)&&!await loadProductEntryQuality(this.db,data))data._publication_hold='PRODUCT_ENTRY_QUALITY_REQUIRED';if(['free','vip','vip_forex_gold'].includes(c.destination)&&['SIGNAL_QUALIFIED','SIGNAL_ACTIVATED'].includes(c.eventType)&&['forex','gold','metals'].includes(data.market_type)&&!forexVipReleaseEligible(data.strategy_id??data.strategy_name,data.symbol))data._publication_hold='VIP_STRATEGY_NOT_ADMITTED';try{await loadPublishableSignal(this.db,data.id)}catch(error){data._publication_hold=error instanceof Error?error.message:"SIGNAL_QUALIFICATION_UNAVAILABLE"}const runtimeHold=signalPublicationHold(this.runtime,c.eventType,data,c.destination);if(runtimeHold)data._publication_hold=runtimeHold;return{entityType:"signal",entityId:data.id,eventType:c.eventType,eventVersion:c.eventVersion,occurredAt:data.updated_at??data.created_at,customerId:null,payload:Object.freeze({...data})}}
  const table=c.entityType==="lifecycle_event"?"canonical_lifecycle_events":c.entityType==="account_event"?"execution_event_logs":c.entityType==="certification"?"customer_certification_events":null;if(!table)return null;let query=this.db.from(table).select("*");query=c.entityType==="lifecycle_event"?query.eq("event_type",c.eventType).eq("event_version",c.eventVersion).or(`execution_id.eq.${c.entityId},signal_id.eq.${c.entityId},id.eq.${c.entityId}`):query.eq("id",c.entityId);const {data,error}=await query.maybeSingle();if(error)throw error;if(!data)return null;if(c.entityType==="lifecycle_event"&&data.signal_id&&["free","vip","vip_crypto","vip_forex_gold"].includes(c.destination)){
   const {data:parent,error:parentError}=await this.db.from("signal_publication_work").select("id").eq("entity_type","signal").eq("entity_id",data.signal_id).eq("destination",c.destination).eq("status","sent").limit(1).maybeSingle();
   if(parentError||!parent)data.payload={...(data.payload??{}),_publication_hold:"QUALIFIED_INITIAL_PUBLICATION_REQUIRED"};
  }
  if(c.entityType==='lifecycle_event'&&c.destination==='admin'&&isTerminalStopOutcome(data.event_type,data.payload??{})){
   const proof=await this.db.rpc('canonical_admin_stop_source',{p_work_id:c.id});
   const e=proof.data?.event,receipt=proof.data?.source_signal_receipt;
   if(proof.error||proof.data?.allowed!==true)data.payload={...data.payload,_publication_hold:proof.data?.reason??'ADMIN_STOP_SOURCE_UNAVAILABLE'};
   else if(e?.id!==data.id||e.event_key!==data.event_key||e.event_type!==data.event_type||e.event_version!==data.event_version
     ||Date.parse(e.occurred_at)!==Date.parse(data.occurred_at)||canonicalAiValue(e.payload)!==canonicalAiValue(data.payload)
     ||!['free','vip_crypto','vip_forex_gold'].includes(proof.data.source_destination)||receipt?.destination!==proof.data.source_destination
     ||!/^-[0-9]{5,20}$/.test(String(receipt.chat_id))||!/^[1-9][0-9]{0,15}$/.test(String(receipt.message_id))
     ||!Number.isSafeInteger(Number(receipt.message_id)))data.payload={...data.payload,_publication_hold:'ADMIN_STOP_SOURCE_MISMATCH'};
   else data.payload={...data.payload,_admin_stop_source:receipt};
  }
  if(c.entityType==='lifecycle_event'&&data.event_type==='AI_OPPORTUNITY'){
   const proof=await this.db.rpc('ai_opportunity_publication_truth',{p_event_id:data.payload?.event_id,p_destination:c.destination});
   if(proof.error||proof.data?.allowed!==true)data.payload={...data.payload,_publication_hold:proof.data?.reason??'AI_OPPORTUNITY_SOURCE_UNAVAILABLE'};
   else if(!await verifyAiOpportunityPlanHash(proof.data.plan))data.payload={...data.payload,_publication_hold:'AI_OPPORTUNITY_HASH_INVALID'};
   else data.payload={...data.payload,...proof.data};
   // Optional acquisition copy is permissioned independently. A muted or
   // unavailable promotions policy never blocks an otherwise valid signal.
   data.payload._signal_upgrade_allowed=false;
   if(!data.payload._publication_hold&&data.payload.event_type==='ACTIVE'&&['free','vip_crypto','vip_forex_gold'].includes(c.destination)){
    try{data.payload._signal_upgrade_allowed=(await checkTelegramContentPolicy(this.db,{audience:c.destination==='free'?'FREE':c.destination==='vip_crypto'?'VIP_CRYPTO':'VIP_FOREX_GOLD',category:'promotions'})).allowed;}
    catch{data.payload._signal_upgrade_allowed=false;}
   }
   if(['ACTIVE','INVALIDATED','EXPIRED'].includes(data.payload?.event_type)&&!data.payload?._publication_hold)this.watchStatusWorkIds.add(c.id);
  }
  const vipEntry=data.event_type==='VIP_CONDITIONAL'&&data.payload?.channel==='vip_crypto'&&
    ['CONDITIONAL','CONFIRMED'].includes(data.payload?.lifecycle?.signal_status);
  const freeEntry=data.event_type==='VIP_FREE_SAMPLE'&&data.payload?.kind==='PREVIEW'&&
    /^[A-Z0-9]+USDT$/.test(data.payload?.symbol??'');
  if(this.productLane(c) && this.signalMode==='SHADOW' && (data.event_type==='VIP_CONDITIONAL' &&
     ['CONDITIONAL','CONFIRMED'].includes(data.payload?.lifecycle?.signal_status)||data.event_type==='VIP_FREE_SAMPLE' && data.payload?.kind==='PREVIEW'))
    data.payload._publication_hold='SIGNAL_MODE_PRIVATE';
  if(c.entityType==='lifecycle_event'&&(vipEntry||freeEntry)){
    const setup=freeEntry?String(data.event_key??'').replace(/:FREE_PREVIEW$/,''):data.payload.setup_id;
    const released=await this.db.rpc('vip_crypto_entry_released',{p_setup:setup,
      p_status:freeEntry?'CONFIRMED':data.payload.lifecycle.signal_status});
    if(released.error)throw released.error;
    if(released.data!==true)data.payload._publication_hold='VIP_SIGNAL_MODE_RELEASE_REQUIRED';
  }
  if(c.entityType==='lifecycle_event'&&data.event_type==='VIP_SPOT_MANAGEMENT'&&data.payload?.outcome==='TRAIL_UPDATE'){
    const newer=await this.db.from('canonical_lifecycle_events').select('id').eq('event_type','VIP_SPOT_MANAGEMENT')
      .contains('payload',{setup_id:data.payload.setup_id}).gt('occurred_at',data.occurred_at).limit(1).maybeSingle();
    if(newer.error)throw newer.error;
    if(newer.data)data.payload._publication_hold='TRAIL_UPDATE_SUPERSEDED';
  }
  if(c.entityType==='lifecycle_event'&&data.event_type==='VIP_CONDITIONAL'){
   const event=data.payload?.lifecycle;
   if(data.payload?.channel==='vip_forex_gold' && event?.signal_status!=='CANCELLED') {
     if(!forexVipReleaseEligible(event?.strategy_id,event?.symbol,event?.strategy_version)) data.payload._publication_hold='VIP_STRATEGY_NOT_ADMITTED';
     else {
       const gate=await this.db.rpc('vip_signal_can_publish',{p_strategy:event.strategy_id,p_version:event.strategy_version,p_symbol:event.symbol});
       if(gate.error)throw gate.error;
       if(gate.data!==true)data.payload._publication_hold='VIP_STRATEGY_NOT_ADMITTED';
     }
   }
   if(event?.signal_status==='CONDITIONAL'){
    const terminal=await this.db.from('canonical_lifecycle_events').select('id').eq('event_type','VIP_CONDITIONAL')
      .in('event_key',[event.conditional_id+':CONFIRMED',event.conditional_id+':CANCELLED']).limit(1).maybeSingle();
    if(terminal.error) throw terminal.error;
    if(terminal.data)data.payload._publication_hold='CONDITIONAL_STATE_SUPERSEDED';
   }
   if(event?.signal_status==='CANCELLED'){
    if(!await this.parentReceived(event.parent_conditional_id+':CONDITIONAL:'+c.destination,c.destination))
      data.payload._publication_hold='CONDITIONAL_PARENT_UNDELIVERED';
   }
  }
  if(c.entityType==='lifecycle_event' && ['VIP_NATIVE_REFERENCE_RESULT','VIP_FX_REFERENCE_RESULT','VIP_CRYPTO_REFERENCE_OUTCOME','VIP_SPOT_MANAGEMENT'].includes(data.event_type)) {
    const source=await this.db.from('canonical_lifecycle_events').select('payload').eq('event_key',data.payload?.setup_id+':CONFIRMED').eq('event_type','VIP_CONDITIONAL').maybeSingle();
    if(source.error)throw Error('REFERENCE_PRICE_BASIS_UNAVAILABLE');
    const plan=source.data?.payload?.lifecycle;
    if(plan && source.data.payload.channel===data.payload.channel && plan.parent_conditional_id===data.payload.setup_id) {
      data.payload={...data.payload, ...(plan.price_basis?{price_basis:plan.price_basis}:{}),
        ...(data.event_type==='VIP_FX_REFERENCE_RESULT' && data.payload.level==null && ['TP1','STOP'].includes(data.payload.outcome)
          ? {level:data.payload.outcome==='TP1'?plan.tp1:plan.sl} : {})};
    }
    if(c.destination==='admin'&&isTerminalStopOutcome(data.event_type,data.payload)){
      const sourceDestination=data.payload.channel;
      if(!plan||plan.signal_status!=='CONFIRMED'||source.data?.payload?.channel!==sourceDestination||plan.parent_conditional_id!==data.payload.setup_id
        ||plan.symbol!==data.payload.symbol||!['LONG','SHORT'].includes(plan.direction)||data.payload.direction!=null&&plan.direction!==data.payload.direction||!['vip_crypto','vip_forex_gold'].includes(sourceDestination)
        ||!await this.parentReceived(data.payload.setup_id+':CONFIRMED:'+sourceDestination,sourceDestination))
        data.payload._publication_hold='ADMIN_STOP_ORIGINAL_SIGNAL_REQUIRED';
    }
  }
  if(c.entityType==='lifecycle_event' && data.event_type==='VIP_NATIVE_REFERENCE_RESULT' &&
      !await this.parentReceived(data.payload?.setup_id+':CONFIRMED:'+data.payload?.channel,data.payload?.channel))
    data.payload._publication_hold='NATIVE_CONFIRMATION_UNDELIVERED';
  if(c.entityType==='lifecycle_event' && data.event_type==='VIP_FX_REFERENCE_RESULT' &&
      !await this.parentReceived(data.payload?.setup_id+':CONFIRMED:vip_forex_gold','vip_forex_gold'))
    data.payload._publication_hold='FOREX_CONFIRMATION_UNDELIVERED';
  if(c.entityType==='lifecycle_event' && data.event_type==='VIP_FREE_SAMPLE' && data.payload?.kind==='PREVIEW' &&
      (FOREX_UNIVERSE as readonly string[]).includes(data.payload.symbol)) {
    const match = /^vip-v1:([^:]+):([^:]+):(LONG|SHORT):\d+:FREE_PREVIEW$/.exec(data.event_key);
    if(!match || match[2]!==data.payload.symbol) data.payload._publication_hold='VIP_STRATEGY_NOT_ADMITTED';
    else {
      const gate=await this.db.rpc('vip_forex_preview_released',{p_setup:data.event_key.slice(0,-':FREE_PREVIEW'.length),p_symbol:match[2]});
      if(gate.error)throw gate.error;
      if(gate.data!==true)data.payload._publication_hold='VIP_STRATEGY_NOT_ADMITTED';
    }
  }
  if(c.entityType==='lifecycle_event' && data.event_type==='VIP_FREE_SAMPLE' && data.payload?.kind==='RESULT' &&
      (FOREX_UNIVERSE as readonly string[]).includes(data.payload.symbol)) {
    const parentKey = String(data.event_key).replace(/:FREE_RESULT$/, ':FREE_PREVIEW:free');
    if(!await this.parentReceived(parentKey,'free')) data.payload._publication_hold='FREE_PREVIEW_UNDELIVERED';
  }
  if(c.entityType==="lifecycle_event"&&data.event_type==="CONDITIONAL_SETUP"){
   const {data:latest,error:setupError}=await this.db.from("conditional_signal_setups").select("state").eq("id",data.payload?.setup_id).maybeSingle();
   const state=data.payload?.state,current=latest?.state;
   data.payload={...(data.payload??{}),_prior_product_delivery:false};
   if(this.productLane(c)&&['WAITING','ARMED','ACTIVE'].includes(state?.status))data.payload._publication_hold='VERSIONED_SIGNAL_MODE_ENTRY_REQUIRED';
   const heldFx = data.payload.market_type==='forex' && ['free','vip','vip_forex_gold'].includes(c.destination) && !forexVipReleaseEligible(state?.strategy,state?.symbol);
   if((heldFx || ['vip','vip_crypto','vip_forex_gold'].includes(c.destination))&&state&&!['WAITING','ARMED'].includes(state.status)&&data.payload?.setup_id&&(heldFx||!VIP_CONFIG_IDS.includes(state.strategy)||!productEntryQuality(state.strategy,state,data.occurred_at??data.created_at))){
    const history=await this.db.from('canonical_lifecycle_events').select('id').eq('event_type','CONDITIONAL_SETUP').contains('payload',{setup_id:data.payload.setup_id}).lt('occurred_at',data.occurred_at??data.created_at).order('occurred_at',{ascending:false}).limit(100);
    if(history.error)throw Error('PRIOR_PRODUCT_DELIVERY_UNAVAILABLE');
    if(history.data?.length){const prior=await this.db.from('signal_publication_work').select('id').eq('entity_type','lifecycle_event').in('entity_id',history.data.map((r:any)=>r.id)).eq('destination',c.destination).eq('status','sent').limit(1).maybeSingle();if(prior.error)throw Error('PRIOR_PRODUCT_DELIVERY_UNAVAILABLE');data.payload._prior_product_delivery=!!prior.data;}
   }
   if(heldFx && (['WAITING','ARMED','ACTIVE'].includes(state?.status) || !data.payload._prior_product_delivery)) data.payload._publication_hold='VIP_STRATEGY_NOT_ADMITTED';
   if(setupError||!current||!state||(["WAITING","ARMED"].includes(state.status)&&(current.status!==state.status||Date.parse(state.expiresAt)<=Date.now())))data.payload={...(data.payload??{}),_publication_hold:"CONDITIONAL_STATE_SUPERSEDED_OR_UNAVAILABLE"};
  }
  if(c.eventType==='EDITORIAL'&&String(data.payload?.editorial?.content_id??'').startsWith('phase-o:')){
   const e=data.payload.editorial;const policy=await this.db.rpc('phase_o_canonical_publication_policy',{p_draft:e.source_ids?.[0],p_approved_at:e.generated_at,p_destination:c.destination});
   if(policy.error)throw policy.error;
   if(policy.data?.allowed!==true)data.payload={...data.payload,...(policy.data?.next_attempt_at?{_editorial_policy_wait:policy.data.next_attempt_at}:{_publication_hold:policy.data?.reason??'EDITORIAL_POLICY_UNAVAILABLE'})};
  }
  const runtimeHold=signalPublicationHold(this.runtime,String(data.event_type??c.eventType),data.payload??{},c.destination);
  if(runtimeHold)data.payload={...data.payload,_publication_hold:runtimeHold};
  return{entityType:c.entityType,entityId:c.entityId,eventType:String(data.event_type??c.eventType),eventVersion:Number(data.event_version??c.eventVersion),occurredAt:data.occurred_at??data.created_at,customerId:data.customer_id??null,payload:Object.freeze(c.entityType==="lifecycle_event"?{...(data.payload??{}),event_key:data.event_key}: {...data})}}
 async reservePart(i:{claim:PublicationClaim;part:number;identity:string}){const {data,error}=await this.db.rpc("reserve_canonical_delivery_part",{p_work_id:i.claim.id,p_lease_token:i.claim.leaseToken,p_part:i.part,p_identity:i.identity});if(error)throw error;return{state:data.state==="DELIVERED"?"DELIVERED":data.state==="UNCERTAIN"?"UNCERTAIN":data.state==="DEAD"?"SUPPRESSED":"SEND",deliveryId:data.id??"",reason:data.last_error??undefined,messageId:data.telegram_message_id??undefined,operation:data.operation,previousMessageId:data.edited_from_message_id??undefined} as const}
 async finishPart(i:any){
  const {error}=await this.db.rpc("finish_canonical_delivery_part",{p_delivery_id:i.deliveryId,p_state:i.state,p_message_id:i.messageId??null,p_reason:i.reason??null,p_next_attempt_at:i.nextAttemptAt??null});
  if(error)throw error;
  // Extra photo metadata must never turn a successful essential text into a retry.
  // No inferred/fallback room: old receipts without Telegram's actual chat remain media-ineligible.
  if(i.state==='DELIVERED'&&i.chatId&&/^-?\d{1,20}$/.test(i.chatId)){
   try{const room=this.db.rpc('record_canonical_telegram_room',{p_delivery_id:i.deliveryId,p_message_id:i.messageId,p_chat_id:i.chatId});await(typeof room.abortSignal==='function'?room.abortSignal(AbortSignal.timeout(1500)):room);}catch{/* Text remains delivered; no exact room means no photo. */}
  }
 }
 async finishClaim(i:any){const status=i.state==="SENT"?"sent":i.state==="SUPPRESSED"?"suppressed":"failed";const {error}=await this.db.rpc("finish_signal_publication_work",{p_work_id:i.claim.id,p_lease_token:i.claim.leaseToken,p_status:status,p_reason:i.reason??null,p_next_attempt_at:i.nextAttemptAt??null});if(error)throw error;
  if(status==='sent'&&this.watchStatusWorkIds.delete(i.claim.id)){
   try{await updatePublishedWatchStatus(this.db,i.claim.id);}catch(error){console.warn('WATCH_STATUS_REFRESH_UNAVAILABLE',safeTransportError(error));}
  }
 }
}
export class TelegramCanonicalTransport implements PublicationTransport{
 constructor(private db:any,private fetcher:typeof fetch=fetch){}
 private async dispatchPolicy(identity:string,destination:string,chatId:string):Promise<SendResult|null>{
  if(destination==='customer')return null; // Verified personal execution DMs are not subscriber channels.
  try{const decision=await authorizeCanonicalTelegramDispatch(this.db,{identity,destination,chatId});
   return decision.allowed?null:{kind:'suppressed',reason:decision.reason??'TELEGRAM_CONTENT_POLICY_UNAVAILABLE'};
  }catch{return {kind:'suppressed',reason:'TELEGRAM_CONTENT_POLICY_UNAVAILABLE'};}
 }
 private async customerChatId(customerId:string|null):Promise<string>{
  if(!customerId)return '';
  const {data,error}=await this.db.from('telegram_links').select('telegram_user_id').eq('user_id',customerId).eq('status','connected').not('telegram_user_id','is',null).order('updated_at',{ascending:false}).limit(1).maybeSingle();
  if(error)throw Error('CUSTOMER_TELEGRAM_IDENTITY_UNAVAILABLE');
  return data?.telegram_user_id==null?'':String(data.telegram_user_id);
 }
 async send(i:{destination:any;customerId:string|null;text:string;parseMode?:"HTML"|"MarkdownV2"|"Markdown";identity:string}):Promise<SendResult>{let token;try{token=await signalBotToken(this.db,true)}catch{return{kind:'retry',retryAfterMs:5000,reason:'SIGNAL_CONNECTIONS_UNAVAILABLE'}}let chatId=channelRegistry.getDestination(i.destination)?.chatId??"";if(i.destination==="free"||i.destination==="admin"){try{chatId=await resolveHubChat(this.db,i.destination==="free"?"FREE":"ADMIN",chatId);}catch{return{kind:"retry",retryAfterMs:5000,reason:"TELEGRAM_CHANNEL_LOOKUP_UNAVAILABLE"};}}if(i.destination==="vip_forex_gold"||i.destination==="vip_crypto"){const audience=i.destination==="vip_forex_gold"?"VIP_FOREX_GOLD":"VIP_CRYPTO";try{chatId=await resolveHubChat(this.db,audience);}catch{return{kind:"retry",retryAfterMs:5000,reason:"TELEGRAM_CHANNEL_LOOKUP_UNAVAILABLE"};}}if(i.destination==="customer"){try{chatId=await this.customerChatId(i.customerId);}catch{return{kind:"retry",retryAfterMs:5000,reason:"CUSTOMER_TELEGRAM_IDENTITY_UNAVAILABLE"};}}if(!token||!chatId)return{kind:"permanent",reason:!token?"TELEGRAM_BOT_TOKEN_MISSING":"TELEGRAM_DESTINATION_MISSING"};
  const policy=await this.dispatchPolicy(i.identity,i.destination,chatId);if(policy)return policy;
  let reply;try{reply=await canonicalTelegramReply(this.db,i.identity,i.destination,chatId)}catch(error){return{kind:'suppressed',reason:error instanceof Error?error.message:'TELEGRAM_REPLY_PROOF_UNAVAILABLE'}}
  try{const response=await this.fetcher(`https://api.telegram.org/bot${token}/sendMessage`,{method:"POST",headers:{"Content-Type":"application/json","X-HashiBot-Message-Identity":i.identity},body:JSON.stringify({chat_id:chatId,text:i.text,parse_mode:i.parseMode??"HTML",disable_web_page_preview:true,...(reply?{reply_parameters:reply}:{})}),signal:AbortSignal.timeout(8000)}),body=await response.json().catch(()=>({})) as any;if(response.ok&&body.ok===true&&body.result?.message_id&&(String(body.result.chat?.id)!==chatId||reply&&Number(body.result.reply_to_message?.message_id)!==reply.message_id))return{kind:"uncertain",reason:"TELEGRAM_REPLY_RECEIPT_UNCONFIRMED"};if(response.ok&&body.ok===true&&body.result?.message_id)return{kind:"accepted",messageId:String(body.result.message_id),...(body.result?.chat?.id!=null&&/^-?\d{1,20}$/.test(String(body.result.chat.id))?{chatId:String(body.result.chat.id)}:{})};const classified=classifyDeliveryError(response.status,String(body.description??response.statusText));return classified.permanent?{kind:"permanent",reason:String(body.description??response.statusText)}:{kind:"retry",retryAfterMs:classified.retryAfterSeconds*1000,reason:String(body.description??response.statusText)}}catch(e){return{kind:"uncertain",reason:`NETWORK_RESULT_UNKNOWN:${safeTransportError(e)}`}}
 }
 async edit(i:{destination:any;customerId:string|null;text:string;parseMode?:"HTML"|"MarkdownV2"|"Markdown";identity:string;messageId:string}):Promise<SendResult>{let token;try{token=await signalBotToken(this.db,true)}catch{return{kind:'retry',retryAfterMs:5000,reason:'SIGNAL_CONNECTIONS_UNAVAILABLE'}}let chatId=channelRegistry.getDestination(i.destination)?.chatId??"";if(i.destination==="free"||i.destination==="admin"){try{chatId=await resolveHubChat(this.db,i.destination==="free"?"FREE":"ADMIN",chatId);}catch{return{kind:"retry",retryAfterMs:5000,reason:"TELEGRAM_CHANNEL_LOOKUP_UNAVAILABLE"};}}if(i.destination==="vip_forex_gold"||i.destination==="vip_crypto"){const audience=i.destination==="vip_forex_gold"?"VIP_FOREX_GOLD":"VIP_CRYPTO";try{chatId=await resolveHubChat(this.db,audience);}catch{return{kind:"retry",retryAfterMs:5000,reason:"TELEGRAM_CHANNEL_LOOKUP_UNAVAILABLE"};}}if(i.destination==="customer"){try{chatId=await this.customerChatId(i.customerId);}catch{return{kind:"retry",retryAfterMs:5000,reason:"CUSTOMER_TELEGRAM_IDENTITY_UNAVAILABLE"};}}if(!token||!chatId)return{kind:"permanent",reason:"TELEGRAM_DESTINATION_MISSING"};const policy=await this.dispatchPolicy(i.identity,i.destination,chatId);if(policy)return policy;try{await canonicalTelegramEditAllowed(this.db,i.identity,i.destination,chatId,i.messageId)}catch{return{kind:'suppressed',reason:'ORIGINAL_MESSAGE_ROOM_PROOF_REQUIRED'}}try{const response=await this.fetcher(`https://api.telegram.org/bot${token}/editMessageText`,{method:"POST",headers:{"Content-Type":"application/json","X-HashiBot-Message-Identity":i.identity},body:JSON.stringify({chat_id:chatId,message_id:i.messageId,text:i.text,parse_mode:i.parseMode??"HTML",disable_web_page_preview:true}),signal:AbortSignal.timeout(8000)}),body=await response.json().catch(()=>({})) as any;if(response.ok&&body.ok===true)return{kind:"accepted",messageId:i.messageId,...(body.result?.chat?.id!=null&&/^-?\d{1,20}$/.test(String(body.result.chat.id))?{chatId:String(body.result.chat.id)}:{})};const description=String(body.description??response.statusText);if(response.status===400&&/message to edit not found|message can't be edited/i.test(description))return{kind:"missing_original",reason:description};const classified=classifyDeliveryError(response.status,description);return classified.permanent?{kind:"permanent",reason:description}:{kind:"retry",retryAfterMs:classified.retryAfterSeconds*1000,reason:description}}catch(e){return{kind:"uncertain",reason:`EDIT_RESULT_UNKNOWN:${safeTransportError(e)}`}}}
}
function renderReferenceUpdate(symbol:string,label:string,lines:string[],basis:string,at:string){
 const copy=[`<b>${escapeSubscriberHtml(subscriberSymbol(symbol))} — ${label}</b>`,'',...lines,
  '',`<i>${escapeSubscriberHtml(subscriberSourceLabel(basis))} · ${escapeSubscriberHtml(subscriberDisplayTime(at))}</i>`].join('\n');
 if(!subscriberCopySafe(copy))throw Error('SUBSCRIBER_DIAGNOSTIC_BLOCKED');
 return [{text:copy,parseMode:'HTML' as const}];
}
function renderCanonicalTruthBody(t:CanonicalPublicationTruth,audience:any){
 const p=t.payload as any;
 if(p._publication_hold)throw Error(p._publication_hold);
 if(p._editorial_policy_wait)throw Error('EDITORIAL_POLICY_WAIT');
 const stop=isTerminalStopOutcome(t.eventType,t.payload),adminStop=stop&&audience==='admin';
 if(stop&&isSubscriberAudience(audience))throw Error('STOP_OUTCOME_ADMIN_ONLY');
 if(t.eventType==='AI_OPPORTUNITY')return [{text:renderAiOpportunity(p,audience),parseMode:'HTML' as const}];
 if(t.eventType==='VIP_NATIVE_REFERENCE_RESULT'){
  const spec=nativeSpec(p.strategy_id);
  if(!spec||!spec.symbols.includes(p.symbol)||p.strategy_version!==NATIVE_VERSION||(!adminStop&&p.channel!==audience)||
    p.channel!==(spec.venue==='SPOT'?'vip_crypto':'vip_forex_gold')||!['TP1','STOP','TIME_EXIT','REGIME_EXIT','TRAIL_UPDATE','UNRESOLVED'].includes(p.outcome)||
    !['LONG','SHORT'].includes(p.direction)||(p.outcome==='UNRESOLVED'?(p.level!=null||p.net_r!=null||!['MISSING_REFERENCE_BARS','MISSING_INDICATOR_HISTORY'].includes(p.reason)):(!Number.isFinite(p.level)||p.level<=0))||
    typeof p.setup_id!=='string'||!p.setup_id.startsWith('vip-v1:'+p.strategy_id+':'+p.symbol+':'+p.direction+':'))throw Error('NATIVE_OUTCOME_INVALID');
  if(p.outcome==='UNRESOLVED')return renderReferenceUpdate(p.symbol,'⚪ TRACKING ENDED',[
   'Price history is incomplete; the result is unverified.', 'Keep the original protection for any open position.'
  ],subscriberPriceBasis(p.price_basis,spec.venue==='SPOT'?'Spot reference':'Broker BID reference'),t.occurredAt);
  const labels:Record<string,string>={TP1:'🎯 EXIT TARGET HIT',STOP:'🛑 STOP HIT',TIME_EXIT:'⏱ TIME EXIT',REGIME_EXIT:'⏹ SIGNAL CLOSED',TRAIL_UPDATE:'🛡 STOP UPDATED'};
  return renderReferenceUpdate(p.symbol,labels[p.outcome],[`Price: <b>${subscriberPrice(p.level)}</b>`,
   ...(p.outcome==='TRAIL_UPDATE'?['Apply the updated protective stop.']:['Signal tracking closed.'])
  ],subscriberPriceBasis(p.price_basis,spec.venue==='SPOT'?'Spot reference':'Broker BID reference'),t.occurredAt);
 }
 if(t.eventType==='VIP_FX_REFERENCE_RESULT'){
  if((!adminStop&&audience!=='vip_forex_gold')||p.channel!=='vip_forex_gold'||p.kind!=='BID_CHART_REFERENCE'||
     !/^[A-Z]{6}$/.test(p.symbol)||!['TP1','TP2','RUNNER_STOP','STOP','TIME'].includes(p.outcome)||typeof p.setup_id!=='string'||
     !/^vip-v1:[A-Za-z0-9._:-]+$/.test(p.setup_id))throw Error('FX_REFERENCE_RESULT_INVALID');
  if(p.outcome==='TIME' && !(Number.isFinite(p.exit_price) && p.exit_price>0))throw Error('FX_REFERENCE_RESULT_INVALID');
  if(['TP2','RUNNER_STOP'].includes(p.outcome) && !(Number.isFinite(p.level)&&p.level>0))throw Error('FX_REFERENCE_RESULT_INVALID');
  const labels:Record<string,string>={TP1:'🎯 TP1 HIT',TP2:'🏁 TP2 HIT',RUNNER_STOP:'🛡 ENTRY STOP REACHED',STOP:'🛑 STOP HIT',TIME:'⏱ TIME EXIT'};
  const level=p.outcome==='TIME'?p.exit_price:p.level;
  return renderReferenceUpdate(p.symbol,labels[p.outcome],[Number.isFinite(level)?`Price: <b>${subscriberPrice(level)}</b>`:'Published price level reached.',
   ...(p.outcome==='TP1'?[]:['Signal tracking closed.'])
  ],subscriberPriceBasis(p.price_basis,'broker BID chart'),t.occurredAt);
 }
 if(t.eventType==='VIP_SPOT_MANAGEMENT'){
  const valid=['TRAIL_UPDATE','TRAIL_STOP','REGIME_EXIT'].includes(p.outcome) && p.strategy_version==='1.0.0' &&
    p.direction==='LONG' && ['ETHUSDT','BTCUSDT'].includes(p.symbol) &&
    new RegExp('^vip-v1:crypto\\.daily-ema-trend:'+p.symbol+':LONG:[0-9]+$').test(p.setup_id) &&
    [p.level,p.entry,p.initial_stop].every(v=>Number.isFinite(v)&&v>0) && p.initial_stop<p.entry;
  if((!adminStop&&audience!=='vip_crypto')||p.channel!=='vip_crypto'||!valid)throw Error('VIP_SPOT_MANAGEMENT_INVALID');
  return renderReferenceUpdate(p.symbol,p.outcome==='TRAIL_UPDATE'?'🛡 STOP UPDATED':p.outcome==='TRAIL_STOP'?'🛑 TRAILING STOP HIT':'⏹ TREND EXIT',[
   `Price: <b>${subscriberPrice(p.level)}</b>`,p.outcome==='TRAIL_UPDATE'?'Apply the new protective stop for the next daily candle.':'Signal tracking closed.'
  ],'Binance Spot · daily candle reference',t.occurredAt);
 }
 if(t.eventType==='VIP_CRYPTO_REFERENCE_OUTCOME'){
  if((!adminStop&&audience!=='vip_crypto')||p.channel!=='vip_crypto'||!['STOP','TP1','TP2','RUNNER_STOP','TIME_EXIT'].includes(p.outcome)||
     !/^[A-Z0-9]+USDT$/.test(p.symbol)||!['LONG','SHORT'].includes(p.direction)||
     !/^vip-v1:[A-Za-z0-9_.-]+:[A-Z0-9]+USDT:(LONG|SHORT):[0-9]+$/.test(p.setup_id)||
     !Number.isFinite(p.level)||p.level<=0)throw Error('VIP_REFERENCE_OUTCOME_INVALID');
  const labels:Record<string,string>={TP1:'🎯 TP1 HIT',TP2:'🏁 TP2 HIT',STOP:'🛑 STOP HIT',RUNNER_STOP:'🛡 ENTRY STOP REACHED',TIME_EXIT:'⏱ TIME EXIT'};
  return renderReferenceUpdate(p.symbol,labels[p.outcome],[`Price: <b>${subscriberPrice(p.level)}</b>`,
   ...(p.outcome==='TP1'?[]:['Signal tracking closed.'])
  ],subscriberPriceBasis(p.price_basis,'Closed market candle reference'),t.occurredAt);
 }
 if(t.eventType==='VIP_FREE_SAMPLE'){
  if(adminStop)throw Error('FREE_STOP_PRIMARY_SOURCE_REQUIRED');
  if(audience!=='free')throw Error('FREE_SIGNAL_PUBLICATION_SCOPE_INVALID');
  return [{text:renderFreeVipSample(p,t.occurredAt),parseMode:'HTML' as const}];
 }
 if(t.eventType==='VIP_CONDITIONAL'){
  const event=p.lifecycle as LifecycleEvent | undefined;
  if(!event||p.channel!==audience||!['vip_crypto','vip_forex_gold'].includes(audience)||
     (event.signal_status!=='CANCELLED'&&event.channel!==audience))throw Error('CONDITIONAL_PUBLICATION_SCOPE_INVALID');
  if(event.signal_status==='CONDITIONAL'&&(p.lifecycle.management==='DAILY_SPOT_TRAIL'||event.strategy_version && event.expires_at)&&
      !(Date.parse(event.timestamp_utc)<=Date.now()&&Date.now()<Date.parse(event.expires_at??'')))throw Error('VIP_ENTRY_REFERENCE_STALE');
  if(event.signal_status==='CONFIRMED'){
    const start=Date.parse(event.timestamp_utc);
    const deadline=event.entry_expires_at ? Date.parse(event.entry_expires_at) : event.entry_window?.entry_deadline_ms ?? start+WIDTH['15m'];
    const now=Date.now();
    if(!(Number.isFinite(start)&&start<=now&&now<deadline&&deadline<=start+16*60_000))throw Error('VIP_ENTRY_REFERENCE_STALE');
  }
  const rendered=p.lifecycle.management==='NATIVE_REFERENCE'?renderNativeSignal(p.lifecycle as NativeEvent):p.lifecycle.management==='DAILY_SPOT_TRAIL'?renderSpotTrend(p.lifecycle as SpotEvent):renderVipLifecycle(event);
  const copy=rendered;
  if(!subscriberCopySafe(copy))throw Error('SUBSCRIBER_DIAGNOSTIC_BLOCKED');
  return splitMessageSafely(copy,4000)
   .map(text=>({text,parseMode:'HTML' as const}));
 }
 if(t.eventType==="CONDITIONAL_SETUP"){
  const gap=p.state?.status==='DATA_GAP';
  if((gap||stop?audience!=='admin':audience!==(p.market_type==="crypto"?"vip_crypto":"vip_forex_gold")&&!(audience==='free'&&p.free_sample===true))||!["crypto","forex"].includes(p.market_type)||p.policy!=="conditional-signals/v1"||typeof p.message!=="string"||!p.message.trim())throw Error("CONDITIONAL_PUBLICATION_SCOPE_INVALID");
  // Reject stored operational failures before touching possibly incomplete signal terms.
  // Legacy account-result copy is rebuilt from canonical state below, then checked again.
  if(audience!=='admin'&&!subscriberDiagnosticsSafe(p.message))throw Error('SUBSCRIBER_DIAGNOSTIC_BLOCKED');
  if(audience==='free')return [{text:renderFreeConditionalSample(p.state),parseMode:'HTML' as const}];
  const conditionalVip=audience==='vip_crypto'||audience==='vip_forex_gold';
  if(conditionalVip&&!p._prior_product_delivery){assertVipStrategy(p.state?.strategy??p.strategy_id);if(!productEntryQuality(p.state?.strategy??p.strategy_id,p.state,t.occurredAt))throw Error('PRODUCT_ENTRY_QUALITY_REQUIRED');}
  const text=conditionalVip||adminStop?removeRawWinRates(conditionalMessage(p.state as ConditionalSetup)):escapeSubscriberHtml(p.message+(gap?`\nAdmin review: ${p.state.result??'Outcome unknown'}`:''));
  if(audience!=='admin'&&!subscriberCopySafe(text))throw Error('SUBSCRIBER_DIAGNOSTIC_BLOCKED');
  return splitMessageSafely(text,4000).map(text=>({text,parseMode:"HTML" as const}));
 }
 if(t.eventType==="EDITORIAL"){
  if(!p.editorial||p.editorial.audience!==(audience==="vip_crypto"||audience==="vip_forex_gold"?"vip":audience))throw Error("EDITORIAL_AUDIENCE_MISMATCH");
  const checked=validateEditorialPublication(p.editorial);if(!checked.valid)throw Error(checked.reason);
  const copy=renderEditorialPublication(p.editorial);if(audience!=='admin'&&!subscriberCopySafe(copy))throw Error('SUBSCRIBER_DIAGNOSTIC_BLOCKED');
  return splitMessageSafely(copy,4000).map(text=>({text,parseMode:"HTML" as const}));
 }
 const vip=audience==='vip'||audience==='vip_crypto'||audience==='vip_forex_gold';
 if(vip&&t.entityType==='signal'){
  if((audience==='vip_crypto'&&p.market_type!=='crypto')||(audience==='vip_forex_gold'&&p.market_type!=='forex'))throw Error('VIP_SIGNAL_MARKET_DESTINATION_MISMATCH');
  assertVipStrategy(p.strategy_id??p.strategy_name);
 }
 let text=t.entityType==="signal"&&vip?renderCanonicalVipSignal({signal_id:t.entityId,market:p.market_type,symbol:p.symbol,direction:p.direction,occurred_at:t.occurredAt,expires_at:p.expires_at,...(p.market_type==='crypto'?{management_policy:CRYPTO_VIP_SOURCE_POLICY}:{}),entry_low:p.entry_low,entry_high:p.entry_high,stop_loss:p.stop_loss,targets:[p.tp1,p.tp2].filter((v):v is number=>typeof v==="number"&&Number.isFinite(v)),risk_reward:p.risk_reward,strategy:p.strategy_id??p.strategy_name,grade:p.grade,confidence:p.confidence_score}):renderTelegramTemplate({eventType:t.eventType,market:p.market_type,symbol:p.symbol,direction:p.direction,grade:p.grade,confidence:p.confidence_score,entryLow:p.entry_low,entryHigh:p.entry_high,stopLoss:p.stop_loss,tp1:p.tp1,tp2:p.tp2,strategyName:p.strategy_name,reason:p.reason,details:p.details,timestamp:t.occurredAt,publicationMode:"preview"},audience);
 if(vip)text=removeRawWinRates(text);
 if(audience!=='admin'&&!subscriberCopySafe(text))throw Error('SUBSCRIBER_DIAGNOSTIC_BLOCKED');
 return splitMessageSafely(text,4000).map(text=>({text,parseMode:"HTML" as const}));
}
export function renderCanonicalTruth(t:CanonicalPublicationTruth,audience:any){
 const parts=renderCanonicalTruthBody(t,audience),source=t.payload._admin_stop_source as {chat_id?:string;message_id?:string}|undefined;
 if(audience!=='admin'||!isTerminalStopOutcome(t.eventType,t.payload)||!source)return parts;
 if(!/^-100[0-9]{2,17}$/.test(String(source.chat_id))||!/^[1-9][0-9]{0,15}$/.test(String(source.message_id)))return parts;
 const last=parts.length-1,link=`https://t.me/c/${String(source.chat_id).slice(4)}/${source.message_id}`;
 const suffix=`\n\n🔗 <a href="${link}">Original signal</a>\n<i>Admin review · share with your own explanation.</i>`;
 return parts.flatMap((part,index)=>index===last?splitMessageSafely(part.text+suffix,4000).map(text=>({text,parseMode:'HTML' as const})):[part]);
}
export const runCanonicalPublicationWorker=async(db:any,input:{workerId:string;limit?:number;transport?:PublicationTransport})=>{
 // Store failure holds new entries without stopping existing outcome reporting.
 // Never fall back to an active environment lane after a failed database read.
 const runtime=await loadSignalRuntimeSettings(db).catch(()=>resolveSignalRuntimeSettings(null,()=>undefined));
 return processCanonicalPublicationBatch({store:new SupabasePublicationStore(db,runtime),transport:input.transport??new TelegramCanonicalTransport(db),render:renderCanonicalTruth,workerId:input.workerId,limit:input.limit});
};
