import test from 'node:test';
import assert from 'node:assert/strict';
import {AI_DEFAULT_CONSUMER_CATALOG} from '../../supabase/functions/_shared/ai-consumer-profiles.ts';
import {applyAiConsumerProfileChanges,parseAiConsumerProfileEditState,validateAiConsumerProfileChanges} from '../../supabase/functions/_shared/ai-consumer-profile-editing.ts';
import {handleAiOpportunityAdminAction} from '../../supabase/functions/_shared/ai-opportunity-admin.ts';
import {canonicalAiValue} from '../../supabase/functions/_shared/ai-opportunity-contract.ts';

const catalog=AI_DEFAULT_CONSUMER_CATALOG;
const changes={maximumHoldingSeconds:{SCALP:1800,INTRADAY:14400},preferredManagement:'FULL_TARGET' as const};
const request={action:'SAVE_AI_CONSUMER_PROFILE',expected_revision:catalog.revision,profile_id:'SIGNAL_CRYPTO',changes};
function mock(){
 const state={catalog:structuredClone(catalog),blockers:[] as {code:string;count:number}[],writes:0,error:null as string|null,corrupt:false};
 const read=()=>({revision:state.catalog.revision,catalog:state.catalog.profiles,editable:state.blockers.length===0,blockers:state.blockers});
 const db={async rpc(name:string,args?:any){
  if(name==='ai_consumer_profile_edit_state')return {data:structuredClone(read()),error:null};
  if(name==='save_ai_consumer_profile'){
   state.writes++;assert.equal(args.p_actor,'owner');
   if(state.error)return {data:null,error:{message:state.error}};
   assert.equal(args.p_expected_revision,state.catalog.revision);
   const next=applyAiConsumerProfileChanges(state.catalog,args.p_profile_id,args.p_changes,state.catalog.revision);
   const changed=canonicalAiValue(next)!==canonicalAiValue(state.catalog);
   state.catalog=applyAiConsumerProfileChanges(state.catalog,args.p_profile_id,args.p_changes,state.catalog.revision+(changed?1:0));
   const result={...read(),state:changed?'SAVED':'UNCHANGED'};
   return {data:state.corrupt?{...result,revision:state.catalog.revision+1}:result,error:null};
  }
  throw Error('Unexpected RPC '+name);
 }};
 return {state,db,read};
}
test('paused owner save uses current revision, preserves identities and applies one global revision to every profile',async()=>{
 const {state,db}=mock();
 const result:any=await handleAiOpportunityAdminAction(db,'owner',request);
 assert.equal(result.state,'SAVED');assert.equal(result.revision,2);assert.equal(state.writes,1);
 assert.equal(result.editable,true);assert.equal(result.catalog.length,10);
 for(const profile of result.catalog){
  const before=catalog.profiles.find(p=>p.id===profile.id)!;
  assert.equal(profile.revision,2);assert.equal(profile.purpose,before.purpose);assert.equal(profile.market,before.market);assert.equal(profile.label,before.label);
  if(profile.id==='SIGNAL_CRYPTO'){assert.deepEqual(profile.maximumHoldingSeconds,changes.maximumHoldingSeconds);assert.equal(profile.preferredManagement,'FULL_TARGET');}
  else assert.deepEqual({...profile,revision:1},before);
 }
 const unchanged:any=await handleAiOpportunityAdminAction(db,'owner',{...request,expected_revision:2});
 assert.equal(unchanged.state,'UNCHANGED');assert.equal(unchanged.revision,2);
});
test('active controls, stale revision and a backend race cannot be bypassed by direct handler invocation',async()=>{
 const active=mock();active.state.blockers=[{code:'AI_PROFILE_ACTIVE_EXECUTION_ACCOUNTS',count:2}];
 await assert.rejects(handleAiOpportunityAdminAction(active.db,'owner',request),/PAUSE_REQUIRED/);assert.equal(active.state.writes,0);
 const stale=mock();await assert.rejects(handleAiOpportunityAdminAction(stale.db,'owner',{...request,expected_revision:4}),/REVISION_CONFLICT/);assert.equal(stale.state.writes,0);
 for(const error of ['AI_PROFILE_EDIT_BLOCKED','AI_PROFILE_EDIT_BUSY_RETRY']){
  const race=mock();race.state.error=error;
  await assert.rejects(handleAiOpportunityAdminAction(race.db,'owner',request),new RegExp(error));assert.equal(race.state.writes,1);assert.equal(race.state.catalog.revision,1);
 }
});
test('supported styles can be disabled individually; quality, arbitrary prompts, risk and invalid holding edits are rejected',async()=>{
 for(const hold of [{SCALP:null,INTRADAY:900},{SCALP:300,INTRADAY:null}]){
  const value=validateAiConsumerProfileChanges({maximumHoldingSeconds:hold},'SIGNAL_CRYPTO',catalog);
  const next=applyAiConsumerProfileChanges(catalog,'SIGNAL_CRYPTO',value,2).profiles.find(p=>p.id==='SIGNAL_CRYPTO')!;
  assert.deepEqual(next.allowedTracks,hold.SCALP===null?['INTRADAY']:['SCALP']);
 }
 for(const value of [{prompt:'Make every signal win'},{riskPerTradePct:10},{minimumWeightedRewardR:.1},{purpose:'Owner prose'},
  {maximumHoldingSeconds:{SCALP:null,INTRADAY:null}},{maximumHoldingSeconds:{SCALP:299,INTRADAY:900}},
  {maximumHoldingSeconds:{SCALP:301,INTRADAY:900}},{maximumHoldingSeconds:{SCALP:14401,INTRADAY:900}},
  {maximumHoldingSeconds:{SCALP:300,INTRADAY:86700}},{maximumHoldingSeconds:{SCALP:300}},
  {preferredManagement:'MARTINGALE'}]){
  const {db,state}=mock();await assert.rejects(handleAiOpportunityAdminAction(db,'owner',{...request,changes:value}),/CHANGES_INVALID/);assert.equal(state.writes,0);
 }
});
test('editing readback rejects contradictory readiness, altered identity and an unconfirmed saved revision',async()=>{
 const {read}=mock();
 assert.throws(()=>parseAiConsumerProfileEditState({...read(),editable:false}),/EDIT_STATE_UNAVAILABLE/);
 assert.throws(()=>parseAiConsumerProfileEditState({...read(),blockers:[{code:'AI_PROFILE_SOURCE_MUST_BE_OFF',count:0}]}),/EDIT_STATE_UNAVAILABLE/);
 const bad=structuredClone(read());(bad.catalog[0] as any).label='Changed identity';assert.throws(()=>parseAiConsumerProfileEditState(bad),/CATALOG_INVALID/);
 const saving=mock();saving.state.corrupt=true;await assert.rejects(handleAiOpportunityAdminAction(saving.db,'owner',request),/CATALOG_INVALID|SAVE_UNCONFIRMED/);
});
