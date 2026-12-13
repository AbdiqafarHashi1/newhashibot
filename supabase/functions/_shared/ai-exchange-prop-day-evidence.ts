import type {AiNativeLedgerScope,AiNativeLedgerArchive} from './ai-native-ledger-archive.ts';
import type {AccountObjectiveProgramTerms} from './account-objective-evidence.ts';
import {CFT_BYBIT_PROGRAM} from './crypto-prop-program-binding.ts';

export interface AiExchangePropDayEvidence {
 schema:'ai-exchange-prop-day-evidence/v1';programId:typeof CFT_BYBIT_PROGRAM;
 scope:AiNativeLedgerScope;archiveId:string;archiveVersion:number;receiptId:string;observedAt:string;
 sourceReference:string;profileRevision:string;programInitialBalance:number;
 dailyResetUtcMinutes:number;tradingDayResetUtcMinutes:number;dailyLossBasis:'INITIAL_BALANCE'|'RESET_BALANCE';dailyLossPct:number;
 resetAt:string;resetBalance:number;balance:number;cashChangeSinceReset:number;dailyFloorAmount:number;
 providerDayAtStart:string;providerDayAtObservation:string;entryDayIds:string[];qualifyingDayIds:string[];
 tradingDayBasis:'ENTRY_DAY'|'PROFITABLE_DAY';
}
const DAY=86_400_000;
const time=(v:unknown)=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(v)?Date.parse(v):NaN;
const number=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<1e12;
const same=(a:number,b:number)=>Math.abs(a-b)<=Math.max(1e-7,Math.abs(b)*1e-10);
const offset=(v:unknown):v is number=>typeof v==='number'&&Number.isInteger(v)&&v>=0&&v<1440;
export const exchangePropDay=(at:string,minutes:number)=>new Date(time(at)-minutes*60_000).toISOString().slice(0,10);

/** Parse only a service-side projection over the exact, wallet-reconciled
 * archive. A selected firm name or a UTC-midnight snapshot is not reset proof. */
export function parseAiExchangePropDayEvidence(value:unknown,expected:{scope:AiNativeLedgerScope;archive:AiNativeLedgerArchive;terms:AccountObjectiveProgramTerms;programInitialBalance:number;now:number}):AiExchangePropDayEvidence {
 const fail=()=>{throw Error('AI_EXCHANGE_PROP_DAY_EVIDENCE_REQUIRED');};
 if(!value||typeof value!=='object'||Array.isArray(value))return fail();
 const v=value as AiExchangePropDayEvidence,{scope:s,archive:a,terms:t}=expected;
 const daily=t.dailyResetUtcMinutes,trading=t.tradingDayResetUtcMinutes;
 if(!offset(daily)||!offset(trading)||!['INITIAL_BALANCE','RESET_BALANCE'].includes(String(t.dailyLossBasis))||
  !number(t.dailyLossPct)||t.dailyLossPct<=0||t.dailyLossPct>=100||!number(expected.programInitialBalance)||expected.programInitialBalance<=0||
  !Number.isFinite(expected.now)||s.provider!=='BYBIT'||!['DEMO','LIVE'].includes(s.environment)||a.state!=='READY'||
  v.schema!=='ai-exchange-prop-day-evidence/v1'||v.programId!==CFT_BYBIT_PROGRAM||!v.scope||
  v.archiveId!==a.archiveId||v.archiveVersion!==a.version||v.receiptId!==a.receiptId||
  v.sourceReference!==t.sourceReference||v.profileRevision!==t.profileRevision||v.programInitialBalance!==expected.programInitialBalance||
  v.dailyResetUtcMinutes!==daily||v.tradingDayResetUtcMinutes!==trading||v.dailyLossBasis!==t.dailyLossBasis||v.dailyLossPct!==t.dailyLossPct||
  v.tradingDayBasis!==t.tradingDayBasis)return fail();
 const scopeKeys=['executionAccountId','customerId','provider','environment','providerAccountId','providerAccountIdentity','executionInstanceId','credentialRef','accountPolicyVersion','baselineId','currency'] as const;
 if(scopeKeys.some(k=>v.scope[k]!==s[k])||v.scope.baselineBalance!==s.baselineBalance||time(v.scope.baselineAt)!==time(s.baselineAt))return fail();
 const observed=time(v.observedAt),reset=Math.floor((observed-daily*60_000)/DAY)*DAY+daily*60_000;
 if(!Number.isFinite(observed)||observed>expected.now||expected.now-observed>60_000||observed!==time(a.through)||observed!==time(a.reconciledThrough)||observed!==time(a.highWaterThrough)||
  time(v.resetAt)!==reset||time(s.baselineAt)>reset||v.providerDayAtStart!==exchangePropDay(s.baselineAt,trading)||v.providerDayAtObservation!==exchangePropDay(v.observedAt,trading))return fail();
 const totals=a.totals,balance=s.baselineBalance+totals.netRealizedTradingProfitAmount+totals.depositsAmount-totals.withdrawalsAmount+totals.nonTradingAdjustmentsAmount;
 if(![v.balance,v.resetBalance,v.cashChangeSinceReset,v.dailyFloorAmount].every(number)||v.balance<=0||v.resetBalance<=0||
  !same(v.balance,balance)||!same(v.resetBalance+v.cashChangeSinceReset,v.balance)||
  !same(v.dailyFloorAmount,v.resetBalance-(t.dailyLossBasis==='RESET_BALANCE'?v.resetBalance:expected.programInitialBalance)*t.dailyLossPct/100))return fail();
 for(const days of [v.entryDayIds,v.qualifyingDayIds])if(!Array.isArray(days)||days.length>10000||new Set(days).size!==days.length||days.some((d,i)=>
  typeof d!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(d)||!Number.isFinite(Date.parse(d+'T00:00:00Z'))||new Date(d+'T00:00:00Z').toISOString().slice(0,10)!==d||
  d<v.providerDayAtStart||d>v.providerDayAtObservation||(i>0&&days[i-1]>=d)))return fail();
 if(v.tradingDayBasis==='ENTRY_DAY'&&JSON.stringify(v.entryDayIds)!==JSON.stringify(v.qualifyingDayIds))return fail();
 return structuredClone(v);
}
