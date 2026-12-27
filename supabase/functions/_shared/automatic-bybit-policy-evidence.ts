import {bybitReadAttempts} from './bybit-demo-read.ts';
import {aiDemoSignalMirrorScope} from './ai-demo-signal-mirror.ts';
import {currentEntryTracking,acceptsEntryTracking} from './demo-entry-evidence.ts';
import {verifiedBybitRead} from './bybit-signed-settings.ts';
import {readBybitPositionPages} from './bybit-position-pages.ts';
import {internalDemoPropForAccount,internalDemoTerms} from './internal-demo-prop.ts';
import {providerEnvironmentContract} from './provider-environment.ts';
import {cryptoPropProgramMatchesProvider} from './crypto-prop-program-binding.ts';
import {observedBybitQuoteConversion} from './bybit-wallet-valuation.ts';
import type {AccountExecutionContext,AccountPolicy} from './account-execution-brain/types.ts';
import type {CryptoContractSpecification} from './professional-capital-allocation.ts';
import {assertCompleteProductionContext,recordObservedAccountPolicyEvidence} from './observed-account-policy-evidence.ts';
import {observedFinancialNumber} from './provider-snapshot-admission.ts';
import {normalizedQuery,signBybitV5Get} from './bybit-v5-auth.ts';
import {isAiExecutionSelected,parseAiExecutionAccountPolicy} from './ai-execution-account-policy.ts';
import {assembleAiNativeAccountEvidence} from './ai-native-account-evidence.ts';
import {observedAiBybitWallet,observedAiCryptoPositions,classifyAiCryptoOrders,readAiCryptoNativeInputs,deriveCryptoAiNativeLedger,readAiTrackedProtectionOrders,verifiedAiBaselineCredit,verifiedAiExchangePropDay,type AiCryptoNativeInputs} from './crypto-ai-objective-evidence.ts';
import {isAccountObjectiveProgramTerms} from './account-objective-evidence.ts';
import {isHyroInstantRules,HYRO_INSTANT_TERMS,reviewHyroInstant} from './hyro-instant-program.ts';
import {refreshHyroInstantReview} from './hyro-instant-evidence.ts';
const positive=(v:unknown,name:string)=>{const n=observedFinancialNumber(v,name);if(n<=0)throw Error(`POSITIVE_${name}_REQUIRED`);return n};
const fresh=(at:string,now:number)=>Number.isFinite(Date.parse(at))&&Date.parse(at)<=now&&now-Date.parse(at)<=60000;
const digits=(n:number)=>{const [a,b='']=String(n).toLowerCase().split('e');return Math.max(0,(a.split('.')[1]?.length??0)-Number(b||0))};
export function assembleFlatBybitEvidence(input:{account:any;proof:any;tracking:any;policy:AccountPolicy;symbol:string;instrument:any;position:any;accountInfo:any;recentRuntimeFailures:number;demoApproval?:unknown;nativeAi?:AiCryptoNativeInputs;trackedOrders?:any[];profitCycle?:any;hyro?:any},now=Date.now()){
 if(isAiExecutionSelected(input.account))return assembleAiBybitEvidence(input,now);
 const {account:a,proof:p,tracking:t,policy,symbol}=input,raw=p.account_state;
 if(!Number.isInteger(input.recentRuntimeFailures)||input.recentRuntimeFailures<0)throw Error('SCOPED_RUNTIME_ERRORS_REQUIRED');
 if(a.provider!=='bybit'||a.account_mode!=='PERSONAL'||!['demo','live'].includes(a.environment))throw Error('PERSONAL_BYBIT_DEMO_REQUIRED');
 if(p.customer_id!==a.customer_id||p.account_id!==a.account_id||p.execution_instance_id!==a.execution_instance_id||p.credential_ref!==a.credential_ref||p.provider!=='bybit'||p.environment!==a.environment||p.monitor_status!=='healthy'||!fresh(p.observed_at,now))throw Error('CURRENT_OWNED_CRYPTO_OBSERVATION_REQUIRED');
 if(raw?.flat_verified!==true||!Array.isArray(raw.positions)||raw.positions.length||!Array.isArray(raw.open_orders)||raw.open_orders.length||raw.account_currency!=='USD')throw Error('COMPLETE_FLAT_CRYPTO_OBSERVATION_REQUIRED');
 if(t.execution_account_id!==a.id||t.customer_id!==a.customer_id||t.currency!=='USD'||t.continuity_state!=='OBSERVED'||Date.parse(t.last_observed_at)!==Date.parse(p.observed_at))throw Error('CONTINUOUS_ACCOUNT_BASELINE_REQUIRED');
 if(policy.provider!=='BYBIT'||policy.policy_id!==a.policy_profile_id||policy.policy_version!==a.policy_version)throw Error('CURRENT_POLICY_REQUIRED');
 const conversion=observedBybitQuoteConversion(raw),r=input.instrument,pos=input.position;
 if(r?.symbol!==symbol||r.status!=='Trading'||r.contractType!=='LinearPerpetual'||r.quoteCoin!=='USDT'||r.settleCoin!=='USDT')throw Error('CURRENT_DEMO_INSTRUMENT_REQUIRED');
 if(pos?.symbol!==symbol||pos.positionIdx!==0||observedFinancialNumber(pos.size,'POSITION_SIZE')!==0)throw Error('ONE_WAY_FLAT_SYMBOL_REQUIRED');
 const margin=input.accountInfo?.marginMode==='ISOLATED_MARGIN'?'ISOLATED':input.accountInfo?.marginMode==='REGULAR_MARGIN'?'CROSS':null;if(!margin)throw Error('BYBIT_MARGIN_MODE_UNSUPPORTED');
 const leverage=positive(pos.leverage,'LEVERAGE'),lot=r.lotSizeFilter,price=r.priceFilter,step=positive(lot?.qtyStep,'QUANTITY_STEP'),tick=positive(price?.tickSize,'TICK_SIZE');
 const contract:CryptoContractSpecification={kind:'CRYPTO',provider:'BYBIT',symbol,product:'PERPETUAL',quantity_step:step,quantity_precision:digits(step),minimum_quantity:positive(lot.minOrderQty,'MINIMUM_QUANTITY'),maximum_quantity:positive(lot.maxMktOrderQty,'MAXIMUM_QUANTITY'),tick_size:tick,price_precision:digits(tick),minimum_notional:positive(lot.minNotionalValue,'MINIMUM_NOTIONAL'),maximum_notional:positive(pos.riskLimitValue,'RISK_LIMIT'),contract_multiplier:1,leverage_mode:margin,maximum_leverage:Math.min(leverage,positive(r.leverageFilter?.maxLeverage,'SYMBOL_LEVERAGE')),quote_currency:'USDT',account_currency:'USD',quote_to_account_conversion:conversion};
 if(raw.account_initial_margin==null||!Number.isFinite(Number(raw.account_initial_margin))||Number(raw.account_initial_margin)!==0)throw Error('COMPLETE_FLAT_MARGIN_OBSERVATION_REQUIRED');
 const balance=positive(raw.account_wallet_balance,'WALLET_BALANCE'),equity=positive(raw.account_equity,'EQUITY'),dailyBase=positive(t.daily_starting_balance,'DAILY_BASELINE'),dailyPeak=positive(t.daily_peak_equity,'DAILY_PEAK'),initial=positive(t.initial_balance,'INITIAL_BALANCE'),peak=positive(t.total_peak_equity,'TOTAL_PEAK'),dailyLoss=Math.max(0,Math.max(dailyBase,dailyPeak)-equity),totalLoss=Math.max(0,Math.max(initial,peak)-equity);
 const context:AccountExecutionContext={account_id:a.id,user_id:a.customer_id,provider:'BYBIT',account_type:'PERSONAL',environment:String(a.environment).toUpperCase() as 'DEMO'|'LIVE',balance,equity,free_margin:observedFinancialNumber(raw.trading_available_balance,'AVAILABLE_MARGIN'),used_margin:observedFinancialNumber(raw.account_initial_margin,'INITIAL_MARGIN'),leverage,open_positions:[],exposure:{total_notional_usd:0,total_open_risk_usd:0,total_open_risk_pct:0,active_position_count:0,positions_by_symbol:{}},daily_drawdown:{starting_balance:dailyBase,peak_equity:dailyPeak,current_drawdown_amount:dailyLoss,current_drawdown_pct:dailyLoss/dailyBase*100,max_allowed_pct:policy.max_daily_drawdown_pct,is_violated:dailyLoss/dailyBase*100>=policy.max_daily_drawdown_pct},total_drawdown:{initial_balance:initial,high_water_mark:peak,current_drawdown_amount:totalLoss,current_drawdown_pct:totalLoss/initial*100,max_allowed_pct:policy.max_total_drawdown_pct,is_violated:totalLoss/initial*100>=policy.max_total_drawdown_pct},risk_profile:{max_risk_per_trade_pct:policy.max_risk_per_trade_pct,max_open_risk_pct:policy.max_portfolio_risk_pct,max_leverage:policy.max_leverage_allowed,min_notional_usd:contract.minimum_notional*conversion},prop_rules:null,session_state:{is_session_open:true,active_session_name:'CRYPTO_CONTINUOUS',current_time_utc:p.observed_at},news_state:{in_high_impact_news_window:true,news_event_title:'NEWS_CALENDAR_UNVERIFIED',minutes_to_news:null,minutes_after_news:null},runtime_health:{is_healthy:true,last_heartbeat_at:p.observed_at,bridge_status:'CONNECTED',error_count_last_hour:input.recentRuntimeFailures},updated_at:p.observed_at,provider_contract:contract};
 assertCompleteProductionContext(context,{customerId:a.customer_id,accountId:a.id,provider:'BYBIT',observedAt:p.observed_at},now);
 return {customer_id:a.customer_id,execution_account_id:a.id,provider:'BYBIT',symbol,observed_at:p.observed_at,account_context:context,contract_specification:contract,pending_orders:0,routing_policy:{schema_version:'execution-routing-policy/v1',policy_id:a.policy_profile_id,version:a.policy_version,provider:'BYBIT',allowed_environments:[String(a.environment).toUpperCase()],execution_mode:String(a.environment).toUpperCase(),entry_order_type:'MARKET',time_in_force:'GTC',post_only:false,protection_mode:'NATIVE_CONDITIONAL',tp1_quantity_fraction:.5,tp2_quantity_fraction:.5,trigger_reference:'MARK_PRICE',maximum_provider_truth_age_ms:60000},capabilities:{provider:'BYBIT',provider_symbol:symbol,supported_entry_types:['MARKET'],supported_time_in_force:['GTC'],supported_leverage_modes:[contract.leverage_mode],minimum_stop_distance_price:0,supports_reduce_only:true,supports_close_on_trigger:true,supports_post_only:false,leverage_configuration:'SET_BEFORE_ENTRY',margin_mode_configuration:'PRECONFIGURED_ACCOUNT'}};
}
// The monitor's compact display rows omit stopOrderType and use snake_case.
// Only the signed inventory from this exact observation can establish protection.
function bybitAiInventory(input:Parameters<typeof assembleFlatBybitEvidence>[0],now:number){
 const raw=input.proof.account_state;
 if(aiDemoSignalMirrorScope(input.account,input.demoApproval,now)?.provider!=='BYBIT')
  return {orders:raw.open_orders,positions:raw.positions};
 const snapshot=raw.bybit_snapshot;
 if(snapshot?.schema!=='bybit-signed-account-snapshot/v1'||Date.parse(snapshot.observed_at)!==Date.parse(input.proof.observed_at)
  ||raw.native_reads?.positions!==true||raw.native_reads?.orders!==true
  ||!Array.isArray(snapshot.orders)||!Array.isArray(snapshot.positions)
  ||snapshot.orders.length!==raw.open_orders.length||snapshot.orders.length>200||snapshot.positions.length>24)
  throw Error('AI_BYBIT_COMPLETE_NATIVE_EVIDENCE_REQUIRED');
 const orders=new Map<string,any>();
 for(const order of snapshot.orders){
  if(!order?.orderId||orders.has(order.orderId))throw Error('AI_UNIQUE_NATIVE_ORDER_REQUIRED');
  orders.set(order.orderId,order);
 }
 for(const row of raw.open_orders){
  const order=orders.get(row.order_id);
  if(!order||order.symbol!==row.symbol||order.side!==row.side||order.qty!==row.qty
    ||order.triggerPrice!==row.trigger_price||order.reduceOnly!==row.reduce_only)
   throw Error('AI_BYBIT_ORDER_SNAPSHOT_MISMATCH');
  orders.delete(row.order_id);
 }
 const positions=snapshot.positions.filter((p:any)=>Number(p.size)!==0);
 if(positions.length!==raw.positions.length||positions.some((p:any)=>!raw.positions.some((r:any)=>
  p.symbol===r.symbol&&p.side===r.side&&p.positionIdx===r.position_idx&&p.size===r.size
  &&p.avgPrice===r.entry_price&&p.markPrice===r.mark_price)))
  throw Error('AI_BYBIT_POSITION_SNAPSHOT_MISMATCH');
 return snapshot;
}
function assembleAiBybitEvidence(input:Parameters<typeof assembleFlatBybitEvidence>[0],now:number){
 const {account:a,proof:p,tracking:t,policy,symbol}=input,raw=p?.account_state,native=input.nativeAi,owner=parseAiExecutionAccountPolicy(a.policy_overrides.ai_execution),rules=a.policy_overrides.approved_prop_rules,rehearsal=internalDemoPropForAccount(a),terms=rehearsal?internalDemoTerms(rehearsal):owner.program_terms;
 if(a.provider!=='bybit'||!['demo','live'].includes(a.environment)||!['PERSONAL','PROP_EVALUATION','PROP_FUNDED','PROP_INSTANT'].includes(a.account_mode)||owner.market!=='crypto')throw Error('AI_BYBIT_ACCOUNT_MODE_REQUIRED');
 if(p.customer_id!==a.customer_id||p.account_id!==a.account_id||p.execution_instance_id!==a.execution_instance_id||p.credential_ref!==a.credential_ref||p.provider!=='bybit'||p.environment!==a.environment||p.monitor_status!=='healthy'||!fresh(p.observed_at,now))throw Error('CURRENT_OWNED_CRYPTO_OBSERVATION_REQUIRED');
 if(!native||!Array.isArray(raw.positions)||!Array.isArray(raw.open_orders)||!Array.isArray(input.trackedOrders)||!Number.isInteger(input.recentRuntimeFailures)||input.recentRuntimeFailures<0)throw Error('AI_BYBIT_COMPLETE_NATIVE_EVIDENCE_REQUIRED');
 const wallet=observedAiBybitWallet(raw);
 if(t.execution_account_id!==a.id||t.customer_id!==a.customer_id||t.currency!=='USDT'||!acceptsEntryTracking(a,input.demoApproval,t,p,native,now)||Date.parse(t.last_observed_at)!==Date.parse(p.observed_at))throw Error('AI_BYBIT_NATIVE_BASELINE_RECONCILIATION_REQUIRED');
 if(policy.provider!=='BYBIT'||policy.account_type!==a.account_mode||policy.policy_id!==a.policy_profile_id||policy.policy_version!==a.policy_version)throw Error('CURRENT_POLICY_REQUIRED');
 const personal=a.account_mode==='PERSONAL',instant=isHyroInstantRules(rules);
 if(!personal&&(!rules||rules.execution_account_id!==a.id||rules.customer_id!==a.customer_id||rules.policy_version!==a.policy_version||!rules.approved_by||!rules.approved_at||
  (!rehearsal&&(instant?a.account_mode!=='PROP_INSTANT'||!input.hyro?.review:!cryptoPropProgramMatchesProvider(rules,'BYBIT')||!isAccountObjectiveProgramTerms(terms)||(terms as any).accountId!==a.id||(terms as any).customerId!==a.customer_id||(terms as any).policyVersion!==a.policy_version||(terms as any).phase!==rules.account_stage))))throw Error('AI_BYBIT_OFFICIAL_PROGRAM_TERMS_REQUIRED');
 const r=input.instrument,pos=input.position;
 if(r?.symbol!==symbol||r.status!=='Trading'||r.contractType!=='LinearPerpetual'||r.quoteCoin!=='USDT'||r.settleCoin!=='USDT'||pos?.symbol!==symbol||pos.positionIdx!==0)throw Error('AI_BYBIT_CURRENT_NATIVE_INSTRUMENT_REQUIRED');
 const margin=input.accountInfo?.marginMode==='ISOLATED_MARGIN'?'ISOLATED':input.accountInfo?.marginMode==='REGULAR_MARGIN'?'CROSS':null;if(!margin)throw Error('BYBIT_MARGIN_MODE_UNSUPPORTED');
 const leverage=positive(pos.leverage,'LEVERAGE'),lot=r.lotSizeFilter,price=r.priceFilter,step=positive(lot?.qtyStep,'QUANTITY_STEP'),tick=positive(price?.tickSize,'TICK_SIZE');
 const contract:CryptoContractSpecification={kind:'CRYPTO',provider:'BYBIT',symbol,product:'PERPETUAL',quantity_step:step,quantity_precision:digits(step),minimum_quantity:positive(lot.minOrderQty,'MINIMUM_QUANTITY'),maximum_quantity:positive(lot.maxMktOrderQty,'MAXIMUM_QUANTITY'),tick_size:tick,price_precision:digits(tick),minimum_notional:positive(lot.minNotionalValue,'MINIMUM_NOTIONAL'),maximum_notional:Math.min(positive(pos.riskLimitValue,'RISK_LIMIT'),native.cost.bracketMaximumNotionalAmount),contract_multiplier:1,leverage_mode:margin,maximum_leverage:Math.min(native.cost.bracketMaximumLeverage,positive(r.leverageFilter?.maxLeverage,'SYMBOL_LEVERAGE')),quote_currency:'USDT',account_currency:'USDT',quote_to_account_conversion:1};
 const inventory=bybitAiInventory(input,now);
 const orders=classifyAiCryptoOrders(inventory.orders,input.trackedOrders,'BYBIT'),positions=observedAiCryptoPositions({provider:'BYBIT',positions:inventory.positions,orders:inventory.orders,tracked:input.trackedOrders,observedAt:p.observed_at,equity:wallet.equity,quoteConversion:1,costsBySymbol:native.costsBySymbol});
 if(instant&&(input.hyro.evidence.observed_at!==p.observed_at||input.hyro.evidence.execution_account_id!==a.id||input.hyro.evidence.customer_id!==a.customer_id||input.hyro.evidence.balance!==wallet.balance||input.hyro.evidence.equity!==wallet.equity||input.hyro.evidence.open_orders!==raw.open_orders.length||input.hyro.evidence.open_positions!==positions.length))throw Error('AI_CURRENT_HYRO_NATIVE_REVIEW_SCOPE_REQUIRED');
 const hyroReview=instant?reviewHyroInstant({...input.hyro.evidence,now:new Date(now).toISOString()},{mode:owner.harvest_mode,targetPct:owner.harvest_target_pct},{nativeOrderCount:orders.total,pendingEntryOrders:orders.pendingEntries,verifiedProtectionOrders:orders.protection}):null;
 const day=verifiedAiExchangePropDay(a,native,now);
 const balance=wallet.balance,equity=wallet.equity,initial=positive(t.initial_balance,'INITIAL_BALANCE'),peak=day?initial:positive(t.total_peak_equity,'TOTAL_PEAK'),dailyBase=day?.resetBalance??(instant?positive(input.hyro.evidence.day_start_equity,'PROVIDER_DAY_EQUITY'):positive(t.daily_starting_balance,'DAILY_BASELINE')),dailyPeak=day?dailyBase:positive(t.daily_peak_equity,'DAILY_PEAK');
 // This programme's fixed daily balance is observed at its purchased UTC
 // reset. The internal policy can tighten the cash floor but cannot replace
 // that reset with midnight or turn the official rule into a trailing peak.
 const dailyFloor=day?Math.max(day.dailyFloorAmount,dailyBase-initial*policy.max_daily_drawdown_pct/100):null;
 const dailyLimit=day?100*(dailyBase-dailyFloor!)/dailyBase:Math.min(policy.max_daily_drawdown_pct,personal?Infinity:instant?100*HYRO_INSTANT_TERMS.internal_daily_guard_fraction:terms!.dailyLossPct),totalLimit=Math.min(policy.max_total_drawdown_pct,personal?Infinity:instant?100*HYRO_INSTANT_TERMS.internal_static_guard_fraction:terms!.totalLossPct);
 const dailyLoss=Math.max(0,Math.max(dailyBase,dailyPeak)-equity),totalLoss=Math.max(0,Math.max(initial,peak)-equity),risk=positions.reduce((sum,p)=>sum+p.open_risk_amount,0),symbols:Record<string,number>={};for(const p of positions)symbols[p.symbol]=(symbols[p.symbol]??0)+1;
 const baseline=personal?positive(owner.personal_capital?.baselineCashBalanceAmount,'APPROVED_PERSONAL_BASELINE')+verifiedAiBaselineCredit(a,now):a.account_mode==='PROP_EVALUATION'?positive(rules.initial_balance,'PROGRAM_INITIAL_BALANCE'):positive(input.profitCycle?.baseline_balance,'VERIFIED_CYCLE_BASELINE');
 const ledger=deriveCryptoAiNativeLedger({account:a,native,balance,baselineBalance:baseline,snapshotId:String(p.id??p.observed_at)},now);
 if(instant){ledger.tradingDayBasis='QUALIFYING_CLOSED_POSITION_DAY';ledger.qualifyingDayIds=input.hyro.evidence.cycle_number>1?[]:[...new Set((input.hyro.evidence.closed_positions as any[]).filter(v=>v.entry_notional>=initial*.05&&Math.abs(v.gross_pnl)>=v.entry_notional*.01).map(v=>String(v.closed_at).slice(0,10)))].sort();}
 const context:AccountExecutionContext={account_id:a.id,user_id:a.customer_id,provider:'BYBIT',account_type:a.account_mode,environment:String(a.environment).toUpperCase() as 'DEMO'|'LIVE',balance,equity,free_margin:wallet.freeMargin,used_margin:wallet.usedMargin,leverage,open_positions:positions,exposure:{total_notional_usd:positions.reduce((sum,p)=>sum+p.notional_value,0),total_open_risk_usd:risk,total_open_risk_pct:risk/balance*100,active_position_count:positions.length,positions_by_symbol:symbols},daily_drawdown:{starting_balance:dailyBase,peak_equity:dailyPeak,current_drawdown_amount:dailyLoss,current_drawdown_pct:dailyLoss/dailyBase*100,max_allowed_pct:dailyLimit,is_violated:dailyLoss/dailyBase*100>=dailyLimit},total_drawdown:{initial_balance:initial,high_water_mark:peak,current_drawdown_amount:totalLoss,current_drawdown_pct:totalLoss/initial*100,max_allowed_pct:totalLimit,is_violated:totalLoss/initial*100>=totalLimit},risk_profile:{max_risk_per_trade_pct:policy.max_risk_per_trade_pct,max_open_risk_pct:policy.max_portfolio_risk_pct,max_leverage:policy.max_leverage_allowed,min_notional_usd:contract.minimum_notional},prop_rules:personal?null:{schema_version:'ai-source-bound-crypto-prop/v1',source_reference:instant?HYRO_INSTANT_TERMS.sources[0]:terms!.sourceReference,reset_timezone:'UTC',daily_loss_cap_pct:instant?3:terms!.dailyLossPct,total_trailing_drawdown_cap_pct:instant?5:terms!.totalLossPct,news_trading_allowed:instant?rules.provider_rules?.news_trading_allowed===true:terms!.newsTradingAllowed,weekend_holding_allowed:instant?rules.provider_rules?.weekend_holding_allowed===true:terms!.weekendHoldingAllowed,min_trading_days:instant?input.hyro.evidence.cycle_number>1?0:3:terms!.minimumTradingDays,current_trading_days:ledger.qualifyingDayIds.length,breach_status:input.hyro?.review?.state==='PROVIDER_BREACH'?'BREACHED':'HEALTHY'},session_state:{is_session_open:true,active_session_name:'CRYPTO_CONTINUOUS',current_time_utc:p.observed_at},news_state:{in_high_impact_news_window:true,news_event_title:'NEWS_CALENDAR_UNVERIFIED',minutes_to_news:null,minutes_after_news:null},runtime_health:{is_healthy:true,last_heartbeat_at:p.observed_at,bridge_status:'CONNECTED',error_count_last_hour:input.recentRuntimeFailures},updated_at:p.observed_at,provider_contract:contract};
 assertCompleteProductionContext(context,{customerId:a.customer_id,accountId:a.id,provider:'BYBIT',observedAt:p.observed_at},now);
 const cost={...native.cost,minimumClosingQuantity:contract.minimum_quantity,minimumClosingNotionalAmount:contract.minimum_notional,minimumLeverage:positive(r.leverageFilter?.minLeverage,'MINIMUM_LEVERAGE'),leverageStep:positive(r.leverageFilter?.leverageStep,'LEVERAGE_STEP')};
 const ai=assembleAiNativeAccountEvidence({account:a,proof:{...p,currency:'USDT'},tracking:t,policy,context,snapshotId:String(p.id??p.observed_at),ledger,profitCycle:input.profitCycle,hyroReview,exchangePropDay:day,cost,quote:native.quote,management:{schema:'ai-execution-management/v1',version:'1',sourceReference:'native-cloud-ai-manager/v1',kinds:['FULL_TARGET','TP1_THEN_RUNNER'],breakEven:true,maximumHoldingSeconds:86400},orderSummary:orders,balanceCreditAmount:wallet.credit,equityCreditAmount:wallet.credit,accountToUsdRate:wallet.accountToUsdRate,conversionEvidenceId:`bybit-wallet-valuation:${p.id??p.observed_at}`});
 return {customer_id:a.customer_id,execution_account_id:a.id,provider:'BYBIT',symbol,observed_at:p.observed_at,account_context:context,contract_specification:contract,pending_orders:raw.open_orders.length,ai_evidence:ai,routing_policy:{schema_version:'execution-routing-policy/v1',policy_id:a.policy_profile_id,version:a.policy_version,provider:'BYBIT',allowed_environments:[String(a.environment).toUpperCase()],execution_mode:String(a.environment).toUpperCase(),entry_order_type:'MARKET',time_in_force:'GTC',post_only:false,protection_mode:'NATIVE_CONDITIONAL',tp1_quantity_fraction:.5,tp2_quantity_fraction:.5,trigger_reference:'MARK_PRICE',maximum_provider_truth_age_ms:60000},capabilities:{provider:'BYBIT',provider_symbol:symbol,supported_entry_types:['MARKET'],supported_time_in_force:['GTC'],supported_leverage_modes:[contract.leverage_mode],minimum_stop_distance_price:0,supports_reduce_only:true,supports_close_on_trigger:true,supports_post_only:false,leverage_configuration:'SET_BEFORE_ENTRY',margin_mode_configuration:'PRECONFIGURED_ACCOUNT',current_bid:native.quote.bid,current_ask:native.quote.ask,quote_observed_at:native.quote.observedAt}};
}
export async function readBybitDemoPolicyInputs(db:any,a:any,symbol:string,request:typeof fetch=fetch,approval?:unknown){
 if(a.provider!=='bybit'||!['demo','live'].includes(a.environment)||!/^[A-Z0-9]{3,32}$/.test(symbol))throw Error('BYBIT_DEMO_SCOPE_REQUIRED');
 const secret=await db.rpc('resolve_execution_account_credentials',{p_customer_id:a.customer_id,p_provider:'bybit',p_account_id:a.account_id,p_execution_instance_id:a.execution_instance_id,p_credential_ref:a.credential_ref});
 const row=Array.isArray(secret.data)?secret.data[0]:secret.data;if(secret.error||!row?.api_key||!row?.api_secret)throw Error('OWNED_BYBIT_CREDENTIAL_REQUIRED');const credential={apiKey:row.api_key,apiSecret:row.api_secret};
 const get=async(path:string,params:Record<string,string>)=>{
  const {response,body,timestamp}=await bybitReadAttempts('GET',a.environment,8000,async timeout=>{
  const query=normalizedQuery(params),timestamp=String(Date.now()),recvWindow='5000';const signed=await signBybitV5Get({timestamp,apiKey:credential.apiKey,apiSecret:credential.apiSecret,recvWindow,query});
  const response=await request(`${providerEnvironmentContract("bybit",a.environment).baseUrl}${path}${query?'?'+query:''}`,{method:'GET',redirect:'error',signal:AbortSignal.timeout(timeout),headers:{'X-BAPI-API-KEY':credential.apiKey,'X-BAPI-TIMESTAMP':timestamp,'X-BAPI-RECV-WINDOW':recvWindow,'X-BAPI-SIGN':signed.signature}});
  const body=await response.json().catch(()=>null);
  return {response,body,timestamp,code:body?.retCode};
  });
  if(!response.ok)throw Error('BYBIT_DEMO_POLICY_READ_UNAVAILABLE');if(body?.retCode!==0||!body.result)throw Error('BYBIT_DEMO_POLICY_READ_REJECTED');return verifiedBybitRead<Record<string,unknown>>(path,a.environment,body,response.headers,Number(timestamp));
 };
 const [instruments,positions,accountInfo]=await Promise.all([
  get('/v5/market/instruments-info',{category:'linear',symbol}),
  readBybitPositionPages(cursor=>get('/v5/position/list',{category:'linear',symbol,...(cursor?{cursor}:{})}),{symbol,oneWay:true,demo:aiDemoSignalMirrorScope(a,approval)?.provider==='BYBIT'}),
  get('/v5/account/info',{}),
 ]);
 if(instruments.nextPageCursor||!Array.isArray(instruments.list)||instruments.list.length!==1||positions.list.length!==1)throw Error('BYBIT_UNIQUE_NATIVE_SYMBOL_REQUIRED');
 return {instrument:instruments.list[0],position:positions.list[0],accountInfo};
}
export async function prepareAutomaticBybitEvidence(db:any,loaded:any,now=Date.now()){
 const id=loaded.account;if(String(id.provider).toUpperCase()!=='BYBIT')return;
 const owned=await db.from('connected_execution_accounts').select('*').eq('id',id.id).eq('customer_id',id.customer_id).single();if(owned.error||!owned.data)throw Error('ACCOUNT_OWNERSHIP_REQUIRED');const a=owned.data;
 // Only read in parallel after the exact account has been resolved. All
 // four results are still mandatory before evidence can be persisted.
 const aiSelected=isAiExecutionSelected(a);
 const [tracking,native,trackedOrders,errors]=await Promise.all([
  currentEntryTracking(db,a,loaded.ai_demo_signal_mirror,undefined,loaded),
  readBybitDemoPolicyInputs(db,a,loaded.signal.symbol,fetch,loaded.ai_demo_signal_mirror),
  aiSelected?readAiTrackedProtectionOrders(db,a):undefined,
  db.from('certified_runtime_events').select('id',{count:'exact',head:true}).eq('account_id',a.id).in('normalized_status',['failed','rejected','recovery_required']).gte('occurred_at',new Date(now-3600000).toISOString()),
 ]);
 if(errors.error||!Number.isInteger(errors.count))throw Error('SCOPED_RUNTIME_ERRORS_UNAVAILABLE');
 let nativeAi:AiCryptoNativeInputs|undefined,profitCycle:any=null,hyro:any=null;
 if(aiSelected){
  const owner=parseAiExecutionAccountPolicy(a.policy_overrides.ai_execution);
  if(isHyroInstantRules(a.policy_overrides?.approved_prop_rules)){
   hyro=await refreshHyroInstantReview(db,a,Date.now());
   const actualCycle=await db.from('hyro_instant_cycles').select('*').eq('id',hyro.evidence.cycle_id).eq('execution_account_id',a.id).eq('customer_id',a.customer_id).maybeSingle();
   if(actualCycle.error||!actualCycle.data||Number(actualCycle.data.cycle_number)!==hyro.evidence.cycle_number||Number(actualCycle.data.baseline_balance)!==hyro.evidence.cycle_baseline_balance)throw Error('HYRO_ACTUAL_CURRENT_CYCLE_REQUIRED');
   profitCycle={id:hyro.evidence.cycle_id,execution_account_id:a.id,customer_id:a.customer_id,program_id:'HYRO_INSTANT',program_version:'2026-12-12',cycle_number:hyro.evidence.cycle_number,baseline_balance:hyro.evidence.cycle_baseline_balance,baseline_observed_at:actualCycle.data.opened_at};
  }else if(['PROP_FUNDED','PROP_INSTANT'].includes(a.account_mode)){
   const cycle=await db.from('prop_profit_cycles').select('*').eq('execution_account_id',a.id).eq('customer_id',a.customer_id).order('cycle_number',{ascending:false}).limit(1).maybeSingle();
   if(cycle.error||!cycle.data)throw Error('AI_CURRENT_VERIFIED_PROFIT_CYCLE_REQUIRED');profitCycle=cycle.data;
  }
  const baseline=owner.personal_capital?.baselineAt??profitCycle?.baseline_observed_at??tracking.data.tracking.inception_at;
  nativeAi=await readAiCryptoNativeInputs(db,a,loaded.signal.symbol,tracking.data.proof,fetch,baseline,native.instrument,loaded.ai_demo_signal_mirror);
 }
 const evidence=assembleFlatBybitEvidence({account:a,demoApproval:loaded.ai_demo_signal_mirror,proof:tracking.data.proof,tracking:tracking.data.tracking,policy:loaded.policy,symbol:loaded.signal.symbol,...native,nativeAi,trackedOrders,profitCycle,hyro,recentRuntimeFailures:errors.count},Date.now());
 const c=evidence.contract_specification,stamp=new Date().toISOString();const cache=await db.from('provider_symbol_cache').upsert({provider:'bybit',environment:a.environment,symbol:c.symbol,status:'TRADING',tick_size:c.tick_size,step_size:c.quantity_step,qty_step:c.quantity_step,min_qty:c.minimum_quantity,min_notional:c.minimum_notional,base_asset:native.instrument.baseCoin??null,quote_asset:'USDT',raw_exchange_info:native.instrument,last_synced_at:stamp,updated_at:stamp},{onConflict:'provider,symbol'});if(cache.error)throw Error('BYBIT_NATIVE_RULE_PERSISTENCE_REQUIRED');
 return recordObservedAccountPolicyEvidence(db,evidence);
}
