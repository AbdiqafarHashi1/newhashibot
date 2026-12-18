/** Deterministic PNGs from immutable canonical facts. No runtime network, model or font service. */
import { mediaGlyph, MEDIA_FONT_CAP_HEIGHT } from './subscriber-media-font.ts';
import {aiObject,aiTime,canonicalAiValue,validateAiOpportunityPlan} from './ai-opportunity-contract.ts';
import {validateAiOpportunityState} from './ai-opportunity-lifecycle.ts';
export const SUBSCRIBER_MEDIA_TEMPLATE = 'lifecycle-png/v1';
export type MediaAudience = 'vip_crypto' | 'vip_forex_gold';
export interface MediaEvent {
  id: string; event_key: string; event_type: string; event_version: number; occurred_at: string;
  payload: Record<string, unknown>;
}
export interface MediaSnapshot { event: MediaEvent; parent: MediaEvent; qualification?: MediaSnapshot; ai_origin?: unknown }
export interface RecordedBar { at: number; open: number; high: number; low: number; close: number }
export interface LifecycleCard {
  symbol: string; direction: 'LONG' | 'SHORT'; audience: MediaAudience; title: string;
  outcome: string; level: number; levelLabel: string; asOf: string; priceBasis: string;
  setupId: string; eventId: string; eventVersion: number; parentId: string; timeframe: string | null;
  levels: { label: string; value: number }[]; observedBar: RecordedBar | null;
  managementNote: string; caution: string;
}
export interface FreeLifecycleCard {
  audience: 'free'; symbol: string; title: string; outcome: string; asOf: string; reference: string;
}
export type SubscriberMediaCard = LifecycleCard | FreeLifecycleCard;

const object = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('MEDIA_SOURCE_OBJECT_REQUIRED');
  return value as Record<string, unknown>;
};
const positive = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0;
const same = (a: number, b: number) => Math.abs(a - b) <= Math.max(a, b) * 1e-10;
const price = (value: number) => Number(value.toPrecision(9)).toString();
/** Compact display reference only; internal source IDs remain authoritative. */
function publicSignalReference(setupId:string):string {
  let hash=0xcbf29ce484222325n;
  for(const byte of new TextEncoder().encode(setupId))hash=BigInt.asUintN(64,(hash^BigInt(byte))*0x100000001b3n);
  return 'HB-'+hash.toString(36).padStart(13,'0').toUpperCase();
}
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
  if(card.audience!=='free'){card.levels.forEach(Object.freeze);Object.freeze(card.levels);if(card.observedBar)Object.freeze(card.observedBar);}
  verifiedCards.add(card);return Object.freeze(card);
}
function assertTp1Card(card:SubscriberMediaCard){
  if(card.outcome!=='TP1'||card.title!=='TP1 reached'||!verifiedCards.has(card))throw Error('TP1_IMAGE_REQUIRED');
}

/** TP1 is the original named first target, never an internal alias for a native/full/trailing exit. */
function firstTargetProof(snapshot:MediaSnapshot,audience:string){
  if(audience!=='vip_crypto'&&audience!=='vip_forex_gold')throw Error('MEDIA_TP1_MARKET_REQUIRED');
  const event=object(snapshot?.event),parent=object(snapshot?.parent),p=object(event.payload),parentPayload=object(parent.payload),plan=object(parentPayload.lifecycle);
  const kind=String(event.event_type);
  if(p.outcome!=='TP1'||!['VIP_FX_REFERENCE_RESULT','VIP_CRYPTO_REFERENCE_OUTCOME'].includes(kind))throw Error('TP1_IMAGE_ONLY');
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
  const level=p.level??(kind==='VIP_FX_REFERENCE_RESULT'?first:undefined);
  if(!positive(level)||!same(level,first))throw Error('MEDIA_MILESTONE_LEVEL_MISMATCH');
  const at=time(event.occurred_at);
  if(at<time(parent.occurred_at)||!Number.isInteger(event.event_version)||Number(event.event_version)<1)throw Error('MEDIA_EVENT_ORDER_INVALID');
  return{event,parent,p,plan,setupId,symbol,direction:direction as 'LONG'|'SHORT',entry,stop,first,second,level,at,audience:audience as MediaAudience};
}

