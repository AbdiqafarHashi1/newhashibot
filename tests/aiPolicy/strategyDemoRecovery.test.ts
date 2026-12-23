import {test} from 'node:test';
import assert from 'node:assert/strict';
import {bybitReadAttempts} from '../../supabase/functions/_shared/bybit-demo-read.ts';
import {monitorRequest} from '../../supabase/functions/_shared/monitor-transport.ts';
import {freshBybitResult} from '../../supabase/functions/_shared/bybit-account-observation.ts';
test('monitor re-signs an HTTP 200 server error on Demo only, including native snapshot endpoints',async()=>{
 for(const path of ['/v5/position/list','/v5/order/realtime','/v5/account/wallet-balance']){
  let signed=0,retries=0;
  const out=await monitorRequest('GET',path,async()=>({url:'https://api-demo.bybit.com'+path,headers:{attempt:String(++signed)}}),
   async(_url,init)=>Response.json({retCode:(init.headers as any).attempt==='1'?10016:0,result:{list:[]},time:123}),()=>{retries++});
  assert.equal(JSON.parse(out.text).retCode,0);assert.equal(signed,2);assert.equal(retries,1);
  assert.throws(()=>freshBybitResult(JSON.parse(out.text),20000),/STALE/);
 }
});
test('demo read recovery is bounded and leaves errors, throttling and writes intact',async()=>{
 for(const [method,env,code,expected] of [['GET','demo',10016,3],['GET','demo',10000,3],['POST','demo',10016,1],['GET','live',10016,1],['GET','demo',10006,1],['GET','demo',10004,1]] as const){
  let count=0,time=0;
  const result=await bybitReadAttempts(method,env,8000,async budget=>{assert.equal(budget,8000-time);count++;return {response:new Response(),code}},async ms=>{time+=ms},()=>time);
  assert.equal(count,expected);assert.equal(result.code,code);
 }
 let attempts=0;
 await bybitReadAttempts('GET','demo',8000,async()=>{attempts++;return {response:new Response(null,{headers:{'retry-after':'3'}}),code:10016}});
 assert.equal(attempts,1);
});
test('monitor never retries a POST, a live application error, a credential rejection or a rate limit',async()=>{
 for(const [method,host,code] of [['POST','api-demo',10016],['GET','api',10016],['GET','api-demo',10006],['GET','api-demo',10005]] as const){
  let sent=0;
  const r=await monitorRequest(method,'/v5/order/realtime',async()=>({url:'https://'+host+'.bybit.com/v5/order/realtime',headers:{}}),async()=>{sent++;return Response.json({retCode:code})});
  assert.equal(sent,1);assert.equal(JSON.parse(r.text).retCode,code);
 }
});

