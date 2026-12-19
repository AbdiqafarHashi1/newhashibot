import test from 'node:test';
import assert from 'node:assert/strict';
import {refreshScanningAccounts} from '../../supabase/functions/_shared/scanner-provider-refresh.ts';
import {refreshConfirmedEntryProvider} from '../../supabase/functions/_shared/confirmed-entry-provider-refresh.ts';

function fixture(){
 const filters:unknown[][]=[];
 const rows=[{id:'active',customer_id:'owner',provider:'bybit',environment:'demo'}];
 const db={from:(name:string)=>{
  assert.equal(name,'connected_execution_accounts');
  const q:any={};
  for(const op of ['select','eq','in','is','not','order'])q[op]=(...args:unknown[])=>{filters.push([op,...args]);return q;};
  q.limit=async(n:number)=>{assert.equal(n,4);return {data:rows,error:null};};
  return q;
 }};
 return {db,rows,filters};
}

test('scan overlap uses only monitored, running and verified Bybit scopes and cannot dispatch',async()=>{
 const f=fixture(),started:string[]=[];
 await refreshScanningAccounts(f.db,async(db,account)=>{assert.equal(db,f.db);started.push(account.id);});
 assert.deepEqual(started,['active']);
 assert.deepEqual(f.filters.slice(1,-1),[
  ['eq','provider','bybit'],['in','environment',['demo','live']],['eq','enabled',true],['eq','execution_enabled',true],
  ['eq','monitor_enabled',true],['in','runtime_control',['START','RESUME']],['is','launch_archived_at',null],
  ['not','credentials_verified_at','is',null],['eq','provider_health','healthy'],
 ]);
});

test('a failed speculative read cannot suppress another account, provide authority or expose provider errors',async()=>{
 const f=fixture(),started:string[]=[];
 f.rows.push({...f.rows[0],id:'second'});
 await assert.rejects(refreshScanningAccounts(f.db,async(_db,account)=>{
  started.push(account.id);if(account.id==='active')throw Error('provider detail');
 }),/^Error: SCAN_PROVIDER_REFRESH_UNAVAILABLE$/);
 assert.deepEqual(started,['active','second']);
});

test('the entry refresh always checks exact ownership and age after the scheduled observation',async()=>{
 const f=fixture(),observed=Date.now(),filters:unknown[]=[];
 const owned={from:()=>{
  const q:any={select:()=>q,eq:(key:string,value:string)=>{filters.push([key,value]);return q;},
   single:async()=>({data:{account_id:'native',provider:'bybit',environment:'demo',provider_health:'healthy',last_synchronized_at:new Date(observed).toISOString()}})};
  return q;
 }};
 await refreshConfirmedEntryProvider(owned,f.rows[0],()=>observed+1000);
 assert.deepEqual(filters,[['id','active'],['customer_id','owner']]);
 // No refresh transport configured here. Old evidence cannot succeed by itself.
 await assert.rejects(refreshConfirmedEntryProvider(owned,f.rows[0],()=>observed+21000));
});
