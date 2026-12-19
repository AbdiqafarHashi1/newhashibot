import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {transform} from 'esbuild';
import {createCryptoSubmissionEnvelope} from '../../supabase/functions/_shared/crypto-phase-f-execution.ts';
import {assertAiCryptoNativeEntryCapacity,assertAiNativeCapacityFresh} from '../../supabase/functions/_shared/ai-native-entry-capacity.ts';
import {admitExecutionQuote} from '../../supabase/functions/_shared/execution-quote-guard.ts';
import {bybitContract,bybitBook} from '../../supabase/functions/_shared/bybit-opportunity-market.ts';
import {validateBybitEntry} from '../../supabase/functions/_shared/ai-opportunity-lifecycle.ts';
import {stableFingerprint} from '../../supabase/functions/_shared/strategy-plan.ts';
import {instrument,ticker} from '../aiPolicy/bybitMarket.fixtures.ts';

const source=await readFile('supabase/functions/binance-testnet-execution/index.ts','utf8');
const start=source.indexOf('function exactTransport('),end=source.indexOf('\nasync function adoptCertifiedExecutionPlan(',start);
assert.ok(start>=0&&end>start);
const compiled=await transform(source.slice(start,end),{loader:'ts',target:'es2022'});

function fixture(provider:'BYBIT'|'BINANCE',ai=true){
 const at=Date.now(),iso=(time:number)=>new Date(time).toISOString();
 const account:any={immutable_identity:'verified-account',provider:provider.toLowerCase(),environment:provider==='BYBIT'?'demo':'testnet',enabled:true,execution_enabled:true,is_operational:false,credentials_verified_at:iso(at-60000),provider_health:'healthy'};
 const decision:any={id:'decision',customer_id:'customer',execution_account_id:'account',signal_id:'signal',decision:'ALLOW',authorized_risk_pct:.2,brain_version:'1',policy_profile_id:'policy',policy_version:'1',intent_id:'intent',approved_quantity:1,created_at:iso(at-1000)};
 const contract={symbol:'BTCUSDT',tick_size:.01,quantity_step:.01,minimum_quantity:.01,minimum_notional:5,contract_multiplier:1,quote_currency:'USDT'};
 const scoped:any={contract,observed_at:iso(at),account:{id:'account'},ai_entry_current:true};
 const capabilities:any={trading:true,withdrawal:false,verified:true};
 const capacity:any={schema:'ai-native-entry-capacity/v1',provider,accountId:'account',customerId:'customer',executionPlanId:'plan',providerSymbol:'BTCUSDT',physicalPositionsRequired:1,maximumPositions:2,reservedPhysicalPositions:0,expectedPositions:[],issuedAt:iso(at),expiresAt:iso(at+30000)};
 // Source certification is upstream; retain the actual native quote, cost,
 // capacity and submission-envelope checks at this transport boundary.
 const original={sourceSymbol:'BTCUSDT',side:'buy',timeframe:'5m',track:'SCALP',market:'crypto',maxHoldBars:6,stop:95,tp1:105,tp2:110,confirmation:{price:100},entry:{maxChaseR:.5},management:{tp1Fraction:.5},provenance:{generatedAt:iso(at-1000)},expiresAt:iso(at+300000),decision:{schema:'bybit-decision/v1',rankExpiresAt:iso(at+300000),maxSpreadBps:10,maxFundingBps:10}};
 const plan:any={provider,execution_plan_id:'plan',routing:{account_id:'account',provider_symbol:'BTCUSDT',environment:account.environment.toUpperCase()},risk_decision:{decision_id:'decision',authorized_envelope:{maximum_authorized_risk_amount:6}},capital_allocation_plan:{diagnostics:{contract_fingerprint:stableFingerprint(contract)},account:{account_currency:'USDT'},allocation:{entry_reference:100.01}},orders:[{role:'ENTRY',client_order_id:'entry',quantity:1}],strategy_plan:{decision:{action:'BUY'},risk_proposal:{initial_stop:95,tp1:105},evidence:{strategy_specific:{ai_origin:{plan:original}}}}};
 const requests:Array<{method:string;path:string}>=[],truth:any[]=[],positionEvidence={ageMs:0,omitTimestamp:false};
 let expireAfterTruth=false;
 const db={from(table:string){
  let selected='';const filters:Record<string,unknown>={};
  const query:any={select:(value:string)=>{selected=value;return query;},eq:(key:string,value:unknown)=>{filters[key]=value;return query;},maybeSingle:async()=>{
   if(table==='provider_connections'){assert.deepEqual(filters,{execution_account_id:'account',customer_id:'customer'});return {data:{capabilities},error:null};}
   assert.equal(table,'execution_account_policy_decisions');assert.deepEqual(filters,{execution_account_id:'account',id:'decision'});
   // Simulate PostgREST's selected relation, so a missing credential column
   // cannot pass merely because the fixture held a complete account object.
   const fields=selected.match(/connected_execution_accounts!inner\(([^)]+)\)/)![1].split(',');
   return {data:{...decision,connected_execution_accounts:Object.fromEntries(fields.map(field=>[field,account[field]]))},error:null};
  }};return query;
 },async rpc(name:string,args:any){
  if(name==='load_production_account_authorization_input'){assert.deepEqual({...args},{p_customer_id:'customer',p_account_id:'account',p_signal_id:'signal'});return {data:scoped,error:null};}
  if(name==='assert_ai_reserved_entry_capacity'){assert.deepEqual({...args},{p_account:'account',p_plan:'plan'});return {data:capacity,error:null};}
  assert.equal(name,'record_phase_f_crypto_submission');truth.push(args);
  if(expireAfterTruth)capacity.expiresAt=iso(Date.now()-1);
  return {data:'truth',error:null};
 }};
 const timing:{request_started_at?:string;acknowledged_at?:string}={};
 const request=async(method:string,path:string,_params:any,onSend?:()=>void)=>{
  requests.push({method,path});
  if(method==='POST'){assert.equal(truth.length,1);if(provider==='BYBIT')onSend?.();return {orderId:'native-order'};}
  if(path==='/v5/market/tickers')return {category:'linear',list:[ticker('BTCUSDT',Date.now())],_bybit_response_time:Date.now()};
  if(path==='/v5/market/instruments-info')return {category:'linear',list:[instrument('BTCUSDT')]};
  if(path==='/v5/position/list')return {list:[],nextPageCursor:'',...(positionEvidence.omitTimestamp?{}:{_bybit_response_time:Date.now()-positionEvidence.ageMs})};
  if(path==='/fapi/v1/ticker/bookTicker')return {bidPrice:'100',askPrice:'100.01'};
  if(path.startsWith('/v5/'))return {list:[],nextPageCursor:''};
  return [];
 };
 const transport=runInNewContext(compiled.code+'\nexactTransport',{
  Date,Error,stableFingerprint,createCryptoSubmissionEnvelope,admitExecutionQuote,bybitContract,bybitBook,validateBybitEntry,
  assertAiCryptoNativeEntryCapacity,assertAiNativeCapacityFresh,activeQuarantine:async()=>false,
  immutableAiManagement:()=>ai?{schema:'ai-execution-management/v1'}:null,readAiTrackedProtectionOrders:async()=>[],
  bybitRequest:request,binanceRequest:request,
 })(db,plan,timing);
 return {timing,account,decision,scoped,capabilities,capacity,positionEvidence,requests,truth,expireBeforeSend:()=>{expireAfterTruth=true;},send:()=>transport.send('SUBMIT_ENTRY',{symbol:'BTCUSDT',...(provider==='BYBIT'?{qty:1}:{quantity:1})},'entry')};
}

