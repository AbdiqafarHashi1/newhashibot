/** Phase M server-only consumer of canonical truth. It never creates lifecycle facts. */
import {isSubscriberAudience,isTerminalStopOutcome} from './telegram-stop-outcome-policy.ts';
export type PublicationAudience = "free" | "vip" | "vip_forex_gold" | "vip_crypto" | "customer" | "admin" | "owner";
export type SendResult = { kind: "accepted"; messageId: string; chatId?: string } | { kind: "retry"; retryAfterMs: number; reason: string } | { kind: "permanent"; reason: string } | {kind:"suppressed";reason:string} | { kind: "uncertain"; reason: string } | {kind:"missing_original";reason:string};
export interface PublicationClaim { id:string; entityType:string; entityId:string; eventType:string; eventVersion:number; destination:PublicationAudience; customerId:string|null; attemptCount:number; leaseToken:string }
export interface CanonicalPublicationTruth { entityType:string; entityId:string; eventType:string; eventVersion:number; occurredAt:string; customerId?:string|null; payload:Readonly<Record<string,unknown>> }
export interface PublicationPart { text:string; parseMode?:"HTML"|"MarkdownV2"|"Markdown" }
export interface PublicationStore {
  claim(input:{workerId:string;limit:number;leaseSeconds:number;maxAttempts:number}):Promise<PublicationClaim[]>;
  loadTruth(claim:PublicationClaim):Promise<CanonicalPublicationTruth|null>;
  reservePart(input:{claim:PublicationClaim;part:number;identity:string}):Promise<{state:"SEND"|"DELIVERED"|"UNCERTAIN"|"SUPPRESSED";deliveryId:string;reason?:string;messageId?:string;operation?:"SEND"|"EDIT"|"FOLLOW_UP";previousMessageId?:string}>;
  finishPart(input:{deliveryId:string;state:"DELIVERED"|"RETRY"|"DEAD"|"UNCERTAIN";messageId?:string;chatId?:string;reason?:string;nextAttemptAt?:string}):Promise<void>;
  finishClaim(input:{claim:PublicationClaim;state:"SENT"|"RETRY"|"DEAD"|"SUPPRESSED";reason?:string;nextAttemptAt?:string}):Promise<void>;
}
export interface PublicationTransport { send(input:{destination:PublicationAudience;customerId:string|null;text:string;parseMode?:"HTML"|"MarkdownV2"|"Markdown";identity:string}):Promise<SendResult>;edit?(input:{destination:PublicationAudience;customerId:string|null;text:string;parseMode?:"HTML"|"MarkdownV2"|"Markdown";identity:string;messageId:string}):Promise<SendResult> }
export type CanonicalRenderer=(truth:CanonicalPublicationTruth,audience:PublicationAudience)=>Promise<PublicationPart[]>|PublicationPart[];

