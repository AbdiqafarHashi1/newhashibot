import assert from 'node:assert/strict';
import fs from 'node:fs';
import {qualifiedFixture} from '../release1/fixtures.ts';
import {opportunity,iso} from '../aiPolicy/aiOpportunity.fixtures.ts';
import {initialAiOpportunityState,type AiOpportunityEvent} from '../../supabase/functions/_shared/ai-opportunity-lifecycle.ts';
import {immutableSignalHash} from '../../supabase/functions/_shared/scanner-signal-repository.ts';
import {runCanonicalPublicationWorker,renderCanonicalTruth} from '../../supabase/functions/_shared/canonical-publication-runtime.ts';
import {applyScannerSelectionPolicy} from '../../supabase/functions/_shared/scanner-selection-policy.ts';

// The connected worker now requires saved Signal authority and a versioned
// lifecycle event. Legacy SIGNAL_QUALIFIED rows are no longer a publish path.
const sourceAt=Math.floor(Date.now()/300_000)*300_000-300_000;
const template=await opportunity();
const plan=await opportunity({source:{...template.source,closedAt:iso(sourceAt)},
 expiresAt:iso(sourceAt+1_800_000),provenance:{...template.provenance,generatedAt:iso(sourceAt+10_000)}});
const state=initialAiOpportunityState(plan);
const event:AiOpportunityEvent={id:plan.id+':WATCH:'+sourceAt,opportunityId:plan.id,planHash:plan.provenance.planHash,
 type:'WATCH',at:plan.provenance.generatedAt,price:null,reason:'CONDITIONAL_PLAN_CREATED',stateVersion:state.version};
const proof={allowed:true,opportunity_id:plan.id,plan_hash:plan.provenance.planHash,event_id:event.id,
 plan,state,event,current_status:'WATCH',free_sampled:false};
const runtime={revision:1,lane:'PUBLISH',source_mode:'AI_ONLY',markets:['crypto'],crypto_symbol_budget:5};

class FakeDb {
 claimed=false;
 parts=new Map<string,any>();
 fixture=qualifiedFixture();
 signal=this.fixture.signal;
 calls:any[]=[];
 runtime:any=structuredClone(runtime);
 runtimeError:unknown=null;
 proof:any=structuredClone(proof);
 row={id:'e1',event_key:'ai-opportunity:'+event.id,event_type:'AI_OPPORTUNITY',event_version:1,
  occurred_at:event.at,payload:{source:'AI_ORIGIN',opportunity_id:plan.id,plan_hash:plan.provenance.planHash,
   event_id:event.id,event_type:event.type,market:plan.market,symbol:plan.symbol}};

 constructor(private legacy=false,admitted=true) {
  if(legacy)this.runtime.source_mode='AI_PLUS_APPROVED';
  if(!admitted)return;
  const id='crypto.launch-trend-pullback-48-1.5-5';
  this.signal.strategy_id=id;
  this.fixture.release.strategy_id=id;
  this.fixture.release.immutable_configuration.strategies[0].id=id;
  this.signal.immutable_hash=immutableSignalHash(this.signal);
 }

 async rpc(name:string,args:any={}) {
  this.calls.push([name,args]);
  if(name==='load_hashibot_signal_runtime_settings')return {data:this.runtime,error:this.runtimeError};
  if(name==='claim_signal_publication_work') {
   if(this.claimed)return {data:[],error:null};
   this.claimed=true;
   return {data:[{id:'w',entity_type:this.legacy?'signal':'lifecycle_event',entity_id:this.legacy?'s1':'e1',
    event_type:this.legacy?'SIGNAL_QUALIFIED':'AI_OPPORTUNITY',event_version:1,
    destination:this.legacy?'vip':'vip_crypto',customer_id:null,attempt_count:1,lease_token:'lease'}],error:null};
  }
  if(name==='ai_opportunity_publication_truth') {
   assert.deepEqual(args,{p_event_id:event.id,p_destination:'vip_crypto'});
   return {data:this.proof,error:null};
  }
  if(name==='reserve_canonical_delivery_part') {
   const row=this.parts.get(args.p_identity)??{id:'d',state:'RESERVED'};
   this.parts.set(args.p_identity,row);
   return {data:row,error:null};
  }
  if(name==='finish_canonical_delivery_part') {
   const row=[...this.parts.values()].find(part=>part.id===args.p_delivery_id);
   assert.ok(row,'a delivery receipt must finish its reserved part');
   Object.assign(row,{state:args.p_state,telegram_message_id:args.p_message_id});
   return {data:null,error:null};
  }
  if(name==='finish_signal_publication_work')return {data:null,error:null};
  throw new Error(name);
 }

 from(table:string) {
  const self=this;
  return {select(){return this},eq(){return this},or(){return this},order(){return this},limit(){return this},
   async maybeSingle(){return {data:structuredClone(table==='canonical_lifecycle_events'?self.row:
    table==='signals'?self.signal:table==='certified_strategy_plans'?{strategy_plan:self.fixture.plan}:
    table==='strategy_release_candidates'?self.fixture.release:null),error:null};}};
 }
}

