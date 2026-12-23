import {ownerMethod,methodLabel} from './owner-vip-methods.ts';
import {AI_FRAME_MS,aiTime,aiOpportunityEntryWindowMs,validateAiOpportunityPlan,type AiOpportunityPlan} from './ai-opportunity-contract.ts';
import {validateAiOpportunityState,type AiOpportunityState,type AiOpportunityEvent} from './ai-opportunity-lifecycle.ts';
import {escapeSubscriberHtml as esc,subscriberPrice as price,subscriberDisplayTime,subscriberSymbol,subscriberSourceLabel} from './subscriber-copy.ts';
import {signalUpgradeFooter} from './telegram-incentive-engine.ts';
const names:Record<string,string>={DATA_GAP:'Source data gap',WATCH:'Conditional watch',ACTIVE:'Entry condition confirmed',TP1:'TP1 reached',TP2:'TP2 reached',SL:'Stop level reached',BREAK_EVEN:'Runner stop at entry reached',TIMEOUT:'Declared holding window ended',INVALIDATED:'Conditional plan cancelled',EXPIRED:'Conditional plan expired'};
const publicationEntryDeadline=(p:AiOpportunityPlan,s:AiOpportunityState)=>Math.min(aiTime(p.expiresAt),
 aiTime(s.confirmedAt)+aiOpportunityEntryWindowMs(p),p.decision?aiTime(p.decision.rankExpiresAt):Infinity,
 p.origin==='STRATEGY_GPT'?aiTime(s.entryObservedAt)+90000:Infinity);
