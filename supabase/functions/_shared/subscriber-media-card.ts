/** Deterministic PNGs from immutable canonical facts. No runtime network, model or font service. */
import {MediaRaster,MEDIA_COLORS as C,drawHashibotLogo,encodeMediaPng} from './subscriber-media-raster.ts';
import {aiObject,aiTime,canonicalAiValue,validateAiOpportunityPlan} from './ai-opportunity-contract.ts';
import {validateAiOpportunityState} from './ai-opportunity-lifecycle.ts';
import {escapeSubscriberHtml,subscriberPrice,subscriberSymbol,subscriberDisplayTime,subscriberSourceLabel} from './subscriber-copy.ts';
export const SUBSCRIBER_MEDIA_TEMPLATE = 'lifecycle-png/v3';
export type MediaAudience = 'vip_crypto' | 'vip_forex_gold' | 'admin';
type SourceMediaAudience = Exclude<MediaAudience,'admin'>;
export type MediaOutcome = 'TP1' | 'TP2' | 'STOP';
export interface MediaEvent {
  id: string; event_key: string; event_type: string; event_version: number; occurred_at: string;
  payload: Record<string, unknown>;
}
export interface AdminStopDeliveryProof {
  schema:'admin-stop-delivery/v1';publication_work_id:string;text_delivery_id:string;chat_id:string;message_id:string;
}
export interface SourceSignalReceipt {destination:SourceMediaAudience;chat_id:string;message_id:string}
export interface MediaSnapshot {
  event: MediaEvent; parent: MediaEvent; qualification?: MediaSnapshot; ai_origin?: unknown;
  admin_stop_delivery?:AdminStopDeliveryProof;source_signal_receipt?:SourceSignalReceipt;
}
export interface RecordedBar { at: number; open: number; high: number; low: number; close: number }
export interface LifecycleCard {
  symbol: string; direction: 'LONG' | 'SHORT'; audience: MediaAudience | 'free'; title: string;
  outcome: MediaOutcome; terminal: boolean; level: number; levelLabel: string; asOf: string; priceBasis: string;
  setupId: string; eventId: string; eventVersion: number; parentId: string; timeframe: string | null;
  levels: { label: string; value: number }[]; observedBar: RecordedBar | null;
  managementNote: string; caution: string;
}
export interface FreeLifecycleCard {
  audience: 'free'; symbol: string; title: string; outcome: MediaOutcome; terminal: boolean; asOf: string; reference: string;
}
export type SubscriberMediaCard = LifecycleCard | FreeLifecycleCard;

const object = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('MEDIA_SOURCE_OBJECT_REQUIRED');
  return value as Record<string, unknown>;
};
const positive = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0;
const same = (a: number, b: number) => Math.abs(a - b) <= Math.max(a, b) * 1e-10;
const price = subscriberPrice;
const OUTCOME_TITLES: Record<MediaOutcome,string> = {TP1:'TP1 reached',TP2:'TP2 reached',STOP:'Stop reached'};
const outcomeDisplayLabel=(card:SubscriberMediaCard)=>card.outcome==='TP1'&&card.terminal?'TARGET':card.outcome;
const text = (value: unknown, max: number): string => {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\u0000-\u001f\u007f]/.test(value)) throw Error('MEDIA_SOURCE_TEXT_INVALID');
  return value.trim();
};
const time = (value: unknown): number => {
  const parsed = typeof value === 'string' ? Date.parse(value) : NaN;
  if (!Number.isFinite(parsed)) throw Error('MEDIA_SOURCE_TIME_INVALID');
  return parsed;
};
const verifiedCards = new WeakSet<object>();
function verifiedCard<T extends SubscriberMediaCard>(card:T):T {
  if('level' in card){card.levels.forEach(Object.freeze);Object.freeze(card.levels);if(card.observedBar)Object.freeze(card.observedBar);}
  verifiedCards.add(card);return Object.freeze(card);
}
function assertOutcomeCard(card:SubscriberMediaCard){
  if(!['TP1','TP2','STOP'].includes(card.outcome)||card.title!==OUTCOME_TITLES[card.outcome]||!verifiedCards.has(card))throw Error('VERIFIED_OUTCOME_IMAGE_REQUIRED');
}

