import {AI_FRAME_MS,aiTime,aiObject,validateAiOpportunityPlan,type AiOpportunityPlan} from './ai-opportunity-contract.ts';
import type {Bar} from './vip-engine/types.ts';
import {consecutiveMarketBars} from './conditional-market.ts';
export type AiOpportunityStatus='WATCH'|'ARMED'|'ACTIVE'|'CLOSED'|'INVALIDATED'|'EXPIRED';
export type AiOpportunityEventType='WATCH'|'ARMED'|'ACTIVE'|'TP1'|'TP2'|'SL'|'BREAK_EVEN'|'TIMEOUT'|'INVALIDATED'|'EXPIRED'|'DATA_GAP';
export interface AiOpportunityState {
 schema:'ai-opportunity-state/v1';opportunityId:string;planHash:string;version:number;status:AiOpportunityStatus;
 lastClosedAt:string;confirmedAt:string|null;entryObservedAt:string|null;entryPrice:number|null;
 tp1Reached:boolean;tp1ReachedAt:string|null;closedAt:string|null;closeReason:AiOpportunityEventType|null;
 evaluatedAt:string;holdReason:string|null;
}
export interface AiOpportunityEvent {id:string;opportunityId:string;planHash:string;type:AiOpportunityEventType;at:string;price:number|null;reason:string;stateVersion:number}
export interface AiOpportunityFeed {
 identity:string;provider:string;priceBasis:string;sourceSymbol:string;
 bars:readonly Bar[];observedAt:string;currentOpen?:{openedAt:string;price:number};error?:string|null;
}
const terminal=(s:AiOpportunityState)=>['CLOSED','INVALIDATED','EXPIRED'].includes(s.status);
const iso=(n:number)=>new Date(n).toISOString();
export function initialAiOpportunityState(plan:AiOpportunityPlan):AiOpportunityState {
 validateAiOpportunityPlan(plan);
 return {schema:'ai-opportunity-state/v1',opportunityId:plan.id,planHash:plan.provenance.planHash,version:1,status:'WATCH',
  lastClosedAt:plan.source.closedAt,confirmedAt:null,entryObservedAt:null,entryPrice:null,tp1Reached:false,tp1ReachedAt:null,
  closedAt:null,closeReason:null,evaluatedAt:plan.provenance.generatedAt,holdReason:null};
}
export function validateAiOpportunityState(plan:AiOpportunityPlan,value:unknown):asserts value is AiOpportunityState {
 validateAiOpportunityPlan(plan);
 if(!aiObject(value)||value.schema!=='ai-opportunity-state/v1'||value.opportunityId!==plan.id||value.planHash!==plan.provenance.planHash||!Number.isInteger(value.version)||value.version<1||!['WATCH','ARMED','ACTIVE','CLOSED','INVALIDATED','EXPIRED'].includes(value.status)||typeof value.tp1Reached!=='boolean')throw Error('AI_OPPORTUNITY_STATE_INVALID');
 const s=value as AiOpportunityState,w=AI_FRAME_MS[plan.timeframe],last=aiTime(s.lastClosedAt),evaluated=aiTime(s.evaluatedAt),source=aiTime(plan.source.closedAt),confirmation=aiTime(s.confirmedAt),observed=aiTime(s.entryObservedAt);
 if(!Number.isFinite(last)||last<source||last%w!==0||!Number.isFinite(evaluated)||evaluated<aiTime(plan.provenance.generatedAt)||last>evaluated||!(s.holdReason===null||typeof s.holdReason==='string'))throw Error('AI_OPPORTUNITY_STATE_CLOCK_INVALID');
 if(s.status==='WATCH'&&(s.confirmedAt!==null||s.entryObservedAt!==null||s.entryPrice!==null))throw Error('AI_OPPORTUNITY_STATE_ENTRY_INVALID');
 if(s.confirmedAt!==null&&(!Number.isFinite(confirmation)||confirmation<=source||confirmation%w!==0||confirmation>last||confirmation>aiTime(plan.expiresAt)))throw Error('AI_OPPORTUNITY_STATE_CONFIRMATION_INVALID');
 if(s.status==='ARMED'&&(s.confirmedAt===null||s.entryPrice!==null||s.entryObservedAt!==null))throw Error('AI_OPPORTUNITY_STATE_ENTRY_INVALID');
 if(s.status==='ACTIVE'||s.status==='CLOSED'||s.entryPrice!==null){
  const sign=plan.side==='buy'?1:-1,risk=Math.abs(plan.confirmation.price-plan.stop);
  if(!Number.isFinite(confirmation)||!Number.isFinite(observed)||observed<confirmation||observed-confirmation>90000||observed>evaluated||typeof s.entryPrice!=='number'||!Number.isFinite(s.entryPrice)||sign*(s.entryPrice-plan.stop)<=0||sign*(plan.tp1-s.entryPrice)<=0||Math.abs(s.entryPrice-plan.confirmation.price)>risk*plan.entry.maxChaseR)throw Error('AI_OPPORTUNITY_STATE_ENTRY_INVALID');
 }
 if(s.tp1Reached!==(s.tp1ReachedAt!==null)||(s.tp1Reached&&(!Number.isFinite(aiTime(s.tp1ReachedAt))||aiTime(s.tp1ReachedAt)<confirmation+w||aiTime(s.tp1ReachedAt)>last||s.entryPrice===null)))throw Error('AI_OPPORTUNITY_STATE_TP1_INVALID');
 if(terminal(s)!==(s.closedAt!==null)||terminal(s)!==(s.closeReason!==null)||s.closedAt!==null&&(!Number.isFinite(aiTime(s.closedAt))||aiTime(s.closedAt)>evaluated))throw Error('AI_OPPORTUNITY_STATE_TERMINAL_INVALID');
 if(s.status==='CLOSED'&&(!['TP1','TP2','SL','BREAK_EVEN','TIMEOUT'].includes(s.closeReason??'')||(s.closeReason==='TP1'&&plan.management.kind!=='FULL_TARGET')||(s.closeReason==='TP2'&&(!s.tp1Reached||plan.management.kind!=='TP1_THEN_RUNNER'))||(s.closeReason==='BREAK_EVEN'&&(!s.tp1Reached||!plan.management.breakEvenAfterTp1))))throw Error('AI_OPPORTUNITY_STATE_TERMINAL_INVALID');
 if((s.status==='INVALIDATED'&&s.closeReason!=='INVALIDATED')||(s.status==='EXPIRED'&&s.closeReason!=='EXPIRED'))throw Error('AI_OPPORTUNITY_STATE_TERMINAL_INVALID');
}
/** Closed-bar milestones are reference observations. They never assert broker fills or account PnL. */
export function advanceAiOpportunity(plan:AiOpportunityPlan,previous:AiOpportunityState,feed:AiOpportunityFeed,now:number):{state:AiOpportunityState;events:AiOpportunityEvent[]} {
 validateAiOpportunityState(plan,previous);
 if(!Number.isFinite(now)||now<aiTime(previous.evaluatedAt))throw Error('AI_OPPORTUNITY_CLOCK_INVALID');
 if(terminal(previous))return {state:structuredClone(previous),events:[]};
 const state=structuredClone(previous),events:AiOpportunityEvent[]=[],w=AI_FRAME_MS[plan.timeframe],sign=plan.side==='buy'?1:-1;
 const event=(type:AiOpportunityEventType,at:number,price:number|null,reason:string)=>events.push({id:plan.id+':'+type+':'+at,opportunityId:plan.id,planHash:plan.provenance.planHash,type,at:iso(at),price,reason,stateVersion:previous.version+1});
 const close=(status:AiOpportunityStatus,type:AiOpportunityEventType,at:number,price:number|null,reason:string)=>{state.status=status;state.closeReason=type;state.closedAt=iso(at);event(type,at,price,reason);};
 state.evaluatedAt=iso(now);state.holdReason=null;
 const observed=aiTime(feed.observedAt);
 if(feed.error||feed.identity!==plan.source.identity||feed.provider!==plan.source.provider||feed.priceBasis!==plan.source.priceBasis||feed.sourceSymbol!==plan.sourceSymbol||!Number.isFinite(observed)||observed>now||now-observed>30000){state.holdReason='AI_OPPORTUNITY_SOURCE_UNAVAILABLE';}
 const rows=feed.bars;
 if(!state.holdReason&&(!Array.isArray(rows)||rows.length>1000||rows.some((b,i)=>![b.at,b.open,b.high,b.low,b.close,b.volume].every(Number.isFinite)||b.at%w!==0||b.at>now||b.low<=0||b.volume<0||b.high<Math.max(b.open,b.close)||b.low>Math.min(b.open,b.close)||(i>0&&b.at<=rows[i-1].at))))state.holdReason='AI_OPPORTUNITY_BARS_INVALID';
 const enter=()=>{
  if(state.status!=='ARMED')return;
  const at=aiTime(state.confirmedAt);
  if(now-at>90000||now>aiTime(plan.expiresAt)){close('EXPIRED','EXPIRED',now,null,'Next-open observation window elapsed; no late entry inferred.');return;}
  if(!feed.currentOpen||aiTime(feed.currentOpen.openedAt)!==at||observed<at)return;
  const entry=feed.currentOpen.price,risk=Math.abs(plan.confirmation.price-plan.stop);
  if(!Number.isFinite(entry)||sign*(entry-plan.stop)<=0||sign*(plan.tp1-entry)<=0||Math.abs(entry-plan.confirmation.price)>risk*plan.entry.maxChaseR){close('INVALIDATED','INVALIDATED',now,null,'Observed next open failed the immutable entry/chase bounds.');return;}
  state.status='ACTIVE';state.entryPrice=entry;state.entryObservedAt=iso(observed);event('ACTIVE',observed,entry,'Timely source next-open reference observed; this is not a broker fill.');
 };
 if(!state.holdReason){
  enter();
  for(const bar of rows.filter(b=>b.at>aiTime(state.lastClosedAt))){
   if(terminal(state))break;
   const last=aiTime(state.lastClosedAt);
   if(!consecutiveMarketBars(plan.symbol,last-w,bar.at-w,w)){state.holdReason='AI_OPPORTUNITY_DATA_GAP';break;}
   state.lastClosedAt=iso(bar.at);
   if(state.status==='WATCH'){
    if(bar.at>aiTime(plan.expiresAt)){close('EXPIRED','EXPIRED',bar.at,null,'Conditional plan expired before confirmation.');break;}
    if(sign===1?bar.low<=plan.stop:bar.high>=plan.stop){close('INVALIDATED','INVALIDATED',bar.at,plan.stop,'Original invalidation reached before confirmation.');break;}
    if(sign*(bar.close-plan.confirmation.price)>0){state.status='ARMED';state.confirmedAt=iso(bar.at);event('ARMED',bar.at,bar.close,'Future completed candle met the immutable confirmation.');enter();}
    continue;
   }
   if(state.status!=='ACTIVE')continue;
   const protectedStop=state.tp1Reached&&plan.management.breakEvenAfterTp1?state.entryPrice!:plan.stop;
   if(sign===1?bar.low<=protectedStop:bar.high>=protectedStop){close('CLOSED',state.tp1Reached&&plan.management.breakEvenAfterTp1?'BREAK_EVEN':'SL',bar.at,protectedStop,'Observed bar reached protection; adverse milestone takes precedence when ordering is ambiguous.');break;}
   if(!state.tp1Reached&&(sign===1?bar.high>=plan.tp1:bar.low<=plan.tp1)){
    state.tp1Reached=true;state.tp1ReachedAt=iso(bar.at);
    if(plan.management.kind==='FULL_TARGET'){close('CLOSED','TP1',bar.at,plan.tp1,'Full declared price target observed.');break;}
    event('TP1',bar.at,plan.tp1,'First declared price target observed; runner retains the source management.');
   }
   if(state.tp1Reached&&(sign===1?bar.high>=plan.tp2:bar.low<=plan.tp2)){close('CLOSED','TP2',bar.at,plan.tp2,'Second declared price target observed.');break;}
   if(bar.at>=aiTime(state.confirmedAt)+plan.maxHoldBars*w){close('CLOSED','TIMEOUT',bar.at,bar.close,'Declared holding horizon reached at an observed close.');break;}
  }
 }
 if(!terminal(state)&&state.status==='WATCH'&&now>aiTime(plan.expiresAt))close('EXPIRED','EXPIRED',now,null,'Conditional deadline elapsed; no signal inferred.');
 if(!terminal(state)&&state.status==='ARMED'&&now-aiTime(state.confirmedAt)>90000)close('EXPIRED','EXPIRED',now,null,'No timely next-open reference was observed.');
 if(state.holdReason&&state.holdReason!==previous.holdReason)event('DATA_GAP',now,null,state.holdReason);
 state.version=previous.version+1;validateAiOpportunityState(plan,state);
 return {state,events};
}
