import {generateAi,type AiGenerationResult} from './ai-generation.ts';
import {WEB_NEWS_INSTRUCTIONS,webNewsRequestKey,webNewsSourceUrl,type WebNewsSource} from './web-news-contract.ts';
import type {GroundedEvidence,IntelligenceMarket} from './grounded-intelligence.ts';

export interface WebNewsPolicy {version:number;enabled:boolean;daily_request_limit:number;min_interval_seconds:number;max_output_tokens:number;timeout_ms:number;valid_until:string|null;approved_by:string|null;approved_at:string|null;price_valid_until:string}
export interface WebNewsResult {evidence:GroundedEvidence[];state:'OFF'|'GENERATED'|'CACHED'|'HELD';reason?:string;generationId?:string}
type Options={now?:number;generate?:typeof generateAi};
function evidenceFrom(row:any,market:IntelligenceMarket,now:number):GroundedEvidence[] {
 if(row.market!==market||!row.generation_id||typeof row.report!=='string'||row.report.length<20||!Array.isArray(row.sources)||!row.sources.length||row.sources.length>8||!Number.isFinite(Date.parse(row.as_of))||Date.parse(row.as_of)>now+5000||Date.parse(row.expires_at)<=now||Date.parse(row.expires_at)>Date.parse(row.as_of)+1800000)throw Error('WEB_NEWS_CACHE_INVALID');
 const sources:WebNewsSource[]=row.sources.map((s:any)=>{const url=webNewsSourceUrl(s.url);if(!url)throw Error('WEB_NEWS_SOURCE_INVALID');return{url,title:String(s.title??'Primary source').slice(0,180)};});
 return [{id:`web-research:${row.generation_id}`,kind:'WEB_RESEARCH',source:'OpenAI hosted web research · cited primary sources',url:null,symbol:null,observedAt:row.as_of,retrievedAt:row.as_of,expiresAt:row.expires_at,
  facts:{researchMemo:row.report.slice(0,4000),sourceUrls:sources.map(s=>s.url).join('\n'),contentScope:'SEARCH_ASSISTED_SUMMARY',
   retrievalNote:'As-of is retrieval time, not publisher time. This is a model research summary with tool-returned citations, not raw full articles or independent verification. No social-sentiment score or real-time price authority.'}}];
}

/** Called only for an eligible news digest with fresh market evidence. No search during every scanner poll. */
export async function researchWebNews(db:any,market:IntelligenceMarket,options:Options={}):Promise<WebNewsResult>{
 const now=options.now??Date.now(),started=Date.now();let generation:AiGenerationResult|undefined;
 try{
  const r=await db.from('web_news_research_policy').select('*').eq('id',1).maybeSingle();
  if(r.error||!r.data)throw Error('WEB_NEWS_POLICY_UNAVAILABLE');const p=r.data as WebNewsPolicy;
  if(!p.enabled)return{state:'OFF',evidence:[]};
  if(!p.approved_by||!p.approved_at||!p.valid_until||Date.parse(p.valid_until)<=now||Date.parse(p.price_valid_until)<=now)throw Error('WEB_NEWS_POLICY_INACTIVE');
  const requestKey=webNewsRequestKey(market,now,p.version);
  const cache=await db.from('web_news_research_results').select('*').eq('request_key',requestKey).maybeSingle();
  if(cache.error)throw Error('WEB_NEWS_CACHE_UNAVAILABLE');
  if(cache.data){return{state:'CACHED',evidence:evidenceFrom(cache.data,market,now),generationId:cache.data.generation_id};}
  generation=await(options.generate??generateAi)(db,{operation:'web_news_research',requestKey,modelTier:'deep',webNews:{market,policyVersion:p.version},instructions:WEB_NEWS_INSTRUCTIONS,
   input:{market:market==='crypto'?'Cryptocurrency markets':'Major foreign-exchange pairs and gold',asOf:new Date(now).toISOString(),lookbackHours:24,
    topics:market==='crypto'?['material regulatory announcements','exchange and listed-asset announcements','central-bank or economic releases relevant to risk assets']:['major central-bank announcements','official inflation and labour releases','material monetary-policy context for gold']},
   maxOutputTokens:p.max_output_tokens,timeoutMs:p.timeout_ms});
  if(generation.provider!=='openai'||generation.requestKey!==requestKey||!generation.webResearch?.sources.length)throw Error('WEB_NEWS_GENERATION_REQUIRED');
  const saved=await db.rpc('persist_web_news_research',{p_generation_id:generation.generationId,p_policy_version:p.version,p_report:generation.text,p_sources:generation.webResearch.sources});
  if(saved.error)throw Error('WEB_NEWS_PERSISTENCE_UNCONFIRMED');const row=Array.isArray(saved.data)?saved.data[0]:saved.data;
  if(row?.request_key!==requestKey||row?.generation_id!==generation.generationId)throw Error('WEB_NEWS_RECEIPT_MISMATCH');
  return{state:'GENERATED',evidence:evidenceFrom(row,market,now+Math.max(0,Date.now()-started)),generationId:generation.generationId};
 }catch(e){const code=e instanceof Error?e.message:'';return{state:'HELD',evidence:[],reason:/^(?:AI|WEB_NEWS)_[A-Z0-9_]+$/.test(code)?code:'WEB_NEWS_RESEARCH_UNAVAILABLE',...(generation?{generationId:generation.generationId}:{})};}
}

export async function handleWebNewsAdminAction(db:any,actor:string,body:Record<string,unknown>){
 if(body.action==='WEB_NEWS_OVERVIEW'){const r=await db.rpc('web_news_research_overview');if(r.error)throw Error('WEB_NEWS_OVERVIEW_UNAVAILABLE');return r.data;}
 if(body.action!=='SAVE_WEB_NEWS_POLICY')throw Error('WEB_NEWS_ACTION_INVALID');
 if(typeof body.enabled!=='boolean')throw Error('WEB_NEWS_POLICY_INVALID');
 for(const[key,min,max]of[['expected_version',1,2147483647],['daily_request_limit',1,12],['min_interval_seconds',900,86400],['max_output_tokens',512,4096],['timeout_ms',5000,30000]]as const){if(!Number.isInteger(body[key])||Number(body[key])<min||Number(body[key])>max)throw Error('WEB_NEWS_POLICY_INVALID');}
 const r=await db.rpc('save_web_news_research_policy',{p_actor:actor,p_expected_version:body.expected_version,p_enabled:body.enabled,p_daily_request_limit:body.daily_request_limit,p_min_interval_seconds:body.min_interval_seconds,p_max_output_tokens:body.max_output_tokens,p_timeout_ms:body.timeout_ms,p_valid_until:body.enabled?body.valid_until:null});
 if(r.error)throw Error(/^[A-Z0-9_]+$/.test(r.error.message)?r.error.message:'WEB_NEWS_SAVE_FAILED');
 const policy=Array.isArray(r.data)?r.data[0]:r.data;if(!policy||policy.enabled!==body.enabled||policy.version!==Number(body.expected_version)+1)throw Error('WEB_NEWS_SAVE_UNCONFIRMED');return{state:'SAVED',policy};
}