/** The SQL queue supplies independently verified original-signal and same-room Admin text receipts. */
function adminStopReceiptProof(snapshot:MediaSnapshot,sourceAudience:SourceMediaAudience):void {
  const delivered=snapshot.admin_stop_delivery,source=snapshot.source_signal_receipt;
  const id=(value:unknown)=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
  const chat=(value:unknown)=>typeof value==='string'&&/^-?\d{1,20}$/.test(value);
  const message=(value:unknown)=>typeof value==='string'&&/^\d+$/.test(value)&&Number.isSafeInteger(Number(value))&&Number(value)>0;
  if(delivered?.schema!=='admin-stop-delivery/v1'||!id(delivered.publication_work_id)||!id(delivered.text_delivery_id)
    ||!chat(delivered.chat_id)||!message(delivered.message_id)||source?.destination!==sourceAudience||!chat(source.chat_id)||!message(source.message_id)
    ||source.chat_id===delivered.chat_id&&source.message_id===delivered.message_id)throw Error('ADMIN_STOP_DELIVERY_PROOF_REQUIRED');
}

/** Only an original named target or stop; never an internal native/full/trailing exit alias. */
function lifecycleOutcomeProof(snapshot:MediaSnapshot,audience:string){
  if(audience!=='vip_crypto'&&audience!=='vip_forex_gold')throw Error('MEDIA_OUTCOME_MARKET_REQUIRED');
  const event=object(snapshot?.event),parent=object(snapshot?.parent),p=object(event.payload),parentPayload=object(parent.payload),plan=object(parentPayload.lifecycle);
  const kind=String(event.event_type);
  if(!['TP1','TP2','STOP'].includes(String(p.outcome))||!['VIP_FX_REFERENCE_RESULT','VIP_CRYPTO_REFERENCE_OUTCOME'].includes(kind))throw Error('NAMED_OUTCOME_IMAGE_ONLY');
  const outcome=p.outcome as MediaOutcome;
  if(p.channel!==audience||parentPayload.channel!==audience||parent.event_type!=='VIP_CONDITIONAL'||plan.signal_status!=='CONFIRMED')throw Error('MEDIA_CANONICAL_SCOPE_MISMATCH');
  const setupId=text(p.setup_id,200);
  if(!/^vip-v1:[A-Za-z0-9_.-]+:[A-Z0-9]+:(LONG|SHORT):\d+$/.test(setupId)||plan.parent_conditional_id!==setupId||parent.event_key!==setupId+':CONFIRMED'
    ||!String(event.event_key).startsWith(setupId+':')||(parentPayload.setup_id!=null&&parentPayload.setup_id!==setupId))throw Error('MEDIA_PARENT_MISMATCH');
  const symbol=text(p.symbol,20),direction=p.direction;
  if(!/^[A-Z0-9]{3,20}$/.test(symbol)||!['LONG','SHORT'].includes(String(direction))||plan.symbol!==symbol||plan.direction!==direction
    ||!setupId.includes(':'+symbol+':'+direction+':')||(p.strategy_id!=null&&p.strategy_id!==plan.strategy_id)
    ||(p.strategy_version!=null&&p.strategy_version!==plan.strategy_version))throw Error('MEDIA_SIGNAL_IDENTITY_MISMATCH');
  if(kind==='VIP_FX_REFERENCE_RESULT'&&(audience!=='vip_forex_gold'||p.kind!=='BID_CHART_REFERENCE')
    ||kind==='VIP_CRYPTO_REFERENCE_OUTCOME'&&audience!=='vip_crypto')throw Error('MEDIA_MARKET_MISMATCH');
  // Existing native and FULL_TARGET contracts repurpose the TP1 field for a full exit.
  // Legacy named-TP1 plans may have a second target, but a second target is not required.
  if(plan.management!=null)throw Error('MEDIA_NAMED_TP1_REQUIRED');
  const entry=plan.entry_price,stop=plan.sl,first=plan.tp1,second=plan.tp2,side=direction==='LONG'?1:-1;
  if(!positive(entry)||!positive(stop)||!positive(first)||side*(entry-stop)<=0||side*(first-entry)<=0
    ||second!=null&&(!positive(second)||same(first,second)||side*(second-first)<=0))throw Error('MEDIA_NAMED_TP1_REQUIRED');
  const expected=outcome==='TP1'?first:outcome==='TP2'?second:stop;
  // Old FX primary events did not record a level. Their exact named TP1/STOP is in the original plan.
  // TP2 and all crypto events must carry their own observed level.
  const level=p.level??(kind==='VIP_FX_REFERENCE_RESULT'&&outcome!=='TP2'?expected:undefined);
  if(!positive(expected)||!positive(level)||!same(level,expected))throw Error('MEDIA_MILESTONE_LEVEL_MISMATCH');
  const at=time(event.occurred_at);
  if(at<time(parent.occurred_at)||!Number.isInteger(event.event_version)||Number(event.event_version)<1)throw Error('MEDIA_EVENT_ORDER_INVALID');
  return{event,parent,p,plan,setupId,symbol,outcome,direction:direction as 'LONG'|'SHORT',entry,stop,first,second,level,at,audience:audience as SourceMediaAudience};
}