/** Explicit projection. Native exits, entries, TP2 and losses never become subscriber images. */
export function projectLifecycleCard(snapshot:MediaSnapshot,audience:string):LifecycleCard {
  if(audience!=='vip_crypto'&&audience!=='vip_forex_gold')throw Error('FREE_MEDIA_REQUIRES_SEPARATE_REDACTION');
  const {event,parent,p,plan,setupId,symbol,direction,entry,stop,first,second,level,at}=firstTargetProof(snapshot,audience);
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
  return verifiedCard({symbol,direction,audience,title:'TP1 reached',outcome:'TP1',level,levelLabel:'OBSERVED REFERENCE LEVEL',asOf:new Date(at).toISOString(),priceBasis:basis,
    setupId,eventId:text(event.id,60),eventVersion:Number(event.event_version),parentId:text(parent.id,60),timeframe,levels,observedBar,
    managementNote:'Follow the management plan in the original signal.',caution:'Price observation only. Check your own fills and costs.'});
}

/** Captions remain readable with photos disabled by Telegram clients. All facts repeat the source card. */
export function lifecyclePhotoCaption(card: LifecycleCard): string {
  assertTp1Card(card);
  return `HASHIBOT | ${card.symbol} | ${card.title}\n${card.levelLabel}: ${price(card.level)}\n`
    + `As of ${card.asOf.replace('.000Z', ' UTC')}\nFeed: ${card.priceBasis}\n`
    + `TP1 is a milestone, not a guarantee of the final result.\n${card.managementNote}\n${card.caution}\nRef ${publicSignalReference(card.setupId)}`;
}

