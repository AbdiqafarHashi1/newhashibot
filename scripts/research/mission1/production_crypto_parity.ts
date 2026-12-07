/** Actual production functions, simulated store/account facts. Never a release grant. */
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {watchedStrategyCatalog} from '../../../supabase/functions/_shared/watched-strategy-catalog.ts';
import {discoverWatchedStrategies} from '../../../supabase/functions/_shared/watched-strategy-discovery.ts';
import {admitConditionalBatch} from '../../../supabase/functions/_shared/conditional-signal-runtime.ts';
import {advanceConditionalSetup} from '../../../supabase/functions/_shared/conditional-signal-service.ts';
import {watchedCryptoInstrument,watchedHistoryBars} from '../../../supabase/functions/_shared/strategy-runtime-parameters.ts';
import {DEFAULT_BINANCE_PERSONAL_POLICY} from '../../../supabase/functions/_shared/account-execution-brain/contracts.ts';
import {BinancePersonalBrain} from '../../../supabase/functions/_shared/account-execution-brain/binance-personal-brain.ts';
import {assertVipStrategy} from '../../../supabase/functions/_shared/vip-signal-policy.ts';
import {renderCanonicalVipSignal} from '../../../supabase/functions/_shared/telegram-product.ts';
import {gunzipSync} from 'node:zlib';
import {evaluateAccountSignal} from '../../../supabase/functions/_shared/account-policy-authority.ts';
import {eligibility as fixtureEligibility} from '../../../tests/operations/support/accountPolicyFixture.ts';
import type {AccountExecutionContext,SignalContract} from '../../../supabase/functions/_shared/account-execution-brain/types.ts';
import type {StrategyCandle,StrategyDefinition} from '../../../supabase/functions/_shared/professional-strategies.ts';
const PRIMARY='crypto.launch-trend-pullback-48-1.5-5',CONT='crypto.m1-swing-continuation-4h-v1';
const data=JSON.parse(readFileSync('.tmp/personal-crypto-input.json','utf8'));
const old=JSON.parse(gunzipSync(readFileSync('docs/research/personal-edge-20261127/fresh-crypto-signals.json.gz')).toString());
const next=JSON.parse(gunzipSync(readFileSync('docs/research/mission1-20261202/crypto-candidate-signals.json.gz')).toString());
const raw=[...old.signals.filter((s:any)=>s.strategy_id===PRIMARY),...next.signals.filter((s:any)=>s.strategy_id===CONT)];
const catalogue=watchedStrategyCatalog(),ids=[PRIMARY,CONT];
const baseline=ids.map(id=>{const d=catalogue.find(d=>d.id===id)!;return {id,present:!!d,lifecycle:d?.lifecycle,enabled:d?.config.enabled,vipAllowlist:(()=>{try{assertVipStrategy(id);return true;}catch{return false;}})()};});
const definitions:StrategyDefinition[]=ids.map(id=>{const d=catalogue.find(d=>d.id===id)!;return {...d,lifecycle:'ENABLED',publicationMode:'SHADOW',config:{...d.config,enabled:true,config_source:'research_authorization:v1:'+'a'.repeat(64),params:{entry_engine_version:1}}};});
const frames:Record<string,StrategyCandle[]>={};
for(const symbol of Object.keys(data.frames))frames[symbol]=data.frames[symbol]['4h'].map((r:any)=>({symbol,market_type:'crypto',timeframe:'4h',open_time:new Date(r.t).toISOString(),open:r.o,high:r.h,low:r.l,close:r.c,volume:r.v,quote_volume:r.qv,source:'BINANCE_USDM_PUBLIC_API',instrument_type:'USDT_PERPETUAL'}));
const brain=new BinancePersonalBrain(),policy=DEFAULT_BINANCE_PERSONAL_POLICY;
function account(at:number):AccountExecutionContext{return {account_id:'PARITY_FAKE_ACCOUNT',user_id:'PARITY_FAKE_OWNER',provider:'BINANCE',account_type:'PERSONAL',environment:'TESTNET',balance:500,equity:500,free_margin:500,used_margin:0,leverage:10,open_positions:[],exposure:{total_notional_usd:0,total_open_risk_usd:0,total_open_risk_pct:0,active_position_count:0,positions_by_symbol:{}},daily_drawdown:{starting_balance:500,peak_equity:500,current_drawdown_amount:0,current_drawdown_pct:0,max_allowed_pct:5,is_violated:false},total_drawdown:{initial_balance:500,high_water_mark:500,current_drawdown_amount:0,current_drawdown_pct:0,max_allowed_pct:15,is_violated:false},risk_profile:{max_risk_per_trade_pct:1,max_open_risk_pct:3,max_leverage:20,min_notional_usd:5},prop_rules:{daily_loss_cap_pct:5,total_trailing_drawdown_cap_pct:15,news_trading_allowed:true,weekend_holding_allowed:true,min_trading_days:0,current_trading_days:0,breach_status:'HEALTHY'},session_state:{is_session_open:true,active_session_name:'24/7',current_time_utc:new Date(at).toISOString()},news_state:{in_high_impact_news_window:false,news_event_title:null,minutes_to_news:null,minutes_after_news:null},runtime_health:{is_healthy:true,last_heartbeat_at:new Date(at).toISOString(),bridge_status:'CONNECTED',error_count_last_hour:0},updated_at:new Date(at).toISOString()};}
const observations:any[]=[],proposals=new Map<number,any[]>(),counts:Record<string,number>={};
for(const signal of raw) {
 const rows=frames[signal.symbol].filter(r=>Date.parse(r.open_time)+14400000<=signal.at);
 const d=definitions.find(d=>d.id===signal.strategy_id)!;
 const legacy=d.evaluate({symbol:signal.symbol,market:'crypto',timeframe:'4h',candles:rows,evaluated_at:new Date(signal.at).toISOString()} as any);
 if(legacy.status!=='candidate'||(legacy.direction==='buy'?1:-1)!==signal.side||![[legacy.entry_low,signal.reference],[legacy.stop_loss,signal.stop],[legacy.tp1,signal.tp1],[legacy.tp2,signal.target]].every(([a,b])=>Math.abs(a-b)<=Math.max(1e-10,Math.abs(b)*1e-12)))throw Error('RETAINED_ENTRY_GEOMETRY_CHANGED');
 const found=discoverWatchedStrategies({definitions:[d],symbol:signal.symbol,tf:'4h',rows,now:signal.at});
 const o=found.observations[0],proposal=found.setups[0];counts[o.reason]=(counts[o.reason]??0)+1;
 if(o.evidence.raw_candidate!==true)throw Error('RETAINED_ENTRY_CHANGED');
 observations.push({id:signal.strategy_id,symbol:signal.symbol,at:signal.at,raw_candidate:true,decision:o.decision,reason:o.reason,admission_rejections:o.evidence.setup_admission_rejections,execution_eligible:proposal?.entryDecision?.executionEligible??false});
 if(proposal){const group=proposals.get(signal.at)??[];group.push(proposal);proposals.set(signal.at,group);}
}
const admitted:any[]=[],rejected:any[]=[];
for(const [at,candidates] of proposals)await admitConditionalBatch({open:async()=>[],expire:async()=>0,save:async()=>true,admit:async(s:any)=>{admitted.push(s);return true;},rejected:async(s:any,reason:string)=>{rejected.push({id:s.id,reason});}},candidates,at);
const brainCases:any[]=[],lifecycles:any[]=[],authorityCases:any[]=[];
for(const s of admitted) {
 const at=Date.parse(s.sourceClose),signal:SignalContract={signal_id:s.id,symbol:s.symbol,market_type:'crypto',direction:s.side==='buy'?'BUY':'SELL',entry_price:s.trigger,stop_loss:s.stop,tp1:s.tp1,tp2:s.tp2,confidence_score:s.score,grade:'A',strategy_id:s.strategy,timeframe:s.timeframe,created_at:s.sourceClose};
 const ctx=account(at),decision=brain.evaluateSignal(signal,ctx,policy),management=brain.createTradeManagementPlan(decision,signal,ctx);
 const blocked=brain.evaluateSignal(signal,{...ctx,exposure:{...ctx.exposure,active_position_count:5},open_positions:Array.from({length:5},(_,i)=>({symbol:'OTHER'+i})) as any},policy);
 brainCases.push({strategy:s.strategy,symbol:s.symbol,at,flat_account_decision:decision.decision_code,position_cap_decision:blocked.decision_code,management:management?{tp1_percent:management.tp1_policy.exit_pct,tp2_percent:management.tp2_policy.exit_pct,break_even_rr:management.breakeven_policy.trigger_rr,trailing:management.trailing_policy.type,max_holding_hours:management.timeout_policy.max_holding_hours}:null});
 const authorityInput:any={historicalResearch:true,signal,account:{id:ctx.account_id,immutableIdentity:'historical:PARITY_ONLY',customerId:'isolated-research-customer',provider:'BINANCE',accountType:'PERSONAL',active:true,executionEnabled:true,runtimeControl:'START',policyProfileId:policy.policy_id,policyVersion:policy.policy_version,credentialRef:'PARITY_NO_CREDENTIAL'},context:{...ctx,user_id:'isolated-research-customer',environment:'DEMO'},basePolicy:policy,configuration:{preset:'BALANCED',allowedSymbols:[signal.symbol],allowedStrategies:[signal.strategy_id],allowedSessions:['24/7']},entitlement:{state:'ACTIVE',expiresAt:null},product:'CRYPTO_PERSONAL',eligibility:{...fixtureEligibility('CRYPTO_PERSONAL'),market:'CRYPTO'},evaluatedAt:s.sourceClose};
 const variants={scoped:authorityInput,expired:{...authorityInput,entitlement:{state:'EXPIRED',expiresAt:'2000-01-01T00:00:00Z'}},wrong_owner:{...authorityInput,context:{...ctx,user_id:'OTHER_OWNER',environment:'DEMO'}},duplicate:{...authorityInput,duplicateSignalForAccount:true}};
 authorityCases.push({strategy:s.strategy,symbol:s.symbol,cases:Object.fromEntries(Object.entries(variants).map(([label,input])=>{try{const r=evaluateAccountSignal(input as any);return [label,{decision:r.decision,reasons:r.reasonCodes,authorized_risk_pct:r.authorizedRiskPct}];}catch(e){return [label,{decision:'REJECTED_INPUT',reasons:[(e as Error).message],authorized_risk_pct:0}];}}))});
 if(s.status==='ACTIVE') {
  const sign=s.side==='buy'?1:-1,entry=s.fill??s.trigger,risk=Math.abs(entry-s.stop),t=Date.parse(s.lastBar)+14400000;
  const b:StrategyCandle={symbol:s.symbol,market_type:'crypto',timeframe:'4h',open_time:new Date(t).toISOString(),open:entry,close:s.tp2,high:sign===1?s.tp2:entry+risk*.1,low:sign===-1?s.tp2:entry-risk*.1,volume:1,source:s.source,instrument_type:'USDT_PERPETUAL'};
  const closed=advanceConditionalSetup(s,b);
  lifecycles.push({strategy:s.strategy,tp1_equals_tp2:s.tp1===s.tp2,partial_fraction:s.management.partialFraction,status:closed.status,result:closed.result,net_r:closed.netR});
 }
}
const vip:any[]=[];
for(const id of ids) {try {const s=raw.find((s:any)=>s.strategy_id===id)!;const text=renderCanonicalVipSignal({signal_id:'PARITY_ONLY',market:'crypto',symbol:s.symbol,direction:s.side===1?'BUY':'SELL',occurred_at:new Date(s.at).toISOString(),entry_low:s.reference,entry_high:s.reference,stop_loss:s.stop,targets:[s.target],strategy:id});vip.push({id,rendered:true,subscriber_break_even_checkpoint:text.includes('1.5R')});}catch(e){vip.push({id,rendered:false,reason:(e as Error).message});}}
const payload={scope:'Production pure-function replay with research-only authorization, simulated store/account facts, no native DB admission or provider execution',baseline_without_release:baseline,raw_entry_equalities:observations.length,observations,discovery_reasons:counts,arbitration:{proposals:[...proposals.values()].reduce((n,s)=>n+s.length,0),admitted:admitted.length,rejected},research_execution_eligible:observations.filter(o=>o.execution_eligible).length,brain_policy:policy,brain_cases:brainCases,account_authority_cases:authorityCases,lifecycle_cases:lifecycles,vip,route:definitions.map(d=>({id:d.id,instrument:watchedCryptoInstrument([d],'BTCUSDT','4h'),history_bars:watchedHistoryBars([d],'BTCUSDT','4h')})),limitations:['No actual server-owned release, SQL admission races, Telegram transport or provider fills verified. Ownership/subscription/duplicate cases are simulated facts passed through actual authority.','Account policy checks are explicit isolated contexts, not continuous-account sizing/management parity.','Research eligibility cannot authorize execution.','The account-brain management helper differs from full-position targets and192/36bar tested holds; usage of that helper in actual dispatch was not established. VIP1.5R break-even guidance differs from unchanged automated exits.']};
mkdirSync('docs/research/mission1-qualification-b-20261202',{recursive:true});writeFileSync('docs/research/mission1-qualification-b-20261202/production-parity.json',JSON.stringify(payload,null,2)+'\n');
console.log(JSON.stringify({baseline,raw:observations.length,proposals:payload.arbitration.proposals,admitted:admitted.length,research_execution_eligible:payload.research_execution_eligible,reasons:counts,vip,brain_cases:brainCases.length,lifecycle:lifecycles.length}));
