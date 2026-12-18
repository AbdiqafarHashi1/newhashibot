import {signalBotToken} from './signal-service-settings.ts';
import { subscriberPhotoCaption, projectSubscriberMediaCard, renderSubscriberMediaPng, sha256Hex, SUBSCRIBER_MEDIA_TEMPLATE, type MediaSnapshot } from './subscriber-media-card.ts';
import {aiObject,validateAiOpportunityPlan,verifyAiOpportunityPlanHash} from './ai-opportunity-contract.ts';

export interface MediaJob {
  id: string; lease_token: string; destination: string; telegram_chat_id: string;
  publication_work_id?:string;parent_delivery_id?:string;text_delivery_id?:string;
  template_version?: string;
  parent_message_id: string; text_message_id: string; source_snapshot: MediaSnapshot;
  tp1_qualification?: MediaSnapshot | null;
  artifact_bucket?: string | null; artifact_path?: string | null; artifact_sha256?: string | null;
}
export interface MediaArtifact { bytes: Uint8Array; sha256: string; bucket: string; path: string }
export type PhotoResult =
  | { kind: 'SENT'; receipt: { chat_id: string; message_id: string; reply_to_message_id: string; file_id: string; file_unique_id: string } }
  | { kind: 'RETRY'; reason: string; retryAfterMs: number }
  | { kind: 'DEAD' | 'UNCERTAIN' | 'SUPPRESSED'; reason: string };
export interface MediaStore {
  claim(worker: string): Promise<MediaJob[]>;
  begin(job: MediaJob, artifact: MediaArtifact): Promise<{ allowed: boolean; reason?: string; chat_id?: string; parent_message_id?: string }>;
  finish(job: MediaJob, result: PhotoResult): Promise<void>;
}
export interface MediaArtifactStore { save(job: MediaJob, bytes: Uint8Array, sha256: string): Promise<MediaArtifact> }
export interface PhotoTransport { send(job: MediaJob, artifact: MediaArtifact, caption: string): Promise<PhotoResult> }

const safeReason = (error: unknown) => String(error instanceof Error ? error.message : error)
  .replace(/https?:\/\/\S+/g, '[redacted]').replace(/bot\d+:[A-Za-z0-9_-]+/g, 'bot[redacted]').slice(0, 240);
async function verifyMediaSource(job:MediaJob){
 if(job.template_version&&job.template_version!==SUBSCRIBER_MEDIA_TEMPLATE)throw Error('MEDIA_TEMPLATE_RETIRED');
 if(job.destination==='admin'){
  const proof=job.source_snapshot.admin_stop_delivery;
  if(!proof||proof.chat_id!==job.telegram_chat_id||proof.message_id!==job.text_message_id||proof.message_id!==job.parent_message_id
    ||proof.publication_work_id!==job.publication_work_id||proof.text_delivery_id!==job.text_delivery_id||proof.text_delivery_id!==job.parent_delivery_id)
    throw Error('ADMIN_STOP_TEXT_PARENT_REQUIRED');
 }
 if(job.source_snapshot?.event?.event_type!=='AI_OPPORTUNITY')return;
 const proof=job.source_snapshot.ai_origin;if(!aiObject(proof))throw Error('AI_TP1_SOURCE_REQUIRED');validateAiOpportunityPlan(proof.plan);
 if(!await verifyAiOpportunityPlanHash(proof.plan))throw Error('AI_TP1_SOURCE_HASH_INVALID');
}

export class SupabaseSubscriberMediaStore implements MediaStore {
  constructor(private db: any) {}
  async claim(worker: string): Promise<MediaJob[]> {
    const {data,error}=await this.db.rpc('claim_subscriber_lifecycle_media',{p_worker:worker,p_limit:1});
    if(error)throw Error('MEDIA_QUEUE_UNAVAILABLE');return (data??[]).filter((row:Record<string,unknown>)=>row.state==='CLAIMED');
  }
  async begin(job: MediaJob, artifact: MediaArtifact) {
    const {data,error}=await this.db.rpc('begin_subscriber_media_send',{p_id:job.id,p_lease:job.lease_token,p_bucket:artifact.bucket,p_path:artifact.path,p_sha256:artifact.sha256});
    if(error)throw Error('MEDIA_SEND_RESERVATION_UNAVAILABLE');
    if(!data||typeof data.allowed!=='boolean')throw Error('MEDIA_SEND_RESERVATION_INVALID');
    return data;
  }
  async finish(job: MediaJob, result: PhotoResult) {
    const {error}=await this.db.rpc('finish_subscriber_media',{
      p_id:job.id,p_lease:job.lease_token,p_state:result.kind,
      p_receipt:result.kind==='SENT'?result.receipt:null,
      p_reason:result.kind==='SENT'?null:safeReason(result.reason),
      p_retry_at:result.kind==='RETRY'?new Date(Date.now()+Math.max(1000,Math.min(result.retryAfterMs,3_600_000))).toISOString():null,
    });
    if(error)throw Error('MEDIA_RECEIPT_PERSISTENCE_UNAVAILABLE');
  }
}