/** Separate Free projection. No spread, source payload, event key, signal levels or candle object survives. */
export function projectFreeLifecycleCard(snapshot:MediaSnapshot,qualification:MediaSnapshot|undefined=snapshot.qualification):FreeLifecycleCard {
  const event=object(snapshot?.event),parent=object(snapshot?.parent),p=object(event.payload),preview=object(parent.payload);
  if(p.outcome!=='TP1')throw Error('TP1_IMAGE_ONLY');
  if(event.event_type!=='VIP_FREE_SAMPLE'||parent.event_type!=='VIP_FREE_SAMPLE'||p.kind!=='RESULT'||preview.kind!=='PREVIEW'
    ||typeof event.event_key!=='string'||!event.event_key.endsWith(':FREE_RESULT')
    ||parent.event_key!==event.event_key.slice(0,-':FREE_RESULT'.length)+':FREE_PREVIEW'
    ||p.symbol!==preview.symbol||p.reference!==preview.reference)throw Error('FREE_MEDIA_PARENT_MISMATCH');
  const symbol=text(p.symbol,20),reference=text(p.reference,12);
  if(!/^[A-Z0-9]{3,20}$/.test(symbol)||!/^[a-f0-9-]{12}$/.test(reference))throw Error('FREE_MEDIA_PUBLIC_FACTS_INVALID');
  const at=time(event.occurred_at);if(at<time(parent.occurred_at))throw Error('FREE_MEDIA_EVENT_ORDER_INVALID');
  if(!qualification)throw Error('FREE_TP1_QUALIFICATION_REQUIRED');
  const proof=firstTargetProof(qualification,String(qualification.event?.payload?.channel));
  if(proof.setupId!==event.event_key.slice(0,-':FREE_RESULT'.length)||proof.symbol!==symbol||proof.at!==at
    ||String(proof.parent.id).slice(0,12)!==reference||time(proof.parent.occurred_at)!==time(parent.occurred_at))throw Error('FREE_TP1_QUALIFICATION_MISMATCH');
  // The proof is checked above and discarded; private numeric evidence never reaches the Free card.
  return verifiedCard({audience:'free',symbol,title:'TP1 reached',outcome:'TP1',asOf:new Date(at).toISOString(),reference});
}
export function projectSubscriberMediaCard(snapshot:MediaSnapshot,audience:string,qualification?:MediaSnapshot):SubscriberMediaCard {
  if(snapshot?.event?.event_type==='AI_OPPORTUNITY')return projectAiOpportunityTp1Card(snapshot,audience,qualification);
  return audience==='free'?projectFreeLifecycleCard(snapshot,qualification??snapshot.qualification):projectLifecycleCard(snapshot,audience);
}
/** The source proof comes from the durable AI lifecycle, not the legacy strategy TP1 aliases. */
function projectAiOpportunityTp1Card(snapshot:MediaSnapshot,audience:string,qualification?:MediaSnapshot):SubscriberMediaCard {
 const proof=snapshot.ai_origin;if(!aiObject(proof))throw Error('AI_TP1_SOURCE_REQUIRED');
 const plan=proof.plan,state=proof.state,event=proof.event,p=snapshot.event.payload,parent=snapshot.parent;
 validateAiOpportunityPlan(plan);validateAiOpportunityState(plan,state);
 if(!aiObject(event)||event.type!=='TP1'||event.opportunityId!==plan.id||event.planHash!==plan.provenance.planHash||event.price!==plan.tp1||event.stateVersion!==state.version||!state.tp1Reached||aiTime(event.at)!==aiTime(state.tp1ReachedAt)||state.entryPrice===null
  ||p.event_id!==event.id||p.event_type!=='TP1'||p.opportunity_id!==plan.id||p.plan_hash!==plan.provenance.planHash||p.symbol!==plan.symbol||p.market!==plan.market||aiTime(snapshot.event.occurred_at)!==aiTime(event.at)
  ||parent.event_type!=='AI_OPPORTUNITY'||parent.payload.event_type!=='ACTIVE'||parent.payload.opportunity_id!==plan.id||parent.payload.plan_hash!==plan.provenance.planHash||aiTime(parent.occurred_at)!==aiTime(state.entryObservedAt)
  ||snapshot.event.event_key!=='ai-opportunity:'+event.id||parent.event_key!=='ai-opportunity:'+parent.payload.event_id||!Number.isInteger(snapshot.event.event_version)||snapshot.event.event_version<1
  ||!['free',plan.market==='crypto'?'vip_crypto':'vip_forex_gold'].includes(audience))throw Error('AI_TP1_SOURCE_MISMATCH');
 if(audience==='free'){
  if(proof.free_sampled!==true||!qualification||canonicalAiValue(qualification)!==canonicalAiValue(snapshot))throw Error('FREE_AI_TP1_QUALIFICATION_REQUIRED');
  return verifiedCard({audience:'free',symbol:plan.decision?plan.sourceSymbol:plan.symbol,title:'TP1 reached',outcome:'TP1',asOf:event.at,reference:publicSignalReference('ai-v1:'+plan.id)});
 }
 const levels:LifecycleCard['levels']=[{label:'SOURCE ENTRY',value:state.entryPrice},{label:'INITIAL STOP',value:plan.stop},{label:'TP1',value:plan.tp1}];
 if(plan.management.kind==='TP1_THEN_RUNNER')levels.push({label:'TP2',value:plan.tp2});
 return verifiedCard({symbol:plan.decision?plan.sourceSymbol:plan.symbol,direction:plan.side==='buy'?'LONG':'SHORT',audience:audience as MediaAudience,title:'TP1 reached',outcome:'TP1',level:plan.tp1,levelLabel:'OBSERVED REFERENCE LEVEL',asOf:event.at,priceBasis:plan.source.priceBasis,
  setupId:'ai-v1:'+plan.id,eventId:snapshot.event.id,eventVersion:snapshot.event.event_version,parentId:parent.id,timeframe:plan.timeframe,levels,observedBar:null,
  managementNote:plan.management.kind==='FULL_TARGET'?'The declared full target was reached.':plan.management.breakEvenAfterTp1?'The declared runner remains tracked with its reference stop at entry.':'The declared runner retains its original stop.',caution:'Price observation only. Check your own fills and costs.'});
}
export function subscriberPhotoCaption(card:SubscriberMediaCard):string {
  assertTp1Card(card);
  return card.audience==='free'?`HASHIBOT FREE | ${card.symbol} | TP1 reached\nObserved ${card.asOf.replace('.000Z',' UTC')}\nPublic sample ref ${card.reference}\nTP1 is a milestone, not a guarantee of the final result. Your fills and costs may differ.`:lifecyclePhotoCaption(card);
}

