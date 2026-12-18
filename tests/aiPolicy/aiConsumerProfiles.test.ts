import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  AI_CONSUMER_PROFILES,AI_CONSUMER_PROFILE_IDS,AI_CONSUMER_PROFILE_REVISION,AI_PROFILE_ENTRY_QUALITY,AI_DEFAULT_CONSUMER_CATALOG,
  aiConsumerProfileForAccount,aiConsumerProfileForAudience,aiConsumerProfilePlanReasons,aiNewOpportunityHorizonAllowed,
  aiTrackAllowsFrame,getAiConsumerProfile,isAiConsumerProfileBinding,type AiConsumerProfileId,
} from '../../supabase/functions/_shared/ai-consumer-profiles.ts';
import {aiManagementForOpportunity,aiOpportunityHash,validateAiOpportunityPlan,verifyAiOpportunityPlanHash,type AiOpportunityPlan} from '../../supabase/functions/_shared/ai-opportunity-contract.ts';
import {opportunity} from './aiOpportunity.fixtures.ts';
const catalog=AI_DEFAULT_CONSUMER_CATALOG;

async function profiled(profileIds:AiConsumerProfileId[],overrides:Partial<AiOpportunityPlan>={}){
  return opportunity({entry:{kind:'NEXT_OBSERVED_OPEN',maxChaseR:0.25},
    consumerProfile:{schema:'ai-consumer-profile-binding/v1',revision:1,profileIds:[...profileIds].sort()},...overrides});
}

test('each supported mode resolves one immutable shared profile without customer-specific style overrides',()=>{
  assert.deepEqual(AI_CONSUMER_PROFILES.map(p=>p.id),AI_CONSUMER_PROFILE_IDS);
  assert.equal(new Set(AI_CONSUMER_PROFILES.map(p=>p.id)).size,10);
  for(const [accountMode,prefix] of [['PERSONAL','PERSONAL'],['PROP_EVALUATION','EVALUATION'],['PROP_FUNDED','FUNDED'],['PROP_INSTANT','INSTANT']]){
    for(const market of ['crypto','forex'] as const){
      const p=aiConsumerProfileForAccount(accountMode,market,catalog);
      assert(p);assert.equal(p.id,`${prefix}_${market.toUpperCase()}`);assert.equal(p.revision,AI_CONSUMER_PROFILE_REVISION);
      assert.equal(aiConsumerProfileForAccount(accountMode,market,catalog),p);
      assert(Object.isFrozen(p));assert(Object.isFrozen(p.maximumHoldingSeconds));assert(Object.isFrozen(p.allowedTracks));
    }
  }
  assert.equal(aiConsumerProfileForAccount('UNKNOWN','crypto',catalog),null);
  assert.equal(aiConsumerProfileForAudience('vip_crypto',catalog)?.id,'SIGNAL_CRYPTO');
  assert.equal(aiConsumerProfileForAudience('vip_forex_gold',catalog)?.id,'SIGNAL_FOREX');
  assert.equal(aiConsumerProfileForAudience('customer',catalog),null);
  assert.equal(getAiConsumerProfile('CUSTOM_GROWTH',catalog),null);
});

test('new track/frame rules agree while historical unprofiled 5m intraday remains manageable',async()=>{
  for(const [track,frame,allowed] of [['SCALP','5m',true],['SCALP','15m',true],['SCALP','1h',false],['INTRADAY','5m',false],['INTRADAY','15m',true],['INTRADAY','1h',true],['SWING','1h',true]] as const){
    assert.equal(aiTrackAllowsFrame(track,frame),allowed);assert.equal(aiNewOpportunityHorizonAllowed(track,frame,1),track==='SWING'?false:allowed);
  }
  assert.equal(aiNewOpportunityHorizonAllowed('SCALP','5m',49),false);
  assert.equal(aiNewOpportunityHorizonAllowed('INTRADAY','1h',25),false);
  const old=await opportunity({track:'INTRADAY'});validateAiOpportunityPlan(old);assert(await verifyAiOpportunityPlanHash(old));
  assert.equal(aiManagementForOpportunity(old).maxHoldingSeconds,1800);
  assert(aiConsumerProfilePlanReasons(old,'PERSONAL_CRYPTO',catalog).includes('AI_CONSUMER_PROFILE_REQUIRED'));
  const bound=await profiled(['PERSONAL_CRYPTO'],{track:'INTRADAY'});assert.throws(()=>validateAiOpportunityPlan(bound),/HORIZON_INVALID/);
  assert(aiConsumerProfilePlanReasons(bound,'PERSONAL_CRYPTO',catalog).includes('AI_CONSUMER_PROFILE_HORIZON_UNSUPPORTED'));
});

