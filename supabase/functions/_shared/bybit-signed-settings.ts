import {freshBybitResult} from './bybit-account-observation.ts';

/** Some signed demo account-info responses omit the envelope clock. Only
 * that settings endpoint may use a non-cached HTTPS Date observed within
 * this request. A supplied exchange clock always wins, including stale data.
 * Never infer position, wallet, book or order freshness from HTTP headers. */
export function verifiedBybitRead<T>(path:string,environment:string,data:{result?:T;time?:number},
 headers:Headers,started:number,now=Date.now()):T {
 if(path!=='/v5/account/info'||environment!=='demo'||Object.hasOwn(data,'time'))
  return freshBybitResult(data,now);
 const date=headers.get('date'),received=Date.parse(date??''),age=headers.get('age');
 if(!Number.isSafeInteger(started)||started>now||now-started>15000||
    !Number.isFinite(received)||date!==new Date(received).toUTCString()||
    received<started-1999||received>now+1000||age!==null&&age!=='0')
  throw Error('BYBIT_ACCOUNT_SETTINGS_CLOCK_REQUIRED');
 return freshBybitResult({...data,time:received},now);
}
