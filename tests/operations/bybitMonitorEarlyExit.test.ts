import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {transform} from 'esbuild';
import {readBybitAccountObservation,refreshBybitAccountAfterManagement} from '../../supabase/functions/_shared/bybit-account-observation.ts';
import {compactSuccessfulMonitorMetadata} from '../../supabase/functions/_shared/execution-monitor-storage.ts';
import {runtimeOwnershipFields} from '../../supabase/functions/_shared/execution-ownership.ts';
import {bybitNativeProtectionProof} from '../../supabase/functions/_shared/bybit-native-protection-proof.ts';

test('actual Bybit monitor returns on lease contention or missing credentials before using snapshots',async()=>{
 const source=await readFile('supabase/functions/bybit-testnet-monitor/index.ts','utf8');
 const begin=source.indexOf('async function monitorBybit('),end=source.indexOf('  try {\n',source.indexOf('if (!hasKeys)',begin));
 assert.ok(begin>=0&&end>begin);
 const prefix=source.slice(begin,end)+"throw new Error('PROVIDER_SNAPSHOT_UNEXPECTED');\n}";
 const compiled=await transform(prefix,{loader:'ts',target:'es2022'});
 for(const lease of [false,true]){
  const heartbeats:any[]=[],released:any[]=[];
  const monitor=runInNewContext(compiled.code+'\nmonitorBybit',{
   crypto:{randomUUID:()=> 'run'},MONITOR_TIMEOUT_MS:100,MONITOR_ROW_LIMIT:100,MONITOR_CANCEL_LIMIT:10,MONITOR_REPAIR_LIMIT:10,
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

test('actual Bybit monitor persists post-close balance and exact live environment while entry controls remain off',async()=>{
 const source=await readFile('supabase/functions/bybit-testnet-monitor/index.ts','utf8');
 const begin=source.indexOf('async function monitorBybit('),end=source.indexOf('\nDeno.serve',begin);
 assert.ok(begin>=0&&end>begin);
 const compiled=await transform(source.slice(begin,end),{loader:'ts',target:'es2022'});
 const proofs:any[]=[],settings:any[]=[],heartbeats:any[]=[],providerUpdates:any[]=[],observations:any[]=[],providerReads:any[]=[];
 const owner={customer_id:'customer',provider:'bybit',account_id:'native',execution_instance_id:'instance',credential_ref:'vault-ref',execution_scope_key:'customer:bybit:native:instance',environment:'live'};
 const row={id:'row',symbol:'BTCUSDT',status:'protected_native',raw_exchange_response:{certified_execution_plan_id:'plan'}};
 let managed=false;
 const db={from(table:string){
  const q:any={select:()=>q,eq:()=>q,in:()=>q,order:()=>q,
   maybeSingle:async()=>({data:{enabled:false},error:null}),
   limit:async()=>({data:table==='execution_orders'?[row]:[],error:null}),
   upsert:(value:any)=>{if(table==='execution_account_runtime_proof')proofs.push(structuredClone(value));return Promise.resolve({error:null})},
   update:(value:any)=>{if(table==='execution_settings')settings.push(structuredClone(value));return q;},
   then:(resolve:any)=>Promise.resolve({error:null}).then(resolve)};
  return q;
 }};
 const monitor=runInNewContext(compiled.code+'\nmonitorBybit',{
  crypto:{randomUUID:()=> 'run'},MONITOR_TIMEOUT_MS:25000,MONITOR_ROW_LIMIT:25,MONITOR_CANCEL_LIMIT:25,MONITOR_REPAIR_LIMIT:30,ACTIVE_STATUSES:['protected_native'],
  markStage:()=>{},assertMonitorBudget:()=>{},withStage:async(_s:any,_name:any,_at:any,fn:any)=>fn(),
  acquireExecutionLease:async()=>true,releaseExecutionLease:async()=>{},releaseBybitMonitorLease:(value:any)=>value,
  writeMonitorHeartbeat:async(_db:any,value:any)=>heartbeats.push(structuredClone(value)),updateProvider:async(_db:any,value:any)=>providerUpdates.push(structuredClone(value)),
  bybitEnvironment:()=> 'live',bybitBaseUrl:()=> 'https://api.bybit.com',runtimeOwnershipFields,ownershipFields:(value:any)=>value,
  readBybitAccountObservation,refreshBybitAccountAfterManagement,compactSuccessfulMonitorMetadata,
  bybitRequest:async(_credential:any,path:string)=>{
   providerReads.push({path,afterManagement:managed});
   if(path.endsWith('wallet-balance'))return {list:[{accountType:'UNIFIED',totalWalletBalance:managed?'1008':'1000',totalEquity:managed?'1008':'1001',totalAvailableBalance:managed?'1008':'990',totalInitialMargin:managed?'0':'10',totalPerpUPL:managed?'0':'1',coin:[{coin:'USDT',walletBalance:managed?'1008':'1000',equity:managed?'1008':'1001'}]}]};
   if(path.endsWith('position/list'))return {list:managed?[]:[{symbol:'BTCUSDT',side:'Buy',size:'.001',unrealisedPnl:'1'}]};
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
 assert.ok(result.warnings.some((warning:any)=>warning.warning==='NEW_ENTRIES_DISABLED_PROTECTION_MONITORING_CONTINUES'));
 for(const compact of [heartbeats[0].metadata,providerUpdates[0].metadata.bybit_monitor,settings[0].bybit_latest_monitor_result]){
  assert.equal(compact.account_wallet_balance,1008);assert.equal(compact.bybit_snapshot,undefined);assert.equal(compact.positions,undefined);
  assert.equal(compact.native_snapshot_reference.executionScopeKey,owner.execution_scope_key);
 }
});