/** Explicit projection of canonical TP1, TP2 and stop observations. Entries/native exits stay text-only. */
export function projectLifecycleCard(snapshot:MediaSnapshot,audience:string):LifecycleCard {
  if(!['vip_crypto','vip_forex_gold','admin'].includes(audience))throw Error('FREE_MEDIA_REQUIRES_SEPARATE_REDACTION');
  const sourceAudience=audience==='admin'?String(snapshot?.event?.payload?.channel):audience;
  const {event,parent,p,plan,setupId,symbol,outcome,direction,entry,stop,first,second,level,at}=lifecycleOutcomeProof(snapshot,sourceAudience);
  if(outcome==='STOP'&&audience!=='admin')throw Error('STOP_OUTCOME_ADMIN_ONLY');
  if(audience==='admin'){
    if(outcome!=='STOP')throw Error('ADMIN_STOP_MEDIA_ONLY');
    adminStopReceiptProof(snapshot,sourceAudience as SourceMediaAudience);
  }
  const basis=text(plan.price_basis,160);if(p.price_basis!=null&&p.price_basis!==plan.price_basis)throw Error('MEDIA_PRICE_BASIS_MISMATCH');
  const levels:LifecycleCard['levels']=[{label:'ENTRY',value:entry},{label:'INITIAL STOP',value:stop},{label:'TP1',value:first}];
  if(positive(second))levels.push({label:'TP2',value:second});
  let observedBar:RecordedBar|null=null;
  if(p.observed_bar!=null){const b=object(p.observed_bar);
    if(!['open','high','low','close'].every(k=>positive(b[k]))||typeof b.at!=='number'||!Number.isFinite(b.at)||Math.abs(b.at-at)>1
      ||Number(b.low)>Math.min(Number(b.open),Number(b.close))||Number(b.high)<Math.max(Number(b.open),Number(b.close))||Number(b.high)<Number(b.low))throw Error('MEDIA_CANDLE_INVALID');
    observedBar={at:b.at,open:Number(b.open),high:Number(b.high),low:Number(b.low),close:Number(b.close)};
    if(level<observedBar.low||level>observedBar.high)throw Error('MEDIA_CANDLE_DOES_NOT_SUPPORT_LEVEL');
  }
  const timeframe=typeof plan.setup_frame==='string'&&/^(?:[1-9]\d*(?:m|h|d|w))$/.test(plan.setup_frame)?plan.setup_frame:null;
  return verifiedCard({symbol,direction,audience:audience as MediaAudience,title:OUTCOME_TITLES[outcome],outcome,terminal:outcome!=='TP1',level,levelLabel:'OBSERVED REFERENCE LEVEL',asOf:new Date(at).toISOString(),priceBasis:basis,
    setupId,eventId:text(event.id,60),eventVersion:Number(event.event_version),parentId:text(parent.id,60),timeframe,levels,observedBar,
    managementNote:outcome==='TP1'?'Follow the management plan in the original signal.':'The published signal is closed.',caution:'Price observation only. Check your own fills and costs.'});
}

