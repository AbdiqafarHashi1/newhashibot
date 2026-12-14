import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import type {PGlite} from '@electric-sql/pglite';
import {createStandardProfileDatabase,setupProfileSource,profileRow as row,completeProfileSource} from '../aiProvider/standardProfiles.database.fixtures.ts';
import {owner} from '../aiProvider/authority.database.fixtures.ts';
import {parseAiConsumerCatalog} from '../../supabase/functions/_shared/ai-consumer-catalog.ts';
import {buildAiOpportunityInput,aiOpportunityEvidenceScope,type AiOpportunityInput,type AiOpportunityPolicy} from '../../supabase/functions/_shared/ai-opportunity-generation.ts';
import {aiOpportunityHash,canonicalAiValue} from '../../supabase/functions/_shared/ai-opportunity-contract.ts';
import {multiNow,multiInput,multiAsset} from './aiOpportunityMultiframe.fixtures.ts';
import {iso} from './aiOpportunity.fixtures.ts';
export const multiMigration='20261214082340_hourly_multi_timeframe_ai_discovery.sql';
export async function installMultiFrame(db:PGlite){await db.exec((await readFile('supabase/migrations/'+multiMigration,'utf8')).replace(/\b(?:clock_timestamp|now)\(\)/g,'fixture_ai_now()'));}
async function prepared(db:PGlite,options:{symbols?:string[];now?:number;precision?:boolean}={}){
 const p=await row<AiOpportunityPolicy>(db,'select * from ai_opportunity_program'),profiles=(await row(db,'select ai_consumer_profile_catalog() value')).value;
 const policy={...p,approved_at:new Date(p.approved_at!).toISOString(),valid_until:new Date(p.valid_until!).toISOString()};
 return multiInput({...options,policy,catalog:parseAiConsumerCatalog({revision:profiles[0].revision,profiles})});
}
async function begin(db:PGlite,input:AiOpportunityInput){const scope=aiOpportunityEvidenceScope(input);
 return(await row(db,'select begin_ai_opportunity_generation($1,$2,$3,$4,$5,$6) result',[await aiOpportunityHash(input),await aiOpportunityHash(scope),JSON.stringify(input),canonicalAiValue(input),input.policyVersion,canonicalAiValue(scope)])).result;
}

test('hourly defaults apply only to paused sources and all approved running controls survive migration',async()=>{
 for(const running of [false,true]){const db=await createStandardProfileDatabase();try{
  if(running)await setupProfileSource(db,'SHADOW');const before=await row(db,'select * from ai_opportunity_program');
  await installMultiFrame(db);const after=await row(db,'select * from ai_opportunity_program');
  if(running)assert.deepEqual(after,before);
  else{assert.equal(after.mode,'OFF');assert.equal(after.daily_generation_limit,24);assert.equal(after.min_interval_seconds,3600);assert.deepEqual(after.frames,['5m','15m']);assert.equal(after.version,before.version+1);}
  assert.equal((await row(db,'select count(*)::int n from ai_opportunity_runs')).n,0);
  assert.equal((await row(db,"select has_function_privilege('service_role','hashibot_private.ai_multiframe_input_valid(jsonb,integer)','EXECUTE') allowed")).allowed,false);
 }finally{await db.close();}}
});

test('actual SQL atomically admits32 source windows across16 assets and rejects malformed or expanded context',async()=>{
 const db=await createStandardProfileDatabase();try{
  await installMultiFrame(db);await setupProfileSource(db,'SHADOW');
  const {input}=await prepared(db,{precision:true});assert.equal(input.observations.length,32);
  const pending=(await row(db,'select ai_unreviewed_opportunity_observations($1) ids',[JSON.stringify(input.observations.map(({id,identity,bars})=>({id,identity,bars})))])).ids;assert.equal(pending.length,32);
  for(const mutate of [
   (x:any)=>{delete x.multiTimeframe;},(x:any)=>{x.schema='ai-opportunity-input/v1';},
   (x:any)=>{x.multiTimeframe[0].frames.pop();},(x:any)=>{x.multiTimeframe[0].source.identity='another source';},
   (x:any)=>{x.multiTimeframe[0].frames[3].closedAt+=14400000;},
   (x:any)=>{x.multiTimeframe[0].frames[3].bars[0].at-=14400000;},
   (x:any)=>{x.observations.push(structuredClone(x.observations[0]));},
  ]){const invalid=structuredClone(input);mutate(invalid);
   // Build the submission directly so the test exercises database admission,
   // independently of the TypeScript validation that rejects the same packet.
   const scope={policyVersion:invalid.policyVersion,consumerProfileRevision:invalid.consumerProfileRevision,consumerScopes:invalid.consumerScopes,observations:[...invalid.observations].sort((a,b)=>a.id.localeCompare(b.id)).map(({id,identity,bars})=>({id,identity,bars}))};
   await assert.rejects(row(db,'select begin_ai_opportunity_generation($1,$2,$3,$4,$5,$6) result',[await aiOpportunityHash(invalid),await aiOpportunityHash(scope),JSON.stringify(invalid),canonicalAiValue(invalid),invalid.policyVersion,canonicalAiValue(scope)]),/AI_MULTIFRAME_INPUT_INVALID/);
  }
  const claim=await begin(db,input);assert.equal(claim.state,'CLAIMED');assert.equal((await row(db,'select count(*)::int n from ai_opportunity_observation_claims')).n,32);
  const saved=await row(db,'select input,input_canonical from ai_opportunity_runs where id=$1',[claim.run.id]);assert.deepEqual(saved.input,input);assert.equal(saved.input_canonical,null,'the existing storage trigger removes redundant canonical text after validation');
  const done=await completeProfileSource(db,input,claim,{empty:true});assert.equal(done.result.state,'COMPLETE');assert.equal((await row(db,'select status from ai_opportunity_runs where id=$1',[claim.run.id])).status,'NO_OPPORTUNITY');
  const subset=(await prepared(db,{symbols:['BTCUSDT'],precision:true})).input;assert.equal((await begin(db,subset)).state,'CACHED');
  const changed=structuredClone(subset);changed.ownerGuidance.revision=2;changed.coverage.news='Current news remains unavailable after a different context review.';
  assert.equal((await begin(db,changed)).state,'CACHED');assert.equal((await row(db,'select count(*)::int n from ai_opportunity_runs')).n,1);
 }finally{await db.close();}
});

