import {customCryptoDefinitions as revisedCryptoDefinitions,customCryptoProfile,customCryptoReleaseScope as revisedCryptoReleaseScope} from './crypto-custom-mode-v2.ts';
import {customCryptoDefinitions,customCryptoRule,customCryptoReleaseScope} from './crypto-custom-strategies.ts';
import {expandedGrowthDefinitions,expandedGrowthReleaseScope,isExpandedGrowthId} from './crypto-expanded-growth.ts';
import {vipExecutionEntryDefinitions} from './crypto-vip-execution-entry.ts';
import {executionEntryDefinitions,phase3ForexRules,isRetiredPhase3Forex} from './execution-entry-strategies.ts';
export {executionCandidateModeAllowed} from './execution-entry-strategies.ts';
import {COST_POSITIVE_CONFIG_IDS} from './cost-positive-configs.ts';
import {complementaryDefinitions} from './complementary-strategies.ts';
import {goldFrontierDefinitions} from './gold-frontier-strategies.ts';
import {cryptoShortDefinitions} from './crypto-short-families.ts';
import {brokerStrategyDefinitions} from './broker-strategy-families.ts';
import {launchStrategyDefinitions} from './launch-strategy-families.ts';
const newDemoSelections=[
 ...[...revisedCryptoDefinitions().filter(d=>customCryptoProfile(d.id)?.mode==='PERSONAL'),...expandedGrowthDefinitions(),...customCryptoDefinitions().filter(d=>customCryptoRule(d.id)?.mode==='PERSONAL'),...executionEntryDefinitions(),...vipExecutionEntryDefinitions()].map(d=>({id:d.id,label:customCryptoProfile(d.id)?.label??d.legacyName.replaceAll('-',' '),market:d.market==='crypto'?'CRYPTO':'FOREX',demoOnly:true})),
 {id:'crypto.m1-swing-continuation-4h-v1',label:'Crypto 4h swing continuation',market:'CRYPTO',demoOnly:true},
];
/** Retired product entry stays in research and historical position reconciliation. */
export const RETIRED_CRYPTO_EXECUTION_IDS:readonly string[]=['crypto.execution-first-retest-scalp'];
export const isRetiredCryptoExecutionSelection=(id:string)=>RETIRED_CRYPTO_EXECUTION_IDS.includes(id);
export const isExecutionCandidateSelection=(id:string)=>newDemoSelections.some(d=>d.id===id);
export const EXECUTION_STRATEGY_CHOICES=[...newDemoSelections,...['crypto.micro-scalper','crypto.quick-scalp','crypto.compression-breakout','crypto.swing-continuation'].map(id=>({id,label:id.replace('crypto.','').replaceAll('-',' '),market:'CRYPTO',demoOnly:false})),...['forex.micro-scalper','forex.swing-continuation','forex.london-breakout','forex.new-york-continuation','forex.trend-pullback','gold.volatility-breakout'].map(id=>({id,label:id.replaceAll('-',' '),market:'FOREX',demoOnly:false})),...complementaryDefinitions().filter(d=>COST_POSITIVE_CONFIG_IDS.includes(d.id)).map(d=>({id:d.id,label:d.id,market:d.market==='crypto'?'CRYPTO':'FOREX',demoOnly:true})),...goldFrontierDefinitions().map(d=>({id:d.id,label:d.legacyName.replaceAll('-',' '),market:'FOREX',demoOnly:true})),...brokerStrategyDefinitions().map(d=>({id:d.id,label:d.legacyName.replaceAll('-',' '),market:'FOREX',demoOnly:true})),...cryptoShortDefinitions().map(d=>({id:d.id,label:d.legacyName.replaceAll('-',' '),market:'CRYPTO',demoOnly:true})),...launchStrategyDefinitions().map(d=>({id:d.id,label:d.legacyName.replaceAll('_',' '),market:'CRYPTO',demoOnly:true}))];
type EntryRelease = {
 strategy_id: string;
 state: string;
 release_kind: string;
 immutable_configuration?: {
  minSignalGrade?: string;
  strategies?: {id:string;version?:string;enabled:boolean;symbols?:string[];timeframes?:string[];
    minScore?:number;minRiskReward?:number;maxBarsInTrade?:number;parameters?:{entry_engine_version?:number}}[];
 };
};
export function selectableEntryReleases(releases:readonly EntryRelease[],environment:string){
 return releases.filter(r=>{
  if(isRetiredPhase3Forex(r.strategy_id))return false;
  if(phase3ForexRules().some(x=>x.id===r.strategy_id)&&!phase3ForexReleaseScope(r))return false;
  if(customCryptoRule(r.strategy_id)&&(environment==='live'||customCryptoRule(r.strategy_id)?.mode!=='PERSONAL'||!customCryptoReleaseScope(r)))return false;
  if(customCryptoProfile(r.strategy_id)&&(environment==='live'||customCryptoProfile(r.strategy_id)?.mode!=='PERSONAL'||!revisedCryptoReleaseScope(r)))return false;
  if(isExpandedGrowthId(r.strategy_id)&&(environment==='live'||!expandedGrowthReleaseScope(r)))return false;
  const config=r.immutable_configuration;
  const frozen=Array.isArray(config?.strategies)?config.strategies.find(s=>s.id===r.strategy_id&&s.enabled===true):undefined;
  return r.state==='PROMOTED'&&(r.release_kind==='HISTORICAL'||environment!=='live'&&r.release_kind==='FORWARD_DEMO')&&
   config?.minSignalGrade==='A'&&frozen?.version==='1.0.0'&&frozen.parameters?.entry_engine_version===1&&
   Number.isFinite(frozen.minScore)&&Number(frozen.minScore)>=0&&Number(frozen.minScore)<=100&&
   Number.isFinite(frozen.minRiskReward)&&Number(frozen.minRiskReward)>0&&Number.isInteger(frozen.maxBarsInTrade)&&Number(frozen.maxBarsInTrade)>0&&
   Array.isArray(frozen.symbols)&&frozen.symbols.length>0&&Array.isArray(frozen.timeframes)&&frozen.timeframes.length>0;
 }).map(r=>r.strategy_id);
}
export const selectableLiveReleases=(releases:readonly EntryRelease[])=>selectableEntryReleases(releases,'live');