/** Immutable private files are retained with the queue receipt; no public URL or expiring link is sent. */
export class SupabaseSubscriberMediaArtifacts implements MediaArtifactStore {
  constructor(private db: any) {}
  async save(job: MediaJob, bytes: Uint8Array, sha256: string): Promise<MediaArtifact> {
    const bucket='phase-o-artifacts',path=`subscriber-media/${job.id}/${sha256}.png`;
    if(job.artifact_sha256 && (job.artifact_sha256!==sha256||job.artifact_path!==path||job.artifact_bucket!==bucket)) throw Error('MEDIA_ARTIFACT_RENDER_DRIFT');
    const {data:bucketInfo,error:bucketError}=await this.db.storage.getBucket(bucket);
    if(bucketError||!bucketInfo||bucketInfo.public!==false)throw Error('MEDIA_PRIVATE_ARTIFACT_BUCKET_REQUIRED');
    const storage=this.db.storage.from(bucket);
    const {error}=await storage.upload(path,new Blob([bytes as Uint8Array<ArrayBuffer>],{type:'image/png'}),{contentType:'image/png',upsert:false,cacheControl:'31536000'});
    if(error){
      // A prior attempt can already have uploaded the same immutable PNG. A conflict is not proof.
      const {data:existing,error:readError}=await storage.download(path);
      if(readError||!existing)throw Error('MEDIA_ARTIFACT_STORAGE_UNAVAILABLE');
      const saved=new Uint8Array(await existing.arrayBuffer());
      if(await sha256Hex(saved)!==sha256)throw Error('MEDIA_ARTIFACT_HASH_MISMATCH');
    }
    return{bytes,sha256,bucket,path};
  }
}

/** A Telegram request with an unknown outcome is held for reconciliation, never blindly retried. */
export class TelegramSubscriberPhotoTransport implements PhotoTransport {
  constructor(private token: string,private fetcher: typeof fetch=fetch) {}
  async send(job: MediaJob, artifact: MediaArtifact, caption: string): Promise<PhotoResult> {
    try{
      await verifyMediaSource(job);
      const approved=subscriberPhotoCaption(projectSubscriberMediaCard(job.source_snapshot,job.destination,job.tp1_qualification??undefined));
      if(caption!==approved)return{kind:'SUPPRESSED',reason:'OUTCOME_PHOTO_CAPTION_MISMATCH'};
    }catch(error){return{kind:'SUPPRESSED',reason:safeReason(error)};}
    if(!this.token)return{kind:'DEAD',reason:'TELEGRAM_BOT_TOKEN_MISSING'};
    if(!/^-?\d{1,20}$/.test(job.telegram_chat_id)||!/^\d+$/.test(job.parent_message_id)
      || !Number.isSafeInteger(Number(job.parent_message_id))||Number(job.parent_message_id)<=0
      || !['free','vip_crypto','vip_forex_gold','admin'].includes(job.destination)||caption.length>1024)
      return{kind:'DEAD',reason:'MEDIA_EXACT_ROOM_PARENT_AND_CAPTION_REQUIRED'};
    const form=new FormData();form.set('chat_id',job.telegram_chat_id);
    form.set('photo',new Blob([artifact.bytes as Uint8Array<ArrayBuffer>],{type:'image/png'}),'hashibot-lifecycle.png');
    form.set('caption',caption);
    form.set('parse_mode','HTML');
    form.set('reply_parameters',JSON.stringify({message_id:Number(job.parent_message_id),allow_sending_without_reply:false}));
    try {
      const response=await this.fetcher(`https://api.telegram.org/bot${this.token}/sendPhoto`,{method:'POST',body:form,signal:AbortSignal.timeout(8000)});
      const body=await response.json().catch(()=>null) as any;
      if(response.ok&&body?.ok===true){
        const result=body.result,photos=Array.isArray(result?.photo)?result.photo:[],photo=photos.at(-1);
        if(String(result?.chat?.id)!==job.telegram_chat_id||String(result?.reply_to_message?.message_id)!==job.parent_message_id||!Number.isSafeInteger(result?.message_id)
          ||result.message_id<=0||typeof photo?.file_id!=='string'||!photo.file_id||typeof photo?.file_unique_id!=='string'||!photo.file_unique_id)
          return{kind:'UNCERTAIN',reason:'PHOTO_ACCEPTED_WITHOUT_MATCHING_COMPLETE_RECEIPT'};
        return{kind:'SENT',receipt:{chat_id:String(result.chat.id),message_id:String(result.message_id),reply_to_message_id:String(result.reply_to_message.message_id),file_id:photo.file_id,file_unique_id:photo.file_unique_id}};
      }
      // An explicit rate-limit rejection is safe to retry; an opaque 5xx/proxy response is not.
      if(response.status===429&&body?.ok===false&&Number(body.error_code)===429)
        return{kind:'RETRY',reason:'TELEGRAM_PHOTO_RATE_LIMIT',retryAfterMs:Math.max(1000,Math.min(Number(body.parameters?.retry_after)||60,3600)*1000)};
      if(response.status>=400&&response.status<500&&body?.ok===false)
        return{kind:'DEAD',reason:'TELEGRAM_PHOTO_REJECTED:'+safeReason(body.description??response.status)};
      return{kind:'UNCERTAIN',reason:'PHOTO_HTTP_RESULT_UNKNOWN:'+response.status};
    } catch(error) {return{kind:'UNCERTAIN',reason:'PHOTO_NETWORK_RESULT_UNKNOWN:'+safeReason(error)};}
  }
}

