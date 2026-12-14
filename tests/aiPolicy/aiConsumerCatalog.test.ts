import {test} from 'node:test';
import assert from 'node:assert/strict';
import {AI_DEFAULT_CONSUMER_CATALOG,aiConsumerProfileForAccount,aiConsumerProfileForAudience,aiConsumerProfilePlanReasons,getAiConsumerProfile} from '../../supabase/functions/_shared/ai-consumer-profiles.ts';
import {parseAiConsumerCatalog,loadAiConsumerCatalog} from '../../supabase/functions/_shared/ai-consumer-catalog.ts';
import {aiManagementForOpportunity,validateAiOpportunityPlan,verifyAiOpportunityPlanHash} from '../../supabase/functions/_shared/ai-opportunity-contract.ts';
import {opportunity} from './aiOpportunity.fixtures.ts';

function revisionTwo():any {
  return {revision:2,profiles:AI_DEFAULT_CONSUMER_CATALOG.profiles.map(profile=>({...structuredClone(profile),revision:2}))};
}

test('saved revisions and owner-supported profile changes are used explicitly without rewriting historical management',async()=>{
  const saved=revisionTwo(),personal=saved.profiles.find((profile:any)=>profile.id==='PERSONAL_CRYPTO');
  personal.allowedTracks=['SCALP'];personal.maximumHoldingSeconds={SCALP:300,INTRADAY:null};personal.preferredManagement='FULL_TARGET';
  const catalog=parseAiConsumerCatalog(saved),profile=aiConsumerProfileForAccount('PERSONAL','crypto',catalog)!;
  assert.equal(catalog.revision,2);assert.equal(profile.revision,2);assert.equal(profile.preferredManagement,'FULL_TARGET');
  assert.deepEqual(profile.allowedTracks,['SCALP']);assert.equal(profile.maximumHoldingSeconds.SCALP,300);
  assert.equal(getAiConsumerProfile('PERSONAL_CRYPTO',catalog),profile);assert.equal(aiConsumerProfileForAudience('vip_crypto',catalog)?.revision,2);
  assert(Object.isFrozen(catalog));assert(Object.isFrozen(catalog.profiles));assert(Object.isFrozen(profile));assert(Object.isFrozen(profile.maximumHoldingSeconds));
  const old=await opportunity({entry:{kind:'NEXT_OBSERVED_OPEN',maxChaseR:.25},consumerProfile:{schema:'ai-consumer-profile-binding/v1',revision:1,profileIds:['PERSONAL_CRYPTO']}});
  validateAiOpportunityPlan(old);assert(await verifyAiOpportunityPlanHash(old));assert.equal(aiManagementForOpportunity(old).maxHoldingSeconds,1800);
  assert(aiConsumerProfilePlanReasons(old,'PERSONAL_CRYPTO',catalog).includes('AI_CONSUMER_PROFILE_REVISION_MISMATCH'));
  assert(aiConsumerProfilePlanReasons(old,'PERSONAL_CRYPTO',catalog).includes('AI_CONSUMER_PROFILE_HOLDING_LIMIT'));
  const current=await opportunity({entry:{kind:'NEXT_OBSERVED_OPEN',maxChaseR:.25},maxHoldBars:1,
    consumerProfile:{schema:'ai-consumer-profile-binding/v1',revision:2,profileIds:['PERSONAL_CRYPTO']}});
  assert.deepEqual(aiConsumerProfilePlanReasons(current,'PERSONAL_CRYPTO',catalog),[], 'Preferred full-target does not silently prohibit or convert a valid declared runner');
  assert(aiConsumerProfilePlanReasons(current,'PERSONAL_CRYPTO',AI_DEFAULT_CONSUMER_CATALOG).includes('AI_CONSUMER_PROFILE_REVISION_MISMATCH'));
});

test('catalog validation rejects incomplete identities, mixed revisions and unsupported owner edits',()=>{
  const cases:[string,(value:any)=>void][]=[
    ['missing catalog member',value=>value.profiles.pop()],
    ['duplicate catalog member',value=>value.profiles[1]=value.profiles[0]],
    ['unsorted catalog',value=>value.profiles.reverse()],
    ['unversioned catalog',value=>value.revision=0],
    ['mixed revision',value=>value.profiles[0].revision=1],
    ['unknown mode',value=>value.profiles[0].mode='PRIVATE_HIGH_RISK'],
    ['different purpose',value=>value.profiles[0].purpose='Always produce a trade'],
    ['renamed profile',value=>value.profiles[0].label='Guaranteed income'],
    ['extra permission',value=>value.profiles[0].overrideAccountRisk=true],
    ['unsupported swing',value=>value.profiles[0].allowedTracks=['SWING']],
    ['no styles',value=>value.profiles[0].allowedTracks=[]],
    ['unsorted styles',value=>value.profiles[0].allowedTracks=['INTRADAY','SCALP']],
    ['enabled style without hold',value=>value.profiles[0].maximumHoldingSeconds.INTRADAY=null],
    ['disabled style with hold',value=>value.profiles[0].maximumHoldingSeconds.SCALP=300],
    ['oversized hold',value=>value.profiles[0].maximumHoldingSeconds.INTRADAY=86700],
    ['sub-frame intraday',value=>value.profiles[0].maximumHoldingSeconds.INTRADAY=600],
    ['unsupported hold step',value=>value.profiles[0].maximumHoldingSeconds.INTRADAY=901],
    ['unknown management',value=>value.profiles[0].preferredManagement='TRAIL_UNTIL_RECOVERED'],
  ];
  for(const [name,mutate] of cases){const value=revisionTwo();mutate(value);assert.throws(()=>parseAiConsumerCatalog(value),/CATALOG_INVALID/,name);}
  assert.throws(()=>parseAiConsumerCatalog({...revisionTwo(),allowFallback:true}),/CATALOG_INVALID/);
  assert.throws(()=>parseAiConsumerCatalog(AI_DEFAULT_CONSUMER_CATALOG.profiles),/CATALOG_INVALID/,'Only the loader adapts the legacy RPC array');
});

test('production catalog loading adapts the saved array and fails closed without seed substitution',async()=>{
  const saved=revisionTwo();let calls=0;
  const catalog=await loadAiConsumerCatalog({rpc:async(name:string)=>{calls++;assert.equal(name,'ai_consumer_profile_catalog');return {data:saved.profiles,error:null};}});
  assert.equal(calls,1);assert.equal(catalog.revision,2);
  for(const response of [{data:null,error:{message:'Unavailable'}},{data:[],error:null},{data:AI_DEFAULT_CONSUMER_CATALOG,error:null}])
    await assert.rejects(loadAiConsumerCatalog({rpc:async()=>response}),/CATALOG_UNAVAILABLE/);
  await assert.rejects(loadAiConsumerCatalog({rpc:async()=>({data:saved.profiles.slice(0,9),error:null})}),/CATALOG_INVALID/);
});
