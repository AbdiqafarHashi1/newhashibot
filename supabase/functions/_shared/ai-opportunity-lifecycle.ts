import type {BybitBook} from './bybit-opportunity-market.ts';
import {AI_FRAME_MS,aiTime,aiObject,aiOpportunityEntryWindowMs,aiOpportunityPlanCreatedAt,validateAiOpportunityPlan,type AiOpportunityPlan} from './ai-opportunity-contract.ts';
import type {Bar} from './vip-engine/types.ts';
import {consecutiveMarketBars} from './conditional-market.ts';
import {crossesForexWeekend,forexWeekendEntryAllowed} from './forex-weekend-policy.ts';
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
 entryMinutes?:{parentEnd:number;entryAt:number;ranges:readonly Pick<Bar,'high'|'low'|'close'>[]};
 book?:BybitBook;bars:readonly Bar[];observedAt:string;currentOpen?:{openedAt:string;price:number};error?:string|null;
}
/** Actual source bid/ask, with its original observation time. No Bybit market
 * metrics are invented for configured Forex or Binance reference feeds. */
export interface StrategyGptQuote {
 source:{source:AiOpportunityPlan['source']['source'];provider:string;identity:string;priceBasis:string;sourceSymbol:string};
 observedAt:string;bid:number;ask:number;
}
/** Explicit round-trip reserves from the source's configured cost policy. The
 * candidate hash binds the immutable prices; zero costs must still be explicit. */
