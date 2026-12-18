/** Source-use authority is code-owned metadata. A private scope identifies an
 * immutable database record, never a permission to distribute market data. */
export type AiOpportunitySourceUse =
 | {kind:'COMMERCIAL'}
 | {kind:'PRIVATE_OWNER_DEMO';scopeId:string};

export function parseAiOpportunitySourceUse(value:unknown):AiOpportunitySourceUse {
 if(value===undefined)return {kind:'COMMERCIAL'};
 if(!value||typeof value!=='object'||Array.isArray(value))throw Error('AI_OPPORTUNITY_SOURCE_USE_INVALID');
 const v=value as Record<string,unknown>,keys=Object.keys(v).sort().join(',');
 if(v.kind==='COMMERCIAL'&&keys==='kind')return {kind:'COMMERCIAL'};
 if(v.kind==='PRIVATE_OWNER_DEMO'&&keys==='kind,scopeId'&&typeof v.scopeId==='string'&&/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(v.scopeId))
  return {kind:'PRIVATE_OWNER_DEMO',scopeId:v.scopeId};
 throw Error('AI_OPPORTUNITY_SOURCE_USE_INVALID');
}

export function sameAiOpportunitySourceUse(left:unknown,right:unknown):boolean {
 const a=parseAiOpportunitySourceUse(left),b=parseAiOpportunitySourceUse(right);
 return a.kind===b.kind&&(a.kind==='COMMERCIAL'||b.kind==='PRIVATE_OWNER_DEMO'&&a.scopeId===b.scopeId);
}
