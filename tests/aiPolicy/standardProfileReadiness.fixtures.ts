import {AI_CONSUMER_PROFILES} from '../../supabase/functions/_shared/ai-consumer-profiles.ts';
export function standardProfileReadiness(now:number){
 const approved=new Date(now-1000).toISOString(),expires=new Date(now+86400000).toISOString();
 return {
  aiSource:{id:1,version:1,mode:'PUBLISH',enabled_markets:['crypto','forex'],frames:['5m','15m','1h'],scalp_enabled:true,intraday_enabled:true,max_symbols_per_pass:6,max_plans_per_run:3,daily_generation_limit:48,min_interval_seconds:900,timeout_ms:8000,max_output_tokens:2200,free_sample_every:1,approved_by:'fixture-admin',approved_at:approved,valid_until:expires},
  aiRoster:[{market:'crypto',symbol:'BTCUSDT',source_symbol:'BTCUSDT',enabled:true,position:0},{market:'forex',symbol:'XAUUSD',source_symbol:'XAUUSD',enabled:true,position:1}],
  aiReviewer:{id:1,version:1,mode:'REVIEW',max_candidates:20,max_rank_shift:2,daily_review_limit:48,min_interval_seconds:900,timeout_ms:8000,max_output_tokens:2200,approved_by:'fixture-admin',approved_at:approved,valid_until:expires},
  aiCatalog:structuredClone(AI_CONSUMER_PROFILES),
  aiDemand:{revision:1,shadow:false,scopes:[{profileId:'SIGNAL_CRYPTO',symbols:['BTCUSDT'],consumerCount:1,audienceCount:1,accountCount:0},{profileId:'SIGNAL_FOREX',symbols:['XAUUSD'],consumerCount:1,audienceCount:1,accountCount:0}]},
  aiModelPrices:[{provider:'openai',model:'fixture-model',enabled:true,valid_until:expires}],
 };
}