import {acceptsEntryTracking,currentEntryTracking,trackingCanReconcile} from '../../supabase/functions/_shared/demo-entry-evidence.ts';
import {assertSampleBook} from '../../supabase/functions/_shared/binance-demo-sampling.ts';
function gapFixture(provider:'bybit'|'binance'='bybit'){
 const now=Date.now(),at=new Date(now-1500).toISOString(),environment=provider==='bybit'?'demo':'testnet';
 const a={id:'account',customer_id:'owner',account_mode:'PERSONAL',provider,environment,account_id:'native',execution_instance_id:'instance',
  credential_ref:'scope',provider_account_identity:'identity',policy_version:'v1',policy_overrides:{ai_execution:{version:3}}};
 const approval={schema:'ai-demo-signal-mirror/v1',mode:'SAMPLE_ALL_PUBLISHED',accountId:a.id,customerId:a.customer_id,
  provider:provider.toUpperCase(),environment:environment.toUpperCase(),providerAccountIdentity:'identity',accountPolicyVersion:'v1',
  aiSourceVersion:3,approvedBy:a.customer_id,approvedAt:at,reference:'fixture'};
 const tracking={continuity_state:'GAP_RECONCILIATION_REQUIRED',execution_account_id:a.id,customer_id:a.customer_id,currency:'USDT',
  reset_timezone:'UTC',tracking_day:at.slice(0,10),last_observed_at:at,last_balance:45,last_equity:43};
 const proof={...a,monitor_status:'healthy',observed_at:at,account_state:{native_reads:{orders:true,positions:true}}};
 const native={historyThrough:at,archivedLedger:{projection:{state:'READY',through:at}}};
 const data={state:tracking.continuity_state,tracking,proof};
 return {a,approval,data,tracking,proof,native,now};
}
test('a missed heartbeat stays visible and only the enrolled personal sandboxes may reconcile against the current signed ledger',async()=>{
 for(const venue of ['bybit','binance'] as const){
  const {a,approval,data,tracking,proof,native,now}=gapFixture(venue);
  assert(trackingCanReconcile(a,approval,data,now));
  assert(acceptsEntryTracking(a,approval,tracking,proof,native,now));
  assert(!acceptsEntryTracking(a,undefined,tracking,proof,native,now));
  assert(!acceptsEntryTracking(a,approval,tracking,proof,{},now));
  assert(!acceptsEntryTracking(a,approval,tracking,proof,{...native,historyThrough:new Date(now-3500).toISOString()},now));
  assert(!acceptsEntryTracking(a,approval,tracking,proof,{...native,archivedLedger:{projection:{...native.archivedLedger.projection,state:'PENDING'}}},now));
  assert(!trackingCanReconcile(a,approval,data,now+60000));
  assert(!trackingCanReconcile(a,approval,{...data,state:'UNKNOWN'},now));
  for(const patch of [{credential_ref:'wrong'},{execution_instance_id:'other'},{customer_id:'other'},{account_id:'other'},
   {monitor_status:'degraded'},{account_state:{native_reads:{orders:false,positions:true}}}]){
   assert(!trackingCanReconcile(a,approval,{...data,proof:{...proof,...patch}},now));
  }
  for(const patch of [{environment:'live'},{account_mode:'PROP_FUNDED'},{policy_version:'v2'}]){
   assert.throws(()=>trackingCanReconcile({...a,...patch},approval,data,now),/MIRROR_SCOPE/);
  }
  const query:any={select:()=>query,eq:()=>query,gte:()=>query,limit:()=>({data:[]})};
  const db={rpc:async()=>({data}),from:()=>query};
  const result=await currentEntryTracking(db,a,approval,async()=>assert.fail('no stale refresh'));
  assert.equal(result.data.state,'GAP_RECONCILIATION_REQUIRED');assert.equal(result.data.tracking.continuity_state,result.data.state);
  await assert.rejects(()=>currentEntryTracking(db,a,undefined),/BASELINE_NOT_READY/);
  let refreshes=0;query.limit=()=>({data:[{updated_at:now}]});
  await assert.rejects(()=>currentEntryTracking(db,a,approval,async()=>{refreshes++;}),/POST_DISPATCH_OBSERVATION_REQUIRED/);
  assert.equal(refreshes,1);
 }
});
test('published Binance strategy mirrors use the executable side while retaining depth, basis, expiry and both sides of the bracket',()=>{
 const now=Date.now(),expiry=new Date(now+8000).toISOString();
 const ref={price:0.5485,observedAt:new Date(now-150).toISOString(),expiresAt:expiry,maximumBasisBps:50};
 const plan:any={origin:'STRATEGY_GPT',market:'crypto',sourceSymbol:'DOTUSDT',side:'sell',stop:0.5537,tp1:0.5407,
  expiresAt:expiry,collaboration:{schema:'owner-rule/v1',entryLow:0.5483,entryHigh:0.5507},
  decision:{schema:'bybit-decision/v1',rankExpiresAt:expiry,maxSpreadBps:10}};
 const book={symbol:plan.sourceSymbol,time:now-100,bidPrice:0.5487,askPrice:0.5515,bidQty:7,askQty:2};
 assert.doesNotThrow(()=>assertSampleBook(plan,ref,book,7,now));
 assert.doesNotThrow(()=>assertSampleBook(plan,ref,{...book,bidPrice:0.5482},6,now));
 assert.doesNotThrow(()=>assertSampleBook({...plan,side:'buy',stop:0.54,tp1:0.554,collaboration:{...plan.collaboration,schema:'strategy-gpt-collaboration/v1'}},
  {...ref,price:0.551},book,2,now));
 for(const patch of [{bidPrice:0.542},{askPrice:plan.stop},{bidPrice:plan.tp1},{time:now-16000},{bidQty:6},{symbol:'LINKUSDT'}])
  assert.throws(()=>assertSampleBook(plan,ref,{...book,...patch},7,now));
 assert.throws(()=>assertSampleBook({...plan,origin:'AI_ORIGIN',collaboration:undefined},ref,book,7,now));
 assert.throws(()=>assertSampleBook(plan,ref,book,7,now+8000));
});
