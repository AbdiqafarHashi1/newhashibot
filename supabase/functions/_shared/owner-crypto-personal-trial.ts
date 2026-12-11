/** Owner-only experimental Personal strategy catalogue; no profitability release is implied.
 * Native Bybit transport, separate from the prop profile and commercial qualification.
 */
import {CUSTOM_CRYPTO_RULES,customCryptoRule,evaluateCustomCrypto as v1} from './crypto-custom-strategies.ts';
import {CUSTOM_CRYPTO_PROFILES,customCryptoProfile,evaluateCustomCrypto as v2} from './crypto-custom-mode-v2.ts';
import {expandedGrowthDefinitions,EXPANDED_GROWTH_ID,EXPANDED_GROWTH_20_ID} from './crypto-expanded-growth.ts';
import {launchStrategyDefinitions} from './launch-strategy-families.ts';
import type {StrategyEvaluationContext,LegacyStrategyResult} from './professional-strategies.ts';
const core='crypto.launch-trend-pullback-48-1.5-5';
const old=[...expandedGrowthDefinitions(),...launchStrategyDefinitions().filter(d=>d.id===core)];
export const OWNER_PERSONAL_TRIAL='OWNER_CRYPTO_PERSONAL_TRIAL';
const widths:Record<string,number>={'5m':300000,'15m':900000,'1h':3600000,'4h':14400000};
export function ownerPersonalChoices(){
 return [...CUSTOM_CRYPTO_RULES.filter(x=>x.mode==='PERSONAL').map(x=>({id:x.id,label:x.label+' · V1',tf:x.tf,higher:x.higher,symbols:[...x.symbols],reward:x.rr,first:x.rr,hold:x.hold,bars:240})),
 ...CUSTOM_CRYPTO_PROFILES.filter(x=>x.mode==='PERSONAL').map(x=>({id:x.id,label:x.label+' · V2',tf:x.tf,higher:x.higher,symbols:[...x.symbols],reward:x.reward,first:x.firstReward,hold:x.hold,bars:240})),
 ...old.map(d=>({id:d.id,label:d.id===EXPANDED_GROWTH_20_ID?'H4 pullback · 20 assets':d.id===EXPANDED_GROWTH_ID?'H4 pullback · 10 assets':'H4 pullback · original 3 assets',tf:'4h',higher:'4h',symbols:d.id===core?['BTCUSDT','ETHUSDT','SOLUSDT']:[...d.config.allowed_symbols],reward:5,first:5,hold:d.config.max_bars_in_trade,bars:960}))];
}
export const ownerPersonalChoice=(id:string)=>ownerPersonalChoices().find(x=>x.id===id);
export function ownerPersonalProfile(a:any){
 const r=a.policy_overrides?.owner_crypto_personal_trial;
 if(a.provider!=='bybit'||!['demo','live'].includes(a.environment)||a.account_mode!=='PERSONAL'||r?.bundle!==OWNER_PERSONAL_TRIAL||r.customer_id!==a.customer_id||r.execution_account_id!==a.id||r.policy_version!==a.policy_version||!r.profile_revision||!Array.isArray(r.strategy_lineup)||!r.strategy_lineup.length||r.strategy_lineup.some((id:string)=>!ownerPersonalChoice(id)))return null;
 return r;
}
export function validateOwnerPersonalTrial(a:any,actor:string,ids:unknown,risk:unknown){
 if(a.provider!=='bybit'||!['demo','live'].includes(a.environment)||a.account_mode!=='PERSONAL'||actor!==a.customer_id)throw Error('OWNER_BYBIT_PERSONAL_REQUIRED');
 if(!Array.isArray(ids)||!ids.length||ids.length>7||new Set(ids).size!==ids.length||ids.some(id=>typeof id!=='string'||!ownerPersonalChoice(id)))throw Error('OWNER_PERSONAL_LINEUP_REQUIRED');
 if(typeof risk!=='number'||!Number.isFinite(risk)||risk<.1||risk>(a.environment==='live'?.25:2))throw Error('OWNER_PERSONAL_RISK_LIMIT');
 return {bundle:OWNER_PERSONAL_TRIAL,strategy_lineup:ids,risk_pct:risk};
}
export function evaluateOwnerPersonal(id:string,ctx:StrategyEvaluationContext):LegacyStrategyResult|null{
 const c=ownerPersonalChoice(id);
 if(!c||!c.symbols.includes(ctx.symbol)||ctx.timeframe!==c.tf)return null;
 return customCryptoProfile(id)?v2(id,ctx):customCryptoRule(id)?v1(id,ctx):old.find(d=>d.id===id)!.evaluate(ctx);
}
export function ownerPersonalSignalAllowed(a:any,s:any){
 const p=ownerPersonalProfile(a),c=ownerPersonalChoice(String(s?.engine));
 return !!p&&!!c&&p.strategy_lineup.includes(c.id)&&s.owner_personal_trial===true&&s.custom_version===c.id&&c.symbols.includes(s.symbol)&&s.fillRelative===false&&s.rewardR===c.reward&&Math.abs(Number(s.firstRewardR)-c.first)<1e-7&&s.maximumHoldMs===c.hold*widths[c.tf];
}
export type PersonalFacts={equity:number;balance:number;startingBalance:number;dayOpenBalance:number;peakEquity:number;openStopRiskCash:number;grossNotional:number;pendingEntries:number;openSymbols:string[]};
export function ownerPersonalRisk(p:any,s:PersonalFacts){
 if(![s.equity,s.balance,s.startingBalance,s.dayOpenBalance,s.peakEquity,s.grossNotional,s.openStopRiskCash].every(Number.isFinite)||Math.min(s.equity,s.balance,s.startingBalance,s.dayOpenBalance,s.peakEquity)<=0||s.openStopRiskCash<0||s.grossNotional<0)throw Error('OWNER_PERSONAL_RISK_EVIDENCE_REQUIRED');
 const floor=Math.max(.8*s.startingBalance,.8*s.peakEquity,.94*s.dayOpenBalance);
 if(s.equity<=floor)return {action:'FLATTEN' as const,reason:s.equity<=Math.max(.8*s.startingBalance,.8*s.peakEquity)?'PERSONAL_DRAWDOWN_GUARD':'PERSONAL_DAILY_GUARD',risk:0};
 if(s.pendingEntries>0||s.openSymbols.length>=2)return {action:'HOLD' as const,reason:'PERSONAL_SLOT_OR_RECONCILIATION',risk:0};
 const risk=Math.max(0,Math.min(Number(p.risk_pct)/100,(.9*(s.equity-floor)-s.openStopRiskCash)/s.equity,(.04*s.equity-s.openStopRiskCash)/s.equity));
 return {action:risk>0?'ENTER' as const:'HOLD' as const,reason:risk>0?'PERSONAL_ENTRY_ALLOWED':'PERSONAL_HEADROOM',risk};
}
export function planOwnerPersonalEntry(a:any,s:any,f:PersonalFacts,risk:number){
 if(!ownerPersonalSignalAllowed(a,s)||f.openSymbols.includes(s.symbol)||f.openSymbols.length>=2||![s.reference,s.stop,risk].every(Number.isFinite)||s.reference<=0||s.stop<=0||risk<=0||![1,-1].includes(s.side))return null;
 const c=ownerPersonalChoice(s.engine)!,side=s.side as 1|-1,fill=s.reference*(1+side*.0005),stop=s.stop;
 const stopped=stop*(1-side*.0005),distance=side*(fill-stopped)+.0006*(fill+stopped);
 if(side*(fill-stop)<=0||distance<=0)return null;
 const quantity=Math.min(f.equity*risk/distance,(3*f.equity-f.grossNotional)/fill);
 if(!(quantity>0))return null;
 return {symbol:String(s.symbol),engine:c.id,side,reference:Number(s.reference),fill,stop,quantity,risk,takeProfit:fill+side*c.reward*Math.abs(fill-stop),runner:false,reward:c.reward,firstReward:c.first,partial:c.first<c.reward,maximumHoldMs:c.hold*widths[c.tf]};
}