export interface StrategyGptCostProof {
 schema:'strategy-gpt-cost-proof/v1';candidateHash:string;costEvidenceId:string;
 roundTripFeeBps:number;slippageBps:number;fundingBps:number;spreadReserveFraction:number;minimumNetRewardR:number;
}
const terminal=(s:AiOpportunityState)=>['CLOSED','INVALIDATED','EXPIRED'].includes(s.status);
const iso=(n:number)=>new Date(n).toISOString();
const strategyEntryWithinBounds=(plan:AiOpportunityPlan,price:number):boolean=>{
 const c=plan.collaboration,sign=plan.side==='buy'?1:-1;
 if(!c||!Number.isFinite(price))return false;
 const tolerance=Math.max(1,Math.abs(price))*Number.EPSILON*8;
 return sign*(price-c.confirmationBoundary)>0&&price>=c.entryLow-tolerance&&price<=c.entryHigh+tolerance;
};
// Independent market admission. Account sizing, signed costs and fills remain separate.
export function validateBybitEntry(plan:AiOpportunityPlan,q:BybitBook|undefined,now:number){
 if(!forexWeekendEntryAllowed(plan.market,now,plan.symbol))throw Error('AI_FOREX_WEEKEND_CLOSED');
 const d=plan.decision;
 if(!d||d.schema!=='bybit-decision/v1'||!q||q.symbol!==plan.sourceSymbol||!Number.isFinite(now)||!Number.isSafeInteger(q.at)||now<q.at||now-q.at>15000
   ||now<aiOpportunityPlanCreatedAt(plan)||q.at<(plan.origin==='STRATEGY_GPT'?aiTime(plan.source.closedAt):aiOpportunityPlanCreatedAt(plan))||now>=aiTime(d.rankExpiresAt)||now>=aiTime(plan.expiresAt)
   ||![q.bid,q.ask,q.askSize,q.bidSize,q.turnover,q.openInterest,q.fundingMinutes,q.minQty,q.minValue,q.mark,q.tick].every(n=>Number.isFinite(n)&&n>0)
   ||q.ask<q.bid||!Number.isFinite(q.fundingRate)||!(q.nextFunding>now))
   throw Error('AI_BYBIT_FRESH_BOOK_REQUIRED');
 if((q.ask-q.bid)/q.bid*10000>d.maxSpreadBps)throw Error('AI_BYBIT_SPREAD_LIMIT');
 const sign=plan.side==='buy'?1:-1,price=sign===1?q.ask:q.bid;
 const hold=AI_FRAME_MS[plan.timeframe]*plan.maxHoldBars;
 // Charge only settlements that can occur before the declared exit. A short
 // scalp ending hours before nextFunding does not incur one entire interval.
 // Include a settlement exactly at the exit boundary conservatively.
 const fundingEvents=now+hold<q.nextFunding?0:1+Math.floor((now+hold-q.nextFunding)/(q.fundingMinutes*60000));
 const funding=fundingEvents*(Math.abs(q.fundingRate)*10000);
 const risk=sign*(price-plan.stop),f=plan.management.tp1Fraction;
 const reward=sign*(plan.tp1*f+plan.tp2*(1-f)-price);
 const cost=(q.ask-q.bid)+price*(16+funding)/10000;
 const size=sign===1?q.askSize:q.bidSize;
 if(size<q.minQty||size*price<q.minValue)throw Error('AI_BYBIT_ENTRY_DEPTH_LIMIT');
 if(funding>d.maxFundingBps)throw Error('AI_BYBIT_FUNDING_COST_LIMIT');
 if(risk<=0||sign*(plan.tp1-price)<=0)throw Error('AI_BYBIT_ENTRY_BRACKET_INVALID');
 if(plan.origin==='STRATEGY_GPT'){
  if(!strategyEntryWithinBounds(plan,price))throw Error('AI_STRATEGY_GPT_ENTRY_RANGE_INVALID');
 }else if(Math.abs(price-plan.confirmation.price)>Math.abs(plan.confirmation.price-plan.stop)*plan.entry.maxChaseR)throw Error('AI_BYBIT_ENTRY_CHASE_LIMIT');
 if((reward-cost)/(risk+cost)<1)throw Error('AI_BYBIT_NET_REWARD_COST_LIMIT');
 if(Math.abs(q.mark-price)/price>0.005)throw Error('AI_BYBIT_MARK_PRICE_DIVERGENCE');
 if(plan.origin!=='STRATEGY_GPT'&&sign*(price-plan.confirmation.price)<=0)throw Error('AI_BYBIT_CONFIRMATION_RETRACE');
 // Additional swing guard across the less liquid underlying weekend, even though the perpetual trades.
 if(plan.track==='SWING'&&plan.market==='forex'&&crossesForexWeekend(now,now+hold,plan.symbol))throw Error('AI_SWING_WEEKEND_RISK');
 return price;
}
/** Fresh quote and actual cost admission for explicitly configured non-Bybit
 * sources. This only creates a signal reference, never an account fill. */
