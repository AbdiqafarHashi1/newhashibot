/** Owner-only visual acceptance tests. Fixtures never enter signal, execution or result tables. */
import {aiOpportunityHash,validateAiOpportunityPlan,type AiOpportunityPlan} from './ai-opportunity-contract.ts';
import {initialAiOpportunityState,validateAiOpportunityState,type AiOpportunityState,type AiOpportunityEvent,type AiOpportunityEventType} from './ai-opportunity-lifecycle.ts';
import {renderAiOpportunity} from './ai-opportunity-publication.ts';
import {renderEditorialPublication,type EditorialContentType,type EditorialPublication} from './telegram-product.ts';
import {projectSubscriberMediaCard,renderSubscriberMediaPng,subscriberPhotoCaption,type MediaSnapshot,type SubscriberMediaCard} from './subscriber-media-card.ts';
import {resolveHubChat,hubAudience,type HubAudience} from './telegram-hub.ts';
import {signalBotToken} from './signal-service-settings.ts';

export const PRESENTATION_TEST_VERSION='telegram-presentation/v1';
const DEMO='<b>🧪 DESIGN TEST · NOT LIVE</b>\n\n';
// All synthetic lifecycle dates use this fixed Wednesday. Owner design review
// remains available on weekends without bypassing the real publication calendar.
const DESIGN_MARKET_CLOCK=Date.parse('2026-12-16T12:00:00Z');
const W=15*60_000,iso=(n:number)=>new Date(n).toISOString();
export interface PresentationCase {key:string;kind:'text'|'photo';text:string;parentKey?:string;card?:SubscriberMediaCard}
export interface PresentationReceipt {key:string;kind:string;message_id:string;chat_id:string;reply_to_message_id:string|null;url:string|null;entities:unknown[];image_sha256?:string;image_bytes?:number;file_unique_id?:string;text:string}

async function demoPlan(market:'crypto'|'forex',now:number):Promise<AiOpportunityPlan>{
 const at=Math.floor(now/W)*W-6*W,forex=market==='forex';
 const p:AiOpportunityPlan={schema:'ai-opportunity-plan/v1',origin:'AI_ORIGIN',id:forex?'b1111111-1111-4111-8111-111111111111':'a1111111-1111-4111-8111-111111111111',policyVersion:2,
  market,symbol:forex?'XAUUSD':'BTCUSDT',sourceSymbol:forex?'XAU_USD':'BTCUSDT',timeframe:'15m',track:'INTRADAY',side:'sell',
  source:{source:forex?'SIGNAL_FOREX_READER':'BINANCE_USDM_KLINES',provider:forex?'DEMO_BROKER':'BINANCE',identity:forex?'presentation-preview-forex':'presentation-preview-perpetual',priceBasis:forex?'Demo gold CFD reference':'Demo USDT perpetual reference',instrumentType:forex?'FOREX_CFD':'USDT_PERPETUAL',observationId:'presentation-example',closedAt:iso(at)},
  confirmation:{kind:'CLOSED_CANDLE',operator:'BELOW',price:forex?2600:95000},entry:{kind:'NEXT_OBSERVED_OPEN',maxChaseR:0.125},stop:forex?2610:95400,tp1:forex?2590:94500,tp2:forex?2580:94000,
  management:{kind:'TP1_THEN_RUNNER',tp1Fraction:0.5,breakEvenAfterTp1:true},expiresAt:iso(at+4*W),maxHoldBars:8,
  setupFamily:'Presentation example',thesis:'A fictional breakdown used only to review the Telegram design.',invalidationReason:'The example becomes invalid at the original stop before entry.',evidenceIds:['presentation-example'],
  provenance:{generationId:'c1111111-1111-4111-8111-111111111111',requestKey:'ai-opportunity:'+'a'.repeat(64),responseId:'presentation-example',provider:'openai',model:'presentation-fixture',promptVersion:PRESENTATION_TEST_VERSION,policyHash:'b'.repeat(64),sourceHash:'c'.repeat(64),inputHash:'a'.repeat(64),generatedAt:iso(at+10_000),planHash:''}};
 p.provenance.planHash=await aiOpportunityHash(p);validateAiOpportunityPlan(p);return p;
}