const db=new FakeDb(),sent:string[]=[];
const result=await runCanonicalPublicationWorker(db,{workerId:'worker-a',transport:{send:async input=>{
 sent.push(input.identity);
 assert.equal(input.destination,'vip_crypto');
 assert.equal(input.parseMode,'HTML');
 assert.match(input.text,/<b>👀 BTC\/USDT — WATCH<\/b>/);
 assert.match(input.text,/⏳ WAIT · no entry/);
 assert.match(input.text,/Confirm: 5m close above <b>100<\/b>\./);
 assert.match(input.text,/Cancel level: <b>95<\/b>/);
 assert.doesNotMatch(input.text,/🎯|TP1:|TP2:|Entry reference:/);
 assert.ok(!input.text.includes(plan.id));
 return {kind:'accepted',messageId:'42'};
}}});
assert.equal(result[0].state,'SENT');
assert.deepEqual(sent,['lifecycle_event:e1:v1:vip_crypto:p0']);
assert.equal(db.calls[0][0],'load_hashibot_signal_runtime_settings');
assert.equal(db.calls.filter(call=>call[0]==='claim_signal_publication_work').length,1);
assert.deepEqual(db.parts.get(sent[0]),{id:'d',state:'DELIVERED',telegram_message_id:'42'});
assert.equal(db.calls.at(-1)[1].p_status,'sent');

const noSend={send:async()=>{throw new Error('held or acknowledged work must not send')}};
// A re-claimed work item reuses the accepted part; a settled restart is empty.
db.claimed=false;
assert.equal((await runCanonicalPublicationWorker(db,{workerId:'worker-b',transport:noSend}))[0].state,'SENT');
assert.deepEqual(await runCanonicalPublicationWorker(db,{workerId:'worker-c',transport:noSend}),[]);

async function assertHeld(fixture:FakeDb,reason:string) {
 const held=await runCanonicalPublicationWorker(fixture,{workerId:'held-worker',transport:noSend});
 assert.equal(held[0].state,'SUPPRESSED');
 assert.equal(fixture.calls.find(([name])=>name==='finish_signal_publication_work')?.[1].p_reason,'PUBLICATION_HELD:'+reason);
 assert.equal(fixture.parts.size,0);
}
const paused=new FakeDb();paused.runtime.lane='OFF';
await assertHeld(paused,'SIGNAL_RUNTIME_NEW_PUBLICATION_PAUSED');
const missing=new FakeDb();missing.runtime=null;
await assertHeld(missing,'SIGNAL_RUNTIME_NEW_PUBLICATION_PAUSED');
const unavailable=new FakeDb();unavailable.runtimeError={message:'fixture settings unavailable'};
await assertHeld(unavailable,'SIGNAL_RUNTIME_NEW_PUBLICATION_PAUSED');
const otherMarket=new FakeDb();otherMarket.runtime.markets=['forex'];
await assertHeld(otherMarket,'SIGNAL_RUNTIME_MARKET_PAUSED');
const unproved=new FakeDb();unproved.proof={allowed:false,reason:'AI_OPPORTUNITY_SOURCE_UNAVAILABLE'};
await assertHeld(unproved,'AI_OPPORTUNITY_SOURCE_UNAVAILABLE');
const changedPlan=new FakeDb();changedPlan.proof.plan.stop=94;
await assertHeld(changedPlan,'AI_OPPORTUNITY_HASH_INVALID');

// Even an otherwise admitted legacy signal cannot bypass versioned publication.
await assertHeld(new FakeDb(true),'VERSIONED_SIGNAL_MODE_ENTRY_REQUIRED');
const excluded=new FakeDb(true,false);
await assertHeld(excluded,'VERSIONED_SIGNAL_MODE_ENTRY_REQUIRED');
assert.throws(()=>renderCanonicalTruth({entityType:'signal',entityId:'s1',eventType:'SIGNAL_QUALIFIED',eventVersion:1,
 occurredAt:excluded.signal.created_at,payload:excluded.signal},'vip'),/VIP_STRATEGY_NOT_ADMITTED/);
const aiOnlyLegacy=new FakeDb(true);aiOnlyLegacy.runtime.source_mode='AI_ONLY';
await assertHeld(aiOnlyLegacy,'SIGNAL_RUNTIME_AI_ONLY');

assert.equal(applyScannerSelectionPolicy('2026-01-01T00:01:00Z',{lastSelectedAt:'2026-01-01T00:00:30Z'},
 {preventDuplicateSymbolSignals:true,cooldownMs:60_000}).reason,'scanner_cooldown');
assert.match(fs.readFileSync('supabase/functions/canonical-reporting-worker/index.ts','utf8'),/authorizeInternalOrAdmin/);
assert.match(fs.readFileSync('supabase/functions/phase-m-validation/index.ts','utf8'),/validationAccessDecision/);
assert.match(fs.readFileSync('supabase/functions/phase-m-shadow/index.ts','utf8'),/claim_validation_run/);
assert.doesNotMatch(fs.readFileSync('supabase/functions/_shared/phase-m-validation.ts','utf8'),/from\("signals"\)|commitScannerDecision|provider.*order/i);
console.log('Phase M connected runtime, versioned AI delivery, restart dedupe and saved authority tests passed');
