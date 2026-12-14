import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createOwnerReviewDatabase} from './ownerWeeklyReview.database.fixtures.ts';
import {profileRow as row,setupProfileSource,completeProfileSource} from './standardProfiles.database.fixtures.ts';
import {owner} from './authority.database.fixtures.ts';
import {multiInput,multiNow} from '../aiPolicy/aiOpportunityMultiframe.fixtures.ts';
import {aiOpportunityEvidenceScope,type AiOpportunityInput,type AiOpportunityPolicy} from '../../supabase/functions/_shared/ai-opportunity-generation.ts';
import {aiOpportunityHash,canonicalAiValue} from '../../supabase/functions/_shared/ai-opportunity-contract.ts';
import {parseAiConsumerCatalog} from '../../supabase/functions/_shared/ai-consumer-catalog.ts';
import {loadActiveOwnerGuidance} from '../../supabase/functions/_shared/owner-weekly-review.ts';

test('all three release migrations compose: current advice admits v2 MTF claims and stale advice cannot buy another review',async()=>{
 const db=await createOwnerReviewDatabase({installHourly:true});
 const value=async(sql:string,args:unknown[]=[])=> (await row(db,sql,args)).value;
 const guidance=()=>loadActiveOwnerGuidance({async rpc(name:string){assert.equal(name,'load_ai_owner_guidance');return {data:await value('select load_ai_owner_guidance() value'),error:null};}});
 const draft=(revision:number,content:string)=>value('select save_owner_guidance($1,$2,$3,$4,$5,$6,$7,$8) value',[
  owner,revision,'Weekly owner review',content,['SIGNAL_CRYPTO'],new Date(multiNow-7*86400000).toISOString(),new Date(multiNow-3600000).toISOString(),'review.md']);
 const activate=(revision:number,id:string)=>value('select activate_owner_guidance($1,$2,$3) value',[owner,revision,id]);
 async function prepared(){
  const p=await row<AiOpportunityPolicy>(db,'select * from ai_opportunity_program'),profiles=await value('select ai_consumer_profile_catalog() value');
  const {input}=await multiInput({symbols:['BTCUSDT'],policy:{...p,approved_at:new Date(p.approved_at!).toISOString(),valid_until:new Date(p.valid_until!).toISOString()},catalog:parseAiConsumerCatalog({revision:profiles[0].revision,profiles})});
  input.ownerGuidance=await guidance();return input;
 }
 const begin=async(input:AiOpportunityInput)=>{const scope=aiOpportunityEvidenceScope(input);return value('select begin_ai_opportunity_generation($1,$2,$3,$4,$5,$6) value',[
  await aiOpportunityHash(input),await aiOpportunityHash(scope),JSON.stringify(input),canonicalAiValue(input),input.policyVersion,canonicalAiValue(scope)]);};
 try{
  const inactive=await guidance();assert.deepEqual(inactive,{revision:1,active:null});
  const saved=await draft(1,'Review the recorded weekly outcomes without relaxing current evidence or execution limits.');
  await activate(saved.revision,saved.history[0].id);const active=await guidance();assert.equal(active.revision,2);assert(active.active);
  await setupProfileSource(db,'SHADOW');const input=await prepared();assert.equal(input.schema,'ai-opportunity-input/v2');assert.equal(input.observations.length,2);assert.deepEqual(input.ownerGuidance,active);
  const stale={...input,ownerGuidance:inactive};await assert.rejects(begin(stale),/OWNER_GUIDANCE_SNAPSHOT_STALE/);
  assert.equal((await row(db,'select count(*)::int n from ai_opportunity_runs')).n,0);
  const claim=await begin(input);assert.equal(claim.state,'CLAIMED');const next=await draft(3,'A draft remains historical advice until the owner explicitly activates it while paused.');
  assert.equal(next.revision,4);assert.deepEqual(await guidance(),active);assert.equal((await begin(input)).state,'CACHED');
  await completeProfileSource(db,input,claim,{empty:true});
  await db.exec("update ai_opportunity_program set mode='OFF'");await activate(next.revision,next.history[0].id);const changed=await guidance();assert.equal(changed.revision,3);
  await assert.rejects(begin(input),/OWNER_GUIDANCE_SNAPSHOT_STALE/);
  await setupProfileSource(db,'SHADOW');const current=await prepared();assert.deepEqual(current.ownerGuidance,changed);
  const duplicate=await begin(current);assert.equal(duplicate.state,'CACHED');assert.match(duplicate.reason,/ALREADY_REVIEWED/);
  assert.equal((await row(db,'select count(*)::int n from ai_opportunity_runs')).n,1);assert.equal((await row(db,'select count(*)::int n from ai_opportunity_observation_claims')).n,2);
  assert.equal((await row(db,'select count(*)::int n from ai_generation_requests')).n,1,'only the fixture settlement exists; no transport was called');
 }finally{await db.close();}
});
