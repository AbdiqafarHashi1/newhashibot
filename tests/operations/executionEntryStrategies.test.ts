import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calculateActiveIndicators } from '../../supabase/functions/_shared/active-validation-runtime.ts';
import { watchWidth } from '../../supabase/functions/_shared/conditional-contract.ts';
import { executionEntryDefinitions } from '../../supabase/functions/_shared/execution-entry-strategies.ts';
import { executionCandidateModeAllowed, executionStrategyChoices } from '../../supabase/functions/_shared/execution-strategy-selection.ts';
import type { StrategyCandle, StrategyEvaluationContext } from '../../supabase/functions/_shared/professional-strategies.ts';
import { watchedStrategyCatalog } from '../../supabase/functions/_shared/watched-strategy-catalog.ts';
import { discoverWatchedStrategies } from '../../supabase/functions/_shared/watched-strategy-discovery.ts';
import { enabledScannerEntryReleases, selectableLiveReleases, validateExecutionStrategySelection } from '../../supabase/functions/_shared/execution-strategy-selection.ts';
import { executionCandidatePresets } from '../../supabase/functions/_shared/execution-strategy-presets.ts';

test('a measured execution candidate must have its own enabled scanner configuration',()=>{
 const id='crypto.execution-first-retest-scalp';
 assert.deepEqual(enabledScannerEntryReleases([id],[]),[]);
 assert.deepEqual(enabledScannerEntryReleases([id],[{strategy_name:id,enabled:false}]),[]);
 assert.deepEqual(enabledScannerEntryReleases([id],[{strategy_name:'crypto.execution-daily-channel',enabled:true}]),[]);
 assert.deepEqual(enabledScannerEntryReleases([id],[{strategy_name:id,enabled:true}]),[id]);
});
import { authorizeCanonicalAccountSignal } from '../../supabase/functions/_shared/production-account-authorization.ts';
import { drainAccountDispatch } from '../../supabase/functions/_shared/account-dispatch.ts';
import { DEFAULT_BINANCE_PERSONAL_POLICY, DEFAULT_BYBIT_PERSONAL_POLICY, DEFAULT_MT5_PROP_EVALUATION_POLICY } from '../../supabase/functions/_shared/account-execution-brain/contracts.ts';
import { mockSmokeDatabase } from '../../scripts/connected-demo/mock.ts';
import { capabilities, cryptoSpec, mt5Spec, policy } from './support/planningFixture.ts';

const defs = executionEntryDefinitions().filter(d=>!d.id.startsWith('forex.custom-')); // original frozen fixture inventory; Phase 3 fixtures live in their own suite.
type Price = readonly [open: number, high: number, low: number, close: number, volume?: number];
const generic = (i:number):Price => [100,100.35,99.65,100+(i%2===0?.05:-.05)];
const rising = (i:number):Price => [94+i*.1,94.4+i*.1,93.8+i*.1,94.19+i*.1];
const falling = (i:number):Price => [114-i*.1,114.2-i*.1,113.6-i*.1,113.81-i*.1];

function rows(symbol:string,tf:string,end:number,n:number,base: (i:number)=>Price, overrides:Readonly<Record<number,Price>>={}):StrategyCandle[] {
 const width=watchWidth(tf);
 return Array.from({length:n},(_,i)=>{
  const [open,high,low,close,volume=100]=overrides[n-1-i]??base(i);
  return {symbol,timeframe:tf,market_type:symbol.endsWith('USDT')?'crypto':'forex',source:'TEST_NATIVE',
   ...(symbol.endsWith('USDT')?{instrument_type:'USDT_PERPETUAL' as const}:{}),
   open_time:new Date(end-(n-i)*width).toISOString(),open,high,low,close,volume};
 });
}