function demoLifecycle(plan:AiOpportunityPlan,type:AiOpportunityEventType){
 const source=Date.parse(plan.source.closedAt),confirmation=source+W,entry=plan.confirmation.price-(plan.market==='forex'?0.5:25);
 let state:AiOpportunityState=initialAiOpportunityState(plan),at=source+10_000,price:number|null=null;
 if(!['WATCH','INVALIDATED','EXPIRED'].includes(type)){
  at=confirmation+10_000;price=entry;
  state={...state,version:2,status:'ACTIVE',lastClosedAt:iso(confirmation),confirmedAt:iso(confirmation),entryObservedAt:iso(at),entryPrice:entry,evaluatedAt:iso(at)};
 }
 if(['TP1','TP2','BREAK_EVEN'].includes(type)){
  at=confirmation+(type==='TP1'?W:2*W);price=type==='TP1'?plan.tp1:type==='TP2'?plan.tp2:entry;
  state={...state,version:type==='TP1'?3:4,tp1Reached:true,tp1ReachedAt:iso(confirmation+W),lastClosedAt:iso(at),evaluatedAt:iso(at)};
 }
 if(['TP2','BREAK_EVEN','SL','TIMEOUT'].includes(type)){
  if(type==='SL'){at=confirmation+W;price=plan.stop;}
  if(type==='TIMEOUT'){at=confirmation+8*W;price=entry;}
  state={...state,version:Math.max(3,state.version),status:'CLOSED',closedAt:iso(at),closeReason:type,lastClosedAt:iso(at),evaluatedAt:iso(at)};
 }
 if(type==='INVALIDATED'||type==='EXPIRED'){
  at=type==='EXPIRED'?Date.parse(plan.expiresAt)+W:source+W;price=type==='INVALIDATED'?plan.stop:null;
  state={...state,version:2,status:type,closedAt:iso(at),closeReason:type,lastClosedAt:iso(at),evaluatedAt:iso(at)};
 }
 validateAiOpportunityState(plan,state);
 const event:AiOpportunityEvent={id:plan.id+':'+type+':'+at,opportunityId:plan.id,planHash:plan.provenance.planHash,type,at:iso(at),price,reason:'Fictional presentation acceptance test only.',stateVersion:state.version};
 const payload={allowed:true,opportunity_id:plan.id,plan_hash:plan.provenance.planHash,event_id:event.id,current_status:state.status,free_sampled:true,plan,state,event};
 return{state,event,payload,at};
}

function demoSnapshot(plan:AiOpportunityPlan,type:'TP1'|'TP2'|'SL'):MediaSnapshot{
 const active=demoLifecycle(plan,'ACTIVE'),result=demoLifecycle(plan,type);
 const envelope=(item:ReturnType<typeof demoLifecycle>,id:string)=>({id,event_key:'ai-opportunity:'+item.event.id,event_type:'AI_OPPORTUNITY',event_version:item.state.version,occurred_at:item.event.at,
  payload:{event_id:item.event.id,event_type:item.event.type,opportunity_id:plan.id,plan_hash:plan.provenance.planHash,symbol:plan.symbol,market:plan.market}});
 return{parent:envelope(active,'d1111111-1111-4111-8111-111111111111'),event:envelope(result,'e1111111-1111-4111-8111-111111111111'),ai_origin:{plan,state:result.state,event:result.event,free_sampled:true},
  ...(type==='SL'?{admin_stop_delivery:{schema:'admin-stop-delivery/v1' as const,publication_work_id:'f1111111-1111-4111-8111-111111111111',text_delivery_id:'f2222222-2222-4222-8222-222222222222',chat_id:'-1000000000001',message_id:'2'},
    source_signal_receipt:{destination:plan.market==='crypto'?'vip_crypto' as const:'vip_forex_gold' as const,chat_id:'-1000000000002',message_id:'1'}}:{}),
 };
}

