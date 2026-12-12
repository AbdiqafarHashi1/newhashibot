import {phase3ForexRules} from './execution-entry-strategies.ts';
import {CUSTOM_CRYPTO_PROFILES} from './crypto-custom-mode-v2.ts';
import {CUSTOM_CRYPTO_RULES} from './crypto-custom-strategies.ts';
import {EXPANDED_GROWTH_ID,EXPANDED_GROWTH_20_ID} from './crypto-expanded-growth.ts';
import {personalCryptoAggressiveDemoLineups} from './personal-crypto-aggressive-demo.ts';
import {PERSONAL_CRYPTO_DEFAULT_STRATEGIES,PERSONAL_GROWTH_STRATEGIES} from './strategy-deployment-policy.ts';
import {accountTierPreset,defaultTierStrategies} from './execution-tier-presets.ts';
import {COST_POSITIVE_CONFIG_IDS} from './cost-positive-configs.ts';
import {GOLD_RSI_TRAILING} from './atr-trailing-policy.ts';
import {EXECUTION_CANONICAL_REVIEWS} from './execution-canonical-reviews.ts';
import {FRONTIER_CANONICAL_REVIEWS} from './frontier-canonical-reviews.ts';
import {executionStrategyChoices} from './execution-strategy-selection.ts';
import {PROP_STRATEGY_BUNDLES} from './prop-strategy-bundles.ts';
import {PROP_CURATED_STRATEGIES,strategyPlacement} from './strategy-placement-policy.ts';
import {executionResearchReference} from './execution-research-references.ts';

