/** Nairobi has a stable UTC+3 offset. Each slot stays eligible for 30 minutes to recover outages. */
export function dueIntelligenceKinds(at = new Date()): Array<'morning_brief'|'watchlist_pattern_update'|'news_digest'|'market_wrap'> {
 if(!Number.isFinite(at.getTime()))throw Error('INVALID_SCHEDULE_TIME');
 const eat=new Date(at.getTime()+3*3600000);if(eat.getUTCMinutes()>=30)return [];
 return eat.getUTCHours()===8?['morning_brief']:eat.getUTCHours()===12?['news_digest']:eat.getUTCHours()===20?['market_wrap']:[];
}

/** Recheck after asynchronous audience admission, immediately before acquisition. */
export function intelligenceAcquisitionTime(requestAt:number,clock=Date.now){
 const now=clock();
 if(now-requestAt>70_000)throw Error('INTELLIGENCE_PASS_DEADLINE');
 return {now,requestAt};
}

/** Settle one market's paid reservation before starting the next. The request
 * slot stays fixed, but price/news freshness uses the actual acquisition time.
 * Leave room for two 30s model calls plus source/persistence work before the
 * hosted 150s request timeout; the next scheduled pass can reuse completed work. */
export async function settleIntelligenceMarkets<T>(requestAt:number,
 run:(market:'crypto'|'forex',time:{now:number;requestAt:number})=>Promise<T>,clock=Date.now):Promise<PromiseSettledResult<T>[]> {
 const results:PromiseSettledResult<T>[]=[];
 for(const market of ['crypto','forex'] as const){
  try{
   results.push({status:'fulfilled',value:await run(market,intelligenceAcquisitionTime(requestAt,clock))});
  }catch(reason){results.push({status:'rejected',reason});}
 }
 return results;
}
