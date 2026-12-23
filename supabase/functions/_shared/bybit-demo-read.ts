// Read recovery only. Never infer a fill or reuse a snapshot after an outage.
export function transientDemoRead(method:string, environment:string, response:Response, code:unknown){
 return method==='GET' && environment==='demo' && !response.headers.has('retry-after') &&
  (response.ok ? code===10016 || code===10000 :
   code==null && [408,500,502,503,504].includes(response.status));
}
export function readBackoff(attempt:number){
 return (attempt===1?240:740)+Math.floor(Math.random()*150);
}

// The callback constructs a new timestamp, signature and request each time.
// Never retry an authentication error, a throttled read or an uncertain write.
export async function bybitReadAttempts<T extends {response:Response;code:unknown}>(
 method:string,environment:string,budget:number,send:(timeout:number)=>Promise<T>,
 sleep:(ms:number)=>Promise<void>=ms=>new Promise(resolve=>setTimeout(resolve,ms)),now=Date.now,
){
 const deadline=now()+budget;
 for(let attempt=0;;attempt++){
  const remaining=deadline-now();
  if(remaining<1)throw Error('BYBIT_DEMO_READ_DEADLINE');
  const result=await send(remaining);
  if(attempt>=2||!transientDemoRead(method,environment,result.response,result.code))return result;
  const pause=readBackoff(attempt+1);
  if(now()+pause+500>=deadline)return result;
  await sleep(pause);
 }
}