/** Selection shortcuts only. Never alter risk, symbols, releases or account authorization. */
export function executionStrategyPresets(provider:string,environment:string,mode=provider.toUpperCase()==='MT5_PROP'?'PROP_EVALUATION':'PERSONAL',ownerApprovedIds:readonly string[]=[]){
 if(!['MT5','MT5_PERSONAL','MT5_PROP','BINANCE','BYBIT'].includes(provider.toUpperCase())||!['demo','testnet','live'].includes(environment))return [];
 if(accountTierPreset(provider,mode)==='PROP_UNSUPPORTED')return [];
 const available=new Set(executionStrategyChoices(provider,environment,[],ownerApprovedIds).map(c=>c.id));
 const reviewed=COST_POSITIVE_CONFIG_IDS.filter(id=>available.has(id));
 const productReviewed=mode==='PERSONAL'?reviewed.filter(id=>PERSONAL_GROWTH_STRATEGIES.includes(id)):reviewed;
 const defaults=defaultTierStrategies(provider,environment,mode,ownerApprovedIds);
 const reference=executionResearchReference(provider,mode);
 const usesReference=reference&&defaults.length===reference.strategyIds.length&&reference.strategyIds.every(id=>defaults.includes(id));
 const definitions=[
  {id:'reviewed',label:usesReference?reference.label:provider.toUpperCase()==='MT5_PROP'?'Prop · reviewed Forex & Gold':'Personal · audited growth lineup',ids:defaults},
  {id:'all-reviewed-comparison',label:'Admin comparison · all earlier reviewed configurations',ids:reviewed},
  {id:'gold-trailing',label:'Gold · focused RSI trailing',ids:available.has(GOLD_RSI_TRAILING)&&EXECUTION_CANONICAL_REVIEWS.some(r=>r.strategyId===GOLD_RSI_TRAILING)?[GOLD_RSI_TRAILING]:[]},
  {id:'crypto-focused',label:'Crypto · focused trend pullback',ids:available.has('crypto.launch-trend-pullback-48-1.5-5')?['crypto.launch-trend-pullback-48-1.5-5']:[]},
  {id:'crypto-eth-only',label:'Crypto · ETH pullback only',ids:available.has('crypto.complementary-ema-pullback')?['crypto.complementary-ema-pullback']:[]},
  {id:'crypto-alternative-trend',label:'Crypto · alternative trend · 2 ATR / 3R',ids:available.has('crypto.launch-trend-pullback-48-2-3-h72')?['crypto.launch-trend-pullback-48-2-3-h72']:[]},
  {id:'gold-momentum-focused',label:'Gold · focused momentum · 15m',ids:available.has('gold.native-momentum-15-48-2-5')?['gold.native-momentum-15-48-2-5']:[]},
  {id:'gold-compression',label:'Admin comparison · Gold compression · full 5R',ids:FRONTIER_CANONICAL_REVIEWS.map(r=>r.strategyId).filter(id=>available.has(id))},
  {id:'gold',label:'Gold · momentum & reversal',ids:productReviewed.filter(id=>id.startsWith('gold.')||id==='forex.complementary-ema-pullback')},
  {id:'forex',label:'Forex · reviewed setups',ids:productReviewed.filter(id=>id.startsWith('forex.')&&id!=='forex.complementary-ema-pullback')},
  {id:'crypto-swing',label:'Crypto · swing & pullback',ids:productReviewed.filter(id=>id.startsWith('crypto.')&&!id.includes('native-'))},
  {id:'crypto-intraday',label:'Crypto · reviewed reversal intraday',ids:productReviewed.filter(id=>id.startsWith('crypto.native-'))},
  {id:'prop-intraday',label:'Prop · intraday comparison',ids:provider.toUpperCase()==='MT5_PROP'?PROP_STRATEGY_BUNDLES.INTRADAY.ids.filter(id=>reviewed.includes(id)):[]},
 ];
 // The tier default is already mode- and release-scoped. In particular, Instant
 // uses the approved Gold H1 configuration rather than the Evaluation pair.
 return definitions.map(p=>mode.startsWith('PROP')&&!['reviewed','all-reviewed-comparison'].includes(p.id)?{...p,ids:p.ids.filter(id=>(PROP_CURATED_STRATEGIES as readonly string[]).includes(id))}:p).filter(p=>p.ids.length>0);
}
/** Released candidate lineups. Existing defaults remain independently selectable. */
export function executionCandidatePresets(provider:string,mode:string,available:readonly string[],environment?:string){
 const tier=accountTierPreset(provider,mode);
 const phase3=provider.toUpperCase().startsWith('MT5')?phase3ForexRules().filter(r=>r.modes?.includes(mode)&&available.includes(r.id)).map(r=>({id:r.id,label:r.label+' (measured release)',ids:[r.id]})):[];
 const cryptoDaily='crypto.execution-daily-channel', cryptoVwap='crypto.execution-vwap-trend-pullback';
 const continuation='crypto.m1-swing-continuation-4h-v1';
 const [primary]=PERSONAL_CRYPTO_DEFAULT_STRATEGIES;
 const standardSwing=available.includes(continuation)&&['demo','testnet'].includes(environment??'')
  ?[{id:'crypto-standard-swing-demo',label:'Crypto Personal · 4H pullback + continuation demo',ids:[primary,continuation]}]:[];
 const fxTrend='forex.execution-h1-trend-m15-pullback', fxRange='forex.execution-london-failed-breakout';
 const goldTrend='gold.execution-dollar-confirmed-pullback';
 const choices=tier==='CRYPTO_PERSONAL'?[
  ...CUSTOM_CRYPTO_RULES.filter(r=>r.mode==='PERSONAL'&&['demo','testnet'].includes(environment??'')).map(r=>({id:r.id,label:r.label+' (measured demo only)',ids:[r.id]})),
  ...(['demo','testnet'].includes(environment??'')?[{id:'crypto-expanded-20-demo',label:'Crypto Personal · H4 / 20 assets (measured demo only)',ids:[EXPANDED_GROWTH_20_ID]},{id:'crypto-expanded-growth-demo',label:'Crypto Personal · H4 / 10 assets (measured demo only)',ids:[EXPANDED_GROWTH_ID]}]:[]),
  {id:'crypto-standard-candidates',label:'Crypto · daily breakout candidate',ids:[cryptoDaily]},
  {id:'crypto-aggressive-candidates',label:'Crypto Personal · VWAP intraday candidate',ids:[cryptoVwap]},

 ]:tier==='FOREX_PERSONAL'?[
  {id:'forex-standard-candidates',label:'Forex & Gold Standard · trend candidates',ids:[fxTrend,goldTrend]},
  {id:'forex-aggressive-candidates',label:'Forex & Gold Aggressive · session and trend candidates',ids:[fxTrend,fxRange,goldTrend]},
  {id:'forex-turbo-candidates',label:'Forex Turbo · five-minute scalp candidate',ids:['forex.execution-session-first-pullback-scalp']},
  {id:'gold-scalp-candidates',label:'Gold · scanner-based five-minute scalp candidate',ids:['gold.execution-session-first-pullback-scalp']},
 ]:tier==='PROP_CHALLENGE_PASS'||tier==='PROP_FUNDED_INCOME'?[
  {id:'prop-session-candidates',label:tier==='PROP_CHALLENGE_PASS'?'Prop Challenge · session candidates':'Prop Funded · session candidates',ids:[fxTrend,fxRange,goldTrend]},
 ]:[];
 const custom=['demo','testnet'].includes(environment??'')&&['BINANCE','BYBIT'].includes(provider.toUpperCase())?CUSTOM_CRYPTO_PROFILES.filter(p=>p.mode===mode&&available.includes(p.id)).map(p=>({id:p.id,label:p.label,ids:[p.id]})):[];
 return [
  ...phase3,
  ...custom,
  ...(tier==='CRYPTO_PERSONAL'?standardSwing:[]),
  ...personalCryptoAggressiveDemoLineups(provider,environment??'',mode,available),
  ...choices.map(p=>({...p,ids:p.ids.filter(id=>available.includes(id))})).filter(p=>p.ids.length),
 ];
}

