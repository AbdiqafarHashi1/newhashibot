import { generateAi, type AiGenerationResult } from './ai-generation.ts';
import { selectVipCandidates, type VipCandidate } from './vip-engine/unified-arbitration.ts';
import { SCANNER_AI_CONTRACT,SCANNER_AI_SCOPE,SCANNER_AI_INSTRUCTIONS,SCANNER_AI_SCHEMA,
  activeScannerAiPolicy,admittedScannerNews,scannerReviewInput,scannerReviewBatchKey,validateScannerAiOutput,
  type ScannerAiPolicy,type ScannerReviewInput } from './scanner-ai-review.ts';

export interface ScannerAiReviewOptions {
  scope: string; pipelineMode: string; scannerRunId: string;
  forexSource?:{identity:string;provider:string;priceBasis:string};
  now?:()=>number; generate?:typeof generateAi;
}
const safeCode=(error:unknown)=>{
  const code=error&&typeof error==='object'&&'code'in error?String(error.code):error instanceof Error?error.message:'';
  return /^(?:SCANNER_AI|AI)_[A-Z0-9_]+$/.test(code)?code:'SCANNER_AI_REVIEW_UNAVAILABLE';
};
const fallback=(reason:string,extra:Record<string,unknown>={})=>({receipt:{status:reason==='SCANNER_AI_OFF'?'OFF':'FALLBACK',reason,applied:false,...extra}});
function receipt(row:any,cacheHit:boolean){
  return {status:row.status,reviewId:row.id,batchKey:row.batch_key,mode:row.mode,reason:row.safe_reason??null,
    applied:row.status==='RERANK_SELECTED',cacheHit,scope:SCANNER_AI_SCOPE,
    selectionOnly:true,executionAuthority:false,performanceImprovementEstablished:false};
}
function completed(row:any,input:ScannerReviewInput,policy:ScannerAiPolicy,now:number,cacheHit:boolean){
  if(!row||row.policy_version!==policy.version||row.pipeline_mode!==input.pipelineMode||row.scope!==SCANNER_AI_SCOPE||
    Date.parse(row.expires_at??'')<=now||!['SHADOW','RERANK_SELECTED'].includes(row.status))
    return fallback(row?.status==='PENDING'?'SCANNER_AI_ALREADY_CLAIMED':row?.safe_reason??'SCANNER_AI_CACHED_REVIEW_UNUSABLE',
      {reviewId:row?.id,batchKey:row?.batch_key,cacheHit});
  if(!row.generation_id||row.provenance?.provider!=='openai'||row.provenance?.generationId!==row.generation_id||
    row.provenance?.requestKey!=='scanner-review:'+row.batch_key||!row.provenance?.responseId)throw Error('SCANNER_AI_RECEIPT_MISMATCH');
  const output=validateScannerAiOutput(row.output,input,policy.max_rank_shift);
  const order=output.ranking.map(r=>r.candidateId),winners=[...selectVipCandidates(input.candidates,order)];
  if(JSON.stringify(row.proposed_order)!==JSON.stringify(order)||JSON.stringify(row.proposed_winners)!==JSON.stringify(winners)||
    JSON.stringify(row.baseline_order)!==JSON.stringify(input.baselineOrder)||JSON.stringify(row.baseline_winners)!==JSON.stringify(input.baselineWinners))throw Error('SCANNER_AI_RECEIPT_MISMATCH');
  const applied=policy.mode==='RERANK'&&row.mode==='RERANK'&&row.status==='RERANK_SELECTED';
  if(JSON.stringify(row.selected_order)!==JSON.stringify(applied?order:input.baselineOrder)||
    JSON.stringify(row.selected_winners)!==JSON.stringify(applied?winners:input.baselineWinners))throw Error('SCANNER_AI_RECEIPT_MISMATCH');
  return {...(applied?{order}:{}),receipt:receipt(row,cacheHit)};
}

/** One bounded request after actual qualification; any unavailable component preserves baseline.
 * No execution-account identifiers, customer data, signals.reason writes or Telegram sends occur here. */