/** Captions remain readable with photos disabled by Telegram clients. All facts repeat the source card. */
export function lifecyclePhotoCaption(card: LifecycleCard): string {
  assertOutcomeCard(card);
  const esc=escapeSubscriberHtml,next=card.outcome==='TP1'&&!card.terminal?card.levels.find(level=>level.label==='TP2'):undefined;
  const source=subscriberSourceLabel(card.priceBasis,'Source reference');
  return `${card.outcome==='STOP'?'🛑':'🎯'} <b>${esc(subscriberSymbol(card.symbol))} · ${outcomeDisplayLabel(card)} HIT</b>\n`
    + `${card.outcome==='STOP'?'Stop':'Target'} <b>${esc(price(card.level))}</b> · ${card.direction==='LONG'?'BUY':'SELL'}\n`
    + (next?`Next target <b>${esc(price(next.value))}</b>\n`:card.terminal?(card.outcome==='TP1'?'Full target complete. Signal closed.\n':'Signal closed.\n'):'')
    + `<i>${esc(source)} · ${esc(subscriberDisplayTime(card.asOf,true))}</i>`;
}

/** Separate Free projection. No spread, source payload, event key, signal levels or candle object survives. */
export function projectFreeLifecycleCard(snapshot:MediaSnapshot,qualification:MediaSnapshot|undefined=snapshot.qualification):FreeLifecycleCard {
  const event=object(snapshot?.event),parent=object(snapshot?.parent),p=object(event.payload),preview=object(parent.payload);
  if(!['TP1','TP2','STOP'].includes(String(p.outcome)))throw Error('NAMED_OUTCOME_IMAGE_ONLY');
  const outcome=p.outcome as MediaOutcome;
  if(outcome==='STOP')throw Error('STOP_OUTCOME_ADMIN_ONLY');
  if(event.event_type!=='VIP_FREE_SAMPLE'||parent.event_type!=='VIP_FREE_SAMPLE'||p.kind!=='RESULT'||preview.kind!=='PREVIEW'
    ||typeof event.event_key!=='string'||!event.event_key.endsWith(':FREE_RESULT')
    ||parent.event_key!==event.event_key.slice(0,-':FREE_RESULT'.length)+':FREE_PREVIEW'
    ||p.symbol!==preview.symbol||p.reference!==preview.reference)throw Error('FREE_MEDIA_PARENT_MISMATCH');
  const symbol=text(p.symbol,20),reference=text(p.reference,12);
  if(!/^[A-Z0-9]{3,20}$/.test(symbol)||!/^[a-f0-9-]{12}$/.test(reference))throw Error('FREE_MEDIA_PUBLIC_FACTS_INVALID');
  const at=time(event.occurred_at);if(at<time(parent.occurred_at))throw Error('FREE_MEDIA_EVENT_ORDER_INVALID');
  if(!qualification)throw Error('FREE_TP1_QUALIFICATION_REQUIRED');
  const proof=lifecycleOutcomeProof(qualification,String(qualification.event?.payload?.channel));
  if(proof.outcome!==outcome||proof.setupId!==event.event_key.slice(0,-':FREE_RESULT'.length)||proof.symbol!==symbol||proof.at!==at
    ||String(proof.parent.id).slice(0,12)!==reference||time(proof.parent.occurred_at)!==time(parent.occurred_at))throw Error('FREE_TP1_QUALIFICATION_MISMATCH');
  // The proof is checked above and discarded; private numeric evidence never reaches the Free card.
  return verifiedCard({audience:'free',symbol,title:OUTCOME_TITLES[outcome],outcome,terminal:outcome!=='TP1',asOf:new Date(at).toISOString(),reference});
}
export function projectSubscriberMediaCard(snapshot:MediaSnapshot,audience:string,qualification?:MediaSnapshot):SubscriberMediaCard {
  if(snapshot?.event?.event_type==='AI_OPPORTUNITY')return projectAiOpportunityOutcomeCard(snapshot,audience,qualification);
  return audience==='free'?projectFreeLifecycleCard(snapshot,qualification??snapshot.qualification):projectLifecycleCard(snapshot,audience);
}
/** The source proof comes from the durable AI lifecycle, not the legacy strategy TP1 aliases. */
function projectAiOpportunityOutcomeCard(snapshot:MediaSnapshot,audience:string,qualification?:MediaSnapshot):SubscriberMediaCard {
 const proof=snapshot.ai_origin;if(!aiObject(proof))throw Error('AI_OUTCOME_SOURCE_REQUIRED');
 const plan=proof.plan,state=proof.state,event=proof.event,p=snapshot.event.payload,parent=snapshot.parent;
 validateAiOpportunityPlan(plan);validateAiOpportunityState(plan,state);
 if(!aiObject(event)||!['TP1','TP2','SL'].includes(String(event.type))||event.opportunityId!==plan.id||event.planHash!==plan.provenance.planHash||event.stateVersion!==state.version||state.entryPrice===null
  ||p.event_id!==event.id||p.event_type!==event.type||p.opportunity_id!==plan.id||p.plan_hash!==plan.provenance.planHash||p.symbol!==plan.symbol||p.market!==plan.market||aiTime(snapshot.event.occurred_at)!==aiTime(event.at)
  ||parent.event_type!=='AI_OPPORTUNITY'||parent.payload.event_type!=='ACTIVE'||parent.payload.opportunity_id!==plan.id||parent.payload.plan_hash!==plan.provenance.planHash||parent.payload.symbol!==plan.symbol||parent.payload.market!==plan.market||aiTime(parent.occurred_at)!==aiTime(state.entryObservedAt)
  ||snapshot.event.event_key!=='ai-opportunity:'+event.id||parent.event_key!=='ai-opportunity:'+parent.payload.event_id||!Number.isInteger(snapshot.event.event_version)||snapshot.event.event_version<1
  ||!Number.isFinite(aiTime(event.at))||aiTime(event.at)<aiTime(state.entryObservedAt)||aiTime(event.at)>aiTime(state.evaluatedAt))throw Error('AI_OUTCOME_SOURCE_MISMATCH');
 const outcome:MediaOutcome=event.type==='SL'?'STOP':event.type as 'TP1'|'TP2';
 const sourceAudience=plan.market==='crypto'?'vip_crypto':'vip_forex_gold';
 if(outcome==='STOP'&&audience!=='admin')throw Error('STOP_OUTCOME_ADMIN_ONLY');
 if(audience==='admin'){
  if(outcome!=='STOP')throw Error('ADMIN_STOP_MEDIA_ONLY');
  adminStopReceiptProof(snapshot,sourceAudience);
 }else if(!['free',sourceAudience].includes(audience))throw Error('AI_OUTCOME_SOURCE_MISMATCH');
 const expected=outcome==='STOP'?plan.stop:outcome==='TP2'?plan.tp2:plan.tp1;
 if(event.price!==expected
   ||outcome==='TP1'&&(!state.tp1Reached||aiTime(event.at)!==aiTime(state.tp1ReachedAt))
   ||outcome!=='TP1'&&(state.status!=='CLOSED'||state.closeReason!==event.type||aiTime(state.closedAt)!==aiTime(event.at))
   ||outcome==='TP2'&&(plan.management.kind!=='TP1_THEN_RUNNER'||!state.tp1Reached)
   ||outcome==='STOP'&&state.tp1Reached&&plan.management.breakEvenAfterTp1)throw Error('AI_OUTCOME_MILESTONE_MISMATCH');
 if(audience==='free'){
  if(proof.free_sampled!==true||!qualification||canonicalAiValue(qualification)!==canonicalAiValue(snapshot))throw Error('FREE_AI_OUTCOME_QUALIFICATION_REQUIRED');
  // The selected AI sample is a full public signal. Only this exact, durable selection proof allows prices.
 }
 const levels:LifecycleCard['levels']=[{label:'SOURCE ENTRY',value:state.entryPrice},{label:'INITIAL STOP',value:plan.stop},{label:'TP1',value:plan.tp1}];
 if(plan.management.kind==='TP1_THEN_RUNNER')levels.push({label:'TP2',value:plan.tp2});
 return verifiedCard({symbol:plan.decision?plan.sourceSymbol:plan.symbol,direction:plan.side==='buy'?'LONG':'SHORT',audience:audience as MediaAudience|'free',title:OUTCOME_TITLES[outcome],outcome,terminal:outcome!=='TP1'||plan.management.kind==='FULL_TARGET',level:expected,levelLabel:'OBSERVED REFERENCE LEVEL',asOf:event.at,priceBasis:plan.source.priceBasis,
  setupId:'ai-v1:'+plan.id,eventId:snapshot.event.id,eventVersion:snapshot.event.event_version,parentId:parent.id,timeframe:plan.timeframe,levels,observedBar:null,
  managementNote:outcome!=='TP1'?'The published signal is closed.':plan.management.kind==='FULL_TARGET'?'The declared full target was reached.':plan.management.breakEvenAfterTp1?'The declared runner remains tracked with its reference stop at entry.':'The declared runner retains its original stop.',caution:'Price observation only. Check your own fills and costs.'});
}
export function subscriberPhotoCaption(card:SubscriberMediaCard):string {
  assertOutcomeCard(card);
  return 'level' in card?lifecyclePhotoCaption(card):`${card.outcome==='STOP'?'🛑':'🎯'} <b>${escapeSubscriberHtml(subscriberSymbol(card.symbol))} · ${card.outcome} HIT</b>\n`
    + (card.terminal?'Signal closed.\n':'')+`<i>Public signal update · ${escapeSubscriberHtml(subscriberDisplayTime(card.asOf,true))}</i>`;
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes as Uint8Array<ArrayBuffer>)),b=>b.toString(16).padStart(2,'0')).join('');
}

