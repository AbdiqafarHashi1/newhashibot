import test from 'node:test';
import assert from 'node:assert/strict';
import {signalWakeup} from '../../supabase/functions/_shared/signal-wakeup.ts';
import {drainAccountDispatch} from '../../supabase/functions/_shared/account-dispatch.ts';
import {aiDemoSignalMirrorScope} from '../../supabase/functions/_shared/ai-demo-signal-mirror.ts';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {transform} from 'esbuild';

test('a commit during delivery requests one extra claim, with no overlapping worker or unobserved failure',async()=>{
 let active=0,peak=0,runs=0,failures=0,release!:()=>void;
 const gate=new Promise<void>(resolve=>{release=resolve;});
 const queue=signalWakeup(async()=>{
  active++;runs++;peak=Math.max(active,peak);
  await gate;active--;
  if(runs===1)throw Error('worker offline');
 },()=>{failures++;});
 queue.wake();await Promise.resolve();
 queue.wake();queue.wake();assert.equal(runs,1);
 release();await queue.join();
 assert.deepEqual({runs,peak,failures},{runs:2,peak:1,failures:1});
 queue.wake();await queue.join();assert.equal(runs,3);
});

test('an unrelated account can qualify and dispatch while the first refresh is still running',async()=>{
 const src=await readFile('supabase/functions/_shared/production-account-authorization.ts','utf8');
 const compiled=await transform(src.slice(src.indexOf('export async function drainProductionAccountAuthorizations')).replace('export ',''),{loader:'ts',target:'es2022'});
 let release!:()=>void;
 const gate=new Promise<void>(resolve=>{release=resolve;});
 const jobs=['slow','fast','blocked','stopped','expired'].map(id=>({id,execution_account_id:id,customer_id:'owner',signal_id:id}));
 const calls:string[]=[],marks:string[]=[];
 const db={rpc:async(name:string,args:any)=>{
   if(name==='enqueue_production_account_authorizations')return {error:null};
   assert.equal(name,'load_production_account_authorization_input');
   return {data:{account:{id:args.p_account_id},signal:{status:'active',expires_at:new Date(Date.now()+(args.p_signal_id==='expired'?-5000:60000)).toISOString()}}};
  },from:()=>{
   const q:any={select:()=>q,eq:()=>q,order:()=>q,limit:()=>q,update:(patch:any)=>{marks.push(patch.decision_id);return q;},then:(done:any)=>done({data:jobs})};
   return q;
  }};
 const drain=runInNewContext(compiled.code+'\ndrainProductionAccountAuthorizations',{
  aiDemoSignalMirrorScope,
  prepareAutomaticMt5Evidence:async()=>{},prepareAutomaticCryptoEvidence:async()=>{},prepareAutomaticBybitEvidence:async()=>{},isAiExecutionSelected:()=>false,
  authorizeCanonicalAccountSignal:async(_db:any,{accountId}:any)=>{
   calls.push(accountId);return {id:accountId,decision:accountId==='fast'?'REDUCE':accountId==='slow'?'ALLOW':'BLOCK'};
  },
 });
 let count=0;
 const results=await drain(db,25,async({id}:any)=>{if(id==='slow')await gate;},async()=>{
  count++;if(count===1){assert.ok(marks.includes('fast'));assert.ok(!calls.includes('slow'));release();}
 });
 assert.deepEqual(Object.fromEntries(results.map((r:any)=>[r.id,r.error??r.decision??r.state])),
  {slow:'ALLOW',fast:'REDUCE',blocked:'BLOCK',stopped:'BLOCK',expired:'SIGNAL_NO_LONGER_EXECUTABLE'});
 assert.equal(count,2);assert.equal(calls.includes('expired'),false);assert.equal(calls.at(-1),'slow');
});

test('independent dispatch claims overlap and a missing acknowledgement stays UNKNOWN',async()=>{
 const jobs=['a','b'].map(id=>({id,execution_account_id:id,customer_id:'owner',decision_id:'decision-'+id}));
 const saved:Record<string,string>={};let release!:()=>void;
 const gate=new Promise<void>(resolve=>{release=resolve;});
 const db={rpc:async(name:string)=>{assert.equal(name,'claim_account_dispatch');return {data:jobs};},from:()=>{
  let account:string,patch:any;
  const q:any={select:()=>q,contains:()=>q,update:(value:any)=>{patch=value;return q;},eq:(k:string,v:string)=>{
   if(k==='account_id')account=v;
   if(k==='id')saved[v]=patch.dispatch_state;return q;
  },maybeSingle:async()=>({data:{execution_plan:{routing:{account_id:account,environment:'DEMO'},risk_decision:{decision_id:'decision-'+account,account:{customer_id:'owner'}}}}})};
  return q;
 }};
 const res=await drainAccountDispatch(db,async plan=>{
  if(plan.routing.account_id==='a'){await gate;throw Error('ambiguous timeout');}
  release();return {accepted:true,receipt:{success:true}};
 });
 assert.deepEqual(res,[{id:'a',state:'UNKNOWN'},{id:'b',state:'SENT'}]);assert.deepEqual(saved,{a:'UNKNOWN',b:'SENT'});
});

test('VIP and free text run independently with delivery order preserved per room',async()=>{
 const {processCanonicalPublicationBatch}=await import('../../supabase/functions/_shared/canonical-publication-worker.ts');
 const base={entityType:'lifecycle_event',eventType:'AI_OPPORTUNITY',eventVersion:1,attemptCount:1,customerId:null,leaseToken:'lease'};
 const claims=(['free','free','vip_crypto'] as const).map((destination,id)=>({...base,id:String(id),entityId:'event-'+id,destination}));
 const calls:string[]=[];let release!:()=>void;
 const gate=new Promise<void>(resolve=>{release=resolve;});
 const results=await processCanonicalPublicationBatch({
  workerId:'fixture',store:{claim:async()=>claims,loadTruth:async c=>({...c,occurredAt:new Date().toISOString(),payload:{source:'STRATEGY_GPT',market:'crypto',event_type:'ACTIVE',free_sampled:true}}),
   reservePart:async({claim})=>({state:'SEND',deliveryId:claim.id}),finishPart:async()=>{},finishClaim:async()=>{}},
  render:t=>[{text:t.entityId}],transport:{send:async({text})=>{
   calls.push(text);if(text==='event-0')await gate;
   if(text==='event-2')release();
   return {kind:'accepted',messageId:'12'};
  }},
 });
 assert.deepEqual(calls,['event-0','event-2','event-1']);
 assert.deepEqual(results.map(r=>r.id),['0','1','2']);assert.ok(results.every(r=>r.state==='SENT'));
});