const friendlyNames:Record<string,string>={
 [GOLD_RSI_TRAILING]:'Gold RSI trailing · 15m · one ATR after 2R',
 'gold.frontier-compression-15-24-1.5-5-h96':'Gold compression · 15m · 5R · up to 24h',
 'crypto.launch-trend-pullback-48-1.5-5':'Crypto trend pullback · 1.5 ATR / 5R',
 'crypto.launch-trend-pullback-48-2-3-h72':'Crypto trend pullback · 2 ATR / 3R',
 'crypto.launch-rsi2-48-3-3-h72':'Crypto RSI reversal · 3 ATR / 3R',
 'crypto.native-vwap-reclaim-5-24-2-1.5-dogeusdt-h12-v0.006':'DOGE VWAP reclaim · 5m · 1.5R',
 'crypto.native-failed-breakout-15-48-3-1.5-ltcusdt-h24-v0.006':'LTC failed breakout · 15m · 1.5R',
 'gold.native-momentum-15-48-2-5':'Gold momentum · 15m · 5R',
 'gold.native-momentum-60-24-2-5':'Gold momentum · 1h · 5R',
 'gold.native-band-reentry-15-48-3-5':'Gold range re-entry · 15m · 5R',
 'forex.native-band-reentry-60-12-2-5':'USDJPY range re-entry · 1h · 5R',
 'forex.native-sweep-retest-60-16-2-5-usdjpy-h72':'USDJPY sweep & retest · 1h · 5R',
 'forex.native-squeeze-15-48-2-3-usdjpy-h12':'USDJPY compression breakout · 15m · 3R',
 'forex.native-rsi2-15-48-2-5-gbpusd-h24-v0.0008':'GBPUSD RSI reversal · 15m · 5R',
};
export function executionStrategyDisplayName(id:string,fallback:string){const p=strategyPlacement(id);return (friendlyNames[id]??fallback)+(p?' · '+({CORE:'Core',ALTERNATIVE:'Alternative',PAUSED:'Paused',REBUILD:'Development'}[p.status]):'');}
export function executionStrategyEvidence(id:string){return EXECUTION_CANONICAL_REVIEWS.find(r=>r.strategyId===id)??null;}
