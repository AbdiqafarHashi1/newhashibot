import {test} from 'node:test';import assert from 'node:assert/strict';
import {executionAccessBoundary,ownedExpiryQuantity} from '../../supabase/functions/_shared/execution-access-expiry';
test('expiry quantity never closes more than observed or owned exposure',()=>{assert.equal(ownedExpiryQuantity(2,.5),.5);assert.equal(ownedExpiryQuantity(.2,.5),.2);assert.throws(()=>ownedExpiryQuantity(1,undefined),/OWNED/);assert.throws(()=>ownedExpiryQuantity(NaN,1),/OWNED/);});
test('unknown subscription or RPC failure never becomes an expired account',async()=>{
 const owner={customer_id:'owner',account_id:'alias',execution_instance_id:'instance',credential_ref:'vault',execution_scope_key:'scope',environment:'testnet'},chain:any={select(){return this},eq(){return this},limit(){return Promise.resolve({data:[{id:'11111111-1111-4111-8111-111111111111',environment:'testnet'}]})}};
 const db:any={from:()=>chain,rpc:async()=>({error:{message:'offline'}})};await assert.rejects(executionAccessBoundary(db,owner,'BINANCE'),/UNAVAILABLE/);
 db.rpc=async()=>({data:{state:'NOT_CONFIGURED'}});assert.equal((await executionAccessBoundary(db,owner,'BINANCE')).state,'NOT_CONFIGURED');
 db.rpc=async()=>({data:{state:'EXPIRED',entitlement_id:'ent',expires_at:'2099-01-01T00:00:00Z'}});await assert.rejects(executionAccessBoundary(db,owner,'BINANCE'),/EVIDENCE/);
 db.rpc=async()=>({data:{state:'EXPIRED',entitlement_id:'ent',expires_at:'2020-01-01T00:00:00Z'}});assert.equal((await executionAccessBoundary(db,owner,'BINANCE')).state,'EXPIRED');
});
test('live access expiry requires the exact canonical binding and observed entitlement just like sandbox access',async()=>{
 const id='11111111-1111-4111-8111-111111111111',owner={customer_id:'owner',account_id:'alias',execution_instance_id:'instance',credential_ref:'vault',execution_scope_key:'scope',environment:'live'};
 const filters:any[]=[],chain:any={select(){return this},eq(key:string,value:any){filters.push([key,value]);return this},limit(){return Promise.resolve({data:[{id,environment:'live'}]})}};
 let calls=0,state:any={state:'EXPIRED',entitlement_id:'entitlement',expires_at:'2020-01-01T00:00:00Z'};
 const db:any={from:()=>chain,rpc:async(name:string,args:any)=>{calls++;assert.equal(name,'execution_access_boundary');assert.deepEqual(args,{p_account:id,p_customer:'owner'});return {data:state};}};
 assert.equal((await executionAccessBoundary(db,owner,'BINANCE')).state,'EXPIRED');
 for(const key of ['customer_id','account_id','execution_instance_id','credential_ref'])assert.ok(filters.some(([field,value])=>field===key&&value===owner[key as keyof typeof owner]));
 state={state:'NOT_CONFIGURED'};assert.equal((await executionAccessBoundary(db,owner,'BINANCE')).state,'NOT_CONFIGURED');
 state={state:'EXPIRED',entitlement_id:'entitlement',expires_at:'2099-01-01T00:00:00Z'};await assert.rejects(executionAccessBoundary(db,owner,'BINANCE'),/EVIDENCE_INVALID/);
 const before=calls;await assert.rejects(executionAccessBoundary(db,{...owner,environment:'testnet'},'BINANCE'),/CANONICAL_ACCOUNT_/);assert.equal(calls,before);
 db.rpc=async()=>({error:{message:'network unavailable'}});await assert.rejects(executionAccessBoundary(db,owner,'BINANCE'),/READ_UNAVAILABLE/);
});