const PUBLIC_EVENTS=new Set(["EDITORIAL","SIGNAL_QUALIFIED","SIGNAL_ACTIVATED","SIGNAL_EXPIRED","SIGNAL_CANCELLED","SIGNAL_OUTCOME","TP1","BREAKEVEN","PROFIT_LOCK","TRAILING","TP2","STOP","TERMINAL_CLOSURE"]);
const CUSTOMER_EVENTS=new Set(["SUBMISSION","SUBMISSION_UNCERTAIN","RECONCILIATION","FILL","PROTECTION_PENDING","PROTECTION_VERIFIED","PROTECTION_INCIDENT","SAFETY_CLOSE","TERMINAL_CLOSURE"]);
const ADMIN_EVENTS=new Set(["CERTIFICATION","OPERATIONAL_INCIDENT","PROTECTION_INCIDENT"]);
export function audienceAllows(claim:PublicationClaim,truth:CanonicalPublicationTruth):boolean {
  if(claim.entityId!==truth.entityId||claim.entityType!==truth.entityType||claim.eventType!==truth.eventType||claim.eventVersion!==truth.eventVersion)return false;
  const stop=isTerminalStopOutcome(truth.eventType,truth.payload),adminStop=stop&&claim.destination==='admin';
  if(stop&&isSubscriberAudience(claim.destination))return false;
  if(claim.eventType==='AI_OPPORTUNITY')return truth.entityType==='lifecycle_event'&&!truth.customerId&&!claim.customerId&&['AI_ORIGIN','STRATEGY_GPT'].includes(String(truth.payload.source))&&
    (stop||truth.payload.event_type==='DATA_GAP'?claim.destination==='admin':claim.destination==='free'&&truth.payload.free_sampled===true||claim.destination===(truth.payload.market==='crypto'?'vip_crypto':'vip_forex_gold'));
  if(claim.eventType==='VIP_FREE_SAMPLE')return truth.entityType==='lifecycle_event'&&!truth.customerId&&!claim.customerId&&!stop&&claim.destination==='free';
  if(claim.eventType==='VIP_FX_REFERENCE_RESULT')return truth.entityType==='lifecycle_event'&&!truth.customerId&&!claim.customerId&&
    (adminStop||claim.destination==='vip_forex_gold')&&truth.payload.channel==='vip_forex_gold'&&truth.payload.kind==='BID_CHART_REFERENCE';
  if(['VIP_CRYPTO_REFERENCE_OUTCOME','VIP_SPOT_MANAGEMENT'].includes(claim.eventType))return truth.entityType==='lifecycle_event'&&!truth.customerId&&!claim.customerId&&
    (adminStop||claim.destination==='vip_crypto')&&truth.payload.channel==='vip_crypto';
  if(claim.eventType==='VIP_NATIVE_REFERENCE_RESULT')return truth.entityType==='lifecycle_event'&&!truth.customerId&&!claim.customerId&&
    ['vip_crypto','vip_forex_gold'].includes(String(truth.payload.channel))&&(adminStop||truth.payload.channel===claim.destination);
  if(claim.eventType==='VIP_CONDITIONAL')return truth.entityType==='lifecycle_event'&&!truth.customerId&&!claim.customerId&&
    (claim.destination==='vip_crypto'||claim.destination==='vip_forex_gold')&&truth.payload.channel===claim.destination;
  if(claim.eventType==="CONDITIONAL_SETUP"){
   const state=truth.payload.state as {status?:string}|undefined;
   return truth.entityType==="lifecycle_event"&&!truth.customerId&&!claim.customerId&&["crypto","forex"].includes(String(truth.payload.market_type))&&truth.payload.policy==="conditional-signals/v1"&&
    (stop||state?.status==='DATA_GAP'?claim.destination==='admin':claim.destination===(truth.payload.market_type==='crypto'?'vip_crypto':'vip_forex_gold')||claim.destination==='free'&&truth.payload.free_sample===true);
  }
  if(claim.destination==="free"||claim.destination==="vip"||claim.destination==="vip_forex_gold"||claim.destination==="vip_crypto")return PUBLIC_EVENTS.has(claim.eventType)&&!truth.customerId&&!claim.customerId;
  if(claim.destination==="customer")return CUSTOMER_EVENTS.has(claim.eventType)&&!!claim.customerId&&claim.customerId===truth.customerId;
  if(claim.destination==="admin")return stop&&truth.entityType==='lifecycle_event'&&!truth.customerId&&!claim.customerId||ADMIN_EVENTS.has(claim.eventType)||CUSTOMER_EVENTS.has(claim.eventType);
  return claim.destination==="owner";
}
export const publicationIdentity=(c:PublicationClaim,part:number)=>`${c.entityType}:${c.entityId}:v${c.eventVersion}:${c.destination}:p${part}`.toLowerCase();
const next=(ms:number)=>new Date(Date.now()+Math.min(Math.max(ms,1_000),3_600_000)).toISOString();

