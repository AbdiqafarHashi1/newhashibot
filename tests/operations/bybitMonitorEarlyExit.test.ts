import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {transform} from 'esbuild';
import {readBybitAccountObservation,refreshBybitAccountAfterManagement} from '../../supabase/functions/_shared/bybit-account-observation.ts';
import {compactSuccessfulMonitorMetadata} from '../../supabase/functions/_shared/execution-monitor-storage.ts';
import {runtimeOwnershipFields} from '../../supabase/functions/_shared/execution-ownership.ts';
import {bybitNativeProtectionProof} from '../../supabase/functions/_shared/bybit-native-protection-proof.ts';
import {BYBIT_BASELINE_REFRESH_ACTION,BYBIT_BASELINE_REFRESH_CAPABILITY} from '../../supabase/functions/_shared/ai-baseline-refresh.ts';

test('actual Bybit monitor returns on lease contention or missing credentials before using snapshots',async()=>{
 const source=await readFile('supabase/functions/bybit-testnet-monitor/index.ts','utf8');
 const begin=source.indexOf('async function monitorBybit('),end=source.indexOf('  try {\n',source.indexOf('if (!hasKeys)',begin));
 assert.ok(begin>=0&&end>begin);
 const prefix=source.slice(begin,end)+"throw new Error('PROVIDER_SNAPSHOT_UNEXPECTED');\n}";
 const compiled=await transform(prefix,{loader:'ts',target:'es2022'});
 for(const lease of [false,true]){
  const heartbeats:any[]=[],released:any[]=[];
  const monitor=runInNewContext(compiled.code+'\nmonitorBybit',{
   crypto:{randomUUID:()=> 'run'},MONITOR_TIMEOUT_MS:100,MONITOR_ROW_LIMIT:100,MONITOR_CANCEL_LIMIT:10,MONITOR_REPAIR_LIMIT:10,BYBIT_BASELINE_REFRESH_ACTION,
   markStage:()=>{},withStage:async(_s:any,_name:any,_at:any,fn:any)=>fn(),acquireExecutionLease:async()=>lease,
   releaseBybitMonitorLease:(value:any)=>value,writeMonitorHeartbeat:async(_db:any,value:any)=>{heartbeats.push(value)},
   updateProvider:async()=>{},releaseExecutionLease:async(...args:any[])=>{released.push(args)},bybitEnvironment:()=> 'demo',
   synchronizeCanonicalMonitor:()=>{throw Error('UNAVAILABLE_SNAPSHOT_ACCESSED')},
  });
  const db={from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>({data:{enabled:true}})})})})};
  const result=await monitor(db,{}, {account_id:'routing'}, {apiKey:'',apiSecret:''});
  if(lease){assert.equal(result.monitor_health,'degraded');assert.equal(heartbeats[0].monitor_status,'degraded');}
  assert.equal(result.blocker,lease?'NO_API_KEYS':'MONITOR_ALREADY_RUNNING');assert.equal(result.success,false);assert.equal(heartbeats.length,1);assert.equal(released.length,lease?1:0);
 }
});

test('actual untracked Bybit truth cannot borrow same-symbol protection from another hedge position',async()=>{
 const source=await readFile('supabase/functions/bybit-testnet-monitor/index.ts','utf8');
 const begin=source.indexOf('    const localSymbols ='),end=source.indexOf('    const positionSymbolSet =',begin);
 assert.ok(begin>=0&&end>begin);
 const compiled=await transform('async function observe(){'+source.slice(begin,end)+'}',{loader:'ts',target:'es2022'});
 const position={symbol:'BTCUSDT',side:'Buy',positionIdx:1,size:'1',markPrice:'100',stopLoss:'0',takeProfit:'0',tpslMode:'Full'};
 const order={symbol:'BTCUSDT',side:'Sell',positionIdx:2,orderId:'sl',orderStatus:'Untriggered',orderType:'Market',triggerBy:'MarkPrice',triggerDirection:2,triggerPrice:'95',qty:'1',cumExecQty:'0',reduceOnly:true};
 for(const index of [2,1]){
  const written:any[]=[];
  const observe=runInNewContext(compiled.code+'\nobserve',{
   rows:[],activePositions:[position],orderList:[{...order,positionIdx:index},{...order,positionIdx:index,orderId:'tp1',qty:'.5',triggerDirection:1,triggerPrice:'110'},{...order,positionIdx:index,orderId:'tp2',qty:'.5',triggerDirection:1,triggerPrice:'120'}],
   bybitNativeProtectionProof,runtimeOwnershipFields,ownership:{customer_id:'customer',account_id:'native',execution_instance_id:'instance',execution_scope_key:'scope'},bybitEnvironment:()=> 'demo',
   supabase:{},stats:{warnings:[]},upsertTradeManagementTruthRow:async(_db:any,value:any)=>{written.push(value)},
  });
  await observe();assert.equal(written.length,1);
  assert.equal(written[0].protection_status,index===1?'protected':'missing_sl');assert.equal(written[0].sl_present,index===1);
  assert.equal(written[0].tp1_present,false);assert.equal(written[0].tp2_present,false);
  assert.equal(written[0].recovery_status,'manual_row_recovery_required');assert.equal(written[0].monitor_status,'untracked_position');
  assert.equal(JSON.parse(written[0].notes).owned_lifecycle_verified,false);
 }
});

