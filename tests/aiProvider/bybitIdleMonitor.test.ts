import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {transform} from 'esbuild';
import {deferIdleBybitMonitor} from '../../supabase/functions/_shared/bybit-idle-monitor.ts';
import {bybitMonitorFleetStatus} from '../../supabase/functions/_shared/bybit-account-observation.ts';
import {settleExecutionAccounts,type EdgeExecutionOwnership} from '../../supabase/functions/_shared/execution-ownership.ts';

const observedAt='2030-01-01T07:00:02.000Z',now=Date.parse('2030-01-01T07:01:00.000Z');
const owner:EdgeExecutionOwnership={customer_id:'owner',provider:'bybit',account_id:'native',execution_instance_id:'instance',credential_ref:'ref',execution_scope_key:'owner:bybit:native:instance',environment:'demo'};
const options={automatic:true,activeStatuses:['protected','pending','failed']};

function fixture(){
 const proof={...owner,monitor_status:'healthy',observed_at:observedAt,account_state:{monitor_health:'healthy',flat_verified:true,native_reads:{positions:true,orders:true},
  bybit_positions_count:0,bybit_open_orders_count:0,protections_missing:0,warnings:[],bybit_snapshot:{schema:'bybit-signed-account-snapshot/v1',observed_at:observedAt,positions:[],orders:[]}}};
 const account={...owner,id:'canonical',account_mode:'PERSONAL',enabled:true,monitor_enabled:true,provider_health:'healthy',last_synchronized_at:observedAt};
 const heartbeat={...owner,success:true,monitor_status:'healthy',positions_seen:0,orders_seen:0,protections_missing:0,errors:[],metadata:{
  native_snapshot_reference:{schema:'owned-runtime-proof-reference/v1',executionScopeKey:owner.execution_scope_key,observedAt},
  ai_native_ledger_archive:{state:'READY',archiveId:'archive',receiptId:'receipt',observedAt,targetThrough:observedAt,through:observedAt,reconciledThrough:observedAt,highWaterThrough:observedAt,executionAuthority:false},
 }};
 const tables:Record<string,any>={execution_account_runtime_proof:proof,connected_execution_accounts:[account],execution_monitor_heartbeats:heartbeat,
  execution_orders:[],crypto_account_execution_truth:[],account_signal_authorization_jobs:[],hashibot_profiles:null};
 const calls:{table:string;filters:any[]}[]=[];let fail='';
 const db={from(table:string){
  assert.ok(Object.hasOwn(tables,table),table);const call={table,filters:[] as any[]};calls.push(call);
  const result=(single=false)=>({data:single&&Array.isArray(tables[table])?tables[table][0]:tables[table],error:fail===table?{message:'read unavailable'}:null});
  const q:any={select:()=>q,eq:(...x:any[])=>{call.filters.push(['eq',...x]);return q;},in:(...x:any[])=>{call.filters.push(['in',...x]);return q;},
   not:(...x:any[])=>{call.filters.push(['not',...x]);return q;},or:(...x:any[])=>{call.filters.push(['or',...x]);return q;},order:()=>q,limit:()=>q,
   maybeSingle:async()=>result(true),then:(resolve:any,reject:any)=>Promise.resolve(result()).then(resolve,reject),
   update:()=>{throw Error('NO_WRITES_ALLOWED');},upsert:()=>{throw Error('NO_WRITES_ALLOWED');}};
  return q;
 }};
 return {db,tables,calls,proof,account,heartbeat,fail:(name:string)=>{fail=name;}};
}

test('a healthy flat Personal account defers scheduled work without advancing native evidence',async()=>{
 const f=fixture(),before=structuredClone(f.tables);
 const result=await deferIdleBybitMonitor(f.db,owner,options,now);
 assert.equal(result?.state,'DEFERRED');assert.equal(result?.writes_skipped,true);assert.equal(result?.provider_requests,0);assert.equal(result?.execution_authority,false);
 assert.equal(result?.observed_at,observedAt);assert.equal(result?.next_poll_at,'2030-01-01T07:04:00.000Z');assert.deepEqual(f.tables,before);
 assert.equal(f.calls.length,7);
 assert.ok(f.calls.find(c=>c.table==='execution_orders')?.filters.some(x=>JSON.stringify(x)===JSON.stringify(['eq','execution_scope_key',owner.execution_scope_key])));
 assert.ok(f.calls.find(c=>c.table==='crypto_account_execution_truth')?.filters.some(x=>JSON.stringify(x)===JSON.stringify(['eq','execution_account_id','canonical'])));
 assert.equal(await deferIdleBybitMonitor(f.db,owner,options,Date.parse('2030-01-01T07:04:00.000Z')),null);
});