export async function buildTelegramPresentationPreview(audience:HubAudience,now=Date.now()):Promise<PresentationCase[]>{
 const market=audience==='VIP_FOREX_GOLD'?'forex':'crypto',target=audience==='FREE'?'free':market==='forex'?'vip_forex_gold':'vip_crypto';
 const plan=await demoPlan(market,DESIGN_MARKET_CLOCK),cases:PresentationCase[]=[];
 for(const [key,type,parentKey] of [
  ['watch','WATCH',undefined],['signal','ACTIVE','watch'],['tp1','TP1','signal'],['tp2','TP2','signal'],['stop','SL','signal'],
  ['breakeven','BREAK_EVEN','signal'],['time_exit','TIMEOUT','signal'],['cancelled','INVALIDATED','watch'],['expired','EXPIRED','watch'],
 ] as const){
  const adminStop=type==='SL'||type==='BREAK_EVEN';
  if(adminStop&&audience!=='ADMIN')continue;
  const item=demoLifecycle(plan,type);cases.push({key,kind:'text',text:DEMO+renderAiOpportunity(item.payload,adminStop?'admin':target,item.at),...(parentKey&&!adminStop?{parentKey}:{})});
 }
 for(const type of ['TP1','TP2','SL'] as const){
  if(type==='SL'&&audience!=='ADMIN')continue;
  const source=demoSnapshot(plan,type),destination=type==='SL'?'admin':target,card=projectSubscriberMediaCard(source,destination,destination==='free'?source:undefined);
  cases.push({key:type==='SL'?'stop_image':type.toLowerCase()+'_image',kind:'photo',text:DEMO+subscriberPhotoCaption(card),parentKey:type==='SL'?'stop':'signal',card});
 }
 const titles:Partial<Record<EditorialContentType,string>>={MORNING_BRIEF:market==='forex'?'FOREX & GOLD BRIEF':'CRYPTO BRIEF',NEWS_DIGEST:'NEWS FORMAT',EDUCATION:'QUICK LESSON',DAILY_RECAP:'DAILY RECAP',WEEKLY_RECAP:'WEEKLY RECAP',VIP_INVITATION:'VIP PREVIEW'};
 const rows:[string,EditorialContentType,{heading?:string;body:string}[]][]=[
  ['brief','MORNING_BRIEF',[
   {heading:'Observation',body:`${market==='forex'?'Gold':'BTC'} is inside a narrow range in this fictional example.`},
   {heading:'Observation',body:`${market==='forex'?'EUR/USD':'ETH'} has not shown a sustained directional move in this example.`},
   {heading:'Interpretation',body:'A clearer move could improve the outlook; the example does not establish a direction.'},
   {heading:'Watch next',body:'Wait for a separately confirmed signal with its original entry window and protection.'},
   {heading:'Uncertainty',body:'Sample layout only; no current market conditions are being reported.'},
  ]],
  ['news','NEWS_DIGEST',[
   {heading:'Observation',body:'This fictional headline demonstrates the news layout; no live event is being reported.'},
   {heading:'Observation',body:'Real news posts retain the reported event and its relevant source.'},
   {heading:'Interpretation',body:'Market implications are presented as interpretation, with uncertainty kept visible.'},
   {heading:'Watch next',body:'Real alerts include a verified event time when the source supplies one.'},
   {heading:'Uncertainty',body:'Sample content only; this is not a news announcement.'},
  ]],
  ['education','EDUCATION',[{heading:'Avoid chasing',body:'Use the published entry window. If price has already left it, wait for another setup.'}]],
  ['daily_recap','DAILY_RECAP',[{heading:'Sample day',body:'Activated: 3. Closed: 2. Open: 1.'},{heading:'Closed outcomes',body:'One final target reached; one stop reached.'},{heading:'Watches',body:'Two expired before entry and are excluded from trade results.'}]],
  ['weekly_recap','WEEKLY_RECAP',[{heading:'Sample week',body:'The recap separates completed signals, open signals and untriggered watches.'},{heading:'Review',body:'Every reported outcome links back to its original signal.'}]],
  ['vip_preview','VIP_INVITATION',[{heading:'Preview only',body:'VIP includes the complete plan and linked updates. This preview is not an entry signal.'}]],
 ];
 for(const [key,type,sections] of rows){
  const publication:EditorialPublication={content_id:'presentation-'+key,content_type:type,audience:type==='VIP_INVITATION'?'free':target==='free'?'free':'vip',title:titles[type]!,sections,source_type:['brief','news'].includes(key)?'APPROVED_INTELLIGENCE':'HUMAN_APPROVED',source_ids:['presentation-fixture'],generated_at:iso(now-1000),expires_at:iso(now+3600000),market_scope:[market],evidence_class:'FORWARD',author_type:'SYSTEM',requires_approval:false,approval_state:'NOT_REQUIRED',compliance_state:'APPROVED',dedupe_key:'presentation:'+key};
  cases.push({key,kind:'text',text:DEMO+renderEditorialPublication(publication)});
 }
 return cases;
}