/** Preserve the named observed level when a caller needs a level layout; never invent history. */
export function lifecycleLevelLayout(card:LifecycleCard) {
  assertOutcomeCard(card);
  const values=[...card.levels.map(x=>x.value),...(card.observedBar?[card.observedBar.high,card.observedBar.low]:[])];
  const min=Math.min(...values),max=Math.max(...values),span=max-min||max*.02;
  const y=(value:number)=>Math.round(684-(value-min)/span*164);
  const observedLabel=card.outcome==='STOP'?'INITIAL STOP':card.outcome;
  const levels=card.levels.map(level=>({...level,label:level.label===observedLabel?card.outcome+' OBSERVED':level.label})).sort((a,b)=>b.value-a.value);
  let previous=482;
  const rows=levels.map((level,index)=>{
    const plotY=y(level.value),labelY=Math.min(690-(levels.length-1-index)*28,Math.max(510,plotY-5,previous+28));
    previous=labelY;return{...level,plotY,labelY};
  });
  return{rows,y};
}

export interface MediaRenderOptions {testOnly?:boolean;demo?:boolean}

/** Every displayed number comes from the verified snapshot and shares the text formatter. */
export function lifecycleCardPresentation(card:LifecycleCard) {
  assertOutcomeCard(card);
  const next=card.outcome==='TP1'&&!card.terminal?card.levels.find(level=>level.label==='TP2'):undefined;
  return Object.freeze({
    instrument:subscriberSymbol(card.symbol).replace('/', ' / '),direction:card.direction==='LONG'?'BUY':'SELL',
    headline:outcomeDisplayLabel(card)+' HIT',priceLabel:card.outcome==='STOP'?'STOP PRICE':'TARGET PRICE',value:price(card.level),
    nextTarget:next?price(next.value):null,status:card.outcome==='TP1'&&card.terminal?'FULL TARGET COMPLETE':card.terminal?'SIGNAL CLOSED':'FIRST TARGET REACHED',
    source:subscriberSourceLabel(card.priceBasis,'Source reference'),time:subscriberDisplayTime(card.asOf,true).replace(', ',' · '),
  });
}