test('only the approved admin demo polls inside the three-minute risk window, even while paused',async()=>{
 const f=fixture(),due=Date.parse('2030-01-01T07:02:00Z');
 f.tables.hashibot_profiles={id:owner.customer_id};
 const status={eligible:true,enabled:true,mode:'SAMPLE_ALL_PUBLISHED',entriesRunning:false};
 const requests:any[]=[];
 const db={...f.db,rpc:async(name:string,args:any)=>{requests.push([name,args]);return {data:status,error:null};}};
 const result=await deferIdleBybitMonitor(db,owner,options,now);
 assert.equal(result?.next_poll_at,new Date(due).toISOString());
 assert.equal(result?.observed_at,observedAt);
 assert.deepEqual(requests,[['admin_ai_demo_signal_mirror_status',{p_actor:'owner',p_account:'canonical'}]]);
 status.entriesRunning=true;
 assert.equal(await deferIdleBybitMonitor(db,owner,options,due),null);
 status.enabled=false;
 assert.equal((await deferIdleBybitMonitor(db,owner,options,due))?.next_poll_at,'2030-01-01T07:04:00.000Z');
 status.enabled=true;
 f.tables.hashibot_profiles=null;
 assert.equal((await deferIdleBybitMonitor(db,owner,options,due))?.next_poll_at,'2030-01-01T07:04:00.000Z');
 assert.equal(requests.length,3);
 f.tables.hashibot_profiles={id:owner.customer_id};
 assert.equal(await deferIdleBybitMonitor({...db,rpc:async()=>({error:{message:'offline'}})},owner,options,now),null);
});

test('live accounts do not query demo approval or change their flat polling interval',async()=>{
 const f=fixture(),live={...owner,environment:'live' as const};
 for(const row of [f.account,f.proof,f.heartbeat])Object.assign(row,live);
 const result=await deferIdleBybitMonitor(f.db,live,options,now);
 assert.equal(result?.next_poll_at,'2030-01-01T07:04:00.000Z');
 assert.equal(f.calls.some(c=>c.table==='hashibot_profiles'),false);
});

test('manual and confirmed-entry refreshes always bypass idle scheduling before reading checkpoints',async()=>{
 const f=fixture();assert.equal(await deferIdleBybitMonitor(f.db,owner,{...options,automatic:false},now),null);assert.deepEqual(f.calls,[]);
});

test('native exposure, unknown protection, failed history or a changed scope cannot defer monitoring',async()=>{
 const mutations:((f:ReturnType<typeof fixture>)=>void)[]=[
  f=>{f.proof.account_state.flat_verified=false;},f=>{f.proof.account_state.bybit_positions_count=1;},
  f=>{f.proof.account_state.bybit_snapshot.positions.push({size:'1'} as never);},f=>{f.proof.account_state.bybit_snapshot.positions.push({size:NaN} as never);},
  f=>{f.proof.account_state.bybit_snapshot.orders.push({orderId:'pending'} as never);},f=>{f.proof.account_state.protections_missing=1;},
  f=>{f.proof.account_state.native_reads.orders=false;},f=>{f.proof.monitor_status='degraded';},
  f=>{f.proof.observed_at='2030-01-01T07:01:01Z';},f=>{f.proof.account_state.bybit_snapshot.observed_at='2030-01-01T07:00:01Z';},
  f=>{f.account.account_mode='PROP_INSTANT';},f=>{f.account.last_synchronized_at='2030-01-01T07:00:01Z';},f=>{f.account.provider_health='degraded';},
  f=>{f.heartbeat.metadata.ai_native_ledger_archive.state='HELD';},f=>{f.heartbeat.metadata.ai_native_ledger_archive.through='2030-01-01T06:59:00Z';},
  f=>{f.heartbeat.metadata.ai_native_ledger_archive.executionAuthority=true;},f=>{f.heartbeat.success=false;},
  f=>{f.heartbeat.errors.push('recovery required' as never);},f=>{f.heartbeat.metadata.native_snapshot_reference.observedAt='2030-01-01T07:00:01Z';},
 ];
 for(const key of ['customer_id','provider','account_id','execution_instance_id','credential_ref','execution_scope_key','environment']){
  mutations.push(f=>{(f.proof as any)[key]='different';});mutations.push(f=>{(f.heartbeat as any)[key]='different';});
 }
 for(const mutate of mutations){const f=fixture();mutate(f);assert.equal(await deferIdleBybitMonitor(f.db,owner,options,now),null);}
});