const safeError=(v:unknown)=>String(v instanceof Error?v.message:v).replace(/https?:\/\/\S+/g,'[redacted]').replace(/bot\d+:[A-Za-z0-9_-]+/g,'bot[redacted]').slice(0,220);
const messageLink=(chat:string,id:string)=>chat.startsWith('-100')?`https://t.me/c/${chat.slice(4)}/${id}`:null;

/** Auth is enforced by telegram-test. Only fixed demo templates and verified configured rooms are accepted. */
export async function runTelegramPresentationPreview(db:any,body:Record<string,unknown>,fetcher:typeof fetch=fetch,pause:(ms:number)=>Promise<void>=ms=>new Promise(resolve=>setTimeout(resolve,ms))){
 const audience=hubAudience(body.audience??'ADMIN'),all=await buildTelegramPresentationPreview(audience);
 const smoke=new Set(audience==='FREE'?['signal','tp1_image','brief','vip_preview']:audience==='ADMIN'?['signal','tp1_image','stop','stop_image']:['signal','tp1_image','tp2_image']);
 const selected=body.suite==='smoke'?all.filter(c=>smoke.has(c.key)):all;
 const cases=selected.map(c=>({...c,parentKey:selected.some(p=>p.key===c.parentKey)?c.parentKey:undefined}));
 if(body.send!==true)return{success:true,mode:'preview',version:PRESENTATION_TEST_VERSION,audience,cases:cases.map(({card,...c})=>({...c,image:card?{symbol:card.symbol,outcome:card.outcome}:null}))};
 if(audience!=='ADMIN'&&body.suite!=='smoke')throw Error('FULL_PRESENTATION_SUITE_USES_ADMIN_CHANNEL');
 const runId=String(body.run_id??'');if(!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(runId))throw Error('PRESENTATION_RUN_UUID_REQUIRED');
 const chat=await resolveHubChat(db,audience),token=await signalBotToken(db,true);
 if(!token||!chat)throw Error('VERIFIED_ENABLED_CHANNEL_REQUIRED');
 const before=await db.from('audit_logs').select('action,after_data').eq('id',runId).maybeSingle();if(before.error)throw Error('PRESENTATION_AUDIT_UNAVAILABLE');
 if(before.data){if(before.data.action!=='telegram_presentation_test_run'||before.data.after_data?.audience!==audience)throw Error('PRESENTATION_RUN_SCOPE_MISMATCH');return{...before.data.after_data,reused:true};}
 const state:{success:boolean;version:string;audience:HubAudience;run_id:string;status:string;chat_id:string;receipts:PresentationReceipt[];error?:string}={success:false,version:PRESENTATION_TEST_VERSION,audience,run_id:runId,status:'SENDING',chat_id:chat,receipts:[]};
 // The audit primary key is the send-once reservation. Reusing a run never repeats uncertain sends.
 const reserved=await db.from('audit_logs').insert({id:runId,actor_user_id:null,action:'telegram_presentation_test_run',entity_type:'telegram_presentation',entity_id:runId,after_data:state,notes:'Labelled design fixtures only; no trading records or orders.'});
 if(reserved.error)throw Error('PRESENTATION_RUN_ALREADY_RESERVED');
 const save=async()=>{const r=await db.from('audit_logs').update({after_data:state}).eq('id',runId).eq('action','telegram_presentation_test_run');if(r.error)throw Error('PRESENTATION_RECEIPT_PERSISTENCE_UNAVAILABLE');};
 try{
  for(const item of cases){
   if(state.receipts.length>0)await pause(1100);
   const parent=item.parentKey?state.receipts.find(r=>r.key===item.parentKey)?.message_id:undefined;
   if(item.parentKey&&!parent)throw Error('PRESENTATION_PARENT_REQUIRED');
   let response:Response,imageMeta:{sha256:string;size:number}|undefined;
   const reply=parent?{message_id:Number(parent),allow_sending_without_reply:false}:undefined;
   if(item.kind==='photo'){
    const png=await renderSubscriberMediaPng(item.card!,{demo:true});imageMeta={sha256:png.sha256,size:png.bytes.length};
    const form=new FormData();form.set('chat_id',chat);form.set('photo',new Blob([png.bytes as Uint8Array<ArrayBuffer>],{type:'image/png'}),'hashibot-design-test.png');form.set('caption',item.text);form.set('parse_mode','HTML');form.set('disable_notification','true');if(reply)form.set('reply_parameters',JSON.stringify(reply));
    response=await fetcher(`https://api.telegram.org/bot${token}/sendPhoto`,{method:'POST',body:form,signal:AbortSignal.timeout(8000)});
   }else response=await fetcher(`https://api.telegram.org/bot${token}/sendMessage`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({chat_id:chat,text:item.text,parse_mode:'HTML',disable_web_page_preview:true,disable_notification:true,...(reply?{reply_parameters:reply}:{})}),signal:AbortSignal.timeout(8000)});
   const data=await response.json().catch(()=>null) as any,result=data?.result;
   if(!response.ok||data?.ok!==true)throw Error('PRESENTATION_TELEGRAM_REJECTED:'+safeError(data?.description??response.status));
   if(String(result?.chat?.id)!==chat||!Number.isSafeInteger(result?.message_id)||result.message_id<=0||parent&&String(result?.reply_to_message?.message_id)!==parent)throw Error('PRESENTATION_RECEIPT_UNCONFIRMED');
   const photo=Array.isArray(result.photo)?result.photo.at(-1):null;if(item.kind==='photo'&&!photo?.file_unique_id)throw Error('PRESENTATION_PHOTO_RECEIPT_UNCONFIRMED');
   state.receipts.push({key:item.key,kind:item.kind,message_id:String(result.message_id),chat_id:chat,reply_to_message_id:parent??null,url:messageLink(chat,String(result.message_id)),entities:result.entities??result.caption_entities??[],text:result.text??result.caption??'',...(imageMeta?{image_sha256:imageMeta.sha256,image_bytes:imageMeta.size,file_unique_id:photo.file_unique_id}:{})});
   await save();
  }
  state.success=true;state.status='SENT';await save();return state;
 }catch(error){state.status='STOPPED_REVIEW_REQUIRED';state.error=safeError(error);await save().catch(()=>{});return state;}
}