function brandHeader(r:MediaRaster,audience:MediaAudience|'free',demo:boolean) {
  drawHashibotLogo(r,57,43,82);
  r.line(150,47,150,122,2,C.gold);
  r.text('HASHIBOT',174,50,34,C.paleGold,'bold',2);
  r.text(audience==='admin'?'ADMIN REVIEW':audience==='free'?'FREE SIGNAL':audience==='vip_crypto'?'CRYPTO VIP':'FOREX / GOLD VIP',176,105,13,C.white,'regular',3);
  const badge=demo?'DESIGN TEST':'SIGNAL UPDATE',width=252,x=r.width-56-width;
  r.roundRect(x,58,width,45,22,C.gold,.85);r.roundRect(x+2,60,width-4,41,20,C.navy);
  r.text(badge,x+(width-r.measure(badge,13,'bold',2))/2,74,13,C.paleGold,'bold',2);
  r.goldRule(56,151,r.width-112,.55);
}

function outcomeMark(r:MediaRaster,outcome:MediaOutcome,x:number,y:number) {
  const color=outcome==='STOP'?C.red:C.green;
  if(outcome==='STOP'){
    const points=Array.from({length:8},(_,i)=>{const angle=Math.PI/8+i*Math.PI/4;return[x+50*Math.cos(angle),y+50*Math.sin(angle)] as const;});
    for(let i=0;i<points.length;i++)r.line(...points[i],...points[(i+1)%points.length],6,color);
    r.line(x,y-22,x,y+9,8,color);r.line(x,y+26,x,y+27,9,color);
  }else{
    r.ring(x,y,48,6,color);r.line(x-23,y+1,x-7,y+19,10,color);r.line(x-7,y+19,x+26,y-18,10,color);
  }
}