export async function reviewScannerCandidates(db:any,candidates:readonly VipCandidate[],options:ScannerAiReviewOptions):Promise<{order?:readonly string[];receipt:Record<string,unknown>}>{
  if(options.scope!==SCANNER_AI_SCOPE||!['PUBLISH','SHADOW'].includes(options.pipelineMode))return fallback('SCANNER_AI_SCOPE_DENIED');
  if(!candidates.length)return {receipt:{status:'NO_CANDIDATES',applied:false,scope:SCANNER_AI_SCOPE}};
  const now=options.now??Date.now;
  let claim:any,input:ScannerReviewInput|undefined,policy:ScannerAiPolicy|undefined,response:AiGenerationResult|undefined;
  try{
    const p=await db.from('scanner_ai_review_policy').select('*').eq('id',1).maybeSingle();
    if(p.error||!p.data)return fallback('SCANNER_AI_POLICY_UNAVAILABLE');
    policy=p.data;
    if(policy!.mode==='OFF')return fallback('SCANNER_AI_OFF');
    if(!activeScannerAiPolicy(policy,now()))return fallback('SCANNER_AI_POLICY_INACTIVE');
    if(candidates.length>policy!.max_candidates)return fallback('SCANNER_AI_BATCH_TOO_LARGE');
    const markets=[...new Set(candidates.map(c=>c.channel==='vip_crypto'?'crypto':'forex'))];
    // This query reads admitted source records only, not model summaries. Missing news is explicit.
    let news:any[]=[];
    try{
      const r=await db.from('intelligence_events').select('market,metadata').in('market',markets)
        .gte('created_at',new Date(now()-1800000).toISOString()).order('created_at',{ascending:false}).limit(4);
      if(!r.error)news=admittedScannerNews(r.data,now());
    }catch{ /* A source outage does not masquerade as current news. */ }
    input=scannerReviewInput(candidates,{pipelineMode:options.pipelineMode as 'SHADOW'|'PUBLISH',now:now(),policy:policy!,news,forexSource:options.forexSource});
    const batchKey=await scannerReviewBatchKey(input,policy!.version);
    const begin=await db.rpc('begin_scanner_ai_review',{p_batch_key:batchKey,p_scanner_run_id:options.scannerRunId,
      p_pipeline_mode:options.pipelineMode,p_policy_version:policy!.version,p_input:input});
    if(begin.error||!begin.data)throw Error('SCANNER_AI_CLAIM_UNAVAILABLE');
    if(begin.data.state==='CACHED')return completed(begin.data.review,input,policy!,now(),true);
    if(begin.data.state!=='CLAIMED')return fallback(begin.data.reason??'SCANNER_AI_CLAIM_BLOCKED',{batchKey});
    claim=begin.data.review;
    if(!claim?.id||!claim?.claim_token||claim.batch_key!==batchKey)throw Error('SCANNER_AI_CLAIM_INVALID');
    response=await (options.generate??generateAi)(db,{operation:'scanner_candidate_review',requestKey:'scanner-review:'+batchKey,
      role:'CONTENT_PROOF',task:'MARKET_CONTEXT',modelTier:'deep',instructions:SCANNER_AI_INSTRUCTIONS,
      input:{...input,maxRankShift:policy!.max_rank_shift,reviewMode:policy!.mode,
        context:'Signal selection only. Candidate prices and expiry are immutable reference observations, not executable fills.'},
      schema:SCANNER_AI_SCHEMA,maxOutputTokens:policy!.max_output_tokens,timeoutMs:policy!.timeout_ms});
    if(response.provider!=='openai'||response.requestKey!=='scanner-review:'+batchKey||!response.generationId||!response.responseId)throw Error('SCANNER_AI_RECEIPT_MISMATCH');
    const output=validateScannerAiOutput(response.structured??JSON.parse(response.text),input,policy!.max_rank_shift);
    if(Date.parse(input.expiresAt)<=now())throw Error('SCANNER_AI_EVIDENCE_EXPIRED');
    const proposedOrder=output.ranking.map(r=>r.candidateId),proposedWinners=[...selectVipCandidates(candidates,proposedOrder)];
    const done=await db.rpc('finish_scanner_ai_review',{p_review_id:claim.id,p_claim_token:claim.claim_token,p_generation_id:response.generationId,
      p_output:output,p_proposed_order:proposedOrder,p_proposed_winners:proposedWinners,
      p_provenance:{contract:SCANNER_AI_CONTRACT,sourceIds:input.evidence.map(e=>e.id),sourceEvidence:input.evidence,
        provider:response.provider,model:response.model,responseId:response.responseId,requestId:response.requestId,
        requestKey:response.requestKey,generationId:response.generationId,inputTokens:response.inputTokens,outputTokens:response.outputTokens,
        totalTokens:response.totalTokens,reasoningTokens:response.reasoningTokens,cachedInputTokens:response.cachedInputTokens,
        cacheWriteTokens:response.cacheWriteTokens,estimatedCostUsd:response.estimatedCostUsd,latencyMs:response.latencyMs,
        generatedAt:response.generatedAt,validation:'PASSED'},p_safe_reason:null});
    if(done.error||!done.data)throw Error('SCANNER_AI_RECEIPT_NOT_PERSISTED');
    return completed(done.data,input,policy!,now(),false);
  }catch(error){
    const reason=safeCode(error);
    if(claim?.id&&claim?.claim_token){
      const generationId=response?.generationId??(error&&typeof error==='object'&&'generationId'in error?error.generationId:null)??null;
      try{
        await db.rpc('finish_scanner_ai_review',{p_review_id:claim.id,p_claim_token:claim.claim_token,p_generation_id:generationId,
          p_output:null,p_proposed_order:null,p_proposed_winners:null,p_provenance:null,p_safe_reason:reason});
      }catch{ /* The durable claim and shared ledger retain uncertain requests; never dispatch again. */ }
    }
    return fallback(reason,{...(claim?.id?{reviewId:claim.id,batchKey:claim.batch_key}:{}),...(response?{generationId:response.generationId}:{})});
  }
}