const snippets:Record<string,{symbol:string;time:string;primary:(i:number)=>Price;patch:Record<number,Price>;range?:boolean}> = {
 'crypto.execution-daily-channel':{symbol:'BTCUSDT', time:'2026-02-10T00:00:00Z',primary:rising,patch:{0:[106.2,106.8,106.05,106.6]}},
 'crypto.execution-vwap-trend-pullback':{symbol:'ETHUSDT',time:'2026-02-10T04:30:00Z',primary:generic,patch:{
  5:[100.7,101.2,100.4,101],4:[100.8,101.15,100.5,101.05],3:[100.8,101.12,100.5,101.05],2:[100.8,101.15,100.5,101.05],
  1:[100.4,100.5,100.25,100.45],0:[100.15,100.85,100.02,100.8,200]}},
 'crypto.execution-first-retest-scalp':{symbol:'BTCUSDT',time:'2026-02-10T10:30:00Z',primary:generic,patch:{
  2:[100.3,100.95,100.25,100.85,180],1:[100.7,100.98,100.65,100.84],0:[100.45,100.88,100.34,100.82]}},
 'forex.execution-h1-trend-m15-pullback':{symbol:'EURUSD',time:'2026-02-10T10:00:00Z',primary:generic,patch:{
  2:[100.2,101.0,100.1,100.85],1:[100.75,101.01,100.65,100.9],0:[100.5,100.89,100.34,100.81]}},
 'forex.execution-london-failed-breakout':{symbol:'GBPUSD',time:'2026-02-10T09:15:00Z',primary:generic,range:true,patch:{
  2:[99.7,99.85,99.2,99.4],1:[99.5,100.05,99.45,99.95],0:[99.69,100.05,99.65,99.99]}},
 'gold.execution-dollar-confirmed-pullback':{symbol:'XAUUSD',time:'2026-02-10T10:00:00Z',primary:rising,patch:{
  1:[105.05,105.49,104.87,105.38],0:[105.09,105.72,104.84,105.61]}},
 'forex.execution-session-first-pullback-scalp':{symbol:'EURUSD',time:'2026-02-10T08:30:00Z',primary:generic,patch:{
  2:[100.26,100.92,100.10,100.85],1:[100.75,100.95,100.65,100.9],0:[100.46,100.86,100.34,100.8]}},
 'gold.execution-session-first-pullback-scalp':{symbol:'XAUUSD',time:'2026-02-10T14:00:00Z',primary:generic,patch:{
  2:[100.26,100.92,100.10,100.85],1:[100.75,100.95,100.65,100.9],0:[100.46,100.86,100.34,100.8]}},
};

function fixture(id:string):StrategyEvaluationContext {
 const x=snippets[id],d=defs.find(s=>s.id===id)!,tf=d.config.allowed_timeframes[0],end=Date.parse(x.time);
 const htf=tf==='5m'?'15m':tf==='15m'?'1h':tf==='1h'?'4h':'1d';
 const candles=rows(x.symbol,tf,end,120,x.primary,x.patch),hw=watchWidth(htf);
 const higher=rows(x.symbol,htf,Math.floor(end/hw)*hw,64,x.range?generic:rising);
 return {symbol:x.symbol,market:d.market,timeframe:tf,evaluated_at:x.time,candles,
  indicators:calculateActiveIndicators(candles),higher_timeframe_candles:higher,
  reference_candles:id==='gold.execution-dollar-confirmed-pullback'?rows('DXY','1h',end,64,falling):undefined};
}

const mirror=(input:readonly StrategyCandle[]|undefined)=>input?.map(b=>({...b,open:220-b.open,close:220-b.close,high:220-b.low,low:220-b.high}));

for(const strategy of defs) test(`${strategy.id} confirms both sides using closed native observations`,()=>{
 const ctx=fixture(strategy.id), result=strategy.evaluate(ctx);
 assert.equal(result.status,'candidate',JSON.stringify(result));
 assert.equal(result.direction,'buy');
 assert.ok(result.stop_loss<result.entry_low&&result.tp1>result.entry_low&&result.tp1===result.tp2);
 const flipped={...ctx,candles:mirror(ctx.candles)!,higher_timeframe_candles:mirror(ctx.higher_timeframe_candles),reference_candles:mirror(ctx.reference_candles)};
 assert.equal(strategy.evaluate(flipped).direction,'sell');
 const stale={...ctx,evaluated_at:new Date(Date.parse(ctx.evaluated_at)+91_000).toISOString()};
 assert.equal(strategy.evaluate(stale).rejection_reason,'FRESH_NATIVE_EXECUTION_HISTORY_REQUIRED');
 assert.equal(strategy.evaluate({...ctx,symbol:'INVALID'}).rejection_reason,'EXECUTION_SCOPE_MISMATCH');
});