test('hourly interval blocks a new15m packet until one full hour while the original claim stays deduplicated',async()=>{
 const db=await createStandardProfileDatabase();try{
  await installMultiFrame(db);await setupProfileSource(db,'SHADOW');const p=await row(db,'select version from ai_opportunity_program');
  await db.query('select save_ai_opportunity_program($1,$2,$3)',[owner,p.version,JSON.stringify({mode:'SHADOW',valid_until:iso(multiNow+86400000),min_interval_seconds:3600,daily_generation_limit:24,frames:['5m','15m']})]);
  const {input}=await prepared(db,{symbols:['BTCUSDT']});const claim=await begin(db,input);assert.equal(claim.state,'CLAIMED');await completeProfileSource(db,input,claim,{empty:true});
  await db.query("select set_config('fixture.ai.now',$1,false)",[iso(multiNow+900000)]);
  const early=await prepared(db,{symbols:['BTCUSDT'],now:multiNow+900000});const held=await begin(db,early.input);assert.equal(held.state,'HELD');assert.equal(held.reason,'AI_OPPORTUNITY_MIN_INTERVAL');
  await db.query("select set_config('fixture.ai.now',$1,false)",[iso(multiNow+3600000)]);
  const next=await prepared(db,{symbols:['BTCUSDT'],now:multiNow+3600000});assert.equal((await begin(db,next.input)).state,'CLAIMED');
  assert.equal((await row(db,'select count(*)::int n from ai_opportunity_runs')).n,2);
 }finally{await db.close();}
});

test('SQL commits a5m pullback using its original15m trend screen held once as context',async()=>{
 const db=await createStandardProfileDatabase();try{
  await installMultiFrame(db);await setupProfileSource(db,'SHADOW');const baseline=await prepared(db,{symbols:['BTCUSDT']});
  const profiles=(await row(db,'select ai_consumer_profile_catalog() value')).value,catalog=parseAiConsumerCatalog({revision:profiles[0].revision,profiles});
  const asset=multiAsset('BTCUSDT',multiNow,{triggers:['5m'],downFrames:['5m'],upFrames:['15m']}),screen=asset.acquired[1].observation!;
  const marker={id:'trend-candidate:'+screen.id,kind:'AI_TREND_CANDIDATE',source:'HASHIBOT_OBSERVED_TREND_SCREEN',url:null,symbol:screen.symbol,observedAt:iso(multiNow),expiresAt:iso(multiNow+120000),facts:{role:'ROTATING_TREND',direction:'buy',observationId:screen.id,quoteVolume24h:100000000,efficiency:.9,screeningRank:1}};
  const input=await buildAiOpportunityInput(asset.triggers,baseline.policy,multiNow,{requested:1,failed:[],consumerCatalog:catalog,consumerProfileIds:baseline.input.consumerProfiles.map(p=>p.id),consumerScopes:baseline.input.consumerScopes,multiTimeframe:[asset.context],context:[marker],ownerGuidance:{revision:1,active:null}});
  const plan={symbol:'BTCUSDT',side:'buy',source:{observationId:asset.triggers[0].id}};
  assert.equal((await row(db,'select hashibot_private.ai_rotating_plan_matches($1,$2) allowed',[JSON.stringify(input),JSON.stringify(plan)])).allowed,true);
  assert.equal((await row(db,'select hashibot_private.ai_rotating_plan_matches($1,$2) allowed',[JSON.stringify(input),JSON.stringify({...plan,side:'sell'})])).allowed,false);
  const claim=await begin(db,input);assert.equal(claim.state,'CLAIMED');const done=await completeProfileSource(db,input,claim);assert.equal(done.result.state,'COMPLETE');assert.equal(done.result.opportunity_ids.length,1);
  assert.equal(done.plans[0].timeframe,'5m');assert.equal(input.observations[0].facts.meanAlignment,'DOWNWARD_ALIGNMENT');
 }finally{await db.close();}
});
