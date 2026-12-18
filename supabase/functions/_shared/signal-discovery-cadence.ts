export const SIGNAL_DISCOVERY_WAKE_MINUTES=5;
export const SIGNAL_DISCOVERY_WAKE_SCHEDULE='*/5 * * * *';

/** The worker wakes frequently enough to absorb cron jitter. Paid reviews still
 * require the complete saved interval and daily allowance before fetching data
 * or calling GPT; a scheduler wake is not a paid review. */
export function signalDiscoveryCadence(program:{min_interval_seconds?:unknown;daily_generation_limit?:unknown}|null|undefined){
 const minutes=program?.min_interval_seconds===900?15:program?.min_interval_seconds===1800?30:program?.min_interval_seconds===3600?60:null;
 const requests=program?.daily_generation_limit;
 if(!minutes||typeof requests!=='number'||!Number.isSafeInteger(requests)||requests<1||requests>1440/minutes)return null;
 return {minutes,wakeMinutes:SIGNAL_DISCOVERY_WAKE_MINUTES,schedule:SIGNAL_DISCOVERY_WAKE_SCHEDULE,label:`At least ${minutes} minutes apart`};
}
