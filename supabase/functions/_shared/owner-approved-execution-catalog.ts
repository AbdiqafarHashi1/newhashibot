import {customCryptoDefinitions as revisedDefinitions} from './crypto-custom-mode-v2.ts';
import {customCryptoDefinitions} from './crypto-custom-strategies.ts';
import {expandedGrowthDefinitions} from './crypto-expanded-growth.ts';
import {executionEntryDefinitions,executionCandidateModeAllowed,isRetiredPhase3Forex} from './execution-entry-strategies.ts';
import {vipExecutionEntryDefinitions} from './crypto-vip-execution-entry.ts';
import {missionCryptoDefinitions} from './mission1-crypto-candidates.ts';
import {complementaryDefinitions} from './complementary-strategies.ts';
import {brokerStrategyDefinitions} from './broker-strategy-families.ts';
import {launchStrategyDefinitions} from './launch-strategy-families.ts';
import {goldFrontierDefinitions} from './gold-frontier-strategies.ts';
import {cryptoShortDefinitions} from './crypto-short-families.ts';
import {COST_POSITIVE_CONFIG_IDS} from './cost-positive-configs.ts';
import {stableFingerprint} from './strategy-plan.ts';
import {createOwnerApprovedRelease,ownerApprovedReleaseScope,type OwnerApprovedRelease} from './owner-approved-release.ts';

const candidates=[...revisedDefinitions(),...customCryptoDefinitions(),...expandedGrowthDefinitions(),...executionEntryDefinitions(),...vipExecutionEntryDefinitions(),...missionCryptoDefinitions().filter(d=>d.id==='crypto.m1-swing-continuation-4h-v1')];
const existing=[...complementaryDefinitions(),...brokerStrategyDefinitions(),...launchStrategyDefinitions(),...goldFrontierDefinitions(),...cryptoShortDefinitions()].filter(d=>COST_POSITIVE_CONFIG_IDS.includes(d.id));
/** Generic scanner/execution route. Native Crypto Prop retains its separate firm-aware Cell47 authority. */
export function ownerApprovedExecutionReleases():OwnerApprovedRelease[]{
 const seen=new Set<string>();
 return [...candidates,...existing].flatMap(d=>{
  if(seen.has(d.id)||d.id==='crypto.execution-first-retest-scalp'||isRetiredPhase3Forex(d.id))return [];seen.add(d.id);
  const modes=(d.market==='crypto'?['PERSONAL']:['PERSONAL','PROP_EVALUATION','PROP_FUNDED','PROP_INSTANT']).filter(m=>executionCandidateModeAllowed(d.id,m));
  if(!modes.length||!d.config.allowed_symbols.length||!d.config.allowed_timeframes.length)return [];
  const candidate=candidates.some(c=>c.id===d.id);
  return [createOwnerApprovedRelease({market:d.market==='crypto'?'CRYPTO':'FOREX',products:d.market==='crypto'?['CRYPTO_PERSONAL']:[...(modes.includes('PERSONAL')?['FOREX_PERSONAL']:[]),...(modes.some(m=>m.startsWith('PROP'))?['FOREX_PROP']:[])],accountModes:modes,environments:d.market==='crypto'?['testnet','demo','live']:['demo','live'],strategy:{id:d.id,version:d.version,enabled:true,symbols:[...d.config.allowed_symbols],timeframes:[...d.config.allowed_timeframes],minScore:d.config.min_score,minRiskReward:d.config.min_rr,maxBarsInTrade:d.config.max_bars_in_trade,parameters:candidate?{entry_engine_version:1}:{...d.config.params}}})];
 });
}
export function isSourceBoundOwnerExecutionRelease(row:any):row is OwnerApprovedRelease{
 const frozen=sourceReleases.get(row?.id);
 return !!frozen&&row.state==='APPROVED'&&Object.entries(frozen).every(([k,v])=>k==='state'||stableFingerprint(row[k])===stableFingerprint(v));
}
const sourceReleases=new Map(ownerApprovedExecutionReleases().map(r=>[r.id,r]));
export function ownerApprovedExecutionReleaseIds(provider:string,environment:string,mode:string,rows:readonly any[]):string[]{
 const market=provider.toUpperCase().startsWith('MT5')?'FOREX':'CRYPTO',product=`${market}_${mode==='PERSONAL'?'PERSONAL':'PROP'}` as 'FOREX_PERSONAL'|'FOREX_PROP'|'CRYPTO_PERSONAL'|'CRYPTO_PROP';
 if(!['MT5','MT5_PERSONAL','MT5_PROP','BINANCE','BYBIT'].includes(provider.toUpperCase())||provider.toUpperCase()==='MT5_PROP'&&mode==='PERSONAL')return [];
 if(['BINANCE','BYBIT','MT5_PERSONAL'].includes(provider.toUpperCase())&&mode!=='PERSONAL'||provider.toUpperCase()==='BINANCE'&&!['testnet','live'].includes(environment)||provider.toUpperCase()!=='BINANCE'&&!['demo','live'].includes(environment))return [];
 return rows.filter(r=>isSourceBoundOwnerExecutionRelease(r)&&ownerApprovedReleaseScope(r,{strategyId:r.strategy_id,strategyVersion:r.strategy_version,product,market,accountMode:mode,environment})).map(r=>r.strategy_id);
}
