import {test,before,after} from 'node:test';
import {PGlite} from '@electric-sql/pglite';
import {adoptExecutionPlan,disabledAdoptionPolicy} from '../../supabase/functions/_shared/professional-execution-adoption.ts';
import {cryptoAdoptionReceipt} from '../../supabase/functions/_shared/crypto-adoption-receipt.ts';
import {verifyProtection} from '../../supabase/functions/_shared/professional-protection-verification.ts';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {mockSmokeDatabase} from '../../scripts/connected-demo/mock.ts';
import {watchedStrategyCatalog} from '../../supabase/functions/_shared/watched-strategy-catalog.ts';
import {discoverWatchedStrategies} from '../../supabase/functions/_shared/watched-strategy-discovery.ts';
import {admitConditionalBatch} from '../../supabase/functions/_shared/conditional-signal-runtime.ts';
import {authorizeCanonicalAccountSignal} from '../../supabase/functions/_shared/production-account-authorization.ts';
import {drainAccountDispatch} from '../../supabase/functions/_shared/account-dispatch.ts';
import {BinanceTestnetAdoptionAdapter,BybitDemoAdoptionAdapter} from '../../supabase/functions/_shared/professional-execution-adapters.ts';
import {DEFAULT_BINANCE_PERSONAL_POLICY,DEFAULT_BYBIT_PERSONAL_POLICY} from '../../supabase/functions/_shared/account-execution-brain/contracts.ts';
import {capabilities,cryptoSpec,policy} from './support/planningFixture.ts';
import {cryptoSandboxOrigin} from '../../supabase/functions/_shared/crypto-sandbox-origin.ts';