test('the eight evaluators require measured releases and are selectable for demo accounts',()=>{
 assert.equal(defs.length,8);
 for(const d of defs) {
  const current={...d.config,enabled:true};
  assert.equal(watchedStrategyCatalog([current]).find(x=>x.id===d.id)?.config.enabled,false);
  const release={id:'local-fixture',strategy_id:d.id,state:'PROMOTED',
   immutable_configuration:{minSignalGrade:'A',strategies:[{id:d.id,version:d.version,enabled:true,minScore:d.config.min_score,minRiskReward:d.config.min_rr,
    maxBarsInTrade:d.config.max_bars_in_trade,symbols:d.config.allowed_symbols,timeframes:d.config.allowed_timeframes,parameters:{entry_engine_version:1}}]}};
  const registered=watchedStrategyCatalog([current],[release]).find(x=>x.id===d.id)!;
  assert.equal(registered.config.enabled,true);
  assert.equal(registered.config.config_source,'measured_release:local-fixture');
  const provider=d.market==='crypto'?'BINANCE':'MT5_PERSONAL', env=d.market==='crypto'?'testnet':'demo';
  if(d.id==='crypto.execution-first-retest-scalp')assert.throws(()=>validateExecutionStrategySelection(provider,env,[d.id]),/INVALID_ACCOUNT_STRATEGY_SELECTION/);
  else assert.deepEqual(validateExecutionStrategySelection(provider,env,[d.id]),[d.id]);
  assert.ok(!executionStrategyChoices(provider,'live').some(c=>c.id===d.id));
 }
});

