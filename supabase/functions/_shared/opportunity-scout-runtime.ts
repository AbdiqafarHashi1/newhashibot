import {generateAi,type AiGenerationResult} from './ai-generation.ts';
import {checkTelegramContentPolicy,type TelegramPolicyAudience} from './telegram-content-policy.ts';
import {editorialDestinations,validateEditorialPublication} from './telegram-product.ts';
import type {ScannerObservation} from './scanner-observation.ts';
import type {VipCandidate} from './vip-engine/unified-arbitration.ts';
import {checkScoutPublicationWindow,type ScoutPublicationWindow} from './scout-publication-window.ts';
import {OPPORTUNITY_SCOUT_CONTRACT,OPPORTUNITY_SCOUT_INSTRUCTIONS,OPPORTUNITY_SCOUT_SCHEMA,scoutPolicyActive,buildScoutInput,scoutBatchKey,validateScoutOutput,scoutPublications,sameScoutPublicationValue,type ScoutInput,type ScoutPolicy} from './opportunity-scout.ts';

export interface OpportunityScoutOptions {scope:string;pipelineMode:string;scannerRunId:string;now?:()=>number;generate?:typeof generateAi;checkPolicy?:typeof checkTelegramContentPolicy}
const held=(reason:string,extra:Record<string,unknown>={})=>({status:reason==='OPPORTUNITY_SCOUT_OFF'?'OFF':'HELD',reason,createsSignals:false,executionAuthority:false,...extra});
const safeReason=(error:unknown)=>{const s=error&&typeof error==='object'&&'code'in error?String(error.code):error instanceof Error?error.message:'';return /^(?:OPPORTUNITY_SCOUT|AI|TELEGRAM)_[A-Z0-9_]+$/.test(s)?s:'OPPORTUNITY_SCOUT_UNAVAILABLE';};
const audienceFor=(channel:string):TelegramPolicyAudience=>channel==='vip_crypto'?'VIP_CRYPTO':'VIP_FOREX_GOLD';
const bytes=(x:unknown)=>new TextEncoder().encode(JSON.stringify(x)).byteLength;
/** Reserve a conservative byte envelope before calling the shared adapter. Missing capacity
 * reduces actual coverage deterministically; it never manufactures or shortens candle history. */
export function boundedScoutInput(observations:readonly ScannerObservation[],policy:ScoutPolicy,options:Parameters<typeof buildScoutInput>[2]):ScoutInput{
 let count=policy.max_snapshots;
 while(count>=1){
  const input=buildScoutInput(observations,{...policy,max_snapshots:count},options);
  const envelope={instructions:OPPORTUNITY_SCOUT_INSTRUCTIONS,input:JSON.stringify({...input,maxHypotheses:policy.max_hypotheses}),schema:OPPORTUNITY_SCOUT_SCHEMA};
  if(bytes(envelope)+8192<=131072)return input;
  if(input.snapshots.length===1)break;count=input.snapshots.length-1;
 }
 throw Error('OPPORTUNITY_SCOUT_INPUT_TOO_LARGE');
}
/** Test each market against its own actual evidence deadline, then recheck the
 * combined bounded input. Removing a blocked market must not stretch any source
 * clock or let its shorter evidence deadline suppress an otherwise viable room. */
