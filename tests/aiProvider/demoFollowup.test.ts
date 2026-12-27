import {test} from 'node:test';
import assert from 'node:assert/strict';
import {acquireDemoFollowup,approvedDemoFollowup,demoManagementReceipt,immediateDemoVenue} from '../../supabase/functions/_shared/demo-entry-followup.ts';
import {sampleDemoBooks,demoQuoteMayRefresh,refreshDemoBook,freshDemoObservation,recheckDemoSourceBeforeClaim} from '../../supabase/functions/_shared/demo-quote-refresh.ts';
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

test('a second AVAX book must have a genuinely newer financial observation before insert',async()=>{
 const original={...x,observed_at:iso(-5000),ai_evidence:{quote:{bid:6.069,ask:6.081,observedAt:iso(-300)}}};
 const admission={...ai,reasons:['AI_DEMO_SPREAD_LIMIT']};
 let stamp=original.observed_at,writes=0,forced=0;
 const force=async(_db:any,a:any,_clock:any,flag=false)=>{assert.equal(a,x.account);assert.equal(flag,true);forced++;};
 const db={rpc:async(name:string,args:any)=>{
  assert.equal(name,'track_current_provider_risk');assert.deepEqual(args,{p_customer:'customer',p_account:'account'});
  return {data:{state:'READY',proof:{observed_at:stamp}}};
 }};
 const next={...original,observed_at:iso(-100),provider_evidence_id:'new',
  ai_evidence:{quote:{bid:6.069,ask:6.070,observedAt:iso(0)}}};
 const check=()=>refreshDemoBook(original,admission,async()=>{
  if(!await freshDemoObservation(db,original,admission,()=>now,force))return null;
  writes++;return {id:'new'};
 },async()=>next,()=>now);
 for(const s of [iso(-5000),iso(-6000),iso(10),'invalid']){
  stamp=s;assert.equal(await check(),null);
 }
 assert.equal(writes,0);stamp=next.observed_at;
 assert.equal(await check(),next);assert.equal(writes,1);assert.equal(forced,5);
 assert.equal(await freshDemoObservation(db,original,{...admission,reasons:['CAPITAL_LIMIT']},()=>now,force),false);
 assert.equal(forced,5);
});

test('ADA source range can be reread once on each approved sandbox before claim',async()=>{
 for(const venue of ['BINANCE','BYBIT']){
  const provider=venue,environment=venue==='BINANCE'?'TESTNET':'DEMO';
  const approval={...grant,provider,environment};
  const input={...x,account:{...x.account,provider,environment},observed_at:iso(-3100),
   ai_demo_signal_source_current:true,ai_demo_signal_mirror:approval,ai_evidence:{quote:{bid:.1322,ask:.1323}}};
  const first={...ai,demoSignalSampling:approval,reasons:['AI_STRATEGY_GPT_ENTRY_RANGE_INVALID']};
  assert.equal(demoQuoteMayRefresh(input,first,now),true);
  let evaluations=0,loads=0;
  const check=(reasons:string[])=>recheckDemoSourceBeforeClaim(input,first,async()=>{loads++;return input;},
   async row=>{assert.equal(row,input);evaluations++;return {...first,reasons};},()=>now,noWait);
  assert.deepEqual((await check([]))?.admission.reasons,[]);
  assert.deepEqual((await check(first.reasons))?.admission.reasons,first.reasons);
  assert.deepEqual((await check(['CAPITAL_LIMIT']))?.admission.reasons,['CAPITAL_LIMIT']);
  assert.equal(evaluations,3);assert.equal(loads,3);
 }
});

test('never repeat a submission or recheck expired, changed, revoked, live or mixed failures',async()=>{
 const first={...ai,reasons:['AI_STRATEGY_GPT_ENTRY_RANGE_INVALID']};
 const original={...x,observed_at:iso(-1000),ai_demo_signal_source_current:true};
 let reads=0,evaluations=0;
 const check=(input:any,admission:any,next:any)=>recheckDemoSourceBeforeClaim(input,admission,
  async()=>{reads++;return next;},async()=>{evaluations++;return first;},()=>now,noWait);
 for(const reasons of [[],['CAPITAL_LIMIT'],['ORDER_STATUS_UNKNOWN'],[...first.reasons,'CAPITAL_LIMIT']])
  assert.equal(await check(original,{...first,reasons},original),null);
 assert.equal(await check({...original,account:{...x.account,environment:'live'}},first,original),null);
 assert.equal(await check({...original,signal:{...x.signal,expires_at:iso(0)}},first,original),null);
 assert.equal(reads,0);
 for(const patch of [{ai_demo_signal_mirror:null},{ai_entry_current:false},{ai_demo_signal_source_current:false},
   {observed_at:iso(0)},{provider_evidence_id:'new'},{account:{...x.account,id:'other'}},
   {ai_opportunity:{...x.ai_opportunity,plan_hash:'other'}},{signal:{...x.signal,id:'other'}}])
  assert.equal(await check(original,first,{...original,...patch}),null);
 assert.equal(evaluations,0);
});

