import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compactSuccessfulMonitorMetadata} from '../../supabase/functions/_shared/execution-monitor-storage.ts';

const observedAt = '2030-01-01T09:00:00.000Z';
const persisted = {executionScopeKey:'customer:bybit:account:instance',observedAt};
function fixture(){
 const wallet={list:[{accountType:'UNIFIED',coin:[{coin:'USDT',walletBalance:'1000',equity:'1010'}]}]};
 const positions=[{symbol:'BTCUSDT',size:'0.001',side:'Buy',avgPrice:'90000',stopLoss:'89000'}];
 const orders=Array.from({length:12},(_,i)=>({orderId:`native-${i}`,symbol:'BTCUSDT',qty:'0.001',triggerPrice:'89000',reduceOnly:true,orderStatus:'Untriggered'}));
 return {run_id:'monitor-run',monitor_health:'healthy',account_wallet_balance:1000,rows_checked:1,protections_created:1,
  warnings:[{warning:'EXISTING_POSITION_CONTINUES_WHILE_ENTRIES_PAUSED'}],
  ai_native_ledger_archive:{state:'DEFERRED',receiptId:'ledger-receipt',through:observedAt,executionAuthority:false},
  management_receipts:[{orderId:'native-protection',state:'ACKNOWLEDGED',stopPrice:90000}],
  bybit_snapshot:{schema:'bybit-signed-account-snapshot/v1',observed_at:observedAt,wallet,positions,orders},
  wallet,positions,open_orders:orders};
}

test('successful heartbeat compaction preserves action receipts and counters without mutating owned native financial proof',()=>{
 const original=fixture(),before=structuredClone(original),proof={account_state:original};
 const stored=compactSuccessfulMonitorMetadata(original,persisted);
 assert.deepEqual(proof.account_state,before);assert.notEqual(stored,original);
 for(const key of ['bybit_snapshot','wallet','positions','open_orders'])assert.equal(key in stored,false);
 for(const key of ['run_id','monitor_health','account_wallet_balance','rows_checked','protections_created','warnings','management_receipts','ai_native_ledger_archive'] as const)assert.deepEqual(stored[key],before[key]);
 assert.deepEqual(stored.native_snapshot_reference,{schema:'owned-runtime-proof-reference/v1',table:'execution_account_runtime_proof',...persisted,
  sourceSchema:'bybit-signed-account-snapshot/v1',positionRows:1,orderRows:12,currentProofOnly:true,historicalSnapshotIncluded:false});
 assert.ok(JSON.stringify(stored).length<JSON.stringify(original).length/2);
});

test('unknown or mismatched snapshot shapes are preserved instead of being represented as saved proof',()=>{
 const original=fixture();
 for(const [metadata,scope] of [
  [{...original,bybit_snapshot:{...original.bybit_snapshot,schema:'future/v2'}},persisted],
  [{...original,bybit_snapshot:{...original.bybit_snapshot,orders:null}},persisted],
  [original,{...persisted,observedAt:'invalid'}],
  [original,{...persisted,observedAt:'2030-01-01T09:01:00.000Z'}],
  [original,{...persisted,executionScopeKey:''}],
  [{warning:'provider unavailable',raw_failure:{reason:'fixture'}},persisted],
 ] as const)assert.equal(compactSuccessfulMonitorMetadata(metadata,scope),metadata);
});