test('actual Bybit monitor persists post-close balance and live environment without legacy entry claims',async()=>{
 const source=await readFile('supabase/functions/bybit-testnet-monitor/index.ts','utf8');
 const begin=source.indexOf('async function monitorBybit('),end=source.indexOf('\nDeno.serve',begin);
 assert.ok(begin>=0&&end>begin);
 const compiled=await transform(source.slice(begin,end),{loader:'ts',target:'es2022'});
 const proofs:any[]=[],settings:any[]=[],heartbeats:any[]=[],providerUpdates:any[]=[],observations:any[]=[],providerReads:any[]=[];
 const owner={customer_id:'customer',provider:'bybit',account_id:'native',execution_instance_id:'instance',credential_ref:'vault-ref',execution_scope_key:'customer:bybit:native:instance',environment:'live'};
 const row={id:'row',symbol:'BTCUSDT',status:'protected_native',raw_exchange_response:{certified_execution_plan_id:'plan'}};
 let managed=false;
 const db={from(table:string){
  if(table==='execution_provider_controls')throw Error('LEGACY_PROVIDER_SWITCH_IS_NOT_ACCOUNT_ENTRY_AUTHORITY');
  const q:any={select:()=>q,eq:()=>q,in:()=>q,order:()=>q,
   maybeSingle:async()=>({data:{enabled:false},error:null}),
   limit:async()=>({data:table==='execution_orders'?[row]:[],error:null}),
   upsert:(value:any)=>{if(table==='execution_account_runtime_proof')proofs.push(structuredClone(value));return Promise.resolve({error:null})},
   update:(value:any)=>{if(table==='execution_settings')settings.push(structuredClone(value));return q;},
   then:(resolve:any)=>Promise.resolve({error:null}).then(resolve)};
  return q;
 }};
 const monitor=runInNewContext(compiled.code+'\nmonitorBybit',{
  crypto:{randomUUID:()=> 'run'},MONITOR_TIMEOUT_MS:25000,MONITOR_ROW_LIMIT:25,MONITOR_CANCEL_LIMIT:25,MONITOR_REPAIR_LIMIT:30,ACTIVE_STATUSES:['protected_native'],BYBIT_BASELINE_REFRESH_ACTION,
  markStage:()=>{},assertMonitorBudget:()=>{},withStage:async(_s:any,_name:any,_at:any,fn:any)=>fn(),
  acquireExecutionLease:async()=>true,releaseExecutionLease:async()=>{},releaseBybitMonitorLease:(value:any)=>value,
  writeMonitorHeartbeat:async(_db:any,value:any)=>heartbeats.push(structuredClone(value)),updateProvider:async(_db:any,value:any)=>providerUpdates.push(structuredClone(value)),
  bybitEnvironment:()=> 'live',bybitBaseUrl:()=> 'https://api.bybit.com',runtimeOwnershipFields,ownershipFields:(value:any)=>value,
  readBybitAccountObservation,refreshBybitAccountAfterManagement,compactSuccessfulMonitorMetadata,
  bybitRequest:async(_credential:any,path:string)=>{
   providerReads.push({path,afterManagement:managed});
   if(path.endsWith('wallet-balance'))return {list:[{accountType:'UNIFIED',totalWalletBalance:managed?'1008':'1000',totalEquity:managed?'1008':'1001',totalAvailableBalance:managed?'1008':'990',totalInitialMargin:managed?'0':'10',totalPerpUPL:managed?'0':'1',coin:[{coin:'USDT',walletBalance:managed?'1008':'1000',equity:managed?'1008':'1001'}]}]};
   if(path.endsWith('position/list'))return {list:managed?[]:[{symbol:'BTCUSDT',positionIdx:0,side:'Buy',size:'.001',avgPrice:'90000',markPrice:'90000',leverage:'10',unrealisedPnl:'1'}],_bybit_response_time:Date.now()};
   return {list:managed?[]:[{symbol:'BTCUSDT',orderId:'stop',orderStatus:'Untriggered',orderLinkId:'hb:row:sl'}]};
  },
  isActiveOrder:(order:any)=>order.orderStatus==='Untriggered',executionAccessBoundary:async()=>({state:'ACTIVE'}),createAiCryptoNativeVenue:()=>({}),
  monitorAiCryptoRow:async()=>{managed=true;row.status='synced_closed';return true;},
  synchronizeCanonicalMonitor:async(value:any)=>observations.push(structuredClone({...value,store:undefined,lookupEntry:undefined})),
  maintainAiNativeLedgerAfterProof:async()=>({state:'SKIPPED'}),syncHyroInstantEvidence:async()=>{},collectCryptoProviderOutcomes:async()=>{},
  routeTelegramEvent:async()=>{},
 });
 const result=await monitor(db,{},owner,{apiKey:'fixture',apiSecret:'fixture'});
 assert.equal(result.success,true);assert.equal(managed,true);assert.equal(providerReads.filter(r=>r.afterManagement).length,3);
 assert.equal(proofs.length,1);assert.equal(proofs[0].account_state.account_wallet_balance,1008);assert.equal(proofs[0].account_state.account_initial_margin,0);
 assert.equal(proofs[0].account_state.flat_verified,true);assert.equal(proofs[0].account_state.bybit_positions_count,0);
 assert.equal(observations[0].ownership.environment,'live');assert.deepEqual(observations[0].positions,[]);assert.deepEqual(observations[0].orders,[]);
 assert.equal(observations[0].observedAt,proofs[0].observed_at);assert.equal(heartbeats[0].positions_seen,0);assert.equal(heartbeats[0].orders_seen,0);
 assert.ok(!result.warnings.some((warning:any)=>warning.warning==='NEW_ENTRIES_DISABLED_PROTECTION_MONITORING_CONTINUES'));
 for(const compact of [heartbeats[0].metadata,providerUpdates[0].metadata.bybit_monitor,settings[0].bybit_latest_monitor_result]){
  assert.equal(compact.account_wallet_balance,1008);assert.equal(compact.bybit_snapshot,undefined);assert.equal(compact.positions,undefined);
  assert.equal(compact.native_snapshot_reference.executionScopeKey,owner.execution_scope_key);
 }
});