test('each sandbox can recover the third moving book, with a bounded clock and no retry after a hard failure',async()=>{
 for(const binance of [true,false]){
  const provider=binance?'BINANCE':'BYBIT',environment=binance?'TESTNET':'DEMO';
  const scope={...grant,provider,environment};
  const first={...ai,demoSignalSampling:scope,reasons:['AI_DEMO_SPREAD_LIMIT']};
  for(const mode of ['clear','hard','wide','revoked','short','slow']){
   let n=0,elapsed=0,evaluations=0;
   const original={...x,account:{...x.account,provider,environment},ai_demo_signal_mirror:scope,
    signal:{...x.signal,expires_at:iso(mode==='short'?15000:90000)}};
   const outcome=await sampleDemoBooks(original,first,async()=>{n++;elapsed+=mode==='slow'?13000:300;return {id:'new'+n};},
    async()=>({...original,provider_evidence_id:'new'+n,ai_demo_signal_mirror:mode==='revoked'?null:scope,
     ai_evidence:{quote:{...x.ai_evidence.quote,observedAt:iso(elapsed)}}}),
    async()=>{evaluations++;return {...first,reasons:mode==='hard'?['STALE_ACCOUNT']:mode==='clear'&&n===2?[]:first.reasons};},
    ()=>now+elapsed,async ms=>{elapsed+=ms;});
   assert.equal(n,mode==='wide'?3:mode==='clear'?2:1);
   assert.equal(evaluations,mode==='revoked'?0:n);
   assert.equal(outcome.admission.reasons.length===0,mode==='clear');
  }
 }
});

test('a competing monitor may supply the new proof on either sandbox without resubmission',async()=>{
 for(const binance of [true,false]) for(const mode of ['ack','busy','missing','revoked','expired','invalid','stalled','error','ledger','same','future','budget']){
  const provider=binance?'BINANCE':'BYBIT',environment=binance?'TESTNET':'DEMO';
  const scope={...grant,provider,environment};
  const original={...x,observed_at:iso(-3000),account:{...x.account,provider,environment,
    execution_instance_id:'instance',account_id:'venue',last_synchronized_at:iso(-3000)},
   signal:{...x.signal,expires_at:iso(mode==='expired'?5300:90000)},ai_demo_signal_mirror:mode==='revoked'?null:scope};
  const admission={...ai,demoSignalSampling:scope,reasons:['AI_DEMO_SPREAD_LIMIT']};
  let elapsed=0,forced=0,queries=0,proofs=0;
  const db={from:(table:string)=>{
    assert.equal(table,'connected_execution_accounts');
    const query={select:()=>query,eq:()=>query,single:async()=>{
     queries++;
     if(mode==='stalled')elapsed+=8000;
     return {data:{...original.account,provider_health:'healthy',account_id:mode==='invalid'?'other':'venue',last_synchronized_at:iso(elapsed)}};
    }};
    return query;
   },rpc:async(name:string)=>{
    assert.equal(name,'track_current_provider_risk');proofs++;
    return {data:{state:mode==='ledger'?'CONTINUITY_GAP':mode==='missing'&&!queries?'CURRENT_FINANCIAL_OBSERVATION_REQUIRED':'READY',
      proof:{observed_at:queries&&mode!=='same'?iso(mode==='future'?elapsed+100:elapsed):original.observed_at}}};
   }};
  const run=()=>freshDemoObservation(db,original,admission,()=>now+elapsed,async()=>{
   forced++;
   if(mode==='busy')throw Error('SCOPED_PROVIDER_OBSERVATION_UNAVAILABLE');
   if(mode==='error')throw Error('SCOPED_PROVIDER_REFRESH_FAILED');
  },async ms=>{elapsed+=ms;},now+(mode==='budget'?300:12000));
  if(['ack','busy','missing'].includes(mode))assert.equal(await run(),true);
  else assert.equal(await run().catch(()=>false),false);
  assert.equal(forced,1);assert(queries<=1&&proofs<=2);
  if(['revoked','expired','budget','ledger','error'].includes(mode))assert.equal(queries,0);
 }
});