test('live selectors require a promoted historical release and preserve provider scope',()=>{
 const id='crypto.execution-daily-channel';
 const row={strategy_id:id,state:'PROMOTED',release_kind:'HISTORICAL',immutable_configuration:{minSignalGrade:'A',strategies:[{
  id,enabled:true,version:'1.0.0',minScore:75,minRiskReward:1.3,maxBarsInTrade:10,
  symbols:['BTCUSDT'],timeframes:['1d'],parameters:{entry_engine_version:1},
 }]}};
 assert.deepEqual(selectableLiveReleases([row]),[id]);
 for(const unavailable of [{...row,release_kind:'FORWARD_DEMO'},{...row,state:'REVOKED'}, {...row,immutable_configuration:{strategies:[]}}]){
  assert.deepEqual(selectableLiveReleases([unavailable]),[]);
  assert.throws(()=>validateExecutionStrategySelection('BINANCE','live',[id],selectableLiveReleases([unavailable])));
 }
 assert.deepEqual(validateExecutionStrategySelection('BYBIT','live',[id],selectableLiveReleases([row])),[id]);
 assert.throws(()=>validateExecutionStrategySelection('MT5_PERSONAL','live',[id],selectableLiveReleases([row])));
});
test('released strategy subsets populate only their compatible account presets',()=>{
 const scalp='crypto.execution-first-retest-scalp', fx='forex.execution-h1-trend-m15-pullback';
 assert.deepEqual(executionCandidatePresets('BINANCE','PERSONAL',[scalp]).map(p=>p.id),[]);
 assert.ok(!executionStrategyChoices('BINANCE','testnet').some(c=>c.id===scalp));
 assert.deepEqual(executionCandidatePresets('MT5_PROP','PROP_EVALUATION',[fx,scalp])[0]?.ids,[fx]);
 assert.deepEqual(executionCandidatePresets('MT5_PROP','PROP_FUNDED',[fx])[0]?.ids,[fx]);
 assert.deepEqual(executionCandidatePresets('MT5_PROP','PROP_INSTANT',[fx]),[]);
 assert.equal(executionCandidateModeAllowed('gold.execution-session-first-pullback-scalp','PROP_FUNDED'),false);
 assert.equal(executionCandidateModeAllowed(fx,'PROP_INSTANT'),false);
 assert.equal(executionCandidateModeAllowed(fx,'PROP_EVALUATION'),true);
});
test('daily Crypto traverses the measured scanner, account authorization and provider dispatch',async()=>{
 const ctx=fixture('crypto.execution-daily-channel'), d=defs.find(x=>x.id==='crypto.execution-daily-channel')!;
 const config={...d.config,enabled:true};
 const release={id:'execution-fixture',strategy_id:d.id,state:'PROMOTED',release_kind:'FORWARD_DEMO',immutable_configuration:{minSignalGrade:'A',strategies:[{
  id:d.id,version:d.version,enabled:true,minScore:d.config.min_score,minRiskReward:d.config.min_rr,maxBarsInTrade:d.config.max_bars_in_trade,
  symbols:d.config.allowed_symbols,timeframes:d.config.allowed_timeframes,parameters:{entry_engine_version:1},
 }]}};
 const result=discoverWatchedStrategies({definitions:watchedStrategyCatalog([config],[release]),symbol:ctx.symbol,tf:'1d',rows:ctx.candles,now:Date.parse(ctx.evaluated_at)});
 const decision=result.observations.find(o=>o.strategy_id===d.id);
 assert.equal(result.setups[0]?.entryDecision?.kind,'IMMEDIATE_CONFIRMED',JSON.stringify(decision));
 assert.equal(result.setups[0].entryDecision?.executionEligible,true);
 assert.equal(result.setups[0].origin?.plan.provenance.measured_release_id,'execution-fixture');
 const setup=result.setups[0], at=ctx.evaluated_at, now=Date.parse(at), symbol=ctx.symbol;
 for(const provider of ['BINANCE','BYBIT'] as const){
  const brain=provider==='BINANCE'?DEFAULT_BINANCE_PERSONAL_POLICY:DEFAULT_BYBIT_PERSONAL_POLICY;
  const environment=provider==='BINANCE'?'TESTNET':'DEMO';
  const fixture=mockSmokeDatabase(at), db=fixture.db, x:any=fixture.x;
  const spec={...cryptoSpec(provider),symbol,tick_size:.001,price_precision:3};
  Object.assign(x,{observed_at:at,product:'CRYPTO_PERSONAL',policy:brain,contract:spec,
   provisioning:{state:'ACTIVE',qualified_set_id:'CRYPTO_PERSONAL_QUALIFIED_SET',qualified_set_version:'set-v1'},
   connection:{state:'VERIFIED',capabilities:{verified:true,trading:true,withdrawal:false}},
   routing_policy:policy(provider),capabilities:{...capabilities(provider),provider_symbol:symbol},
   strategy_plan:structuredClone(setup.origin!.plan), entitlement:{state:'ACTIVE',expiresAt:new Date(now+86400000).toISOString()}});
  Object.assign(x.account,{provider,immutable_identity:provider+':fixture',environment:environment.toLowerCase(),
   policy_profile_id:brain.policy_id,policy_version:brain.policy_version,
   policy_overrides:{policy_configuration:{preset:'BALANCED',houseMoney:'house-money/v1',allowedSymbols:[symbol],allowedStrategies:[d.id]}}});
  x.assignment.policy_version=brain.policy_version;
  Object.assign(x.context,{provider,environment,updated_at:at,provider_contract:spec,leverage:10,
   session_state:{...x.context.session_state,current_time_utc:at},runtime_health:{...x.context.runtime_health,last_heartbeat_at:at}});
  Object.assign(x.signal,{id:setup.id,strategy_id:d.id,strategy_version:d.version,symbol,timeframe:'1d',market_type:'crypto',
   direction:setup.side,stop_loss:setup.stop,tp1:setup.tp1,tp2:setup.tp2,entry_low:setup.fill,created_at:at,
   expires_at:new Date(now+60_000).toISOString()});
  x.qualified_set={...x.qualified_set,id:'CRYPTO_PERSONAL_QUALIFIED_SET',entries:[{...x.qualified_set.entries[0],
   strategyId:d.id,strategyVersion:d.version,supportedSymbols:[symbol],supportedTimeframes:['1d'],strategyParameters:{entry_engine_version:1}}]};
  x.measured_release=release;
  const decision=await authorizeCanonicalAccountSignal(db,{customerId:x.account.customer_id,accountId:x.account.id,
   signalId:setup.id,idempotencyKey:setup.id},at);
  assert.ok(['ALLOW','REDUCE'].includes(decision.decision),JSON.stringify(decision.reasonCodes));
  const jobs=await drainAccountDispatch(db,async plan=>{
   assert.equal(plan.routing.environment,environment);
   assert.equal(plan.provider,provider);
   assert.equal(plan.strategy_plan.identity.strategy_id,d.id);
   assert.ok(plan.orders.some(o=>o.role==='STOP_LOSS'&&o.reduce_only));
   return {accepted:true,receipt:{fixture:true}};
  });
  assert.equal(jobs[0]?.state,'SENT');
 }
});

