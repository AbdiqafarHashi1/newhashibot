import {validateAiOpportunityPlan,verifyAiOpportunityPlanHash,type AiOpportunityPlan} from './ai-opportunity-contract.ts';
import {escapeSubscriberHtml,subscriberDisplayTime,subscriberPrice,subscriberSymbol} from './subscriber-copy.ts';
import {signalBotToken} from './signal-service-settings.ts';

type WatchStatus='CONFIRMED'|'CANCELLED'|'EXPIRED';
export interface PublishedWatchStatus {destination:string;chat_id:string;message_id:string;child_message_id:string;status:WatchStatus;changed_at:string;plan:AiOpportunityPlan;event:Record<string,unknown>;watch_event:Record<string,unknown>;watch_state:Record<string,unknown>}

/** Preserve original watch terms, with an unmistakable current publishing status. */
export function renderPublishedWatchStatus(proof:PublishedWatchStatus,now=Date.now()):string{
 validateAiOpportunityPlan(proof.plan);
 if(!['CONFIRMED','CANCELLED','EXPIRED'].includes(proof.status)||!Number.isFinite(Date.parse(proof.changed_at)))throw Error('WATCH_STATUS_PROOF_INVALID');
 const p=proof.plan,symbol=subscriberSymbol(p.sourceSymbol),label={CONFIRMED:'✅ CONFIRMED',CANCELLED:'🚫 CANCELLED',EXPIRED:'⌛ EXPIRED'}[proof.status];
 const entryClosed=now>=Math.min(Date.parse(p.expiresAt),Date.parse(proof.changed_at)+90000);
 const meaning=proof.status==='CONFIRMED'?(entryClosed?'Entry window closed. See the confirmation reply for the signal history.':'See the confirmation reply for entry details.'):'No trade activated.';
 return [`🟡 <b>${escapeSubscriberHtml(symbol)} — WATCH</b>`,`<b>${label}</b>`,'',
  `Original trigger: ${escapeSubscriberHtml(p.timeframe)} close ${p.side==='buy'?'above':'below'} <b>${subscriberPrice(p.confirmation.price)}</b>`,
  `Original invalidation: <b>${subscriberPrice(p.stop)}</b>`,
  `Watch expiry: ${escapeSubscriberHtml(subscriberDisplayTime(p.expiresAt,true))}`,'',meaning,
  `<i>Updated ${escapeSubscriberHtml(subscriberDisplayTime(proof.changed_at,true))}</i>`].join('\n');
}

/** Cosmetic edit runs only after the meaningful reply is durably delivered. Failure cannot resend it. */
export async function updatePublishedWatchStatus(db:any,workId:string,fetcher:typeof fetch=fetch){
 const {data,error}=await db.rpc('canonical_telegram_watch_status',{p_work_id:workId});
 if(error)throw Error('WATCH_STATUS_SOURCE_UNAVAILABLE');if(!data)return{status:'NOT_APPLICABLE' as const};
 const proof=data as PublishedWatchStatus;
 if(!['free','vip_crypto','vip_forex_gold'].includes(proof.destination)||!/^-[0-9]{5,20}$/.test(proof.chat_id)||!/^[1-9][0-9]{0,15}$/.test(proof.message_id)
  ||!Number.isSafeInteger(Number(proof.message_id))||!/^[1-9][0-9]{0,15}$/.test(proof.child_message_id)||proof.message_id===proof.child_message_id
  ||!await verifyAiOpportunityPlanHash(proof.plan))throw Error('WATCH_STATUS_PROOF_INVALID');
 const token=await signalBotToken(db,true);if(!token)throw Error('TELEGRAM_BOT_TOKEN_MISSING');
 let response:Response;try{response=await fetcher(`https://api.telegram.org/bot${token}/editMessageText`,{method:'POST',headers:{'content-type':'application/json'},
  body:JSON.stringify({chat_id:proof.chat_id,message_id:Number(proof.message_id),text:renderPublishedWatchStatus(proof),parse_mode:'HTML',disable_web_page_preview:true}),signal:AbortSignal.timeout(4000)});}catch{throw Error('WATCH_STATUS_EDIT_UNCONFIRMED');}
 const result=await response.json().catch(()=>null) as any;
 const unchanged=response.status===400&&result?.ok===false&&/message is not modified/i.test(String(result.description));
 if(!unchanged&&(!response.ok||result?.ok!==true||String(result.result?.chat?.id)!==proof.chat_id||String(result.result?.message_id)!==proof.message_id))throw Error('WATCH_STATUS_EDIT_UNCONFIRMED');
 return{status:unchanged?'UNCHANGED' as const:'UPDATED' as const,message_id:proof.message_id,chat_id:proof.chat_id};
}
