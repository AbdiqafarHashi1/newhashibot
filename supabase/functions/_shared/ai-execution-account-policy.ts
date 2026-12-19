import {internalDemoPropForAccount} from './internal-demo-prop.ts';
import type {AiAccountAssetSelection,AiAssetSourceBridge} from './ai-account-asset-eligibility.ts';
import type {PersonalCapitalApproval} from './personal-capital-envelope.ts';
import {isAccountObjectiveProgramTerms,type AccountObjectiveProgramTerms} from './account-objective-evidence.ts';
import type {AiEntryQualityProfile} from './ai-entry-quality.ts';
import {assertAiPersonalDemoRiskScope} from './ai-personal-demo-risk.ts';

/** Versioned owner controls. Source changes affect admission, never an existing position. */
export interface AiExecutionAccountPolicy {
 schema:'ai-execution-account/v1';source:'AI_ONLY';version:number;enabled:boolean;
 market:'crypto'|'forex';objective:'PERSONAL_GROWTH'|'PROP_TWO_STEP'|'PROP_INSTANT';
 harvest_mode:'PERCENT_TARGET'|'PROVIDER_MINIMUM';harvest_target_pct:2|3|4|5;
 /** Optional genuine-opportunity continuation for missing evaluation days; atomic one/day guard remains mandatory. */
 day_completion_enabled?:boolean;
 /** Missing profiles retain STANDARD behavior for existing accounts. */
 quality_profile?:AiEntryQualityProfile;
 risk_profile?:'STANDARD'|'DEMO_AGGRESSIVE_COMPOUND_V1';
 asset_selection:AiAccountAssetSelection;
 source_mappings:readonly AiAssetSourceBridge[];
 personal_capital:PersonalCapitalApproval|null;
 /** Official account-scoped terms; absent means setup required for unsupported preset-only terms. */
 program_terms?:AccountObjectiveProgramTerms|null;
}
const object=(v:unknown):v is Record<string,any>=>!!v&&typeof v==='object'&&!Array.isArray(v);
export function parseAiExecutionAccountPolicy(value:unknown):AiExecutionAccountPolicy {
 if(!object(value)||value.schema!=='ai-execution-account/v1'||value.source!=='AI_ONLY'||!Number.isSafeInteger(value.version)||value.version<1||typeof value.enabled!=='boolean'||!['crypto','forex'].includes(value.market)||!['PERSONAL_GROWTH','PROP_TWO_STEP','PROP_INSTANT'].includes(value.objective)||!['PERCENT_TARGET','PROVIDER_MINIMUM'].includes(value.harvest_mode)||![2,3,4,5].includes(value.harvest_target_pct))throw Error('AI_ACCOUNT_POLICY_REQUIRED');
 const s=value.asset_selection;
 if(!object(s)||!['INHERIT_SHARED','ALLOWLIST'].includes(s.mode)||(s.mode==='INHERIT_SHARED'?Object.keys(s).length!==1:!Array.isArray(s.symbols)||s.symbols.length<1||s.symbols.length>200||s.symbols.some((x:any)=>!object(x)||x.market!==value.market||!(/^[A-Z0-9]{3,24}$/).test(x.symbol))||new Set(s.symbols.map((x:any)=>x.market+':'+x.symbol)).size!==s.symbols.length))throw Error('AI_ACCOUNT_ASSET_SELECTION_REQUIRED');
 if(!Array.isArray(value.source_mappings)||value.source_mappings.length>200)throw Error('AI_ACCOUNT_SOURCE_MAPPINGS_REQUIRED');
 for(const m of value.source_mappings){
  if(!object(m)||!['sourceProvider','sourceIdentity','sourcePriceBasis','sourceInstrumentType','executionProvider','executionIdentity','executionPriceBasis','executionInstrumentType','sourceCurrency','executionCurrency','sourceSymbol','providerSymbol'].every(k=>typeof m[k]==='string'&&m[k].trim()===m[k]&&m[k].length>0&&m[k].length<=500)||!['BINANCE','BYBIT','MT5_PERSONAL','MT5_PROP'].includes(m.executionProvider)||typeof m.maximumBasisBps!=='number'||!Number.isFinite(m.maximumBasisBps)||m.maximumBasisBps<0||m.maximumBasisBps>50)throw Error('AI_ACCOUNT_SOURCE_MAPPING_INVALID');
 }
 if(value.personal_capital!==null&&!object(value.personal_capital))throw Error('AI_PERSONAL_CAPITAL_APPROVAL_INVALID');
 if(value.program_terms!==undefined&&value.program_terms!==null&&!isAccountObjectiveProgramTerms(value.program_terms))throw Error('AI_ACCOUNT_OFFICIAL_PROGRAM_TERMS_REQUIRED');
 if(value.day_completion_enabled!==undefined&&typeof value.day_completion_enabled!=='boolean')throw Error('AI_ACCOUNT_DAY_COMPLETION_POLICY_INVALID');
 if(value.quality_profile!==undefined&&!['STANDARD','A_PLUS_V1'].includes(value.quality_profile))throw Error('AI_ACCOUNT_QUALITY_PROFILE_INVALID');
 if(value.risk_profile!==undefined&&!['STANDARD','DEMO_AGGRESSIVE_COMPOUND_V1'].includes(value.risk_profile))throw Error('AI_ACCOUNT_RISK_PROFILE_INVALID');
 return {...structuredClone(value),day_completion_enabled:value.day_completion_enabled===true} as AiExecutionAccountPolicy;
}
export function assertAiPolicyAccountScope(policy:AiExecutionAccountPolicy,account:any){
 const rehearsal=internalDemoPropForAccount(account);
 if(rehearsal&&(policy.market!==(rehearsal.provider==='BYBIT'?'crypto':'forex')||policy.harvest_mode!=='PERCENT_TARGET'||policy.harvest_target_pct!==3||policy.program_terms!=null||policy.personal_capital!==null))throw Error('INTERNAL_DEMO_PROP_POLICY_REQUIRED');
 const personal=account.account_mode==='PERSONAL';
 if(personal?(policy.objective!=='PERSONAL_GROWTH'):(account.account_mode==='PROP_INSTANT'?policy.objective!=='PROP_INSTANT':!['PROP_EVALUATION','PROP_FUNDED'].includes(account.account_mode)||policy.objective!=='PROP_TWO_STEP'))throw Error('AI_ACCOUNT_OBJECTIVE_MODE_MISMATCH');
 const provider=String(account.provider).toUpperCase();
 if(!['BINANCE','BYBIT','MT5_PERSONAL','MT5_PROP'].includes(provider)||(['BINANCE','BYBIT'].includes(provider)&&policy.market!=='crypto')||(provider==='MT5_PERSONAL'&&!personal)||(provider==='MT5_PROP'&&personal))throw Error('AI_ACCOUNT_PROVIDER_MODE_MISMATCH');
 const personalBybitDemo=personal&&provider==='BYBIT'&&String(account.environment).toLowerCase()==='demo'&&policy.source==='AI_ONLY';
 if(policy.quality_profile==='A_PLUS_V1'&&!personalBybitDemo)throw Error('AI_ACCOUNT_QUALITY_PROFILE_SCOPE_REQUIRED');
 const personalBinanceTestnet=personal&&provider==='BINANCE'&&String(account.environment).toLowerCase()==='testnet'&&policy.source==='AI_ONLY';
 if(policy.risk_profile==='DEMO_AGGRESSIVE_COMPOUND_V1'&&(!(personalBybitDemo||personalBinanceTestnet)||!policy.personal_capital))throw Error('AI_ACCOUNT_RISK_PROFILE_SCOPE_REQUIRED');
 if(policy.personal_capital && (!personal||policy.personal_capital.scope.accountId!==account.id||policy.personal_capital.scope.customerId!==account.customer_id||policy.personal_capital.scope.provider!==provider||policy.personal_capital.scope.environment!==String(account.environment).toUpperCase()||policy.personal_capital.scope.accountPolicyVersion!==account.policy_version))throw Error('AI_PERSONAL_CAPITAL_APPROVAL_SCOPE_MISMATCH');
 if(policy.risk_profile==='DEMO_AGGRESSIVE_COMPOUND_V1')assertAiPersonalDemoRiskScope(policy,account);
}
/** Also recognizes malformed selected policies: malformed authority must never fall back. */
export const isAiExecutionSelected=(account:any):boolean=>account?.policy_overrides?.ai_execution!==undefined&&account?.policy_overrides?.ai_execution!==null;
export function assertLegacyNewEntryAllowed(account:any){if(isAiExecutionSelected(account))throw Error('AI_ONLY_EXECUTION_SOURCE_REQUIRED');}