const entryHoldReasons:Record<string,string>={
 AI_BYBIT_FRESH_BOOK_REQUIRED:'A fresh executable quote is unavailable.',
 AI_BYBIT_SPREAD_LIMIT:'The spread exceeds this plan’s limit.',
 AI_BYBIT_ENTRY_DEPTH_LIMIT:'Available order-book size is below the trade minimum.',
 AI_BYBIT_FUNDING_COST_LIMIT:'Funding due during the holding window exceeds this plan’s limit.',
 AI_BYBIT_ENTRY_BRACKET_INVALID:'Price has moved beyond the valid entry and protection levels.',
 AI_BYBIT_ENTRY_CHASE_LIMIT:'Price moved beyond the planned entry range.',
 AI_BYBIT_NET_REWARD_COST_LIMIT:'The remaining reward is too small after trading costs.',
 AI_BYBIT_MARK_PRICE_DIVERGENCE:'The executable price is too far from the mark price.',
 AI_BYBIT_CONFIRMATION_RETRACE:'Price retraced through the confirmation level.',
 AI_SWING_WEEKEND_RISK:'The holding window crosses the weekend risk limit.',
};
/** Only database-qualified free samples share the complete plan; publication guards remain authoritative. */
export function renderAiOpportunity(payload:any,audience:string,now=Date.now()):string {
 const p=payload?.plan as AiOpportunityPlan,s=payload?.state as AiOpportunityState,e=payload?.event as AiOpportunityEvent;
 validateAiOpportunityPlan(p);validateAiOpportunityState(p,s);
 const trial=p.origin==='STRATEGY_GPT'&&ownerMethod(p.setupFamily);
 if(trial&&(audience==='free'||payload.free_sampled===true||p.collaboration?.strategyId!==p.setupFamily))
  throw Error('OWNER_DEMO_VIP_ONLY');
 const adminOnly=['DATA_GAP','SL','BREAK_EVEN'].includes(e?.type);
 if(payload.allowed!==true||payload.opportunity_id!==p.id||payload.plan_hash!==p.provenance.planHash||payload.event_id!==e?.id||e.opportunityId!==p.id||e.planHash!==p.provenance.planHash||e.stateVersion!==s.version||!Object.hasOwn(names,e.type)||!Number.isFinite(aiTime(e.at))||aiTime(e.at)>now||!(adminOnly?['admin']:['free',p.market==='crypto'?'vip_crypto':'vip_forex_gold']).includes(audience)||audience==='free'&&payload.free_sampled!==true)throw Error('AI_OPPORTUNITY_PUBLICATION_INVALID');
 if(['WATCH','ACTIVE'].includes(e.type)&&(now>=aiTime(p.expiresAt)||payload.current_status!==e.type||e.type==='ACTIVE'&&now>=publicationEntryDeadline(p,s)))throw Error('AI_OPPORTUNITY_ENTRY_SUPERSEDED_OR_EXPIRED');
 // DATA_GAP is the existing Admin diagnostic envelope. Older versions also
 // stored entry-price/cost holds in it, despite receiving complete candles.
 // Classify the frozen reason so retries of those events remain truthful.
 if(e.type==='DATA_GAP'){
  const entryHeld=e.reason==='AI_BYBIT_ENTRY_HELD'||e.reason?.startsWith('AI_BYBIT_ENTRY_HELD:');
  if(entryHeld){
   const reason=entryHoldReasons[e.reason.split(':')[1]]??'The entry check did not pass this plan’s limits.';
   return `<b>⏸ ENTRY HELD · ${esc(subscriberSymbol(p.sourceSymbol))}</b>\n${reason}\nNo entry activated.\n${esc(p.source.provider)} · ${esc(p.timeframe)} · ${subscriberDisplayTime(e.at,true)}`;
  }
  const cause=e.reason==='AI_OPPORTUNITY_SOURCE_RATE_LIMIT'?'Feed rate limit.':
    e.reason==='AI_OPPORTUNITY_DATA_GAP'?'Missing candle.':'Fresh candles unavailable.';
  return [`<b>⚠️ MARKET DATA GAP · ${esc(subscriberSymbol(p.sourceSymbol))}</b>`,
   `${esc(p.source.provider)} · ${esc(p.timeframe)} · ${subscriberDisplayTime(e.at,true)}`,
   `${cause} Last verified close ${subscriberDisplayTime(s.lastClosedAt,true)}.`,
   s.status==='ACTIVE'?'Tracking delayed. No exit confirmed.':'Entry check paused.',
   'Automatic recheck pending.'].join('\n');
 }
 if(['TP1','TP2','SL','BREAK_EVEN','TIMEOUT'].includes(e.type)&&(s.entryPrice===null||!Number.isFinite(aiTime(s.entryObservedAt))||aiTime(e.at)<aiTime(s.entryObservedAt)))throw Error('AI_OPPORTUNITY_PUBLICATION_INVALID');
 if(['SL','BREAK_EVEN'].includes(e.type)&&(s.status!=='CLOSED'||s.closeReason!==e.type||aiTime(s.closedAt)!==aiTime(e.at)
   ||e.price!==(e.type==='SL'?p.stop:s.entryPrice)||e.type==='SL'&&s.tp1Reached&&p.management.breakEvenAfterTp1
   ||e.type==='BREAK_EVEN'&&(!s.tp1Reached||!p.management.breakEvenAfterTp1)))throw Error('AI_OPPORTUNITY_PUBLICATION_INVALID');
 const holdMinutes=p.maxHoldBars*AI_FRAME_MS[p.timeframe]/60000;
 const holding=holdMinutes%60===0?`${holdMinutes/60}h`:`${holdMinutes}m`;
 const symbol=esc(subscriberSymbol(p.sourceSymbol))+(trial?' · 🧪 DEMO TEST':''),side=p.side==='buy'?'BUY':'SELL';
 const basis=subscriberSourceLabel(p.source.priceBasis),provider=subscriberSourceLabel(p.source.provider);
 const product={SPOT:'Spot',USDT_PERPETUAL:'USDT perpetual',FOREX_CFD:'Forex CFD'}[p.source.instrumentType];
 const productPattern={SPOT:/\bspot\b/i,USDT_PERPETUAL:/\bperpetual\b/i,FOREX_CFD:/\b(?:forex|CFD|bid|ask)\b/i}[p.source.instrumentType];
 const source=esc([basis.toLowerCase().includes(provider.toLowerCase())?'':provider,productPattern.test(basis)?'':product,basis].filter(Boolean).join(' · '));
 const stamp=`<i>${source} · ${subscriberDisplayTime(e.at)}</i>`;
 const levels=[s.entryPrice??p.confirmation.price,p.stop,p.tp1,p.tp2];
 const level=(v:number)=>`<b>${price(v,p.sourceSymbol,levels)}</b>`;
 const targets=[`🎯 ${p.management.kind==='FULL_TARGET'?'Target':'TP1'}: ${level(p.tp1)}${p.management.kind==='FULL_TARGET'?' · full target':''}`,
  ...(p.management.kind==='TP1_THEN_RUNNER'?[`🎯 TP2: ${level(p.tp2)}`]:[])];
 if(e.type==='WATCH')return [
  `<b>👀 ${symbol} — WATCH</b>`,'','⏳ WAIT · no entry',
  `Confirm: ${esc(p.timeframe)} close ${p.side==='buy'?'above':'below'} ${level(p.confirmation.price)}.`,
  `Cancel level: ${level(p.stop)}`,'',`Watch expires ${subscriberDisplayTime(p.expiresAt,true)}`,stamp,
 ].join('\n');
 if(e.type==='ACTIVE')return [
  `<b>${p.side==='buy'?'🟢':'🔴'} ${symbol} — ${side}</b>`,
  `✅ CONFIRMED · ${esc(p.track)} · ${esc(p.timeframe)}`,
  ...(trial&&ownerMethod(p.setupFamily)?['🧪 '+esc(methodLabel(p.setupFamily))+(p.collaboration?.schema==='owner-rule/v1'?' · rule demo':' · demo only')]:
   p.origin==='STRATEGY_GPT'?['🧠 Strategy + GPT']:[]),
  ...(audience==='free'?['Selected free signal']:[]),'',
  `📍 Entry reference: ${level(s.entryPrice!)}`,`🛑 SL: ${level(p.stop)}`,...targets,'',
  `⏳ Entry until ${subscriberDisplayTime(publicationEntryDeadline(p,s),true,true)}`,
  `⏱ Time exit ${subscriberDisplayTime(aiTime(s.confirmedAt)+holdMinutes*60000,true)} · max hold ${holding}`,
  ...(p.management.kind==='TP1_THEN_RUNNER'?[`Plan: ${Math.round(p.management.tp1Fraction*10000)/100}% at TP1; ${p.management.breakEvenAfterTp1?'runner stop to entry after TP1.':'original stop stays.'}`]:[]),
  'Skip a missed entry.',stamp,
  ...(!trial&&payload._signal_upgrade_allowed===true?[signalUpgradeFooter(audience)]:[]),
 ].join('\n');
 if(e.type==='TIMEOUT'){
  const entry=s.entryPrice!,exit=e.price,at=aiTime(e.at);
  if(s.status!=='CLOSED'||s.closeReason!=='TIMEOUT'||aiTime(s.closedAt)!==at||aiTime(s.lastClosedAt)!==at||
   at<aiTime(s.confirmedAt)+holdMinutes*60000||exit===null||!Number.isFinite(exit)||exit<=0||!(entry>0))
   throw Error('AI_OPPORTUNITY_PUBLICATION_INVALID');
  const partial=s.tp1Reached&&p.management.kind==='TP1_THEN_RUNNER';
  const fraction=partial?p.management.tp1Fraction:0;
  const move=(p.side==='buy'?1:-1)*100*((exit-entry)*(1-fraction)+(p.tp1-entry)*fraction)/entry;
  if(!Number.isFinite(move))throw Error('AI_OPPORTUNITY_PUBLICATION_INVALID');
  const amount=Math.abs(move),nearFlat=amount<0.01;
  const display=amount===0?'0%':nearFlat?(move>0?'up':'down')+' under 0.01%':(move>0?'+':'−')+amount.toFixed(2)+'%';
  return [`<b>⏱ TIME EXIT · ${symbol} · ${side}</b>`,
   `${holding} limit reached. Signal closed for all remaining size.`,'',
   `Entry ${level(entry)} → ${partial?'Runner exit':'Exit'} ${level(exit)}`,
   ...(partial?[`TP1 ${level(p.tp1)} · ${Math.round(fraction*10000)/100}% of size`]:[]),
   `${nearFlat?'⚪ Near flat':move>0?'🟢 Gain':'🔴 Loss'} <b>${display}</b> before costs`,
   'Signal prices only. Check your exchange for fills.',stamp].join('\n');
 }
 const heading:Record<string,string>={TP1:'🎯 TP1 REACHED',TP2:'🏁 TP2 REACHED',SL:'🛑 STOP REACHED',BREAK_EVEN:'🛡 RUNNER STOP REACHED',INVALIDATED:'🚫 WATCH CANCELLED',EXPIRED:'⌛ WATCH EXPIRED'};
 const label=e.type==='TP1'&&p.management.kind==='FULL_TARGET'?'🎯 FULL TARGET REACHED':heading[e.type];
 const rows=[`<b>${label} · ${symbol}</b>`,''];
 if(e.type==='INVALIDATED'||e.type==='EXPIRED')rows.push('No entry activated.');
 else {
  if(e.price!==null)rows.push(`Observed price: ${level(e.price)}`);
  if(e.type==='TP1'&&p.management.kind==='TP1_THEN_RUNNER')rows.push(`Next target: ${level(p.tp2)}`,`Stop ${p.management.breakEvenAfterTp1?'at entry':'remains'}: ${level(p.management.breakEvenAfterTp1?s.entryPrice!:p.stop)}`);
  if(s.status==='CLOSED')rows.push(e.type==='TP1'&&p.management.kind==='FULL_TARGET'?'Full target complete · signal closed.':e.type==='SL'&&s.tp1Reached?'Signal closed after TP1.':e.type==='BREAK_EVEN'?'Runner closed at entry after TP1.':'Signal closed.');
 }
 rows.push('',stamp);
 return rows.join('\n');
}
