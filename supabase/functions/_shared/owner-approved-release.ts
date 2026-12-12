import {stableFingerprint} from './strategy-plan.ts';
import type {EligibilityDecision,EligibilityProduct} from './trading-domain/production-eligibility-router.ts';

/** Product availability authorized by the owner. This is not a measured return or qualification. */
export const OWNER_APPROVED_AUTHORITY='OWNER_APPROVED_EXTERNAL_TEST' as const;
export const OWNER_APPROVED_RELEASE_VERSION='2026-12-12' as const;
export const OWNER_APPROVED_PERFORMANCE='EXTERNAL_TEST_REPORTED_NOT_INDEPENDENTLY_VERIFIED' as const;
export const OWNER_APPROVED_SOURCE='owner-directive/phases-1-3-customer-availability/2026-12-12' as const;
export type OwnerApprovedFrozenStrategy={id:string;version:string;enabled:boolean;symbols:string[];timeframes:string[];minScore:number;minRiskReward:number;maxBarsInTrade:number;parameters:Record<string,number>};
export type OwnerApprovedRelease={id:string;authority:typeof OWNER_APPROVED_AUTHORITY;release_version:string;state:'APPROVED'|'DISABLED';strategy_id:string;strategy_version:string;market:'CRYPTO'|'FOREX';products:string[];account_modes:string[];environments:string[];immutable_configuration:{minSignalGrade:string;strategies:OwnerApprovedFrozenStrategy[]};configuration_hash:string;source_reference:string;performance_status:typeof OWNER_APPROVED_PERFORMANCE};
export type OwnerApprovedScope={strategyId:string;strategyVersion:string;symbol?:string;timeframe?:string;product:EligibilityProduct;market:'CRYPTO'|'FOREX';accountMode?:string;environment?:string};
const uniqueStrings=(x:unknown):x is string[]=>Array.isArray(x)&&x.length>0&&x.every(v=>typeof v==='string'&&v.length>0)&&new Set(x).size===x.length;

export function ownerApprovedReleaseScope(release:any,scope:OwnerApprovedScope):release is OwnerApprovedRelease{
 if(!release||release.authority!==OWNER_APPROVED_AUTHORITY||release.release_version!==OWNER_APPROVED_RELEASE_VERSION||release.state!=='APPROVED'||
  release.performance_status!==OWNER_APPROVED_PERFORMANCE||release.source_reference!==OWNER_APPROVED_SOURCE||typeof release.id!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(release.id)||
  typeof release.configuration_hash!=='string'||!release.configuration_hash||release.strategy_id!==scope.strategyId||release.strategy_version!==scope.strategyVersion||
  release.market!==scope.market||!uniqueStrings(release.products)||!release.products.includes(scope.product))return false;
 if(scope.product!=='SIGNAL_ONLY'&&(!uniqueStrings(release.account_modes)||!release.account_modes.includes(scope.accountMode)||
  !uniqueStrings(release.environments)||!release.environments.includes(String(scope.environment).toLowerCase())))return false;
 const c=release.immutable_configuration;
 if(!['B','A','A+'].includes(c?.minSignalGrade)||!Array.isArray(c.strategies)||c.strategies.length!==1||stableFingerprint(c)!==release.configuration_hash)return false;
 const s=c.strategies[0];
 return s?.id===scope.strategyId&&s.version===scope.strategyVersion&&s.enabled===true&&uniqueStrings(s.symbols)&&uniqueStrings(s.timeframes)&&
  (!scope.symbol||s.symbols.includes(scope.symbol))&&(!scope.timeframe||s.timeframes.includes(scope.timeframe))&&
  Number.isFinite(s.minScore)&&s.minScore>=0&&s.minScore<=100&&Number.isFinite(s.minRiskReward)&&s.minRiskReward>=0&&
  Number.isInteger(s.maxBarsInTrade)&&s.maxBarsInTrade>0&&s.parameters!==null&&typeof s.parameters==='object'&&!Array.isArray(s.parameters)&&
  Object.values(s.parameters).every(v=>typeof v==='number'&&Number.isFinite(v));
}