function outcomeHeadline(r:MediaRaster,outcome:MediaOutcome,y:number,label:string=outcome) {
  const value=label+' HIT',size=r.fit(value,r.width-300,108,'bold'),width=r.measure(value,size,'bold');
  const x=(r.width-width-130)/2;outcomeMark(r,outcome,x+49,y+52);
  r.text(value,x+130,y,size,outcome==='STOP'?C.red:C.green,'bold');
}

function cardFooter(r:MediaRaster,time:string,source:string,options:MediaRenderOptions) {
  const demo=options.testOnly===true||options.demo===true;
  r.center(time.toUpperCase(),r.height-133,21,C.white,'regular',1.5);
  if(demo){
    r.center('SAMPLE DATA · NOT A LIVE RESULT',r.height-89,17,C.paleGold,'bold',1.5);
    r.center(source,r.height-58,12,C.muted,'regular',.2);
  }else r.center(source+' · Reference price observation',r.height-87,13,C.muted,'regular',.3);
}

/** Outcome artwork, not a price chart: no invented history, fills, account profit or percentage. */
export async function renderLifecyclePng(card:LifecycleCard,options:MediaRenderOptions={}):Promise<{bytes:Uint8Array;sha256:string;width:number;height:number}> {
  assertOutcomeCard(card);
  const p=lifecycleCardPresentation(card),r=new MediaRaster(1200,900,card.outcome==='STOP'?C.red:C.green);
  brandHeader(r,card.audience,options.testOnly===true||options.demo===true);
  const badgeWidth=150,gap=28,size=r.fit(p.instrument,r.width-112-badgeWidth-gap,62,'bold');
  const symbolWidth=r.measure(p.instrument,size,'bold'),groupWidth=symbolWidth+gap+badgeWidth,x=(r.width-groupWidth)/2;
  r.text(p.instrument,x,200+(62-size)/2,size,C.white,'bold');
  const sideColor=card.direction==='LONG'?C.green:C.red;
  r.roundRect(x+symbolWidth+gap,192,badgeWidth,76,17,sideColor);
  r.text(p.direction,x+symbolWidth+gap+(badgeWidth-r.measure(p.direction,31,'bold'))/2,214,31,C.navy,'bold');
  outcomeHeadline(r,card.outcome,309,outcomeDisplayLabel(card));
  r.goldRule(168,468,190,.9);r.goldRule(842,468,190,.9);
  r.center(p.priceLabel,455,18,C.white,'bold',3);
  r.center(p.value,509,98,C.white,'bold',0,1088);
  r.roundRect(78,644,1044,97,18,C.gold,.55);r.roundRect(79,645,1042,95,17,C.panel,.97);
  if(p.nextTarget){
    const label='NEXT TARGET',labelWidth=r.measure(label,20,'bold',2),valueSize=r.fit(p.nextTarget,600,45,'bold');
    const valueWidth=r.measure(p.nextTarget,valueSize,'bold'),total=labelWidth+90+valueWidth,left=(1200-total)/2;
    r.text(label,left,684,20,C.paleGold,'bold',2);
    r.line(left+labelWidth+43,664,left+labelWidth+43,722,2,C.gold);
    r.text(p.nextTarget,left+labelWidth+90,670+(45-valueSize)/2,valueSize,C.white,'bold');
  }else r.center(p.status,677,29,C.white,'bold',2);
  cardFooter(r,p.time,p.source,options);
  const bytes=await encodeMediaPng(r);return{bytes,sha256:await sha256Hex(bytes),width:r.width,height:r.height};
}

/** Legacy free teasers deliberately carry no private direction, levels, feed or signal identifiers. */
export async function renderFreeLifecyclePng(card:FreeLifecycleCard,options:MediaRenderOptions={}) {
  assertOutcomeCard(card);
  const r=new MediaRaster(1200,760,card.outcome==='STOP'?C.red:C.green);
  brandHeader(r,'free',options.testOnly===true||options.demo===true);
  r.center(subscriberSymbol(card.symbol).replace('/', ' / '),205,66,C.white,'bold');
  outcomeHeadline(r,card.outcome,323);
  r.goldRule(146,491,908,.85);
  r.center(card.terminal?'SIGNAL CLOSED':'FIRST TARGET REACHED',530,28,C.white,'bold',2);
  cardFooter(r,subscriberDisplayTime(card.asOf,true).replace(', ',' · '),'Public signal update',options);
  const bytes=await encodeMediaPng(r);return{bytes,sha256:await sha256Hex(bytes),width:r.width,height:r.height};
}
export function renderSubscriberMediaPng(card:SubscriberMediaCard,options:MediaRenderOptions={}) {
  return 'level' in card?renderLifecyclePng(card,options):renderFreeLifecyclePng(card,options);
}