async function publishableScoutInput(db:any,observations:readonly ScannerObservation[],policy:ScoutPolicy,options:Parameters<typeof buildScoutInput>[2]){
 const windows=new Map<string,ScoutPublicationWindow>(),eligible=new Set<string>();
 const build=(selected:readonly ScannerObservation[])=>{
  const markets=new Set(selected.map(s=>s.channel==='vip_crypto'?'crypto':'forex'));
  return boundedScoutInput(selected,policy,{...options,newsRows:Array.isArray(options.newsRows)?options.newsRows.filter(r=>markets.has(r?.market)):[]});
 };
 for(const channel of new Set(observations.map(s=>s.channel))){
  let input:ScoutInput;
  try{input=build(observations.filter(s=>s.channel===channel));}catch(error){
   if(error instanceof Error&&['OPPORTUNITY_SCOUT_NO_CURRENT_OBSERVATIONS','OPPORTUNITY_SCOUT_EVIDENCE_EXPIRING'].includes(error.message))continue;
   throw error;
  }
  for(const w of await checkScoutPublicationWindow(db,input,policy)){windows.set(w.destination,w);if(w.allowed)eligible.add(w.destination);}
 }
 // At most two markets exist; each failed recheck removes at least one market.
 while(eligible.size){
  const input=build(observations.filter(s=>eligible.has(s.channel)));
  const decisions=await checkScoutPublicationWindow(db,input,policy);
  for(const w of decisions){windows.set(w.destination,w);if(!w.allowed)eligible.delete(w.destination);}
  if(decisions.every(w=>w.allowed))return {input,windows:[...windows.values()]};
 }
 return {input:null,windows:[...windows.values()]};
}
async function queuePublications(db:any,row:any,policy:ScoutPolicy,input:ScoutInput,now:number,check:typeof checkTelegramContentPolicy){
 if(row.status!=='WATCHLIST')return [];
 const expected=scoutPublications(row.id,row.batch_key,input,validateScoutOutput(row.output,input,policy.max_hypotheses),now);
 if(!sameScoutPublicationValue(row.publications,expected))throw Error('OPPORTUNITY_SCOUT_PUBLICATION_BINDING_INVALID');
 const deliveries=[];
 for(const publication of expected){
  const destination=editorialDestinations(publication)[0],permission=await check(db,{audience:audienceFor(destination),category:'opportunity_watchlist'});
  if(!permission.allowed){deliveries.push({destination,state:'HELD',reason:permission.reason??'TELEGRAM_CONTENT_PAUSED'});continue;}
  const proof=await db.rpc('opportunity_scout_publication_allowed',{p_editorial:publication,p_destination:destination});
  if(proof.error||proof.data?.allowed!==true){deliveries.push({destination,state:'HELD',reason:proof.data?.reason??'OPPORTUNITY_SCOUT_SOURCE_UNAVAILABLE'});continue;}
  const validation=validateEditorialPublication(publication,new Date(now));if(!validation.valid)throw Error('OPPORTUNITY_SCOUT_PUBLICATION_INVALID');
  const r=await db.rpc('enqueue_canonical_lifecycle_event',{p_event_key:publication.content_id,p_event_type:'EDITORIAL',p_event_version:1,
   p_signal_id:null,p_execution_id:null,p_customer_id:null,p_account_id:null,p_occurred_at:publication.generated_at,p_payload:{editorial:publication},p_destinations:[destination]});
  deliveries.push({destination,state:r.error||typeof r.data!=='string'?'HELD':'QUEUED',...(r.error?{reason:'OPPORTUNITY_SCOUT_QUEUE_UNAVAILABLE'}:{eventId:r.data})});
 }
 return deliveries;
}
async function completed(db:any,row:any,input:ScoutInput,policy:ScoutPolicy,now:number,cacheHit:boolean,check:typeof checkTelegramContentPolicy){
 if(!row||row.scope!=='VIP_OPPORTUNITY_DISCOVERY'||row.pipeline_mode!==input.pipelineMode||row.policy_version!==policy.version||Date.parse(row.expires_at??'')<=now||!['SHADOW','WATCHLIST','NO_OPPORTUNITY'].includes(row.status))return held(row?.safe_reason??'OPPORTUNITY_SCOUT_CACHED_REVIEW_UNAVAILABLE',{reviewId:row?.id,cacheHit});
 if(row.provenance?.provider!=='openai'||!row.provenance?.responseId||row.provenance?.requestKey!=='opportunity-scout:'+row.batch_key||row.provenance?.generationId!==row.generation_id)throw Error('OPPORTUNITY_SCOUT_RECEIPT_MISMATCH');
 const original:ScoutInput=row.input_snapshot??input;
 validateScoutOutput(row.output,original,policy.max_hypotheses);
 const deliveries=await queuePublications(db,row,policy,original,now,check);
 return {status:row.status,reviewId:row.id,batchKey:row.batch_key,cacheHit,qualifiedCandidates:row.qualified_candidate_count,
  observations:row.snapshot_count,sourceSymbols:row.source_symbols,deliveries,createsSignals:false,executionAuthority:false,performanceImprovementEstablished:false};
}