export interface MediaBatchResult { status: 'COMPLETE' | 'UNAVAILABLE'; jobs: { id: string; state: string; reason?: string }[]; error?: string }

/** One bounded optional image per call, after essential text. A renderer/storage failure cannot alter text. */
export async function processSubscriberMedia(input:{store:MediaStore;artifacts:MediaArtifactStore;transport:PhotoTransport;workerId:string}):Promise<MediaBatchResult> {
  const jobs=await input.store.claim(input.workerId),results:MediaBatchResult['jobs']=[];
  for(const job of jobs.slice(0,1)){
    let png: Awaited<ReturnType<typeof renderSubscriberMediaPng>>,caption: string;
    let card:ReturnType<typeof projectSubscriberMediaCard>;
    try{await verifyMediaSource(job);card=projectSubscriberMediaCard(job.source_snapshot,job.destination,job.tp1_qualification??undefined);caption=subscriberPhotoCaption(card);}
    catch(error){const reason=safeReason(error);await input.store.finish(job,{kind:'SUPPRESSED',reason});results.push({id:job.id,state:'SUPPRESSED',reason});continue;}
    try{png=await renderSubscriberMediaPng(card);}
    catch(error){const reason=safeReason(error);await input.store.finish(job,{kind:'DEAD',reason});results.push({id:job.id,state:'DEAD',reason});continue;}
    let artifact: MediaArtifact;
    try{artifact=await input.artifacts.save(job,png.bytes,png.sha256);}
    catch(error){const reason=safeReason(error),permanent=/HASH_MISMATCH|RENDER_DRIFT/.test(reason);await input.store.finish(job,permanent?{kind:'DEAD',reason}:{kind:'RETRY',reason,retryAfterMs:60_000});results.push({id:job.id,state:permanent?'DEAD':'RETRY',reason});continue;}
    // If this RPC's response is lost it may have set SENDING. Do not dispatch or roll it back blindly.
    let reservation: Awaited<ReturnType<MediaStore['begin']>>;
    try{reservation=await input.store.begin(job,artifact);}catch(error){results.push({id:job.id,state:'RECONCILIATION_REQUIRED',reason:safeReason(error)});continue;}
    if(!reservation.allowed){results.push({id:job.id,state:'SUPPRESSED',reason:reservation.reason});continue;}
    if(reservation.chat_id!==job.telegram_chat_id||reservation.parent_message_id!==job.parent_message_id){
      await input.store.finish(job,{kind:'DEAD',reason:'MEDIA_SEND_SCOPE_MISMATCH'});results.push({id:job.id,state:'DEAD',reason:'MEDIA_SEND_SCOPE_MISMATCH'});continue;
    }
    let sent: PhotoResult;
    try{sent=await input.transport.send(job,artifact,caption);}catch(error){sent={kind:'UNCERTAIN',reason:'PHOTO_TRANSPORT_THROW:'+safeReason(error)};}
    try{await input.store.finish(job,sent);results.push({id:job.id,state:sent.kind,...(sent.kind==='SENT'?{}:{reason:sent.reason})});}
    catch{results.push({id:job.id,state:'RECONCILIATION_REQUIRED',reason:'MEDIA_RECEIPT_PERSISTENCE_UNAVAILABLE'});}
  }
  return{status:'COMPLETE',jobs:results};
}

export async function runSubscriberLifecycleMedia(db:any,workerId:string) {
  return processSubscriberMedia({store:new SupabaseSubscriberMediaStore(db),artifacts:new SupabaseSubscriberMediaArtifacts(db),transport:new TelegramSubscriberPhotoTransport(await signalBotToken(db,true)),workerId});
}

export async function publishTextThenOptionalMedia<T>(publishText:()=>Promise<T>,publishMedia:()=>Promise<MediaBatchResult>) {
  const deliveries=await publishText();
  let media:MediaBatchResult;
  try{media=await publishMedia();}catch(error){media={status:'UNAVAILABLE',jobs:[],error:safeReason(error)};}
  return{deliveries,media};
}
