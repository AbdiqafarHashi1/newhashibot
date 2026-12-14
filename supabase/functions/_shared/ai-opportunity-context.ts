import {aiTime,aiObject} from './ai-opportunity-contract.ts';
import {webNewsSourceUrl} from './web-news-contract.ts';
import {readForexCalendar} from './vip-engine/forex-calendar.ts';
import type {ReviewEvidence} from './scanner-ai-review.ts';
/** Reuses already-paid search receipts. This scanner helper cannot issue a search or model request. */
export function admitAiCachedWebContext(rows:unknown,receipts:unknown,now:number,markets:readonly string[]):ReviewEvidence[]{
 if(!Array.isArray(rows)||!Array.isArray(receipts))return [];
 const result:ReviewEvidence[]=[];
 for(const row of rows.slice(0,4)){
  const g=receipts.find(g=>g?.id===row?.generation_id),asOf=aiTime(row?.as_of),expiry=aiTime(row?.expires_at);
  if(!aiObject(row)||!markets.includes(row.market)||!g||g.operation!=='web_news_research'||g.status!=='SUCCEEDED'||g.provider!=='openai'||g.request_key!==row.request_key||!g.response_id||typeof row.report!=='string'||row.report.length<20||row.report.length>16000||!Number.isFinite(asOf)||asOf>now||now-asOf>1800000||!Number.isFinite(expiry)||expiry<=now||expiry>asOf+1800000||!Array.isArray(row.sources)||row.sources.length<1||row.sources.length>8||row.sources.some((s:any)=>webNewsSourceUrl(s?.url)!==s?.url))continue;
  result.push({id:'web-research:'+g.id,kind:'WEB_RESEARCH',source:'Previously paid OpenAI search-assisted research with primary-source citations',url:null,symbol:null,observedAt:row.as_of,expiresAt:row.expires_at,
   facts:{market:row.market,researchMemo:row.report.slice(0,2400),sourceUrls:row.sources.slice(0,4).map((s:any)=>s.url).join('\n').slice(0,2400),contentScope:'SEARCH_ASSISTED_SUMMARY',retrievalNote:'Retrieval time is not publisher time. A cited model summary is not a retrieved full article, verified causation, social sentiment, or live price evidence.'}});
 }return result;
}
export async function loadAiOpportunityContext(db:any,markets:readonly string[],now:number):Promise<ReviewEvidence[]>{
 const context:ReviewEvidence[]=[];
 try{
  const rows=await db.from('web_news_research_results').select('generation_id,market,request_key,report,sources,as_of,expires_at').in('market',markets).gt('expires_at',new Date(now).toISOString()).order('as_of',{ascending:false}).limit(4);
  if(!rows.error&&rows.data?.length){const receipts=await db.from('ai_generation_requests').select('id,operation,status,provider,request_key,response_id').in('id',rows.data.map((r:any)=>r.generation_id));if(!receipts.error)context.push(...admitAiCachedWebContext(rows.data,receipts.data,now,markets));}
 }catch{/* Missing context remains explicit; it never becomes a fabricated headline. */}
 if(markets.includes('forex'))try{
  const dedicated=!!(globalThis as any).Deno?.env?.get('VIP_FX_CALENDAR_URL');
  const calendar=await readForexCalendar(db,now,dedicated);
  if(calendar){for(const [i,event]of calendar.events.filter(e=>e.at>=now-3600000&&e.at<=now+8*3600000).slice(0,8).entries())context.push({id:`calendar:${calendar.observedAt}:${i}`,kind:'CALENDAR',source:'Verified configured high-impact calendar snapshot',url:null,symbol:null,observedAt:new Date(calendar.observedAt).toISOString(),expiresAt:new Date(calendar.observedAt+1800000).toISOString(),facts:{currency:event.currency,eventAt:new Date(event.at).toISOString(),scope:'Scheduled event from supplied calendar; no invented consensus or surprise'}});
   context.push({id:'calendar:coverage:'+calendar.observedAt,kind:'CALENDAR_COVERAGE',source:'Verified configured calendar snapshot',url:null,symbol:null,observedAt:new Date(calendar.observedAt).toISOString(),expiresAt:new Date(calendar.observedAt+1800000).toISOString(),facts:{scheduledEvents:calendar.events.length,scope:'Only supplied scheduled high-impact events are known; unscheduled news remains unknown'}});}
 }catch{/* A calendar outage is not reported as a clear schedule. */}
 return context;
}
