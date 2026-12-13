/** Called only after phase-o-agents has authenticated the user and checked the admin role.
 * SQL repeats actor authorization; the browser never receives service or claim tokens. */
export async function handleScannerAiAdminAction(db:any,actorId:string,body:Record<string,any>):Promise<unknown>{
  if(body.action==='SCANNER_AI_OVERVIEW'){
    const r=await db.rpc('scanner_ai_review_overview');
    if(r.error||!r.data)throw Error('SCANNER_AI_OVERVIEW_UNAVAILABLE');
    return r.data;
  }
  if(body.action!=='SAVE_SCANNER_AI_POLICY')throw Error('UNKNOWN_SCANNER_AI_ACTION');
  const ranges:Record<string,[number,number]>={expected_version:[1,2147483646],max_candidates:[1,20],max_rank_shift:[0,5],daily_review_limit:[1,96],min_interval_seconds:[300,86400],timeout_ms:[1000,15000],max_output_tokens:[512,4096]};
  if(!['OFF','SHADOW','RERANK','REVIEW'].includes(body.mode)||Object.entries(ranges).some(([k,[min,max]])=>!Number.isSafeInteger(body[k])||body[k]<min||body[k]>max))throw Error('SCANNER_AI_POLICY_INVALID');
  if(body.mode!=='OFF'&&(!Number.isFinite(Date.parse(body.valid_until))||Date.parse(body.valid_until)<=Date.now()||Date.parse(body.valid_until)>Date.now()+30*86400000))throw Error('SCANNER_AI_POLICY_EXPIRY_REQUIRED');
  const r=await db.rpc('save_scanner_ai_review_policy',{p_actor:actorId,p_expected_version:body.expected_version,p_mode:body.mode,
    p_max_candidates:body.max_candidates,p_max_rank_shift:body.max_rank_shift,p_daily_review_limit:body.daily_review_limit,
    p_min_interval_seconds:body.min_interval_seconds,p_timeout_ms:body.timeout_ms,p_max_output_tokens:body.max_output_tokens,
    p_valid_until:body.mode==='OFF'?null:body.valid_until});
  if(r.error){
    const message=String(r.error.message??'');
    throw Error(/^(?:SCANNER_AI_[A-Z_]+|ADMIN_AUTHORIZATION_REQUIRED)$/.test(message)?message:'SCANNER_AI_SAVE_UNAVAILABLE');
  }
  if(!r.data)throw Error('SCANNER_AI_SAVE_UNAVAILABLE');
  return {state:'SAVED',policy:r.data};
}
