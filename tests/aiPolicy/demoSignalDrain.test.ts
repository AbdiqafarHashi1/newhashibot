import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {transform} from 'esbuild';
import ts from 'typescript';
import {aiDemoSignalMirrorScope} from '../../supabase/functions/_shared/ai-demo-signal-mirror.ts';

test('actual authorization drain samples each published demo job sequentially with new reservation reads',async()=>{
 const path='supabase/functions/_shared/production-account-authorization.ts',source=await readFile(path,'utf8');
 const parsed=ts.createSourceFile(path,source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);
 const declaration=parsed.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='drainProductionAccountAuthorizations')!;
 const compiled=await transform(declaration.getText(parsed).replace(/^export /,''),{loader:'ts',target:'es2022'});
 const customer='owner',account={id:'demo',customer_id:customer,provider:'bybit',provider_account_identity:'native-demo',environment:'demo',account_mode:'PERSONAL',policy_version:'v1',policy_overrides:{ai_execution:{version:3}}};
 const scope={schema:'ai-demo-signal-mirror/v1',mode:'SAMPLE_ALL_PUBLISHED',accountId:'demo',customerId:customer,provider:'BYBIT',environment:'DEMO',providerAccountIdentity:'native-demo',accountPolicyVersion:'v1',aiSourceVersion:3,approvedBy:customer,approvedAt:new Date(Date.now()-1000).toISOString(),reference:'Owner all-published quality test'};
 const jobs=['scalp','intraday','swing'].map((signal_id,i)=>({id:'job-'+i,customer_id:customer,execution_account_id:'demo',signal_id}));
 let mixed=false;
 let reservations=0;const refreshes:number[]=[];const snapshots:number[]=[],authorized:string[]=[],marks:any[]=[];
 const db={rpc:async(name:string,args:any)=>{
  if(name==='enqueue_production_account_authorizations'||name==='reconcile_ai_execution_reservations')return{error:null};
  if(name==='load_production_account_authorization_input'){snapshots.push(reservations);return{data:{account,ai_demo_signal_mirror:scope,ai_demo_signal_source_current:mixed,signal:{id:args.p_signal_id,status:'active',expires_at:new Date(Date.now()+60000).toISOString()}}};}
  throw Error('UNEXPECTED_RPC:'+name);
 },from:(table:string)=>{assert.equal(table,'account_signal_authorization_jobs');let patch:any;
  const query:any={select(){return query},eq(){return query},order(){return query},limit(){return query},update(v:any){patch=v;return query},then(resolve:any){if(patch)marks.push(patch);resolve({data:jobs,error:null})}};return query;
 }};
 const forbidden=()=>{throw Error('DEMO_SAMPLING_MUST_NOT_RANK_AWAY_OTHER_SIGNALS')};
 const drain=runInNewContext(compiled.code+'\ndrainProductionAccountAuthorizations',{
  aiDemoSignalMirrorScope,isAiExecutionSelected:()=>true,prepareAutomaticMt5Evidence:async()=>{},prepareAutomaticCryptoEvidence:async()=>{},prepareAutomaticBybitEvidence:async()=>{},reconcileAiReservationObservation:async()=>{},
  prepareAiExecutionAdmission:forbidden,planAccountObjective:forbidden,
  authorizeCanonicalAccountSignal:async(_db:any,input:any)=>{authorized.push(input.signalId);if(mixed&&input.signalId==='scalp')return {id:'blocked',decision:'BLOCK',reason_codes:['MISSING_DEPTH']};reservations++;return{id:'decision-'+input.signalId,decision:'ALLOW'}},
 });
 const dispatched:number[]=[];
 const result=await drain(db,25,async()=>{refreshes.push(reservations)},async()=>{
  assert.equal(marks.at(-1).state,'RECORDED');
  dispatched.push(authorized.length);
 });
 assert.deepEqual(dispatched,[1,2,3]);
 assert.deepEqual(authorized,['scalp','intraday','swing']);assert.equal(result.length,3);assert.deepEqual(refreshes,[0,1,2],'recheck financial observation age before each admin demo job');
 assert.deepEqual(snapshots,[0,0,1,1,2,2]);assert.equal(marks.length,3);assert(marks.every(m=>m.state==='RECORDED'));
 // A refused first job cannot remain dispatch-pending in front of the next two.
 mixed=true;marks.length=0;authorized.length=0;dispatched.length=0;refreshes.length=0;
 Object.assign(account,{provider_health:'healthy',last_synchronized_at:new Date().toISOString()});
 await drain(db,25,async()=>{refreshes.push(1)},async()=>{dispatched.push(authorized.length)});
 assert.equal(marks[0].decision_id,'blocked');assert.equal(marks[0].dispatch_state,'FAILED');
 assert.equal(marks[0].last_error,'MISSING_DEPTH');assert.deepEqual(dispatched,[2,3]);
 assert.deepEqual(refreshes,[]);assert.equal(marks.length,3);
});

test('expiry keeps the original provider failure and never reauthorizes a missed entry',async()=>{
 const {drainProductionAccountAuthorizations}=await import('../../supabase/functions/_shared/production-account-authorization.ts');
 const patches:any[]=[];
 const db={rpc:async(name:string)=>{if(name==='enqueue_production_account_authorizations')return {error:null};assert.equal(name,'load_production_account_authorization_input');return {data:{signal:{status:'active',expires_at:new Date(Date.now()-2000).toISOString()}}}},from:()=>{
  let update:any;const q:any={select:()=>q,eq:()=>q,order:()=>q,limit:()=>q,update:(v:any)=>{update=v;return q},then:(done:any)=>{
   if(update)patches.push(update);done({data:[{id:'a',execution_account_id:'demo',last_error:'BYBIT_RESPONSE_STALE'}]});
  }};return q;
 }};
 await drainProductionAccountAuthorizations(db,25,async()=>assert.fail('refresh after expiry'),async()=>assert.fail('dispatch after expiry'));
 assert.equal(patches[0].last_error,'BYBIT_RESPONSE_STALE');assert.equal(patches[0].dispatch_state,'EXPIRED');
});
