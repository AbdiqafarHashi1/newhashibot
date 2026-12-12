import {EXPANDED_GROWTH_20_ID,EXPANDED_GROWTH_20_SYMBOLS} from './crypto-expanded-growth.ts';

/** Evidence metadata only. This catalog grants no release, risk or order authority.
 * A retained entry recipe is not a runtime-equivalent account configuration. */
export const EXECUTION_REFERENCE_VERSION='execution-reference/2026-12-12' as const;
export const RETAINED_GOLD_H1_ID='forex.custom-replacement-gold-rsi-h1-v1';
const root='docs/research/execution-breadth-20261212';

export const RETAINED_EXECUTION_REFERENCES={
 CRYPTO_H4_20:{
  key:'CRYPTO_H4_20',version:EXECUTION_REFERENCE_VERSION,
  label:'Crypto Personal · retained H4 reference · 20 assets',
  strategyIds:[EXPANDED_GROWTH_20_ID],symbols:[...EXPANDED_GROWTH_20_SYMBOLS],
  objectiveStatus:'FULL_PERFORMANCE_GOALS_NOT_REACHED',
  evidence:[`${root}/restored-evidence/manifest.json`,`${root}/crypto/mode-scorecard.json`,`${root}/RESEARCH-REVIEW.md`],
  evidenceIdentity:{sourceCommit:'f7c3d6c7de75883fe03d80844ba2f54c463a4788',
   original2025Sha256:'ac0e8039128153b46b1ac4fa9460d78016a5cb04735c83c8c6550f6def1d3745',
   original2026Sha256:'ecb80e39aba0dc6d7a3ee39d386df49507df43fd184cb62a1bedb901c6803b31'},
  studySettings:{riskBasis:'EQUITY',fixedRiskPct:1,maxConcurrentPositions:2,maxOpenRiskPct:4,
   dailyGuardPct:6,peakEquityGuardPct:20,initialBalanceGuardPct:20,
   aggregateNotionalMultiple:3,remainingLossHeadroomUsePct:90,maxEntryGapRiskMultiple:.35,
   minimumNetRewardRisk:.35,fullTargetR:5,maxHoldingH4Bars:192},
  runtimeParity:'ENTRY_RECIPE_ONLY',riskPolicyApplied:false,
  policyDifferences:['Dynamic House-Money sizing and guards','Weekend universe and risk rotation',
   'Peak versus initial-balance drawdown basis','Balance versus equity sizing and portfolio notional',
   'Canonical exit management and actual provider fills'],
 },
 GOLD_H1:{
  key:'GOLD_H1',version:EXECUTION_REFERENCE_VERSION,
  label:'Forex & Gold · retained Gold H1 reference',
  strategyIds:[RETAINED_GOLD_H1_ID],symbols:['XAUUSD'],
  objectiveStatus:'FULL_PERFORMANCE_GOALS_NOT_REACHED',
  evidence:[`${root}/forex/wired-baseline.json`,`${root}/forex/mode-scorecard.json`,`${root}/RESEARCH-REVIEW.md`],
  studySettings:{accountSettings:'SEE_MODE_SPECIFIC_SCORECARD',universe:'GOLD_ONLY',entryFrame:'1h'},
  runtimeParity:'ENTRY_RECIPE_ONLY',riskPolicyApplied:false,
  policyDifferences:['Mode-specific risk and slot limits','Dynamic House-Money sizing',
   'Account leverage, lot floors, commissions and broker financing',
   'Provider program, daily reset, calendar and payout evidence'],
 },
} as const;

/** Retained next-best entry selections. Current immutable account-scoped release
 * approval is still required before these can replace a tier's legacy default. */
export function executionResearchReference(provider:string,mode:string){
 const p=provider.toUpperCase();
 if(['BINANCE','BYBIT'].includes(p)&&mode==='PERSONAL')return RETAINED_EXECUTION_REFERENCES.CRYPTO_H4_20;
 if((['MT5','MT5_PERSONAL'].includes(p)&&mode==='PERSONAL')||
    (['MT5','MT5_PROP'].includes(p)&&['PROP_EVALUATION','PROP_FUNDED','PROP_INSTANT'].includes(mode)))
  return RETAINED_EXECUTION_REFERENCES.GOLD_H1;
 return null;
}

export function approvedRetainedDefault(provider:string,mode:string,available:ReadonlySet<string>,ownerApprovedIds:readonly string[]){
 const reference=executionResearchReference(provider,mode);
 return reference&&reference.strategyIds.every(id=>available.has(id)&&ownerApprovedIds.includes(id))
  ?[...reference.strategyIds]:[];
}
