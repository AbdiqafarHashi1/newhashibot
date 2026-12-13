/** Nairobi has a stable UTC+3 offset. Each slot stays eligible for 30 minutes to recover outages. */
export function dueIntelligenceKinds(at = new Date()): Array<'morning_brief'|'watchlist_pattern_update'|'news_digest'|'market_wrap'> {
 if(!Number.isFinite(at.getTime()))throw Error('INVALID_SCHEDULE_TIME');
 const eat=new Date(at.getTime()+3*3600000);if(eat.getUTCMinutes()>=30)return [];
 return eat.getUTCHours()===8?['morning_brief']:eat.getUTCHours()===12?['news_digest']:eat.getUTCHours()===20?['market_wrap']:[];
}