/** A selectable candidate needs both the measured release and its enabled watcher config. */
export function enabledScannerEntryReleases(releaseIds:readonly string[],configs:readonly {strategy_name:string;enabled:boolean}[]){
 const enabled=new Set(configs.filter(config=>config.enabled===true).map(config=>config.strategy_name));
 return releaseIds.filter(id=>enabled.has(id));
}

export function executionStrategyChoices(provider:string,environment:string,liveReleasedIds:readonly string[]=[],ownerApprovedIds:readonly string[]=[]){
 const market=provider.toUpperCase().startsWith('MT5')?'FOREX':'CRYPTO';
 const sandbox=['demo','testnet'].includes(environment);
 return EXECUTION_STRATEGY_CHOICES.filter(c=>!isRetiredCryptoExecutionSelection(c.id)&&!isRetiredPhase3Forex(c.id)&&(COST_POSITIVE_CONFIG_IDS.includes(c.id)||isExecutionCandidateSelection(c.id))&&
  c.market===market&&(ownerApprovedIds.includes(c.id)&&['demo','testnet','live'].includes(environment)||!(environment==='live'&&(isExpandedGrowthId(c.id)||customCryptoRule(c.id)||customCryptoProfile(c.id)))&&(environment==='live'?isExecutionCandidateSelection(c.id)&&liveReleasedIds.includes(c.id):sandbox)));
}

export function validateExecutionStrategySelection(provider:string,environment:string,value:unknown,liveReleasedIds:readonly string[]=[],ownerApprovedIds:readonly string[]=[]){
 if(!['MT5','MT5_PERSONAL','MT5_PROP','BINANCE','BYBIT'].includes(provider.toUpperCase())||!['demo','testnet','live'].includes(environment))throw Error('UNSUPPORTED_ACCOUNT');
 const choices=executionStrategyChoices(provider,environment,liveReleasedIds,ownerApprovedIds);
 if(!Array.isArray(value)||!value.length||value.length>choices.length||value.length>30||value.some(s=>typeof s!=='string'||!choices.some(c=>c.id===s)))throw Error('INVALID_ACCOUNT_STRATEGY_SELECTION');
 return [...new Set(value as string[])].sort();
}

/** Fixed, versioned Phase 3 definitions; an operator selection is not a measured release. */
export function phase3ForexReleaseScope(r:any){
 const rule=phase3ForexRules().find(x=>x.id===r?.strategy_id),d=executionEntryDefinitions().find(x=>x.id===r?.strategy_id);
 if(isRetiredPhase3Forex(r?.strategy_id)||!rule||!d||r.state!=='PROMOTED'||!['FORWARD_DEMO','HISTORICAL'].includes(r.release_kind))return false;
 const c=r.immutable_configuration,s=c?.strategies?.find((x:any)=>x.id===d.id&&x.enabled===true);
 return c?.minSignalGrade==='A'&&s?.version===d.version&&s.maxBarsInTrade===rule.hold&&s.minScore===d.config.min_score&&s.minRiskReward===d.config.min_rr&&Array.isArray(s.symbols)&&s.symbols.length>0&&new Set(s.symbols).size===s.symbols.length&&s.symbols.every((x:string)=>rule.symbols.includes(x))&&Array.isArray(s.timeframes)&&s.timeframes.length===1&&s.timeframes[0]===rule.tf&&s.parameters?.entry_engine_version===1&&Object.keys(s.parameters).length===1;
}