export function validateStrategyGptEntry(plan:AiOpportunityPlan,q:StrategyGptQuote|undefined,proof:StrategyGptCostProof|undefined,now:number):number {
 validateAiOpportunityPlan(plan);
 if(!forexWeekendEntryAllowed(plan.market,now,plan.symbol))throw Error('AI_FOREX_WEEKEND_CLOSED');
 const d=plan.decision,c=plan.collaboration,source=q?.source,observed=aiTime(q?.observedAt);
 if(plan.origin!=='STRATEGY_GPT'||d?.schema!=='strategy-gpt-decision/v1'||!c)throw Error('AI_STRATEGY_GPT_GENERIC_PLAN_REQUIRED');
 if(!source||source.source!==plan.source.source||source.provider!==plan.source.provider||source.identity!==plan.source.identity||source.priceBasis!==plan.source.priceBasis||source.sourceSymbol!==plan.sourceSymbol)
  throw Error('AI_STRATEGY_GPT_QUOTE_SOURCE_MISMATCH');
 if(!q||!Number.isFinite(now)||now<aiOpportunityPlanCreatedAt(plan)||!Number.isFinite(observed)||observed>now||now-observed>30000||observed<aiTime(plan.source.closedAt)
  ||now>=aiTime(plan.expiresAt)||now>=aiTime(d.rankExpiresAt)||now>=aiTime(c.contextExpiresAt)
  ||![q.bid,q.ask].every(n=>typeof n==='number'&&Number.isFinite(n)&&n>0)||q.ask<q.bid)
  throw Error('AI_STRATEGY_GPT_FRESH_QUOTE_REQUIRED');
 const proofKeys=['schema','candidateHash','costEvidenceId','roundTripFeeBps','slippageBps','fundingBps','spreadReserveFraction','minimumNetRewardR'];
 if(!aiObject(proof)||Object.keys(proof).length!==proofKeys.length||!proofKeys.every(key=>Object.hasOwn(proof,key))
  ||proof.schema!=='strategy-gpt-cost-proof/v1'||proof.candidateHash!==c.candidateHash||typeof proof.costEvidenceId!=='string'||!proof.costEvidenceId.trim()||proof.costEvidenceId.length>240||/[<>\u0000-\u001f]/.test(proof.costEvidenceId)
  ||![proof.roundTripFeeBps,proof.slippageBps,proof.fundingBps].every(n=>typeof n==='number'&&Number.isFinite(n)&&n>=0&&n<=1000)
  ||typeof proof.spreadReserveFraction!=='number'||!Number.isFinite(proof.spreadReserveFraction)||proof.spreadReserveFraction<0||proof.spreadReserveFraction>1
  ||typeof proof.minimumNetRewardR!=='number'||!Number.isFinite(proof.minimumNetRewardR)||proof.minimumNetRewardR<1||proof.minimumNetRewardR>10)
  throw Error('AI_STRATEGY_GPT_COST_PROOF_REQUIRED');
 if((q.ask-q.bid)/q.bid*10000>d.maxSpreadBps)throw Error('AI_STRATEGY_GPT_SPREAD_LIMIT');
 if(proof.fundingBps>d.maxFundingBps)throw Error('AI_STRATEGY_GPT_FUNDING_COST_LIMIT');
 const sign=plan.side==='buy'?1:-1,entry=sign===1?q.ask:q.bid,f=plan.management.tp1Fraction;
 const risk=sign*(entry-plan.stop),reward=sign*(f*plan.tp1+(1-f)*plan.tp2-entry);
 if(risk<=0||sign*(plan.tp1-entry)<=0)throw Error('AI_STRATEGY_GPT_ENTRY_BRACKET_INVALID');
 if(!strategyEntryWithinBounds(plan,entry))throw Error('AI_STRATEGY_GPT_ENTRY_RANGE_INVALID');
 const cost=(q.ask-q.bid)*proof.spreadReserveFraction+entry*(proof.roundTripFeeBps+proof.slippageBps+proof.fundingBps)/10000;
 if((reward-cost)/(risk+cost)+1e-10<proof.minimumNetRewardR)throw Error('AI_STRATEGY_GPT_NET_REWARD_COST_LIMIT');
 if(plan.track==='SWING'&&plan.market==='forex'&&crossesForexWeekend(now,now+AI_FRAME_MS[plan.timeframe]*plan.maxHoldBars,plan.symbol))throw Error('AI_SWING_WEEKEND_RISK');
 return entry;
}
export function initialStrategyGptOpportunityState(plan:AiOpportunityPlan,quote:StrategyGptQuote,costProof:StrategyGptCostProof,now=Date.now()):AiOpportunityState {
 const price=validateStrategyGptEntry(plan,quote,costProof,now);
 const state:AiOpportunityState={schema:'ai-opportunity-state/v1',opportunityId:plan.id,planHash:plan.provenance.planHash,version:1,status:'ACTIVE',
  lastClosedAt:plan.source.closedAt,confirmedAt:plan.source.closedAt,entryObservedAt:quote.observedAt,entryPrice:price,tp1Reached:false,tp1ReachedAt:null,
  closedAt:null,closeReason:null,evaluatedAt:iso(now),holdReason:null};
 validateAiOpportunityState(plan,state);return state;
}
export function initialAiOpportunityState(plan:AiOpportunityPlan,book?:BybitBook,now=Date.now()):AiOpportunityState {
 validateAiOpportunityPlan(plan);if(plan.decision?.schema==='binance-analysis/v1')throw Error('AI_ANALYSIS_ONLY');
 if(plan.decision?.schema==='strategy-gpt-decision/v1')throw Error('AI_STRATEGY_GPT_QUOTE_AND_COST_REQUIRED');
 const state:AiOpportunityState={schema:'ai-opportunity-state/v1',opportunityId:plan.id,planHash:plan.provenance.planHash,version:1,status:'WATCH',
  lastClosedAt:plan.source.closedAt,confirmedAt:null,entryObservedAt:null,entryPrice:null,tp1Reached:false,tp1ReachedAt:null,
  closedAt:null,closeReason:null,evaluatedAt:plan.origin==='STRATEGY_GPT'?plan.collaboration!.candidateCreatedAt:plan.provenance.generatedAt,holdReason:null};
 if(plan.decision?.entryKind==='IMMEDIATE'){
  state.entryPrice=validateBybitEntry(plan,book,now);state.entryObservedAt=iso(book!.at);
  state.status='ACTIVE';state.confirmedAt=plan.source.closedAt;state.evaluatedAt=iso(now);
  validateAiOpportunityState(plan,state);
 }
 return state;
}
export function validateAiOpportunityState(plan:AiOpportunityPlan,value:unknown):asserts value is AiOpportunityState {
 validateAiOpportunityPlan(plan);if(plan.decision?.schema==='binance-analysis/v1')throw Error('AI_ANALYSIS_ONLY');
 if(!aiObject(value)||value.schema!=='ai-opportunity-state/v1'||value.opportunityId!==plan.id||value.planHash!==plan.provenance.planHash||!Number.isInteger(value.version)||value.version<1||!['WATCH','ARMED','ACTIVE','CLOSED','INVALIDATED','EXPIRED'].includes(value.status)||typeof value.tp1Reached!=='boolean')throw Error('AI_OPPORTUNITY_STATE_INVALID');
 const s=value as AiOpportunityState,w=AI_FRAME_MS[plan.timeframe],last=aiTime(s.lastClosedAt),evaluated=aiTime(s.evaluatedAt),source=aiTime(plan.source.closedAt),confirmation=aiTime(s.confirmedAt),observed=aiTime(s.entryObservedAt);
 if(!Number.isFinite(last)||last<source||last%w!==0||!Number.isFinite(evaluated)||evaluated<aiOpportunityPlanCreatedAt(plan)||last>evaluated||!(s.holdReason===null||typeof s.holdReason==='string'))throw Error('AI_OPPORTUNITY_STATE_CLOCK_INVALID');
 const entryFloor=plan.origin==='STRATEGY_GPT'?source:aiOpportunityPlanCreatedAt(plan);
 if(plan.decision?.entryKind==='IMMEDIATE'&&(!['ACTIVE','CLOSED'].includes(s.status)||confirmation!==source||observed<entryFloor))throw Error('AI_IMMEDIATE_REFERENCE_REQUIRED');
 if(s.status==='WATCH'&&(s.confirmedAt!==null||s.entryObservedAt!==null||s.entryPrice!==null))throw Error('AI_OPPORTUNITY_STATE_ENTRY_INVALID');
 if(s.confirmedAt!==null&&(!Number.isFinite(confirmation)||(plan.decision?.entryKind==='IMMEDIATE'?confirmation!==source:confirmation<=source)||confirmation%w!==0||confirmation>last||confirmation>aiTime(plan.expiresAt)))throw Error('AI_OPPORTUNITY_STATE_CONFIRMATION_INVALID');
 if(s.status==='ARMED'&&(s.confirmedAt===null||s.entryPrice!==null||s.entryObservedAt!==null))throw Error('AI_OPPORTUNITY_STATE_ENTRY_INVALID');
 if(s.status==='ACTIVE'||s.status==='CLOSED'||s.entryPrice!==null){
  const sign=plan.side==='buy'?1:-1,risk=Math.abs(plan.confirmation.price-plan.stop);
  if(!Number.isFinite(confirmation)||!Number.isFinite(observed)||observed<confirmation||observed-confirmation>aiOpportunityEntryWindowMs(plan)||observed>evaluated||typeof s.entryPrice!=='number'||!Number.isFinite(s.entryPrice)||sign*(s.entryPrice-plan.stop)<=0||sign*(plan.tp1-s.entryPrice)<=0
   ||(plan.origin==='STRATEGY_GPT'?!strategyEntryWithinBounds(plan,s.entryPrice)||observed>=Math.min(aiTime(plan.expiresAt),aiTime(plan.decision?.rankExpiresAt),aiTime(plan.collaboration?.contextExpiresAt)):Math.abs(s.entryPrice-plan.confirmation.price)>risk*plan.entry.maxChaseR))throw Error('AI_OPPORTUNITY_STATE_ENTRY_INVALID');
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
 if(state.status!=='ACTIVE'&&!forexWeekendEntryAllowed(plan.market,now,plan.symbol)){
  close('INVALIDATED','INVALIDATED',now,null,'Forex and Gold new entries are paused for the weekend.');
  state.version=previous.version+1;validateAiOpportunityState(plan,state);return {state,events};
 }
 const observed=aiTime(feed.observedAt);
 if(feed.error||feed.identity!==plan.source.identity||feed.provider!==plan.source.provider||feed.priceBasis!==plan.source.priceBasis||feed.sourceSymbol!==plan.sourceSymbol||!Number.isFinite(observed)||observed>now||now-observed>30000){state.holdReason='AI_OPPORTUNITY_SOURCE_UNAVAILABLE';}
 const rows=feed.bars;
 if(!state.holdReason&&(!Array.isArray(rows)||rows.length>1000||rows.some((b,i)=>![b.at,b.open,b.high,b.low,b.close,b.volume].every(Number.isFinite)||b.at%w!==0||b.at>now||b.low<=0||b.volume<0||b.high<Math.max(b.open,b.close)||b.low>Math.min(b.open,b.close)||(i>0&&b.at<=rows[i-1].at))))state.holdReason='AI_OPPORTUNITY_BARS_INVALID';
 const enter=()=>{
  if(state.status!=='ARMED')return;
  if(!forexWeekendEntryAllowed(plan.market,now,plan.symbol)){close('INVALIDATED','INVALIDATED',now,null,'Forex and Gold new entries are paused for the weekend.');return;}
  const at=aiTime(state.confirmedAt);
  if(now-at>aiOpportunityEntryWindowMs(plan)||now>aiTime(plan.expiresAt)){close('EXPIRED','EXPIRED',now,null,'Next-open observation window elapsed; no late entry inferred.');return;}
  if(!feed.currentOpen||aiTime(feed.currentOpen.openedAt)!==at||observed<at)return;
  if(plan.decision){
   try{validateBybitEntry(plan,feed.book,now);if(feed.book!.at<at)throw Error('AI_BYBIT_FRESH_BOOK_REQUIRED');}
   catch(error){
    const reason=error instanceof Error&&/^AI_(BYBIT|SWING)_[A-Z_]+$/.test(error.message)?error.message:'AI_BYBIT_ENTRY_CHECK_UNAVAILABLE';
    state.holdReason='AI_BYBIT_ENTRY_HELD:'+reason;return;
   }
  }
  const entry=feed.currentOpen.price,risk=Math.abs(plan.confirmation.price-plan.stop);
  if(!Number.isFinite(entry)||(plan.decision&&sign*(entry-plan.confirmation.price)<0)||sign*(entry-plan.stop)<=0||sign*(plan.tp1-entry)<=0||Math.abs(entry-plan.confirmation.price)>risk*plan.entry.maxChaseR){close('INVALIDATED','INVALIDATED',now,null,'Observed next open failed the immutable entry/chase bounds.');return;}
  state.status='ACTIVE';state.entryPrice=entry;state.entryObservedAt=iso(observed);event('ACTIVE',observed,entry,'Timely source next-open reference observed; this is not a broker fill.');
 };
 if(plan.decision&&state.status!=='ACTIVE'&&now>=aiTime(plan.decision.rankExpiresAt)){
  close('EXPIRED','EXPIRED',now,null,'Original comparison window elapsed.');
 }
 if(!state.holdReason&&!terminal(state)){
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
   // An immediate entry is mid-candle. Its first bar can contain pre-entry extrema.
   // Without validated finer candles only the close is unambiguously later.
   const partial=plan.decision?.entryKind==='IMMEDIATE'&&bar.at-w<aiTime(state.entryObservedAt);
   const slice=feed.entryMinutes;
   const ranges=!partial?[bar]:slice&&slice.parentEnd===bar.at&&slice.entryAt===aiTime(state.entryObservedAt)&&
    slice.ranges.length===Math.ceil((bar.at-slice.entryAt)/60000)&&slice.ranges.at(-1)?.close===bar.close&&
    slice.ranges.every(m=>m.low>=bar.low&&m.high<=bar.high&&m.low<=m.close&&m.close<=m.high)
    ?slice.ranges:[{high:bar.close,low:bar.close,close:bar.close}];
   for(const {high,low,close:finish} of ranges){
    const protectedStop=state.tp1Reached&&plan.management.breakEvenAfterTp1?state.entryPrice!:plan.stop;
    if(sign===1?low<=protectedStop:high>=protectedStop){close('CLOSED',state.tp1Reached&&plan.management.breakEvenAfterTp1?'BREAK_EVEN':'SL',bar.at,protectedStop,'Observed bar reached protection. Adverse milestone takes precedence when ordering is ambiguous.');break;}
    if(!state.tp1Reached&&(sign===1?high>=plan.tp1:low<=plan.tp1)){
     state.tp1Reached=true;state.tp1ReachedAt=iso(bar.at);
     if(plan.management.kind==='FULL_TARGET'){close('CLOSED','TP1',bar.at,plan.tp1,'Full declared price target observed.');break;}
     event('TP1',bar.at,plan.tp1,'First declared price target observed. Runner retains the source management.');
    }
    if(state.tp1Reached&&(sign===1?high>=plan.tp2:low<=plan.tp2)){close('CLOSED','TP2',bar.at,plan.tp2,'Second declared price target observed.');break;}
    // On a TP1 minute, the wick may predate TP1 but a return by the
    // minute close is unambiguously later. Do not infer a provider fill.
    if(partial&&state.tp1Reached&&plan.management.breakEvenAfterTp1&&sign*(finish-state.entryPrice!)<=0){
     close('CLOSED','BREAK_EVEN',bar.at,state.entryPrice!,'Entry price revisited after the first target.');break;
    }
   }
   if(terminal(state))break;
   if(bar.at>=aiTime(state.confirmedAt)+plan.maxHoldBars*w){close('CLOSED','TIMEOUT',bar.at,bar.close,'Declared holding horizon reached at an observed close.');break;}
  }
 }
 if(!terminal(state)&&state.status==='WATCH'&&now>aiTime(plan.expiresAt))close('EXPIRED','EXPIRED',now,null,'Conditional deadline elapsed; no signal inferred.');
 if(!terminal(state)&&state.status==='ARMED'&&now-aiTime(state.confirmedAt)>aiOpportunityEntryWindowMs(plan))close('EXPIRED','EXPIRED',now,null,'No timely next-open reference was observed.');
 if(state.holdReason&&state.holdReason!==previous.holdReason)event('DATA_GAP',now,null,state.holdReason);
 state.version=previous.version+1;validateAiOpportunityState(plan,state);
 return {state,events};
}
