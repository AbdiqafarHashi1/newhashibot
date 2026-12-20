import {test} from 'node:test';
import assert from 'node:assert/strict';
import {acquireDemoFollowup,approvedDemoFollowup,demoManagementReceipt,immediateDemoVenue} from '../../supabase/functions/_shared/demo-entry-followup.ts';
import {demoQuoteMayRefresh,refreshDemoBook} from '../../supabase/functions/_shared/demo-quote-refresh.ts';
const now=Date.UTC(2026,11,19,17),iso=(ms:number)=>new Date(now+ms).toISOString();
const grant={schema:'ai-demo-signal-mirror/v1',mode:'SAMPLE_ALL_PUBLISHED',provider:'BINANCE',environment:'TESTNET',
 accountId:'account',customerId:'customer',approvedBy:'customer',providerAccountIdentity:'native',accountPolicyVersion:'v',
 aiSourceVersion:1,approvedAt:iso(-20000),reference:'test'} as const;
const x={account:{id:'account',customer_id:'customer',provider:'binance',environment:'testnet',account_mode:'PERSONAL',
 provider_account_identity:'native',policy_version:'v',policy_overrides:{ai_execution:{version:1}}},ai_demo_signal_mirror:grant,
 signal:{id:'s',status:'active',expires_at:iso(90000)},ai_entry_current:true,provider_evidence_id:'old',
 ai_opportunity:{mode:'PUBLISH',state:{status:'ACTIVE',entryObservedAt:iso(0)},plan_hash:'p'},
 ai_evidence:{quote:{bid:100,ask:101,observedAt:iso(-100)}}};
const ai:any={demoSignalSampling:grant,plan:{id:'s',origin:'STRATEGY_GPT',market:'crypto',track:'SCALP',collaboration:{},provenance:{planHash:'p'},
 decision:{schema:'bybit-decision/v1',maxSpreadBps:10,rankExpiresAt:iso(90000)},expiresAt:iso(90000)},reasons:['AI_BYBIT_EXECUTION_INELIGIBLE']};
const noWait=async()=>{};
test('one replacement book can only reach a fresh full decision for the same owner, signal and receipt',async()=>{
 const next={...x,provider_evidence_id:'new',ai_evidence:{quote:{bid:101,ask:101.01,observedAt:iso(0)}}};
 let reads=0;
 const refresh=(value:any)=>refreshDemoBook(x,ai,async()=>{reads++;return {id:'new'};},async()=>value,()=>now);
 assert.equal(await refresh(next),next);assert.equal(reads,1);
 for(const bad of [x,{...next,ai_evidence:x.ai_evidence},{...next,account:{...x.account,environment:'live'}},
  {...next,ai_entry_current:false},{...next,signal:{...x.signal,id:'other'}},{...next,ai_demo_signal_mirror:null},
  {...next,ai_opportunity:{...x.ai_opportunity,plan_hash:'changed'}}])assert.equal(await refresh(bad),null);
 assert.equal(await refreshDemoBook(x,ai,async()=>{throw Error('network');},async()=>next,()=>now),null);
});
test('never requote a risk decision, a stale entry or unapproved account',()=>{
 for(const reason of ['BASIS_LIMIT_EXCEEDED','AI_BINANCE_MIRROR_PRICE_RANGE','AI_DEMO_NATIVE_BOOK_DEPTH_INSUFFICIENT'])assert(demoQuoteMayRefresh(x,{...ai,reasons:[reason]},now));
 assert(!demoQuoteMayRefresh(x,ai,now+85000));
 assert(!demoQuoteMayRefresh(x,{...ai,reasons:['BASIS_LIMIT_EXCEEDED','CAPITAL_LIMIT']},now));
 assert(!demoQuoteMayRefresh({...x,ai_evidence:{quote:{bid:100,ask:100.01}}},ai,now));
 assert(!demoQuoteMayRefresh({...x,account:{...x.account,environment:'live'}},ai,now));
 assert(!demoQuoteMayRefresh(x,{...ai,demoSignalSampling:undefined},now));
 assert(!approvedDemoFollowup(grant,'BINANCE','TESTNET','foreign','customer'));
 assert(approvedDemoFollowup({...grant,provider:'BYBIT',environment:'DEMO'},'BYBIT','DEMO','account','customer'));
});
test('wait for an explicitly busy account lease only, never force or repeat uncertain outcomes',async()=>{
 let n=0;
 assert(await acquireDemoFollowup(async()=>++n===3,noWait));assert.equal(n,3);
 n=0;assert(!await acquireDemoFollowup(async()=>{n++;return false;},noWait));assert.equal(n,6);
 n=0;await assert.rejects(acquireDemoFollowup(async()=>{n++;throw Error('lost');},noWait),/lost/);assert.equal(n,1);
});
test('visibility retries do not repeat mutations, obscure partial trades or replace a native order ID',async()=>{
 const calls:string[]=[];
 const v=immediateDemoVenue({
  async position(){return null;},async priceTick(){return 1;},
  async lookup(_s,_client,kind){calls.push(kind);return {id:'1',status:'PARTIAL',filledQuantity:.5} as any;},
  async place(){calls.push('place');throw Error('unknown');},
  async cancel(){calls.push('cancel');throw Error('unknown');}
 },noWait);
 assert.equal((await v.lookup('BTCUSDT','entry','ENTRY','1'))?.status,'PARTIAL');
 await assert.rejects(v.place({} as any));await assert.rejects(v.cancel({} as any));
 assert.deepEqual(calls,['ENTRY','place','cancel']);
 let n=0;
 const bad=immediateDemoVenue({...v,async lookup(){return {id:String(++n),status:'OPEN',filledQuantity:0} as any;}},noWait);
 await assert.rejects(bad.lookup('BTCUSDT','entry','ENTRY'),/IDENTITY_MISMATCH/);
});
test('a dispatch diagnostic retains no signed URLs and cannot claim protection on a lease conflict',()=>{
 const m={schema:'demo-immediate-management/v1',state:'LEASE_HELD',protection_verified:true,code:'https://invalid.invalid/?private',other:'omit'};
 assert.deepEqual(demoManagementReceipt(m),{management:{schema:m.schema,state:m.state,protection_verified:false}});
 assert.deepEqual(demoManagementReceipt({...m,schema:undefined}),{});
});