// Glyph coverage is bundled, licensed and immutable; small supersampled masks are cached per size.
const scaledGlyphs = new Map<string, ReturnType<typeof scaledGlyph>>();
function scaledGlyph(char: string, scale: number) {
  const raw=mediaGlyph(char),ratio=scale*7/MEDIA_FONT_CAP_HEIGHT;
  const width=Math.ceil(raw.width*ratio),height=Math.ceil(raw.height*ratio),alpha=new Uint8Array(width*height);
  const sample=(x:number,y:number)=>{
    const xx=Math.floor(x),yy=Math.floor(y),fx=x-xx,fy=y-yy;
    const get=(a:number,b:number)=>a<0||b<0||a>=raw.width||b>=raw.height?0:raw.alpha[b*raw.width+a];
    return get(xx,yy)*(1-fx)*(1-fy)+get(xx+1,yy)*fx*(1-fy)+get(xx,yy+1)*(1-fx)*fy+get(xx+1,yy+1)*fx*fy;
  };
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    let sum=0;for(const dy of [.25,.75])for(const dx of [.25,.75])sum+=sample((x+dx)/ratio-.5,(y+dy)/ratio-.5);
    alpha[y*width+x]=Math.round(sum/4);
  }
  return {width,height,alpha,left:Math.round(raw.left*ratio),top:Math.round(raw.top*ratio),advance:raw.advance*ratio+scale*.5};
}
function glyphAt(char:string,scale:number) {
  const key=char+':'+scale;let result=scaledGlyphs.get(key);if(!result){result=scaledGlyph(char,scale);scaledGlyphs.set(key,result);}return result;
}
type RGB = readonly [number, number, number];
const C = { bg:[7,20,33], panel:[15,35,53], ink:[237,246,255], muted:[155,180,202], grid:[42,64,85], blue:[100,176,255], teal:[71,222,181], red:[255,132,140] } satisfies Record<string, RGB>;

class Raster {
  readonly pixels: Uint8Array;
  constructor(readonly width: number, readonly height: number) { this.pixels = new Uint8Array(width * height * 3); this.rect(0,0,width,height,C.bg); }
  rect(x: number,y: number,w: number,h: number,color: RGB) {
    for (let py = Math.max(0,Math.round(y)); py < Math.min(this.height,Math.round(y+h)); py++)
      for (let px = Math.max(0,Math.round(x)); px < Math.min(this.width,Math.round(x+w)); px++) {
        const at = (py*this.width+px)*3; this.pixels[at]=color[0];this.pixels[at+1]=color[1];this.pixels[at+2]=color[2];
      }
  }
  measure(value:string,scale:number){return [...value.toUpperCase()].reduce((width,char)=>width+glyphAt(char,scale).advance,0);}
  fit(value:string,width:number,preferred:number){let scale=preferred;while(scale>1&&this.measure(value,scale)>width)scale--;return scale;}
  text(value: string,x: number,y: number,scale: number,color: RGB,maxWidth=this.width-x) {
    const safe=value.toUpperCase().replace(/[–—]/g,'-').replace(/[·•]/g,'|').replace(/[^\x20-\x7e]/g,'?');let xx=x;
    for(const char of safe){const glyph=glyphAt(char,scale);if(xx+glyph.advance>x+maxWidth)throw Error('MEDIA_TEXT_OVERFLOW');
      for(let gy=0;gy<glyph.height;gy++)for(let gx=0;gx<glyph.width;gx++){
        const alpha=glyph.alpha[gy*glyph.width+gx]/255;if(!alpha)continue;
        const px=Math.round(xx)+glyph.left+gx,py=y+glyph.top+gy;if(px<0||py<0||px>=this.width||py>=this.height)continue;
        const at=(py*this.width+px)*3;for(let c=0;c<3;c++)this.pixels[at+c]=Math.round(this.pixels[at+c]*(1-alpha)+color[c]*alpha);
      }xx+=glyph.advance;
    }
  }
  wrapped(value: string,x: number,y: number,scale: number,color: RGB,width: number,maxLines: number) {
    const lines:string[]=[];let line='';
    for(const word of value.split(/\s+/)){
      if(line&&this.measure(line+' '+word,scale)>width){lines.push(line);line='';}
      if(this.measure(word,scale)>width){
        for(const char of word){if(line&&this.measure(line+char,scale)>width){lines.push(line);line='';}line+=char;}
      }else line+=(line?' ':'')+word;
    }
    if(line)lines.push(line);if(lines.length>maxLines)throw Error('MEDIA_TEXT_OVERFLOW');
    lines.forEach((row,index)=>this.text(row,x,y+index*scale*10,scale,color,width));
  }
}