import {reobserveDemoReservations} from '../../supabase/functions/_shared/demo-reservation-refresh.ts';
test('owner replacement books must prove prior positions against the replacement evidence ID',async()=>{
 const input={...x,ai_demo_signal_source_current:true,provider_evidence_id:'replacement',context:{open_positions:[{symbol:'ETHUSDT'}]},
  ai_reservations:[{state:'OBSERVED',observed_evidence_id:'old',decision_id:'first'}]};
 const fresh={...input,ai_reservations:[{state:'OBSERVED',observed_evidence_id:'replacement',decision_id:'first'}]};
 let observations=0,loads=0;
 const run=(before:any,after:any=fresh,evidence='replacement')=>reobserveDemoReservations({
  rpc:async(name:string,args:any)=>{
   assert.equal(name,'load_production_account_authorization_input');
   assert.deepEqual(args,{p_customer_id:'customer',p_account_id:'account',p_signal_id:'s'});
   loads++;return {data:after};
  }},before,()=>now,async(_db,keys)=>{
   assert.deepEqual(keys,{customerId:'customer',accountId:'account',signalId:'s'});
   observations++;return {providerEvidenceId:evidence,observedDecisionIds:['first']};
  });
 assert.equal(await run(fresh),fresh);
 const flat={...input,context:{open_positions:[]}};
 assert.equal(await run(flat),flat);
 assert.deepEqual([observations,loads],[0,0]);
 assert.equal(await run(input),fresh);assert.deepEqual([observations,loads],[1,1]);
 await assert.rejects(run(input,fresh,'another'));assert.equal(loads,1);
 for(const other of [{...fresh,provider_evidence_id:'other'},{...fresh,ai_demo_signal_mirror:null},
   {...fresh,signal:{...fresh.signal,status:'expired'}},{...fresh,ai_opportunity:{...fresh.ai_opportunity,plan_hash:'other'}},
   {...fresh,account:{...fresh.account,environment:'live'}},{...fresh,ai_entry_current:false}]){
   await assert.rejects(run(input,other));
 }
 const unproved={...fresh,ai_reservations:[{state:'SUBMITTED',observed_evidence_id:null}]};
 assert.equal(await run(input,unproved),unproved);
});

import {reconcileBeforeDemoClaim} from '../../supabase/functions/_shared/demo-reservation-refresh.ts';
test('pre-claim re-proves stale demo inventory once, with the same reserved decision and no submission',async()=>{
 for(const venue of [{provider:'BYBIT',environment:'DEMO'},{provider:'BINANCE',environment:'TESTNET'}]){
  const binding={...venue,customerId:'customer',accountId:'account',signalId:'s',planId:'new',decisionId:'newD',symbol:'BTCUSDT'};
  const prior={decision_id:'oldD',signal_id:'oldS',execution_plan_id:'oldP',state:'SUBMITTED',observed_evidence_id:'old',provider_symbol:'ETHUSDT'};
  const reserved={decision_id:'newD',signal_id:'s',execution_plan_id:'new',state:'RESERVED',provider_symbol:'BTCUSDT'};
  const input={...x,account:{...x.account,provider:venue.provider.toLowerCase(),environment:venue.environment.toLowerCase()},
   ai_demo_signal_mirror:{...grant,...venue},ai_opportunity:{...x.ai_opportunity,plan:{...ai.plan,sourceSymbol:'BTCUSDT'}},
   ai_demo_signal_source_current:true,provider_evidence_id:'current',context:{open_positions:[{symbol:'ETHUSDT'}]},
   ai_reservations:[prior,reserved]};
  const fresh={...input,ai_reservations:[{...prior,state:'OBSERVED',observed_evidence_id:'current'},reserved]};
  let calls=0;
  const run=(before:any,after:any=fresh)=>reconcileBeforeDemoClaim({},before,binding,()=>now,async()=>{calls++;return after});
  assert.equal(await run(input),fresh);
  assert.equal(await run(fresh),fresh);
  assert.equal(calls,1);
  await assert.rejects(run({...input,ai_reservations:[prior,{...reserved,state:'SUBMITTED'}]}));
  await assert.rejects(run({...input,ai_reservations:[prior,reserved,{state:'UNCERTAIN'}]}));
  await assert.rejects(run({...input,account:{...input.account,environment:'live'}}));
  assert.equal(calls,1);
  for(const altered of [input,{...fresh,ai_reservations:[reserved]},{...fresh,provider_evidence_id:'changed'},
   {...fresh,ai_reservations:[{...fresh.ai_reservations[0],signal_id:'another'},reserved]},
   {...fresh,ai_demo_signal_mirror:null},{...fresh,ai_demo_signal_source_current:false}])await assert.rejects(run(input,altered));
  assert.equal(await run({...input,ai_demo_signal_mirror:null}).then(v=>v.ai_demo_signal_mirror),null);
 }
});