/** A reserved part is never blindly resent after an uncertain response: operator reconciliation is required. */
export async function processCanonicalPublicationBatch(input:{store:PublicationStore;transport:PublicationTransport;render:CanonicalRenderer;workerId:string;limit?:number;leaseSeconds?:number;maxAttempts?:number}){
 const claims=await input.store.claim({workerId:input.workerId,limit:Math.min(input.limit??25,100),leaseSeconds:Math.min(input.leaseSeconds??300,300),maxAttempts:Math.min(input.maxAttempts??5,10)});
 const deliver=async(claim:PublicationClaim)=>{
  const truth=await input.store.loadTruth(claim);
  if(!truth||!audienceAllows(claim,truth)){await input.store.finishClaim({claim,state:"SUPPRESSED",reason:truth?"AUDIENCE_OR_VERSION_MISMATCH":"CANONICAL_TRUTH_MISSING"});return {id:claim.id,state:"SUPPRESSED"};}
  let parts:PublicationPart[];try{parts=await input.render(truth,claim.destination)}catch(error){await input.store.finishClaim({claim,state:"SUPPRESSED",reason:`PUBLICATION_HELD:${error instanceof Error?error.message:String(error)}`});return {id:claim.id,state:"SUPPRESSED"};}
  let failed:false|"RETRY"|"DEAD"|"UNCERTAIN"|"SUPPRESSED"=false,reason="",retryAt:string|undefined;
  for(let i=0;i<parts.length;i++){
   const identity=publicationIdentity(claim,i),reservation=await input.store.reservePart({claim,part:i,identity});
   if(reservation.state==="DELIVERED")continue;
   if(reservation.state==="SUPPRESSED"){failed="SUPPRESSED";reason=reservation.reason??"TELEGRAM_CONTENT_POLICY_UNAVAILABLE";break}
   if(reservation.state==="UNCERTAIN"){failed="UNCERTAIN";reason="PREVIOUS_SUBMISSION_UNCERTAIN";break}
   const request={destination:claim.destination,customerId:claim.customerId,text:parts[i].text,parseMode:parts[i].parseMode,identity};let sent:SendResult;try{sent=reservation.operation==="EDIT"?(reservation.previousMessageId&&input.transport.edit?await input.transport.edit({...request,messageId:reservation.previousMessageId}):{kind:'suppressed',reason:'ORIGINAL_MESSAGE_EDIT_PROOF_REQUIRED'}):await input.transport.send(request);if(sent.kind==="missing_original")sent={kind:'suppressed',reason:'ORIGINAL_MESSAGE_MISSING_REVIEW_REQUIRED'}}catch(error){sent={kind:"uncertain",reason:`TRANSPORT_THROW:${error instanceof Error?error.message:String(error)}`}}
   if(sent.kind==="accepted")await input.store.finishPart({deliveryId:reservation.deliveryId,state:"DELIVERED",messageId:sent.messageId,...(sent.chatId?{chatId:sent.chatId}:{})});
   else if(sent.kind==="retry"){failed="RETRY";reason=sent.reason;retryAt=next(sent.retryAfterMs);await input.store.finishPart({deliveryId:reservation.deliveryId,state:"RETRY",reason,nextAttemptAt:retryAt});break}
   else if(sent.kind==="suppressed"){failed="SUPPRESSED";reason=sent.reason;await input.store.finishPart({deliveryId:reservation.deliveryId,state:"DEAD",reason});break}
   else if(sent.kind==="permanent"){failed="DEAD";reason=sent.reason;await input.store.finishPart({deliveryId:reservation.deliveryId,state:"DEAD",reason});break}
   else {failed="UNCERTAIN";reason=sent.reason;await input.store.finishPart({deliveryId:reservation.deliveryId,state:"UNCERTAIN",reason});break}
  }
  const state=failed==="SUPPRESSED"?"SUPPRESSED":failed==="DEAD"?"DEAD":failed?"RETRY":"SENT";await input.store.finishClaim({claim,state,reason:reason||undefined,nextAttemptAt:failed==="UNCERTAIN"?undefined:retryAt});return {id:claim.id,state,detail:failed||undefined};
 };
 // Independent subscriber channels can send simultaneously. Keep each
 // room in claim order, including all parts and parent receipts. Mixed
 // and administrative batches retain their cross-channel dependencies.
 if(claims.length>1&&claims.every(c=>c.eventType==='AI_OPPORTUNITY'&&['free','vip_crypto','vip_forex_gold'].includes(c.destination))){
  const rooms=new Map<PublicationAudience,number[]>();
  claims.forEach((c,index)=>{
   const queue=rooms.get(c.destination)??[];
   queue.push(index);rooms.set(c.destination,queue);
  });
  const sent:Awaited<ReturnType<typeof deliver>>[]=[];
  const workers=await Promise.allSettled([...rooms.values()].map(async queue=>{
   for(const index of queue)sent[index]=await deliver(claims[index]);
  }));
  for(const w of workers)if(w.status==='rejected')throw w.reason;
  return sent;
 }
 const results=[];
 for(const claim of claims)results.push(await deliver(claim));
 return results;
}
