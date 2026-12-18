import {parseAiOpportunitySourceUse,sameAiOpportunitySourceUse,type AiOpportunitySourceUse} from './ai-source-use.ts';
import {AI_PROFILE_FRAME_MS,getAiConsumerProfile,aiTrackAllowsFrame,type AiConsumerScope,type AiConsumerCatalog,type AiProfileFrame} from './ai-consumer-profiles.ts';
import type {AiOpportunityPolicy} from './ai-opportunity-generation.ts';
import type {AiRosterRow} from './ai-opportunity-feed.ts';

export interface AiConsumerDemandScope extends AiConsumerScope {
 consumerCount:number;audienceCount:number;accountCount:number;
}
export interface AiConsumerDemand {
 sourceUse?:AiOpportunitySourceUse;revision:number;shadow:boolean;scopes:AiConsumerDemandScope[];
}
const object=(v:unknown):v is Record<string,any>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const count=(v:unknown):v is number=>Number.isSafeInteger(v)&&Number(v)>=0;

/** Only the database may describe enabled consumers. Missing deployment never means all consumers. */
export function parseAiConsumerDemand(value:unknown,program:AiOpportunityPolicy,roster:readonly AiRosterRow[],catalog:AiConsumerCatalog):AiConsumerDemand {
 if(!object(value)||value.revision!==catalog.revision||value.shadow!==(program.mode==='SHADOW')||!Array.isArray(value.scopes)||value.scopes.length>catalog.profiles.length)throw Error('AI_CONSUMER_DEMAND_UNAVAILABLE');
 const sourceUse=parseAiOpportunitySourceUse(program.source_use);
 if(!sameAiOpportunitySourceUse(sourceUse,value.sourceUse))throw Error('AI_CONSUMER_DEMAND_SOURCE_USE_MISMATCH');
 if(sourceUse.kind==='PRIVATE_OWNER_DEMO'&&(value.scopes.length>1||value.scopes.some((s:any)=>s?.profileId!=='PERSONAL_CRYPTO'||s.consumerCount!==1||s.accountCount!==1||s.audienceCount!==0)))throw Error('AI_PRIVATE_OWNER_DEMO_DEMAND_REQUIRED');
 const seen=new Set<string>();
 for(const scope of value.scopes){
  const profile=getAiConsumerProfile(scope?.profileId,catalog);
  if(!object(scope)||!profile||seen.has(profile.id)||!program.enabled_markets.includes(profile.market)||!Array.isArray(scope.symbols)||!scope.symbols.length||scope.symbols.length>40||new Set(scope.symbols).size!==scope.symbols.length||scope.symbols.some((symbol:unknown)=>typeof symbol!=='string'||!roster.some(r=>r.enabled&&r.market===profile.market&&r.symbol===symbol))||![scope.consumerCount,scope.audienceCount,scope.accountCount].every(count)||scope.consumerCount!==scope.audienceCount+scope.accountCount||(!value.shadow&&scope.consumerCount<1))throw Error('AI_CONSUMER_DEMAND_INVALID');
  seen.add(profile.id);
 }
 return structuredClone(value) as AiConsumerDemand;
}

export async function loadAiConsumerDemand(db:any,program:AiOpportunityPolicy,roster:readonly AiRosterRow[],catalog:AiConsumerCatalog):Promise<AiConsumerDemand>{
 const result=await db.rpc('ai_consumer_profile_demand',{p_shadow:program.mode==='SHADOW'});
 if(result.error)throw Error('AI_CONSUMER_DEMAND_UNAVAILABLE');
 return parseAiConsumerDemand(result.data,program,roster,catalog);
}

/** A symbol/frame is researched only when at least one declared consumer can use it. */
export function aiDemandAllowsFrame(scopes:readonly AiConsumerScope[],market:string,symbol:string,frame:string,program:AiOpportunityPolicy,catalog:AiConsumerCatalog):boolean{
 return scopes.some(scope=>{
  const profile=getAiConsumerProfile(scope.profileId,catalog);
  const swing=program.bybit_first&&program.swing_enabled&&frame==='1h'&&profile&&(profile.mode==='PERSONAL'||profile.mode==='SIGNAL');
  return profile?.market===market&&scope.symbols.includes(symbol)&&(swing||profile.allowedTracks.some(track=>(track==='SCALP'?program.scalp_enabled:program.intraday_enabled)&&aiTrackAllowsFrame(track,frame)&&(profile.maximumHoldingSeconds[track]??0)*1000>=AI_PROFILE_FRAME_MS[frame as AiProfileFrame]));
 });
}