const crcTable = Uint32Array.from({length:256},(_,n)=>{let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
function crc32(bytes: Uint8Array) { let c=0xffffffff;for(const b of bytes)c=crcTable[(c^b)&255]^(c>>>8);return(c^0xffffffff)>>>0; }
function concat(parts: Uint8Array[]) { const out=new Uint8Array(parts.reduce((sum,x)=>sum+x.length,0));let offset=0;for(const part of parts){out.set(part,offset);offset+=part.length;}return out; }
function chunk(type: string,data: Uint8Array) {
  const out=new Uint8Array(data.length+12),view=new DataView(out.buffer);view.setUint32(0,data.length);out.set(new TextEncoder().encode(type),4);out.set(data,8);view.setUint32(data.length+8,crc32(out.subarray(4,data.length+8)));return out;
}
async function png(r: Raster): Promise<Uint8Array> {
  const stride=r.width*3,scanlines=new Uint8Array((stride+1)*r.height);
  for(let y=0;y<r.height;y++)scanlines.set(r.pixels.subarray(y*stride,(y+1)*stride),y*(stride+1)+1);
  const compressed=new Uint8Array(await new Response(new Blob([scanlines]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
  const ihdr=new Uint8Array(13),view=new DataView(ihdr.buffer);view.setUint32(0,r.width);view.setUint32(4,r.height);ihdr[8]=8;ihdr[9]=2;
  return concat([new Uint8Array([137,80,78,71,13,10,26,10]),chunk('IHDR',ihdr),chunk('IDAT',compressed),chunk('IEND',new Uint8Array())]);
}
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes as Uint8Array<ArrayBuffer>)),b=>b.toString(16).padStart(2,'0')).join('');
}

/** Keep the observed first target on its own original row, with readable labels for closely spaced levels. */
export function lifecycleLevelLayout(card:LifecycleCard) {
  assertTp1Card(card);
  const values=[...card.levels.map(x=>x.value),...(card.observedBar?[card.observedBar.high,card.observedBar.low]:[])];
  const min=Math.min(...values),max=Math.max(...values),span=max-min||max*.02;
  const y=(value:number)=>Math.round(684-(value-min)/span*164);
  const levels=card.levels.map(level=>({...level,label:level.label==='TP1'?'TP1 OBSERVED':level.label})).sort((a,b)=>b.value-a.value);
  let previous=482;
  const rows=levels.map((level,index)=>{
    const plotY=y(level.value),labelY=Math.min(690-(levels.length-1-index)*28,Math.max(510,plotY-5,previous+28));
    previous=labelY;return{...level,plotY,labelY};
  });
  return{rows,y};
}

/** A single stored candle is shown only as one candle. The levels diagram never invents price history. */
export async function renderLifecyclePng(card: LifecycleCard,options:{testOnly?:boolean}={}): Promise<{bytes:Uint8Array;sha256:string;width:number;height:number}> {
  assertTp1Card(card);
  const r=new Raster(900,1120),accent=/STOP/.test(card.outcome)?C.red:C.teal;
  r.rect(0,0,900,8,accent);r.text('HASHIBOT',48,42,4,C.ink);r.text('SIGNAL UPDATE',526,49,3,C.muted);
  const symbolScale=r.fit(card.symbol,804,8);
  r.text(card.symbol,48,112,symbolScale,C.ink);r.text(`${card.direction} | ${card.timeframe??'FRAME NOT RECORDED'} | ${card.audience==='vip_crypto'?'CRYPTO':'FOREX / GOLD'}`,48,185,3,C.muted);
  r.rect(48,234,804,86,C.panel);r.rect(48,234,6,86,accent);
  const titleScale=r.fit(card.title,752,5);
  r.text(card.title,72,260,titleScale,accent);
  r.text(card.levelLabel,48,350,2,C.muted);r.text(price(card.level),48,382,6,C.ink);
  r.rect(48,454,804,294,C.panel);
  r.text(card.observedBar?'ORIGINAL LEVELS + RECORDED CANDLE':'ORIGINAL PLAN LEVELS',72,476,2,C.muted);
  const {rows,y}=lifecycleLevelLayout(card);
  for(const level of rows){const yy=level.plotY,labelY=level.labelY;
    const color=level.label==='TP1 OBSERVED'?accent:level.label.includes('STOP')?C.red:level.label==='ENTRY'?C.blue:C.muted;
    for(let x=84;x<464;x+=14)r.rect(x,yy,7,1,color);
    r.rect(470,yy-2,5,5,color);r.text(level.label,500,labelY,2,color);r.text(price(level.value),688,labelY,r.fit(price(level.value),150,2),C.ink,150);}
  if(card.observedBar){const b=card.observedBar,green=b.close>=b.open,color=green?C.teal:C.red;
    r.rect(307,y(b.high),4,Math.max(2,y(b.low)-y(b.high)),color);
    r.rect(287,Math.min(y(b.open),y(b.close)),44,Math.max(4,Math.abs(y(b.open)-y(b.close))),color);
    r.text('ONE RECORDED CLOSED CANDLE',72,718,2,C.muted);
  }else r.text('LEVEL DIAGRAM | NO PRICE HISTORY',72,718,2,C.muted);
  const local=new Date(Date.parse(card.asOf)+3*3600_000).toISOString().replace('T',' ').slice(0,16)+' EAT';
  r.text('OBSERVED '+local,48,778,2,C.muted);r.wrapped('FEED: '+card.priceBasis,48,808,2,C.ink,804,2);
  r.wrapped(card.managementNote,48,862,2,C.ink,804,2);r.wrapped(card.caution,48,910,2,C.muted,804,2);
  r.rect(48,966,804,1,C.grid);r.text('SIGNAL REF '+publicSignalReference(card.setupId),48,986,2,C.muted);
  r.text('TP1 IS NOT A FINAL RESULT.',48,1030,2,C.ink);
  r.text(options.testOnly?'TEST | SYNTHETIC FIXTURE':'PRICE MILESTONE | FOLLOW THE ORIGINAL PLAN',48,1080,2,options.testOnly?C.red:C.muted);
  const bytes=await png(r);return{bytes,sha256:await sha256Hex(bytes),width:r.width,height:r.height};
}

export async function renderFreeLifecyclePng(card:FreeLifecycleCard,options:{testOnly?:boolean}={}) {
  assertTp1Card(card);
  const r=new Raster(900,720),accent=card.outcome.includes('STOP')?C.red:C.teal;
  r.rect(0,0,900,8,accent);r.text('HASHIBOT FREE',48,48,4,C.ink);r.text('SAMPLE UPDATE',48,111,3,C.muted);
  r.text(card.symbol,48,188,r.fit(card.symbol,804,8),C.ink);
  r.rect(48,296,804,98,C.panel);r.rect(48,296,6,98,accent);
  r.text(card.title,72,331,r.fit(card.title,752,4),accent);
  const local=new Date(Date.parse(card.asOf)+3*3600_000).toISOString().replace('T',' ').slice(0,16)+' EAT';
  r.text('OBSERVED '+local,48,438,2,C.muted);r.text('PUBLIC SAMPLE REF '+card.reference,48,480,3,C.ink);
  r.wrapped('A shared reference observation. Your fills and costs may differ.',48,553,3,C.muted,804,3);
  r.text('TP1 DOES NOT ESTABLISH THE FINAL OUTCOME.',48,635,2,C.ink);
  r.text(options.testOnly?'TEST | SYNTHETIC FIXTURE':'ORIGINAL PREVIEW LINKED IN THIS REPLY',48,675,2,options.testOnly?C.red:C.muted);
  const bytes=await png(r);return{bytes,sha256:await sha256Hex(bytes),width:r.width,height:r.height};
}
export function renderSubscriberMediaPng(card:SubscriberMediaCard,options:{testOnly?:boolean}={}) {
  return card.audience==='free'?renderFreeLifecyclePng(card,options):renderLifecyclePng(card,options);
}
