import {test} from 'node:test';
import assert from 'node:assert/strict';
import {maintainAiNativeLedgerAfterProof} from '../../supabase/functions/_shared/ai-native-ledger-monitor.ts';
import {AI_NATIVE_LEDGER_MAINTENANCE_MS} from '../../supabase/functions/_shared/ai-native-ledger-archive.ts';

function fixture(){
 const ownership={customer_id:'customer',provider:'bybit',account_id:'native-account',execution_instance_id:'instance',credential_ref:'credential-reference',environment:'demo',execution_scope_key:'customer:bybit:native-account:instance'};
 const proof={...ownership,monitor_status:'healthy',observed_at:new Date().toISOString(),account_state:{native_reads:{positions:true,orders:true}}};
 const account={...ownership,id:'execution-account',policy_overrides:{ai_execution:{enabled:false,source:'AI_ONLY'}},runtime_control:'PAUSE_NEW_ENTRIES',execution_enabled:false};
 const filters:Record<string,unknown>={},query={select:()=>query,eq:(key:string,value:unknown)=>{filters[key]=value;return query;},limit:async()=>({data:[account],error:null})};
 const db={from:(table:string)=>{assert.equal(table,'connected_execution_accounts');return query;}};
 const ready={state:'READY',scope:{executionAccountId:account.id},archive:{state:'READY',archiveId:'archive',receiptId:'completed-interval',through:proof.observed_at,reconciledThrough:proof.observed_at,highWaterThrough:proof.observed_at}};
 return {ownership,proof,account,filters,db,ready};
}

test('normal monitoring maintains the reviewed ledger with AI and new entries paused, using exact stored native scope',async()=>{
 const x=fixture();let calls=0;
 const receipt=await maintainAiNativeLedgerAfterProof(x.db,x.ownership,x.proof,async(db,account,proof)=>{
  calls++;assert.equal(db,x.db);assert.equal(account,x.account);assert.equal(proof,x.proof);assert.equal(account.execution_enabled,false);return x.ready;
 });
 assert.equal(calls,1);assert.equal(receipt.state,'READY');assert.equal(receipt.executionAuthority,false);
 assert.deepEqual(x.filters,{customer_id:'customer',provider:'bybit',account_id:'native-account',execution_instance_id:'instance',credential_ref:'credential-reference',environment:'demo'});
 assert.equal('credentialRef' in receipt,false);
});

test('foreign or unpersistable native proof never reaches account history reads',async()=>{
 for(const patch of [{customer_id:'foreign'},{provider:'binance'},{account_id:'foreign'},{execution_instance_id:'foreign'},{credential_ref:'foreign'},{execution_scope_key:'foreign'},{environment:'live'},{monitor_status:'degraded'},{observed_at:'not-a-time'}]){
  const x=fixture();let reads=0;
  const receipt=await maintainAiNativeLedgerAfterProof({from:()=>{reads++;throw Error('must not query');}},x.ownership,{...x.proof,...patch},async()=>{throw Error('must not sync');});
  assert.equal(receipt.state,'HELD');assert.equal(receipt.reason,'AI_NATIVE_LEDGER_EXACT_MONITOR_PROOF_REQUIRED');assert.equal(reads,0);
 }
});

test('background deferral is explicit older coverage with no execution authority; invalid deferrals remain held',async()=>{
 const x=fixture(),through=new Date(Date.parse(x.proof.observed_at)-60000).toISOString();
 const deferred={...x.ready,state:'DEFERRED',reason:'AI_NATIVE_LEDGER_MAINTENANCE_NOT_DUE',targetThrough:x.proof.observed_at,
  nextDueAt:new Date(Date.parse(through)+AI_NATIVE_LEDGER_MAINTENANCE_MS).toISOString(),
  archive:{...x.ready.archive,through,reconciledThrough:through,highWaterThrough:through}};
 const receipt=await maintainAiNativeLedgerAfterProof(x.db,x.ownership,x.proof,async()=>deferred);
 assert.equal(receipt.state,'DEFERRED');assert.equal(receipt.through,through);assert.equal(receipt.nextDueAt,deferred.nextDueAt);
 assert.equal(receipt.targetThrough,x.proof.observed_at);assert.equal(receipt.executionAuthority,false);
 for(const changed of [{reason:'ready'},{targetThrough:through},{nextDueAt:'invalid'},{nextDueAt:x.proof.observed_at},
  {archive:{...deferred.archive,state:'PENDING'}},{archive:{...deferred.archive,reconciledThrough:x.proof.observed_at}}]){
  assert.equal((await maintainAiNativeLedgerAfterProof(x.db,x.ownership,x.proof,async()=>({...deferred,...changed}))).state,'HELD');
 }
});

test('a native history failure is a bounded visible hold and does not interrupt later management or disclose provider details',async()=>{
 const x=fixture(),steps:string[]=[];
 const receipt=await maintainAiNativeLedgerAfterProof(x.db,x.ownership,x.proof,async()=>{steps.push('history-read');throw Error('AI_NATIVE_LEDGER_PROVIDER_PREFIX_UNAVAILABLE: private provider response');});
 steps.push('continue-native-close-reconciliation');
 assert.deepEqual(steps,['history-read','continue-native-close-reconciliation']);assert.equal(receipt.state,'HELD');assert.equal(receipt.reason,'AI_NATIVE_LEDGER_PROVIDER_PREFIX_UNAVAILABLE');
 assert.equal(JSON.stringify(receipt).includes('private provider response'),false);assert.equal(receipt.executionAuthority,false);
 const unavailable=await maintainAiNativeLedgerAfterProof(x.db,x.ownership,x.proof,async()=>{throw Error('credential-secret-value');});
 assert.equal(unavailable.reason,'AI_NATIVE_LEDGER_SYNC_UNAVAILABLE');assert.equal(JSON.stringify(unavailable).includes('credential-secret-value'),false);
});

test('monitor receipts distinguish no baseline, a completed prefix and exact current coverage without projecting a newer archive backwards',async()=>{
 const x=fixture();
 assert.equal((await maintainAiNativeLedgerAfterProof(x.db,x.ownership,x.proof,async()=>({state:'SKIPPED',reason:'AI_NATIVE_LEDGER_BASELINE_REQUIRED'}))).state,'SKIPPED');
 const before=new Date(Date.parse(x.proof.observed_at)-86400000).toISOString();
 const pending={...x.ready,state:'CATCH_UP_REQUIRED',reason:'AI_NATIVE_LEDGER_WALLET_RECONCILIATION_REQUIRED',archive:{...x.ready.archive,state:'PENDING',through:before,reconciledThrough:before}};
 const catchUp=await maintainAiNativeLedgerAfterProof(x.db,x.ownership,x.proof,async()=>pending);assert.equal(catchUp.state,'CATCH_UP_REQUIRED');assert.equal(catchUp.reason,'AI_NATIVE_LEDGER_WALLET_RECONCILIATION_REQUIRED');
 for(const result of [
  {...x.ready,archive:{...x.ready.archive,through:before}},
  {...x.ready,archive:{...x.ready.archive,through:new Date(Date.parse(x.proof.observed_at)+1).toISOString()}},
  {...x.ready,scope:{executionAccountId:'foreign'}},
  {...x.ready,archive:{...x.ready.archive,receiptId:null}},
  {...x.ready,archive:{...x.ready.archive,state:'PENDING',reconciledThrough:before}},
 ])assert.equal((await maintainAiNativeLedgerAfterProof(x.db,x.ownership,x.proof,async()=>result)).state,'HELD');
});
