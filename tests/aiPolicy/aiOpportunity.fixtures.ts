import {aiOpportunityHash,type AiOpportunityPlan} from '../../supabase/functions/_shared/ai-opportunity-contract.ts';
import type {AiOpportunityFeed} from '../../supabase/functions/_shared/ai-opportunity-lifecycle.ts';
import type {Bar} from '../../supabase/functions/_shared/vip-engine/types.ts';
import {scannerObservation} from '../../supabase/functions/_shared/scanner-observation.ts';
import type {AiGenerationResult} from '../../supabase/functions/_shared/ai-generation.ts';
import type {AiOpportunityInput,AiOpportunityPolicy} from '../../supabase/functions/_shared/ai-opportunity-generation.ts';
import {AI_DEFAULT_CONSUMER_CATALOG,AI_PROFILE_FRAME_MS,aiTrackAllowsFrame,type AiConsumerCatalog,type AiConsumerProfileId,type AiProfileFrame} from '../../supabase/functions/_shared/ai-consumer-profiles.ts';
import {AI_SPOT_IDENTITY,AI_SPOT_BASIS} from '../../supabase/functions/_shared/ai-opportunity-feed.ts';
export const SOURCE_AT=Date.parse('2030-01-01T09:00:00Z');
export const iso=(n:number)=>new Date(n).toISOString();
export async function opportunity(overrides:Partial<AiOpportunityPlan>={}):Promise<AiOpportunityPlan>{
 const p:AiOpportunityPlan={schema:'ai-opportunity-plan/v1',origin:'AI_ORIGIN',id:'11111111-1111-4111-8111-111111111111',policyVersion:2,
 market:'crypto',symbol:'BTCUSDT',sourceSymbol:'BTCUSDT',timeframe:'5m',track:'SCALP',side:'buy',
 source:{source:'BINANCE_SPOT_KLINES',provider:'BINANCE',identity:'BINANCE_SPOT',priceBasis:'Spot trade candles',instrumentType:'SPOT',observationId:'obs-btc',closedAt:iso(SOURCE_AT)},
 confirmation:{kind:'CLOSED_CANDLE',operator:'ABOVE',price:100},entry:{kind:'NEXT_OBSERVED_OPEN',maxChaseR:0.5},stop:95,tp1:105,tp2:110,
 management:{kind:'TP1_THEN_RUNNER',tp1Fraction:0.5,breakEvenAfterTp1:true},expiresAt:iso(SOURCE_AT+30*60_000),maxHoldBars:6,
 setupFamily:'Range break and continuation',thesis:'Completed price structure supports a conditional continuation.',invalidationReason:'A return below the original structural protection invalidates the setup.',evidenceIds:['obs-btc'],
 provenance:{generationId:'22222222-2222-4222-8222-222222222222',requestKey:'ai-opportunity:'+'a'.repeat(64),responseId:'resp-fixture',provider:'openai',model:'gpt-6.2-sol',promptVersion:'ai-opportunity-discovery/v1',policyHash:'b'.repeat(64),sourceHash:'c'.repeat(64),inputHash:'a'.repeat(64),generatedAt:iso(SOURCE_AT+10000),planHash:''},...overrides};
 p.provenance={...p.provenance,planHash:''};p.provenance.planHash=await aiOpportunityHash(p);return p;
}
export const bar=(at:number,open=100,high=102,low=98,close=101):Bar=>({at,open,high,low,close,volume:100});
export function feed(p:AiOpportunityPlan,now:number,bars:Bar[],entry?:number):AiOpportunityFeed{return {identity:p.source.identity,provider:p.source.provider,priceBasis:p.source.priceBasis,sourceSymbol:p.sourceSymbol,bars,observedAt:iso(now),...(entry==null?{}:{currentOpen:{openedAt:iso(Math.floor(now/300000)*300000),price:entry}})};}
export function opportunityPolicy(now=SOURCE_AT+10000):AiOpportunityPolicy{return {id:1,version:2,mode:'PUBLISH',enabled_markets:['crypto','forex'],frames:['5m','15m','1h'],scalp_enabled:true,intraday_enabled:true,max_symbols_per_pass:16,max_plans_per_run:4,daily_generation_limit:48,min_interval_seconds:60,timeout_ms:8000,max_output_tokens:512,free_sample_every:1,approved_by:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',approved_at:iso(now-1000),valid_until:iso(now+86400000)};}
export function observation(symbol='BTCUSDT',now=SOURCE_AT+10000,frame:AiProfileFrame='5m'){return scannerObservation(symbol,'vip_crypto',frame,Array.from({length:60},(_,i)=>bar(SOURCE_AT-(59-i)*AI_PROFILE_FRAME_MS[frame],99,102,98,100)),{source:'BINANCE_SPOT_KLINES',provider:'BINANCE',identity:AI_SPOT_IDENTITY,url:AI_SPOT_IDENTITY,priceBasis:AI_SPOT_BASIS},[],now)!;}
export function opportunityConsumerOptions(symbols=['BTCUSDT'],profileIds:readonly AiConsumerProfileId[]=['PERSONAL_CRYPTO','SIGNAL_CRYPTO'],catalog:AiConsumerCatalog=AI_DEFAULT_CONSUMER_CATALOG){
 return {consumerCatalog:catalog,consumerProfileIds:[...profileIds],consumerScopes:profileIds.map(profileId=>({profileId,symbols:[...symbols]})),ownerGuidance:{revision:1,active:null}};
}
export async function opportunityResponse(input:AiOpportunityInput,overrides:Partial<AiGenerationResult>={}):Promise<AiGenerationResult>{
 const o=input.observations[0],seconds=AI_PROFILE_FRAME_MS[o.frame as AiProfileFrame]/1000,scalp=input.tracks.includes('SCALP')&&aiTrackAllowsFrame('SCALP',o.frame)&&input.consumerProfiles.some(p=>p.allowedTracks.includes('SCALP')&&(p.maximumHoldingSeconds.SCALP??0)>=seconds);
 const track=scalp?'SCALP':'INTRADAY';
 const profiles=input.consumerProfiles.filter(p=>p.allowedTracks.includes(track)&&(p.maximumHoldingSeconds[track]??0)>=seconds&&p.market===(o.channel==='vip_crypto'?'crypto':'forex')&&input.consumerScopes.some(s=>s.profileId===p.id&&s.symbols.includes(o.symbol)));
 const maxHoldBars=Math.min(6,...profiles.map(p=>Math.floor(p.maximumHoldingSeconds[track]!*1000/AI_PROFILE_FRAME_MS[o.frame as keyof typeof AI_PROFILE_FRAME_MS])));
 const output={classification:'OPPORTUNITIES',assessment:'Price structure has a conditional continuation setup.',uncertainty:'Execution costs and changing market conditions remain uncertain.',plans:[{observationId:o.id,profileIds:profiles.map(p=>p.id),track,side:'buy',setupFamily:'Range continuation',confirmationPrice:100,stop:95,tp1:105,tp2:110,maxChaseR:0.25,watchBars:6,maxHoldBars,management:{kind:'TP1_THEN_RUNNER',tp1Fraction:0.5,breakEvenAfterTp1:true},thesis:'Completed price structure supports conditional continuation.',invalidationReason:'A return below the structural invalidation cancels the setup.',evidenceIds:[o.id]}]};
 return {text:JSON.stringify(output),structured:output,provider:'openai',model:'gpt-6.2-sol',responseId:'resp-fixture',requestId:'req-fixture',requestKey:'ai-opportunity:'+await aiOpportunityHash(input),generationId:'22222222-2222-4222-8222-222222222222',inputTokens:100,outputTokens:250,totalTokens:350,reasoningTokens:0,cachedInputTokens:0,cacheWriteTokens:0,latencyMs:500,estimatedCostUsd:0.001,generatedAt:input.asOf,...overrides};
}
