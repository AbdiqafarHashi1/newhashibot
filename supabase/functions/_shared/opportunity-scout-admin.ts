export async function handleOpportunityScoutAdminAction(db:any,actorId:string,body:Record<string,any>):Promise<unknown>{
 if(body.action==='OPPORTUNITY_SCOUT_OVERVIEW'){
  const r=await db.rpc('opportunity_scout_overview');if(r.error||!r.data)throw Error('OPPORTUNITY_SCOUT_OVERVIEW_UNAVAILABLE');return r.data;
 }
 if(body.action!=='SAVE_OPPORTUNITY_SCOUT_POLICY')throw Error('UNKNOWN_OPPORTUNITY_SCOUT_ACTION');
 const ranges:Record<string,[number,number]>={expected_version:[1,2147483646],max_symbols:[1,12],max_snapshots:[1,24],max_hypotheses:[1,4],daily_review_limit:[1,48],min_interval_seconds:[900,86400],timeout_ms:[1000,15000],max_output_tokens:[512,4096]};
 if(!['OFF','SHADOW','WATCHLIST'].includes(body.mode)||Object.entries(ranges).some(([k,[min,max]])=>!Number.isSafeInteger(body[k])||body[k]<min||body[k]>max)||
  !Array.isArray(body.symbols)||body.symbols.length>40||new Set(body.symbols).size!==body.symbols.length||body.symbols.some((s:unknown)=>typeof s!=='string'||!/^[A-Z0-9]{3,24}$/.test(s)))throw Error('OPPORTUNITY_SCOUT_POLICY_INVALID');
 if(body.mode!=='OFF'&&(!Number.isFinite(Date.parse(body.valid_until))||Date.parse(body.valid_until)<=Date.now()||Date.parse(body.valid_until)>Date.now()+30*86400000))throw Error('OPPORTUNITY_SCOUT_EXPIRY_REQUIRED');
 const r=await db.rpc('save_opportunity_scout_policy',{p_actor:actorId,p_expected_version:body.expected_version,p_mode:body.mode,
  p_max_symbols:body.max_symbols,p_max_snapshots:body.max_snapshots,p_max_hypotheses:body.max_hypotheses,p_daily_review_limit:body.daily_review_limit,
  p_min_interval_seconds:body.min_interval_seconds,p_timeout_ms:body.timeout_ms,p_max_output_tokens:body.max_output_tokens,p_symbols:body.symbols,p_valid_until:body.mode==='OFF'?null:body.valid_until});
 if(r.error){const message=String(r.error.message??'');throw Error(/^(?:OPPORTUNITY_SCOUT_[A-Z_]+|ADMIN_AUTHORIZATION_REQUIRED)$/.test(message)?message:'OPPORTUNITY_SCOUT_SAVE_UNAVAILABLE');}
 if(!r.data)throw Error('OPPORTUNITY_SCOUT_SAVE_UNAVAILABLE');return {state:'SAVED',policy:r.data};
}