test('the Forex pullback reaches both MT5 Personal and Prop Challenge authorization',async()=>{
 const d=defs.find(x=>x.id==='forex.execution-h1-trend-m15-pullback')!, ctx=fixture(d.id), at=ctx.evaluated_at, now=Date.parse(at);
 const scale=(series:readonly StrategyCandle[])=>series.map(b=>({...b,open:b.open/100+.1,high:b.high/100+.1,low:b.low/100+.1,close:b.close/100+.1}));
 const params={entry_engine_version:1};
 const release={id:'fx-execution-fixture',strategy_id:d.id,state:'PROMOTED',release_kind:'FORWARD_DEMO',immutable_configuration:{minSignalGrade:'A',strategies:[{
  id:d.id,version:d.version,enabled:true,minScore:d.config.min_score,minRiskReward:d.config.min_rr,
  maxBarsInTrade:d.config.max_bars_in_trade,symbols:d.config.allowed_symbols,timeframes:d.config.allowed_timeframes,parameters:params,
 }]}};
 const discovery=discoverWatchedStrategies({definitions:watchedStrategyCatalog([{...d.config,enabled:true}],[release]),
  symbol:'EURUSD',tf:'15m',rows:scale(ctx.candles),higher:scale(ctx.higher_timeframe_candles!),now});
 const setup=discovery.setups[0];
 assert.equal(setup?.entryDecision?.executionEligible,true,JSON.stringify(discovery.observations.find(o=>o.strategy_id===d.id)));
 for(const provider of ['MT5_PERSONAL','MT5_PROP'] as const){
  const fixture=mockSmokeDatabase(at), db=fixture.db, x:any=fixture.x;
  const prop=provider==='MT5_PROP', product=prop?'FOREX_PROP':'FOREX_PERSONAL', type=prop?'PROP_EVALUATION':'PERSONAL';
  const brain=prop?DEFAULT_MT5_PROP_EVALUATION_POLICY:x.policy, spec=mt5Spec(provider);
  Object.assign(x,{observed_at:at,product,policy:brain,contract:spec,
   connection:{state:'CONNECTED',capabilities:{trading:true}}, routing_policy:policy(provider),capabilities:capabilities(provider),
   strategy_plan:structuredClone(setup.origin!.plan),entitlement:{state:'ACTIVE',expiresAt:new Date(now+86400000).toISOString()}});
  Object.assign(x.account,{provider,account_mode:type,policy_profile_id:brain.policy_id,policy_version:brain.policy_version,
   policy_overrides:{policy_configuration:{preset:prop?'PROP_SAFE':'BALANCED',allowedSymbols:['EURUSD'],allowedStrategies:[d.id]}}});
  x.assignment.policy_version=brain.policy_version;
  Object.assign(x.context,{provider,account_type:type,updated_at:at,provider_contract:spec,
   prop_rules:prop?{daily_loss_cap_pct:4,total_trailing_drawdown_cap_pct:8,news_trading_allowed:false,
    weekend_holding_allowed:false,min_trading_days:5,current_trading_days:1,breach_status:'HEALTHY'}:null,
   session_state:{...x.context.session_state,current_time_utc:at},runtime_health:{...x.context.runtime_health,last_heartbeat_at:at}});
  Object.assign(x.signal,{id:setup.id,strategy_id:d.id,strategy_version:d.version,symbol:'EURUSD',timeframe:'15m',market_type:'forex',
   direction:setup.side,stop_loss:setup.stop,tp1:setup.tp1,tp2:setup.tp2,entry_low:setup.fill,created_at:at,
   expires_at:new Date(now+60000).toISOString()});
  x.qualified_set={...x.qualified_set,id:product+'_QUALIFIED_SET',product:prop?'PROP':'PERSONAL',entries:[{...x.qualified_set.entries[0],
   strategyId:d.id,strategyVersion:d.version,supportedSymbols:['EURUSD'],supportedTimeframes:['15m'],strategyParameters:params}]};
  x.provisioning={state:'ACTIVE',qualified_set_id:x.qualified_set.id,qualified_set_version:x.qualified_set.setVersion};
  x.measured_release=release;
  const decision=await authorizeCanonicalAccountSignal(db,{customerId:x.account.customer_id,accountId:x.account.id,
   signalId:setup.id,idempotencyKey:setup.id},at);
  assert.ok(['ALLOW','REDUCE'].includes(decision.decision),JSON.stringify(decision.reasonCodes));
  const jobs=await drainAccountDispatch(db,async plan=>{
   assert.equal(plan.provider,provider);
   assert.equal(plan.routing.environment,'DEMO');
   assert.equal(plan.strategy_plan.identity.strategy_id,d.id);
   return {accepted:true,receipt:{fixture:true}};
  });
  assert.equal(jobs[0]?.state,'SENT');
 }
});
