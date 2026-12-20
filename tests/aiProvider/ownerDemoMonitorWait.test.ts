import test from 'node:test';
import assert from 'node:assert/strict';
import {waitForOwnerDemoMonitor} from '../../supabase/functions/_shared/owner-demo-monitor-wait.ts';

const start=Date.parse('2026-12-20T02:46:01.902Z');
const iso=(dt:number)=>new Date(start+dt).toISOString();
const unavailable=Error('SCOPED_PROVIDER_OBSERVATION_UNAVAILABLE');
function fixture(binance=false){
 const provider=binance?'binance':'bybit',environment=binance?'testnet':'demo';
 let now=start,reads=0;
 const account={id:'id',customer_id:'owner',account_id:'venue',execution_instance_id:'instance',provider,environment,provider_account_identity:'identity',account_mode:'PERSONAL',policy_version:'1',
  last_synchronized_at:iso(-56000),policy_overrides:{ai_execution:{version:3}}};
 const grant={schema:'ai-demo-signal-mirror/v1',mode:'SAMPLE_ALL_PUBLISHED',provider:provider.toUpperCase(),environment:environment.toUpperCase(),
  accountId:'id',customerId:'owner',approvedBy:'owner',approvedAt:iso(-300000),reference:'owner test',
  providerAccountIdentity:'identity',accountPolicyVersion:'1',aiSourceVersion:3};
 const source:any={account,ai_demo_signal_mirror:grant,signal:{status:'active',expires_at:iso(40000)}};
 let current:any={...account,provider_health:'healthy',last_synchronized_at:iso(3402)};
 const db={from(table:string){
  assert.equal(table,'connected_execution_accounts');const filters:Record<string,unknown>={};
  const query={select:()=>query,eq:(field:string,v:unknown)=>{filters[field]=v;return query;},single:async()=>{
   assert.deepEqual(filters,{id:'id',customer_id:'owner',account_id:'venue',provider,environment,
     execution_instance_id:'instance',policy_version:'1',provider_account_identity:'identity',enabled:true,monitor_enabled:true});
   reads++;
   return {data:now>=start+3402?current:account};
  }};return query;
 }};
 return {source,current,reads:()=>reads,elapsed:()=>now-start,
  wait:(error=unavailable)=>waitForOwnerDemoMonitor(db,source,error,()=>now,async dt=>{now+=dt;})};
}
test('owner demo uses completed concurrent monitor evidence within the original window without re-invoking it',async()=>{
 for(const f of [fixture(),fixture(true)]){await f.wait();assert.equal(f.elapsed(),3500);assert.equal(f.reads(),4);}
});
test('stale, changed, future or unhealthy evidence cannot substitute for owner observations',async()=>{
 for(const mutation of [{provider_health:'degraded'},{last_synchronized_at:iso(-56000)},
  {last_synchronized_at:iso(50000)},{account_id:'different'},{execution_instance_id:'different'}]){
  const f=fixture();Object.assign(f.current,mutation);await assert.rejects(f.wait(),/OBSERVATION_UNAVAILABLE/);
  assert(f.elapsed()<=7000);
 }
});
test('expiry, actual refresh errors, missing grant, other providers and live accounts never gain a retry',async()=>{
 const f=fixture();f.source.signal.expires_at=iso(2500);await assert.rejects(f.wait());assert(f.elapsed()<2500);
 for(const mutation of [{ai_demo_signal_mirror:null},{signal:{status:'active',expires_at:iso(-1)}},
  {signal:{status:'closed',expires_at:iso(20000)}},{account:{...f.source.account,environment:'live'}},
  {account:{...f.source.account,provider:'binance',environment:'live'},ai_demo_signal_mirror:{...f.source.ai_demo_signal_mirror,provider:'BINANCE',environment:'TESTNET'}}]){
  const g=fixture();Object.assign(g.source,mutation);await assert.rejects(g.wait());assert.equal(g.reads(),0);
 }
 const h=fixture();await assert.rejects(h.wait(Error('SCOPED_PROVIDER_REFRESH_FAILED')));assert.equal(h.reads(),0);
});