const ledger=new PGlite();
before(async()=>{
 const migration=readFileSync('supabase/migrations/20260727000000_phase1ga_certified_runtime_preparation.sql','utf8');
 const table=migration.slice(migration.indexOf('create table'),migration.indexOf('create table if not exists public.certified_runtime_events'));
 const fn=migration.slice(migration.indexOf('create or replace function public.claim_certified_execution'),migration.indexOf('revoke all on function public.claim_certified_execution'));
 await ledger.exec(table+fn);
});
after(()=>ledger.close());
const ids=['crypto.launch-trend-pullback-48-1.5-5','crypto.m1-swing-continuation-4h-v1'];
// First confirmed setup per family after 200 bars in the retained warm-up archive.
// Fixture selection uses entry decisions alone. No subsequent bars are read by the scanner.
const cases={BTCUSDT:[244,222],ETHUSDT:[241,222],SOLUSDT:[243,201]};
for(const provider of ['BINANCE','BYBIT'] as const) for(const [symbol,counts] of Object.entries(cases)) for(const [index,id] of ids.entries()){
 test(provider+' '+symbol+' 4h '+id,async()=>{
  const brain=provider==='BINANCE'?DEFAULT_BINANCE_PERSONAL_POLICY:DEFAULT_BYBIT_PERSONAL_POLICY;
  const environment=provider==='BINANCE'?'TESTNET':'DEMO';
  const path='docs/research/mission1-qualification-b-20261202/data/klines-'+symbol+'-4h-1740787200000-1746057600000.json.gz';
  const rows=JSON.parse(gunzipSync(readFileSync(path)).toString()).slice(0,counts[index]).map((r:any[])=>({
   symbol,market_type:'crypto',timeframe:'4h',open_time:new Date(r[0]).toISOString(),open:+r[1],high:+r[2],low:+r[3],close:+r[4],volume:+r[5],quote_volume:+r[7],source:'BINANCE_USDM_PUBLIC_API',instrument_type:'USDT_PERPETUAL'
  }));
  const now=Date.parse(rows.at(-1).open_time)+14400000,at=new Date(now).toISOString();
  const def=watchedStrategyCatalog().find(d=>d.id===id)!;
  const params={...def.config.params,entry_engine_version:1};
  const release='offline-contract-only';
  const found=discoverWatchedStrategies({symbol,tf:'4h',now,rows,definitions:[{...def,lifecycle:'ENABLED',config:{...def.config,enabled:true,config_source:'measured_release:'+release,params}}]});
  const setup=found.setups[0];assert.equal(setup.entryDecision?.executionEligible,true);
  const admitted=new Set<string>();
  const store={expire:async()=>0,open:async()=>[],save:async()=>false,admit:async(s:typeof setup)=>{
   if(admitted.has(s.id))return false;admitted.add(s.id);return true;
  }};
  assert.equal((await admitConditionalBatch(store,[setup],now)).confirmed,1);
  assert.equal((await admitConditionalBatch(store,[setup],now)).admitted,0);
  const fixture=mockSmokeDatabase(at),db=fixture.db,x:any=fixture.x;
  const spec={...cryptoSpec(provider),symbol,tick_size:.000001,price_precision:6};
  Object.assign(x,{observed_at:at,product:'CRYPTO_PERSONAL',policy:brain,contract:spec,
   provisioning:{state:'ACTIVE',qualified_set_id:'CRYPTO_PERSONAL_QUALIFIED_SET',qualified_set_version:'set-v1'},
   connection:{state:'VERIFIED',capabilities:{verified:true,trading:true,withdrawal:false}},
   routing_policy:policy(provider),capabilities:{...capabilities(provider),provider_symbol:symbol},
   strategy_plan:structuredClone(setup.origin!.plan),entitlement:{state:'ACTIVE',expiresAt:new Date(now+86400000).toISOString()}});
  Object.assign(x.account,{provider,immutable_identity:provider+':'+environment+':fixture',environment:environment.toLowerCase(),policy_profile_id:brain.policy_id,policy_version:brain.policy_version});
  x.assignment.policy_version=brain.policy_version;
  x.account.policy_overrides.policy_configuration={preset:'BALANCED',houseMoney:'house-money/v1',allowedSymbols:[symbol],allowedStrategies:[id]};
  Object.assign(x.context,{provider,environment,updated_at:at,provider_contract:spec,leverage:10,
   session_state:{...x.context.session_state,current_time_utc:at},runtime_health:{...x.context.runtime_health,last_heartbeat_at:at}});
  Object.assign(x.signal,{id:setup.id,strategy_id:id,strategy_version:def.version,symbol,timeframe:'4h',market_type:'crypto',direction:setup.side,
   stop_loss:setup.stop,tp1:setup.tp1,tp2:setup.tp2,entry_low:setup.fill,created_at:at,expires_at:new Date(now+60000).toISOString()});
  x.qualified_set={...x.qualified_set,id:'CRYPTO_PERSONAL_QUALIFIED_SET',entries:[{...x.qualified_set.entries[0],strategyId:id,strategyVersion:def.version,supportedSymbols:[symbol],supportedTimeframes:['4h'],strategyParameters:params}]};
  x.measured_release={id:release,state:'PROMOTED',release_kind:'FORWARD_DEMO',strategy_id:id,immutable_configuration:{strategies:[{id,version:def.version,enabled:true,symbols:[symbol],timeframes:['4h'],parameters:params}]}};
  const input={customerId:x.account.customer_id,accountId:x.account.id,signalId:setup.id,idempotencyKey:setup.id};
  const decision=await authorizeCanonicalAccountSignal(db,input,at);
  assert.ok(['ALLOW','REDUCE'].includes(decision.decision),JSON.stringify(decision.reasonCodes));
  const jobs=await drainAccountDispatch(db,async(plan)=>{
   assert.equal(plan.routing.environment,environment);
   const entry=plan.orders.find((o:any)=>o.role==='ENTRY'), stop=plan.orders.find((o:any)=>o.role==='STOP_LOSS');
   assert.ok(entry.quantity>0 && entry.quantity<=decision.executionIntent.approvedQuantity);
   assert.equal(stop.quantity,entry.quantity);assert.equal(stop.reduce_only,true);
   const observed=new Map();
   const events:any[]=[];
   const adapter=new (provider==='BINANCE'?BinanceTestnetAdoptionAdapter:BybitDemoAdoptionAdapter)(plan,{
    async send(_op,payload,id){if(payload.symbol!==undefined)assert.equal(payload.symbol,symbol);assert.ok(!observed.has(id));
     const receipt={outcome:'ACKNOWLEDGED' as const,provider_order_id:'fixture-'+id,provider_position_id:null,provider_timestamp:at,raw_status:'NEW',redacted_evidence:{},error:null};
     observed.set(id,receipt);
     return id===entry.client_order_id?{...receipt,outcome:'AMBIGUOUS',raw_status:'timeout'}:receipt;},
    async lookup(id){return {found:observed.has(id),result:observed.get(id)??null};}
   });
   const policy={...disabledAdoptionPolicy(provider,environment),enabled:true,certification_state:'FORWARD_TEST' as const,
    account_ids:[x.account.id],execution_modes:[environment],rollout_percentage:100,customer_scope:{mode:'ALL_AUTHORIZED' as const,customer_ids:[]}};
   const truth={provider,environment,account_id:x.account.id,customer_id:x.account.customer_id,execution_mode:environment,
    observed_at:at,freshness:'KNOWN' as const,provider_health:'HEALTHY' as const,account_health:'HEALTHY' as const,provider_operational:true,
    available_margin:x.context.free_margin,contract_fingerprint:plan.capital_allocation_plan.diagnostics.contract_fingerprint,capability_fingerprint:plan.capability_fingerprint,
    routing_fingerprint:plan.routing_fingerprint,execution_fingerprint:plan.execution_fingerprint,canonical_symbol:symbol,provider_symbol:symbol,
    active_client_ids:[],conflicting_position:false,conflicting_open_entry:false,configuration_change_safe:true};
   const run={plan,policy,truth,now:at,port:adapter,executor_identity:'local-fixture',attempt_number:1,lease_ms:30000,
    claim_store:{async claimBatch(requests:any){const result=await ledger.query('select claim_certified_execution($1,$2,$3) as claims',[plan.execution_plan_id,x.account.id,JSON.stringify(requests)]);return result.rows[0].claims as any;},
     async markCompleted(keys:readonly string[],owner:string,completedAt:string){await ledger.query("update certified_runtime_claims set state='completed',completed_at=$1 where owner=$2 and idempotency_key=any($3)",[completedAt,owner,[...keys]]);}},
    event_store:{async append(e:any){events.push(e);return {appended:true,duplicate:false};},async list(){return events;}}};
   const denied=await adoptExecutionPlan({...run,truth:{...truth,environment:'LIVE'}});
   assert.equal(denied.submitted,false);assert.equal(observed.size,0);events.length=0;
   const result=await adoptExecutionPlan(run);assert.equal(result.submitted,true,JSON.stringify(result.events.at(-1)));
   assert.deepEqual(cryptoAdoptionReceipt(result),{success:true,uncertain:false,canonical_state:'ACKNOWLEDGED'});
   assert(events.some(e=>e.event_type==='RECONCILIATION_RESOLVED'));assert(observed.has(entry.client_order_id));
   const count=observed.size;
   assert.equal((await adoptExecutionPlan({...run,attempt_number:2})).submitted,false);assert.equal(observed.size,count);
   // Inject a confirmed full fill at the supervisor boundary. Provider acknowledgments alone cannot prove protection.
   const protection=[];
   for(const order of plan.orders.filter((o:any)=>o.role!=='ENTRY')){
    const ack=await adapter.submit(order);
    const seen=await adapter.lookupByClientId(order.client_order_id);assert.equal(seen.result?.provider_order_id,ack.provider_order_id);
    protection.push({role:order.role==='STOP_LOSS'?'STOP':order.role==='TAKE_PROFIT_1'?'TP1':'TP2',client_order_id:order.client_order_id,
     provider_order_id:ack.provider_order_id,account_id:x.account.id,provider_symbol:symbol,side:order.side,quantity:order.quantity,trigger_price:order.trigger,
     active:true,reduce_only_equivalent:order.reduce_only,trigger_direction_correct:true});
   }
   const verification={execution_plan:plan,execution_attempt:1,actual_filled_quantity:entry.quantity,actual_open_quantity:entry.quantity,
    remaining_entry_quantity:0,truth_observed_at:at,verified_at:at,truth_state:'KNOWN',observed_orders:protection,
    policy:{schema_version:'protection-failure-policy/v1',policy_id:'local',version:'1',stop_absence_grace_ms:1000,truth_maximum_age_ms:1000,
     stop_failure_action:'RECONCILE_THEN_SAFETY_CLOSE',target_failure_action:'RECONCILE_AND_DEGRADE',unknown_truth_action:'OPERATOR_INCIDENT'}};
   assert.equal(verifyProtection(verification as any).result,'VERIFIED');
   assert.equal(verifyProtection({...verification,observed_orders:protection.filter(p=>p.role!=='STOP')} as any).result,'MISSING');
   return {accepted:true,receipt:{sandbox:true}};
  });
  assert.equal(jobs[0]?.state,'SENT',JSON.stringify(fixture.receipts));
  await assert.rejects(authorizeCanonicalAccountSignal(db,input,new Date(now+60000).toISOString()),/CONFIRMATION_REQUIRED/);
 });
}
test('unscoped Crypto transport requires exact sandbox origin',()=>{
 assert.equal(cryptoSandboxOrigin('BINANCE','testnet'),'https://demo-fapi.binance.com');
 assert.equal(cryptoSandboxOrigin('BYBIT','demo'),'https://api-demo.bybit.com');
 for(const provider of ['BINANCE','BYBIT'] as const)assert.throws(()=>cryptoSandboxOrigin(provider,'live'));
 assert.throws(()=>cryptoSandboxOrigin('BYBIT','demo','https://api.bybit.com'));
});

test('submission requires a confirmed entry receipt and preserves unresolved reconciliation',()=>{
 const attempt={attempt_number:1};
 for(const [state,event,uncertain] of [['FAILED','RECONCILIATION_UNRESOLVED',true],['REJECTED','ENTRY_REJECTED',false]] as const){
  const result={attempt,submitted:true,shadow_only:false,events:[{event_type:event,execution_attempt_number:1}],projection:{state,errors:[]}};
  assert.deepEqual(cryptoAdoptionReceipt(result as any),{success:false,uncertain,canonical_state:state});
 }
});