test('one source plan is accepted only by explicitly targeted consumers that can honor its holding period',async()=>{
  const p=await profiled(['PERSONAL_CRYPTO','SIGNAL_CRYPTO']);
  assert.deepEqual(aiConsumerProfilePlanReasons(p,'PERSONAL_CRYPTO',catalog),[]);
  assert.deepEqual(aiConsumerProfilePlanReasons(p,'SIGNAL_CRYPTO',catalog),[]);
  assert(aiConsumerProfilePlanReasons(p,'PERSONAL_FOREX',catalog).includes('AI_CONSUMER_PROFILE_MARKET_MISMATCH'));
  assert(aiConsumerProfilePlanReasons(p,'EVALUATION_CRYPTO',catalog).includes('AI_CONSUMER_PROFILE_HORIZON_UNSUPPORTED'));
  const extended=await profiled(['PERSONAL_CRYPTO','SIGNAL_CRYPTO'],{maxHoldBars:13});
  assert.deepEqual(aiConsumerProfilePlanReasons(extended,'PERSONAL_CRYPTO',catalog),[]);
  assert(aiConsumerProfilePlanReasons(extended,'SIGNAL_CRYPTO',catalog).includes('AI_CONSUMER_PROFILE_HOLDING_LIMIT'));
  const late=await profiled(['EVALUATION_CRYPTO','FUNDED_CRYPTO','INSTANT_CRYPTO'],{track:'INTRADAY',timeframe:'15m',maxHoldBars:36});
  assert.deepEqual(aiConsumerProfilePlanReasons(late,'EVALUATION_CRYPTO',catalog),[]);
  assert(aiConsumerProfilePlanReasons(late,'FUNDED_CRYPTO',catalog).includes('AI_CONSUMER_PROFILE_HOLDING_LIMIT'));
  assert(aiConsumerProfilePlanReasons(late,'INSTANT_CRYPTO',catalog).includes('AI_CONSUMER_PROFILE_HOLDING_LIMIT'));
});

test('shared profiles permit both declared native exits and enforce their unmodified geometry',async()=>{
  const runner=await profiled(['PERSONAL_CRYPTO']);assert.deepEqual(aiConsumerProfilePlanReasons(runner,'PERSONAL_CRYPTO',catalog),[]);
  const full=await profiled(['PERSONAL_CRYPTO'],{tp1:107.5,tp2:107.5,management:{kind:'FULL_TARGET',tp1Fraction:1,breakEvenAfterTp1:false}});
  assert.deepEqual(aiConsumerProfilePlanReasons(full,'PERSONAL_CRYPTO',catalog),[]);
  const weaker=await profiled(['PERSONAL_CRYPTO'],{tp1:107,tp2:107,management:full.management});
  assert(aiConsumerProfilePlanReasons(weaker,'PERSONAL_CRYPTO',catalog).includes('AI_CONSUMER_PROFILE_REWARD_INSUFFICIENT'));
  for(const management of [{kind:'TP1_THEN_RUNNER',tp1Fraction:0.25,breakEvenAfterTp1:true},{kind:'TP1_THEN_RUNNER',tp1Fraction:0.5,breakEvenAfterTp1:false},{kind:'FULL_TARGET',tp1Fraction:1,breakEvenAfterTp1:true}]){
    const candidate={...runner,management};assert(aiConsumerProfilePlanReasons(candidate,'PERSONAL_CRYPTO',catalog).includes('AI_CONSUMER_PROFILE_MANAGEMENT_UNSUPPORTED'));
  }
  assert.equal(AI_PROFILE_ENTRY_QUALITY.minimumNetRewardR,1,'Actual account costs are checked independently downstream');
});

test('profile binding is hashed, canonical and current for new entries without breaking historical management',async()=>{
  const p=await profiled(['PERSONAL_CRYPTO','SIGNAL_CRYPTO']);assert(await verifyAiOpportunityPlanHash(p));
  const amended=structuredClone(p);amended.consumerProfile!.profileIds=['PERSONAL_CRYPTO'];assert.equal(await verifyAiOpportunityPlanHash(amended),false);
  for(const binding of [{...p.consumerProfile,revision:0},{...p.consumerProfile,profileIds:['SIGNAL_CRYPTO','PERSONAL_CRYPTO']},{...p.consumerProfile,profileIds:['PERSONAL_CRYPTO','PERSONAL_CRYPTO']},{...p.consumerProfile,allowAnyAccount:true}])assert.equal(isAiConsumerProfileBinding(binding),false);
  const historical=structuredClone(p);historical.consumerProfile!.revision=99;historical.provenance.planHash='';historical.provenance.planHash=await aiOpportunityHash(historical);
  validateAiOpportunityPlan(historical);assert(await verifyAiOpportunityPlanHash(historical));assert.deepEqual(aiManagementForOpportunity(historical).maxHoldingSeconds,1800);
  assert(aiConsumerProfilePlanReasons(historical,'PERSONAL_CRYPTO',catalog).includes('AI_CONSUMER_PROFILE_REVISION_MISMATCH'));
});
