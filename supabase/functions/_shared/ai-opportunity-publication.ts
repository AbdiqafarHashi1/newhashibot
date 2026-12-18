import {AI_FRAME_MS,aiTime,validateAiOpportunityPlan,type AiOpportunityPlan} from './ai-opportunity-contract.ts';
import {validateAiOpportunityState,type AiOpportunityState,type AiOpportunityEvent} from './ai-opportunity-lifecycle.ts';
const esc=(s:unknown)=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
const price=(n:number)=>Number(n.toPrecision(9)).toString();
const names:Record<string,string>={DATA_GAP:'Source data gap',WATCH:'Conditional watch',ACTIVE:'Entry condition confirmed',TP1:'TP1 reached',TP2:'TP2 reached',SL:'Stop level reached',BREAK_EVEN:'Runner stop at entry reached',TIMEOUT:'Declared holding window ended',INVALIDATED:'Conditional plan cancelled',EXPIRED:'Conditional plan expired'};
/** Free copy deliberately ignores the private setup thesis, trigger, stop and remaining targets. */
export function renderAiOpportunity(payload:any,audience:string,now=Date.now()):string {
 const p=payload?.plan as AiOpportunityPlan,s=payload?.state as AiOpportunityState,e=payload?.event as AiOpportunityEvent;
 validateAiOpportunityPlan(p);validateAiOpportunityState(p,s);
 if(payload.allowed!==true||payload.opportunity_id!==p.id||payload.plan_hash!==p.provenance.planHash||payload.event_id!==e?.id||e.opportunityId!==p.id||e.planHash!==p.provenance.planHash||e.stateVersion!==s.version||!Object.hasOwn(names,e.type)||!Number.isFinite(aiTime(e.at))||aiTime(e.at)>now||!(e.type==='DATA_GAP'?['admin']:['free',p.market==='crypto'?'vip_crypto':'vip_forex_gold']).includes(audience)||audience==='free'&&payload.free_sampled!==true)throw Error('AI_OPPORTUNITY_PUBLICATION_INVALID');
 if(['WATCH','ACTIVE'].includes(e.type)&&(now>=aiTime(p.expiresAt)||payload.current_status!==e.type||e.type==='ACTIVE'&&now>=aiTime(s.confirmedAt)+90000))throw Error('AI_OPPORTUNITY_ENTRY_SUPERSEDED_OR_EXPIRED');
 if(e.type==='DATA_GAP')return '<b>Market data gap · '+esc(p.sourceSymbol)+'</b>\n'+esc(p.source.provider)+' · '+esc(p.timeframe)+' · '+esc(e.at)+'\nCheck source continuity. Reference '+esc(p.id);
 const holdMinutes=p.maxHoldBars*AI_FRAME_MS[p.timeframe]/60000;
 const holding=holdMinutes%60===0?`${holdMinutes/60} hours`:`${holdMinutes} minutes`;
 const heading=`<b>HASHIBOT · ${esc(p.decision?p.sourceSymbol:p.symbol)} · ${p.side==='buy'?'BUY':'SELL'}</b>\n${p.track} · ${p.timeframe} · AI-origin analysis\nMaximum hold from entry: ${holding}\n<b>${e.type==='ACTIVE'&&p.decision?.entryKind==='IMMEDIATE'?'Immediate entry reference':names[e.type]}</b>`;
 const reference=`\nSource: ${esc(p.source.provider)} · ${esc(p.sourceSymbol)} · ${esc(p.source.instrumentType)} · ${esc(p.source.priceBasis)}\nRef ${p.id}\nPrice observations only. Your fills, spread and fees can differ.`;
 if(audience==='free'){
  const body=e.type==='WATCH'?'A conditional market setup is being tracked. Confirmation is still required; this is not an entry.':e.type==='ACTIVE'?'The published condition and timely source entry reference were observed. This free sample is part of the same tracked lifecycle.':`The tracked sample has a new price milestone: ${names[e.type].toLowerCase()}.`;
  return heading+'\n'+body+reference+'\nProtect your capital and use your own risk limits. The complete active plan is available to VIP subscribers.';
 }
 let body:string;
 if(e.type==='WATCH')body=`Condition: a future ${p.timeframe} candle must close ${p.side==='buy'?'above':'below'} ${price(p.confirmation.price)}.\nEntry: timely next candle open, within the published chase bound.\nStop: ${price(p.stop)}\nTP1: ${price(p.tp1)}${p.management.kind==='TP1_THEN_RUNNER'?' · TP2: '+price(p.tp2):' · full target'}\nValid until ${esc(p.expiresAt)}\n\nSetup: ${esc(p.setupFamily)}\nReasoning: ${esc(p.thesis)}\nInvalidation: ${esc(p.invalidationReason)}`;
 else if(e.type==='ACTIVE')body=`Source entry reference: ${price(s.entryPrice!)}\nStop: ${price(p.stop)}\nTP1: ${price(p.tp1)}${p.management.kind==='TP1_THEN_RUNNER'?' · TP2: '+price(p.tp2):' · full target'}\n${p.management.kind==='FULL_TARGET'?'Full position target; no runner.':`${Math.round(p.management.tp1Fraction*10000)/100}% at TP1; remainder at TP2. ${p.management.breakEvenAfterTp1?'The runner protection moves to the source entry reference after TP1.':'Original stop remains.'}`}\nDo not chase an expired entry; broker execution still needs its own risk and price checks.`;
 else body=(e.price==null?'':`Price observed: ${price(e.price)}\n`)+(e.type==='TP1'&&p.management.kind==='TP1_THEN_RUNNER'?'The declared runner remains tracked. '+(p.management.breakEvenAfterTp1?'Its reference stop is now the original observed entry.':'Its original stop remains unchanged.'):e.type==='INVALIDATED'||e.type==='EXPIRED'?'No new entry remains authorized by this plan.':'This milestone follows the original published plan.');
 if(p.decision&&['WATCH','ACTIVE'].includes(e.type))body+='\nBybit '+esc(p.sourceSymbol)+' · weighted reward/risk '+price(p.decision.rewardR)+'R · max spread '+price(p.decision.maxSpreadBps)+' bps';
 if(s.status==='CLOSED'&&s.closeReason===e.type)body+='\nFinal reference outcome · '+names[e.type];
 return heading+'\n'+body+reference+'\nKeep risk within your own limits. No outcome is guaranteed.';
}