test('pending entries, tracked positions, ambiguous dispatch and any query failure resume normal polling',async()=>{
 for(const table of ['execution_orders','crypto_account_execution_truth','account_signal_authorization_jobs']){
  const f=fixture();f.tables[table]=[{id:'pending'}];assert.equal(await deferIdleBybitMonitor(f.db,owner,options,now),null,table);
 }
 for(const table of Object.keys(fixture().tables)){
  const f=fixture();f.fail(table);assert.equal(await deferIdleBybitMonitor(f.db,owner,options,now),null,table);
 }
});

test('a due ledger maintenance window shortens the idle delay without presenting older coverage as current',async()=>{
 const f=fixture(),proofAt='2030-01-01T07:05:02.000Z',through='2030-01-01T07:01:30.000Z',nextDueAt='2030-01-01T07:06:30.000Z';
 f.proof.observed_at=proofAt;f.proof.account_state.bybit_snapshot.observed_at=proofAt;f.account.last_synchronized_at=proofAt;
 f.heartbeat.metadata.native_snapshot_reference.observedAt=proofAt;
 Object.assign(f.heartbeat.metadata.ai_native_ledger_archive,{state:'DEFERRED',reason:'AI_NATIVE_LEDGER_MAINTENANCE_NOT_DUE',observedAt:proofAt,targetThrough:proofAt,through,reconciledThrough:through,highWaterThrough:through,nextDueAt});
 const result=await deferIdleBybitMonitor(f.db,owner,options,Date.parse('2030-01-01T07:06:00Z'));
 assert.equal(result?.next_poll_at,nextDueAt);assert.equal(result?.observed_at,proofAt);
 assert.equal(await deferIdleBybitMonitor(f.db,owner,options,Date.parse(nextDueAt)),null);
});

test('the real monitor handler defers cron-only idle work before credential reads and still executes explicit refreshes',async()=>{
 const source=await readFile('supabase/functions/bybit-testnet-monitor/index.ts','utf8');
 const compiled=await transform(source.slice(source.indexOf('Deno.serve(')),{loader:'ts',target:'es2022'});
 for(const scenario of ['cron','manual','entry'] as const){
  const f=fixture();let handler!:(req:Request)=>Promise<Response>,credentialReads=0,monitors=0;const payloads:any[]=[];
  runInNewContext(compiled.code,{
   Deno:{env:{get:()=> 'fixture'},serve:(fn:typeof handler)=>{handler=fn;}},createClient:()=>f.db,
   corsHeaders:{},Response,Date,BYBIT_BASELINE_REFRESH_ACTION:'refresh_baseline_snapshot',ACTIVE_STATUSES:options.activeStatuses,
   authorizeInternalOrAdmin:async()=>({ok:true,method:scenario==='cron'?'cron_pg_token_header':'service_role'}),
   enumerateExecutionAccounts:async()=>[owner],settleExecutionAccounts,bybitMonitorFleetStatus,
   deferIdleBybitMonitor:(db:any,o:any,input:any)=>deferIdleBybitMonitor(db,o,input,now),
   resolveEdgeProviderCredential:async()=>{credentialReads++;return {apiKey:'fixture',apiSecret:'fixture'};},
   withEdgeProviderCredential:async(_credential:any,fn:any)=>fn(),
   monitorBybit:async(_db:any,payload:any)=>{monitors++;payloads.push(payload);return {success:true,monitor_health:'healthy'};},
   json:(body:any,status=200)=>new Response(JSON.stringify(body),{status}),
  });
  const body=scenario==='entry'?{source:'confirmed_entry_refresh',customer_id:owner.customer_id,account_id:owner.account_id}:{};
  const response=await handler(new Request('https://fixture.test',{method:'POST',body:JSON.stringify(body)}));const result=await response.json();
  assert.equal(response.status,200);assert.equal(result.overall_status,'PASS');
  assert.equal(result.execution_adoption,'ACCOUNT_SCOPED');assert.equal(result.execution_adoption_message,'Entry status is set separately for each connected account.');
  assert.equal(credentialReads,scenario==='cron'?0:1);assert.equal(monitors,scenario==='cron'?0:1);
  assert.equal(result.writes_skipped,scenario==='cron');assert.equal(result.accounts_deferred,scenario==='cron'?1:0);
  if(scenario!=='cron')assert.deepEqual(JSON.parse(JSON.stringify(payloads[0])),body);
 }
});
