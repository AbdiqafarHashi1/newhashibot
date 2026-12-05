/** Wake-up only. The isolated worker owns market data, risk and orders. */
export function wakePropScheduler(
  urlValue:string|undefined,secret:string|undefined,fetcher:typeof fetch=fetch,
):Promise<void>|undefined {
  if (!urlValue || !secret || secret.length<24) return undefined;
  let url:URL;
  try {url=new URL(urlValue);} catch {return undefined;}
  if (url.protocol!=='https:' || url.username || url.password || url.search || url.hash ||
      url.pathname!=='/internal/crypto-prop/tick') return undefined;
  return fetcher(url,{
    method:'POST',headers:{'x-prop-wake-secret':secret},redirect:'error',
    signal:AbortSignal.timeout(3_000),
  }).then(response=>{
    if (!response.ok) throw new Error('Prop scheduler wake-up rejected');
  });
}
