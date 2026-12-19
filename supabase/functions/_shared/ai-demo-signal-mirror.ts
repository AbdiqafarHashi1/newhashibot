/** Server-minted, account-bound authority for the owner's DEMO signal sampling.
 * It never grants a live account access and never changes a signal's levels.
 * The SQL loader rechecks the private approval on every authorization/adoption.
 */
export interface AiDemoSignalMirrorScope {
 schema:'ai-demo-signal-mirror/v1'; mode:'SAMPLE_ALL_PUBLISHED';
 accountId:string;customerId:string;provider:'BYBIT'|'BINANCE';environment:'DEMO'|'TESTNET';
 providerAccountIdentity:string;accountPolicyVersion:string;aiSourceVersion:number;
 approvedBy:string;approvedAt:string;reference:string;
}
const demoVenue=(provider:string,environment:string)=>
 (provider==='BYBIT'&&environment==='DEMO')||(provider==='BINANCE'&&environment==='TESTNET');
const object=(v:unknown):v is Record<string,any>=>!!v&&typeof v==='object'&&!Array.isArray(v);
export function aiDemoSignalMirrorScope(account:any,value:unknown,now=Date.now()):AiDemoSignalMirrorScope|null {
 if(value==null)return null;
 if(!object(value)||value.schema!=='ai-demo-signal-mirror/v1'||value.mode!=='SAMPLE_ALL_PUBLISHED'
  ||!account||account.account_mode!=='PERSONAL'||String(account.provider).toUpperCase()!==value.provider||String(account.environment).toUpperCase()!==value.environment
  ||!demoVenue(value.provider,value.environment)||value.accountId!==account.id||value.customerId!==account.customer_id
  ||value.providerAccountIdentity!==account.provider_account_identity||value.accountPolicyVersion!==account.policy_version
  ||value.aiSourceVersion!==account.policy_overrides?.ai_execution?.version||value.approvedBy!==account.customer_id
  ||!Number.isFinite(Date.parse(value.approvedAt))||Date.parse(value.approvedAt)>now||typeof value.reference!=='string'||!value.reference.trim())
  throw Error('AI_DEMO_SIGNAL_MIRROR_SCOPE_REQUIRED');
 return value as AiDemoSignalMirrorScope;
}
export function assertAiDemoSamplingScope(value:AiDemoSignalMirrorScope,scope:{accountId:string;customerId:string;provider:string;environment:string;accountPolicyVersion:string;accountType?:string;accountMode?:string}):void {
 if(value.schema!=='ai-demo-signal-mirror/v1'||value.mode!=='SAMPLE_ALL_PUBLISHED'||value.accountId!==scope.accountId||value.customerId!==scope.customerId
  ||!demoVenue(value.provider,value.environment)||scope.provider!==value.provider||scope.environment!==value.environment
  ||value.accountPolicyVersion!==scope.accountPolicyVersion||(scope.accountType??scope.accountMode)!=='PERSONAL'||value.approvedBy!==scope.customerId)
  throw Error('AI_DEMO_SIGNAL_MIRROR_SCOPE_REQUIRED');
}