test('actual baseline refresh makes only native reads and persists one flat scoped observation',async()=>{
 const source=await readFile('supabase/functions/bybit-testnet-monitor/index.ts','utf8');
 const begin=source.indexOf('async function monitorBybit('),end=source.indexOf('\nDeno.serve',begin);
 const compiled=await transform(source.slice(begin,end),{loader:'ts',target:'es2022'});
 for(const scenario of ['flat','position','order','failed_read','failed_write','busy','missing_keys'] as const){
  const proofs:any[]=[],reads:string[]=[],released:any[]=[],unexpected:string[]=[];
  const owner={customer_id:'customer',provider:'bybit',account_id:'native',execution_instance_id:'instance',credential_ref:'vault-ref',execution_scope_key:'customer:bybit:native:instance',environment:'demo'};
  const db={from(table:string){
   if(table==='execution_provider_controls')return {select:()=>({eq:()=>({maybeSingle:async()=>({data:{enabled:false},error:null})})})};
   if(table==='execution_account_runtime_proof')return {upsert:async(proof:any)=>{proofs.push(structuredClone(proof));return {error:scenario==='failed_write'?{message:'write failed'}:null}}};
   unexpected.push(table);throw Error('UNEXPECTED_DATABASE_MUTATION');
  }};
  const forbidden=(name:string)=>()=>{unexpected.push(name);throw Error(name)};
  const monitor=runInNewContext(compiled.code+'\nmonitorBybit',{
   crypto:{randomUUID:()=> 'run'},BYBIT_BASELINE_REFRESH_ACTION,BYBIT_BASELINE_REFRESH_CAPABILITY,
   MONITOR_TIMEOUT_MS:25000,MONITOR_ROW_LIMIT:25,MONITOR_CANCEL_LIMIT:25,MONITOR_REPAIR_LIMIT:30,
   markStage:()=>{},withStage:async(_s:any,_name:any,_at:any,fn:any)=>fn(),acquireExecutionLease:async()=>scenario!=='busy',
   releaseExecutionLease:async(...args:any[])=>{released.push(args)},bybitEnvironment:()=> 'demo',runtimeOwnershipFields,
   readBybitAccountObservation,
   bybitRequest:async(_credential:any,path:string)=>{
    reads.push(path);if(scenario==='failed_read')throw Error('native secret must not escape');
    if(path.endsWith('wallet-balance'))return {list:[{accountType:'UNIFIED',totalWalletBalance:'1000',totalEquity:'1000',totalAvailableBalance:'1000',totalInitialMargin:'0',totalPerpUPL:'0',coin:[{coin:'USDT',walletBalance:'1000',equity:'1000'}]}]};
    if(path.endsWith('position/list'))return {list:scenario==='position'?[{symbol:'BTCUSDT',positionIdx:0,side:'Buy',size:'.001',avgPrice:'90000',markPrice:'90000',leverage:'10'}]:[],_bybit_response_time:Date.now()};
    return {list:scenario==='order'?[{symbol:'BTCUSDT',orderId:'pending',orderStatus:'New'}]:[]};
   },
   bybitPost:forbidden('provider_mutation'),monitorAiCryptoRow:forbidden('manage_position'),
   synchronizeCanonicalMonitor:forbidden('reconcile_orders'),writeMonitorHeartbeat:forbidden('heartbeat'),
   updateProvider:forbidden('global_provider'),routeTelegramEvent:forbidden('telegram'),
  });
  const result=await monitor(db,{action:BYBIT_BASELINE_REFRESH_ACTION,execution_account_id:'canonical'},owner,{apiKey:scenario==='missing_keys'?'':'fixture',apiSecret:'fixture'});
  assert.deepEqual(unexpected,[],scenario);assert.equal(reads.length,['busy','missing_keys'].includes(scenario)?0:3,scenario);
  if(scenario==='flat'){
   assert.equal(result.success,true);assert.equal(result.provider_mutations,0);assert.equal(result.execution_account_id,'canonical');
   assert.equal(result.baseline_refresh_capability,BYBIT_BASELINE_REFRESH_CAPABILITY);
   assert.equal(proofs.length,1);assert.equal(proofs[0].execution_scope_key,owner.execution_scope_key);
   assert.equal(proofs[0].credential_ref,owner.credential_ref);assert.equal(proofs[0].environment,'demo');
   assert.equal(proofs[0].account_state.flat_verified,true);assert.equal(proofs[0].account_state.baseline_observation_only,true);
   assert.equal(proofs[0].account_state.account_wallet_balance,1000);
   assert.equal(proofs[0].observed_at,proofs[0].account_state.bybit_snapshot.observed_at);
   assert.equal(result.credential_ref,undefined);assert.equal(released[0][3],'completed');
  }else{
   assert.equal(result.success,false,scenario);assert.equal(proofs.length,scenario==='failed_write'?1:0,scenario);
   assert.equal(result.error_code,['position','order'].includes(scenario)?'CURRENT_FLAT_NATIVE_BASELINE_REQUIRED':scenario==='busy'?'CURRENT_PROVIDER_BASELINE_REFRESH_BUSY':'CURRENT_PROVIDER_BASELINE_REFRESH_FAILED');
   assert.equal(released.length,scenario==='busy'?0:1,scenario);assert.ok(!JSON.stringify(result).includes('secret'));
  }
 }
});