/** Executes only after the ordinary signal commits. No market API, web-search tool,
 * signal mutation or trading path is available to this discovery worker. */
export async function scoutScannerOpportunities(db:any,observations:readonly ScannerObservation[],qualifiedCandidates:readonly VipCandidate[],options:OpportunityScoutOptions):Promise<Record<string,unknown>>{
 if(options.scope!=='VIP_OPPORTUNITY_DISCOVERY'||!['PUBLISH','SHADOW'].includes(options.pipelineMode))return held('OPPORTUNITY_SCOUT_SCOPE_DENIED');
 if(!observations.length)return held('OPPORTUNITY_SCOUT_NO_CURRENT_OBSERVATIONS');
 const now=options.now??Date.now,check=options.checkPolicy??checkTelegramContentPolicy;
 let claim:any,response:AiGenerationResult|undefined;
 try{
  const p=await db.from('opportunity_scout_policy').select('*').eq('id',1).maybeSingle();
  if(p.error||!p.data)return held('OPPORTUNITY_SCOUT_POLICY_UNAVAILABLE');const policy=p.data as ScoutPolicy;
  if(policy.mode==='OFF')return held('OPPORTUNITY_SCOUT_OFF');if(!scoutPolicyActive(policy,now()))return held('OPPORTUNITY_SCOUT_POLICY_INACTIVE');
  const publicMode=policy.mode==='WATCHLIST'&&options.pipelineMode==='PUBLISH';
  const audiences:TelegramPolicyAudience[]=publicMode?[...new Set(observations.map(s=>audienceFor(s.channel)))]:['ADMIN'];
  const allowed=new Set<string>(),versions:Record<string,number>={};
  for(const audience of audiences){const permission=await check(db,{audience,category:'opportunity_watchlist'});if(permission.allowed){if(!Number.isSafeInteger(permission.version)||permission.version!<1)throw Error('TELEGRAM_CONTENT_POLICY_UNAVAILABLE');allowed.add(audience);versions[audience]=permission.version!;}}
  if(!allowed.size)return held('TELEGRAM_OPPORTUNITY_WATCHLIST_PAUSED');
  const scoped=publicMode?observations.filter(s=>allowed.has(audienceFor(s.channel))):observations;
  const markets=[...new Set(scoped.map(s=>s.channel==='vip_crypto'?'crypto':'forex'))];let newsRows:unknown=[];
  try{const n=await db.from('intelligence_events').select('market,metadata').in('market',markets).gte('created_at',new Date(now()-1800000).toISOString()).order('created_at',{ascending:false}).limit(4);if(!n.error)newsRows=n.data;}catch{/* Source coverage explicitly records missing news. */}
  const inputOptions={now:now(),pipelineMode:options.pipelineMode as 'PUBLISH'|'SHADOW',qualifiedCandidateCount:qualifiedCandidates.length,newsRows};
  const admission=publicMode?await publishableScoutInput(db,scoped,policy,inputOptions):null;
  if(publicMode&&!admission?.input)return held('OPPORTUNITY_SCOUT_PUBLICATION_UNAVAILABLE',{publicationWindows:admission?.windows??[]});
  const input=admission?.input??boundedScoutInput(scoped,policy,inputOptions);
  const batchKey=await scoutBatchKey(input,policy.version,versions);
  const start=await db.rpc('begin_opportunity_scout',{p_batch_key:batchKey,p_scanner_run_id:options.scannerRunId,p_pipeline_mode:options.pipelineMode,p_policy_version:policy.version,p_input:input});
  if(start.error||!start.data)throw Error('OPPORTUNITY_SCOUT_CLAIM_UNAVAILABLE');
  if(start.data.state==='CACHED')return await completed(db,start.data.review,input,policy,now(),true,check);
  if(start.data.state!=='CLAIMED')return held(start.data.reason??'OPPORTUNITY_SCOUT_CLAIM_BLOCKED',{batchKey});
  claim=start.data.review;if(!claim?.id||!claim?.claim_token||claim.batch_key!==batchKey)throw Error('OPPORTUNITY_SCOUT_CLAIM_INVALID');
  response=await (options.generate??generateAi)(db,{operation:'opportunity_scout',requestKey:'opportunity-scout:'+batchKey,modelTier:'deep',role:'CONTENT_PROOF',task:'MARKET_CONTEXT',
   instructions:OPPORTUNITY_SCOUT_INSTRUCTIONS,input:{...input,maxHypotheses:policy.max_hypotheses},schema:OPPORTUNITY_SCOUT_SCHEMA,maxOutputTokens:policy.max_output_tokens,timeoutMs:policy.timeout_ms});
  if(response.provider!=='openai'||response.requestKey!=='opportunity-scout:'+batchKey||!response.generationId||!response.responseId)throw Error('OPPORTUNITY_SCOUT_RECEIPT_MISMATCH');
  const output=validateScoutOutput(response.structured??JSON.parse(response.text),input,policy.max_hypotheses);
  if(Date.parse(input.expiresAt)<=now())throw Error('OPPORTUNITY_SCOUT_EXPIRED');
  const publications=publicMode&&output.classification==='WATCHLIST'?scoutPublications(claim.id,batchKey,input,output,now()):[];
  const finish=await db.rpc('finish_opportunity_scout',{p_review_id:claim.id,p_claim_token:claim.claim_token,p_generation_id:response.generationId,p_output:output,p_publications:publications,
   p_provenance:{contract:OPPORTUNITY_SCOUT_CONTRACT,sourceEvidence:input.evidence,contentVersions:versions,promptBytes:bytes(input),asOf:input.asOf,expiresAt:input.expiresAt,
    provider:response.provider,model:response.model,responseId:response.responseId,requestId:response.requestId,requestKey:response.requestKey,generationId:response.generationId,
    inputTokens:response.inputTokens,outputTokens:response.outputTokens,totalTokens:response.totalTokens,reasoningTokens:response.reasoningTokens,cachedInputTokens:response.cachedInputTokens,
    cacheWriteTokens:response.cacheWriteTokens,estimatedCostUsd:response.estimatedCostUsd,latencyMs:response.latencyMs,validation:'PASSED'},p_safe_reason:null});
  if(finish.error||!finish.data)throw Error('OPPORTUNITY_SCOUT_RECEIPT_NOT_PERSISTED');
  return await completed(db,finish.data,input,policy,now(),false,check);
 }catch(error){
  const reason=safeReason(error);
  if(claim?.id&&claim?.claim_token){
   const generationId=response?.generationId??(error&&typeof error==='object'&&'generationId'in error?error.generationId:null)??null;
   try{await db.rpc('finish_opportunity_scout',{p_review_id:claim.id,p_claim_token:claim.claim_token,p_generation_id:generationId,p_output:null,p_publications:[],p_provenance:null,p_safe_reason:reason});}catch{/* Durable claim and allowance retain ambiguity; never dispatch again. */}
  }
  return held(reason,{...(claim?.id?{reviewId:claim.id,batchKey:claim.batch_key}:{}),...(response?{generationId:response.generationId}:{})});
 }
}