export function assertOwnerApprovedExecutionLineage(evidence:any):{release:OwnerApprovedRelease;eligibility:EligibilityDecision}{
 const a=evidence.account,s=evidence.signal,p=evidence.strategy_plan,r=evidence.owner_approved_release,product=evidence.product as EligibilityProduct;
 const market=product?.startsWith('FOREX')?'FOREX':'CRYPTO';
 if(product==='SIGNAL_ONLY'||evidence.owner_approved_selection_valid!==true||!ownerApprovedReleaseScope(r,{strategyId:s?.strategy_id,strategyVersion:s?.strategy_version,symbol:s?.symbol,timeframe:s?.timeframe,product,market,accountMode:a?.account_mode,environment:a?.environment}))throw Error('CURRENT_OWNER_APPROVED_EXECUTION_RELEASE_REQUIRED');
 const selected=a?.policy_overrides?.policy_configuration?.allowedStrategies,f=r.immutable_configuration.strategies[0];
 if(!Array.isArray(selected)||!selected.includes(s.strategy_id)||p?.identity?.strategy_id!==s.strategy_id||p?.identity?.strategy_version!==s.strategy_version||
  p?.provenance?.owner_approved_release_id!==r.id||p.provenance.owner_approved_release_version!==r.release_version||p.provenance.measured_release_id!=null||
  p.provenance.owner_approved_configuration_hash!==r.configuration_hash||stableFingerprint(p.provenance.evaluated_parameters)!==stableFingerprint(f.parameters))throw Error('OWNER_APPROVED_STRATEGY_LINEAGE_MISMATCH');
 return {release:r,eligibility:Object.freeze({version:'owner-approved-release-admission/v1',decision:'ELIGIBLE',reasonCodes:[OWNER_APPROVED_AUTHORITY],product,market,qualifiedSetId:null,qualifiedSetVersion:null,configId:r.id,configVersion:r.release_version,pinnedStrategyParameters:Object.freeze({...f.parameters}),signalPolicyVersion:null})};
}

export function ownerApprovedAvailability(release:OwnerApprovedRelease){
 return {availability:release.state==='APPROVED'?'OWNER_APPROVED':'UNAVAILABLE',authority:release.authority,performance:release.performance_status,measuredQualification:null,source:release.source_reference,releaseId:release.id,releaseVersion:release.release_version};
}

/** Deterministic source identity; no provider or measured result is created. */
export function createOwnerApprovedRelease(input:{strategy:OwnerApprovedFrozenStrategy;market:'CRYPTO'|'FOREX';products:string[];accountModes:string[];environments:string[];minimumGrade?:string}):OwnerApprovedRelease{
 const immutable_configuration={minSignalGrade:input.minimumGrade??'A',strategies:[structuredClone(input.strategy)]};
 const configuration_hash=stableFingerprint(immutable_configuration);
 const identity={strategy:input.strategy.id,version:input.strategy.version,market:input.market,products:input.products,modes:input.accountModes,environments:input.environments,configuration_hash,release_version:OWNER_APPROVED_RELEASE_VERSION};
 const hex=stableFingerprint(identity).slice(8)+stableFingerprint({authority:OWNER_APPROVED_AUTHORITY,identity}).slice(8);
 const id=`${hex.slice(0,8)}-${hex.slice(8,12)}-4${hex.slice(13,16)}-8${hex.slice(17,20)}-${hex.slice(20,32)}`;
 return {id,authority:OWNER_APPROVED_AUTHORITY,release_version:OWNER_APPROVED_RELEASE_VERSION,state:'APPROVED',strategy_id:input.strategy.id,strategy_version:input.strategy.version,market:input.market,products:[...input.products],account_modes:[...input.accountModes],environments:[...input.environments],immutable_configuration,configuration_hash,source_reference:OWNER_APPROVED_SOURCE,performance_status:OWNER_APPROVED_PERFORMANCE};
}