test('Bybit actual AI transport rejects missing or stale native position timestamps before recording or sending',async()=>{
 for(const patch of [{omitTimestamp:true},{ageMs:15_001},{ageMs:-5_000}]) {
  const f=fixture('BYBIT');Object.assign(f.positionEvidence,patch);
  const result=await f.send();
  assert.equal(result.outcome,'REJECTED');assert.equal(result.error.message,'BYBIT_POSITION_RESPONSE_STALE');
  assert.equal(f.truth.length,0);assert.equal(f.requests.some(call=>call.method==='POST'),false);assert.deepEqual(f.timing,{});
 }
});

for(const provider of ['BYBIT','BINANCE'] as const){
 for(const ai of [false,true])test(`${provider} actual ${ai?'AI':'existing'} transport submits an eligible customer without diagnostic designation`,async()=>{
  const f=fixture(provider,ai),result=await f.send();
  assert.equal(result.outcome,'ACKNOWLEDGED',result.error?.message);assert.equal(f.truth.length,1);
  assert.equal(f.requests.filter(call=>call.method==='POST').length,1);assert.equal(f.account.is_operational,false);
  if(provider==='BYBIT')assert.ok(Date.parse(f.timing.request_started_at!)<=Date.parse(f.timing.acknowledged_at!));
 });
 test(`${provider} actual transport blocks unverified, disabled or unhealthy customers even if designated diagnostic`,async()=>{
  for(const patch of [{credentials_verified_at:null},{credentials_verified_at:undefined},{enabled:false},{execution_enabled:false},{provider_health:'degraded'},{provider_health:'unknown'}]){
   const f=fixture(provider);Object.assign(f.account,patch,{is_operational:true});
   const result=await f.send();assert.equal(result.outcome,'REJECTED');assert.equal(result.error.message,'PROVIDER_ROUTE_NOT_READY');
   assert.equal(f.truth.length,0);assert.equal(f.requests.some(call=>call.method==='POST'),false);assert.deepEqual(f.timing,{});
  }
 });
 test(`${provider} customer readiness retains permission, intent, symbol and final native-proof freshness gates`,async()=>{
  for(const [patch,reason] of [
   [(f:ReturnType<typeof fixture>)=>{f.capabilities.verified=false;},'TRADING_PERMISSION_NOT_VERIFIED'],
   [(f:ReturnType<typeof fixture>)=>{f.decision.created_at=new Date(Date.now()-121000).toISOString();},'CRYPTO_INTENT_STALE'],
   [(f:ReturnType<typeof fixture>)=>{f.scoped.observed_at=new Date(Date.now()-301000).toISOString();},'SYMBOL_RULES_STALE'],
   [(f:ReturnType<typeof fixture>)=>{f.capacity.issuedAt=new Date(Date.now()-31000).toISOString();},'AI_NATIVE_CAPACITY_RECEIPT_EXPIRED'],
   [(f:ReturnType<typeof fixture>)=>f.expireBeforeSend(),'AI_NATIVE_CAPACITY_RECEIPT_EXPIRED'],
  ] as const){
   const f=fixture(provider);patch(f);const result=await f.send();
   assert.equal(result.outcome,'REJECTED');assert.equal(result.error.message,reason);
   assert.equal(f.requests.some(call=>call.method==='POST'),false);
  }
 });
}
