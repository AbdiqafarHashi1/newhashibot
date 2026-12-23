import {readBackoff,transientDemoRead} from './bybit-demo-read.ts';
// Sign inside prepare for every attempt. Never replay an order, cancellation,
// configuration change or an exchange rejection with an uncertain outcome.
type PreparedRequest = { url: string; headers: Record<string, string>; body?: string };
type Transport = (url: string, init: RequestInit) => Promise<Response>;
const retryStatus = new Set([408, 500, 502, 503, 504]);

function temporaryFailure(error: unknown) {
  if (!(error instanceof Error)) return false;
  return error.name === 'TimeoutError' ||
    /error sending request|error reading a body|fetch failed|failed to fetch|network(?: error|error)|timed? ?out|connection (?:reset|closed|refused|aborted)|unexpected eof|ECONNRESET|EAI_AGAIN|ETIMEDOUT|socket hang up|broken pipe/i.test(error.message);
}

export async function monitorRequest(
  method: string, path: string, prepare: () => Promise<PreparedRequest>, transport: Transport = fetch, onRetry?:()=>void,
) {
  const read = method === 'GET';
  const until=Date.now()+10000;
  let pause=150;
  const label = /\/open(?:Algo)?Orders$|\/order\/realtime$/.test(path) ? 'ORDERS'
    : /\/position(?:Risk|\/list)$/.test(path) ? 'POSITIONS'
    : /\/(?:account|wallet-balance)$/.test(path) ? 'BALANCE' : 'PROVIDER';
  for (let attempt = 0; ; attempt++) {
    if (attempt) await new Promise(resolve => setTimeout(resolve, pause));
    const {url, headers, body} = await prepare();
    let res: Response | undefined, text: string;
    try {
      res = await transport(url, {
        method, headers, body, redirect: 'error',
        // Keep both reads within the original ten-second Bybit envelope.
        signal: read ? AbortSignal.timeout(Math.max(1,Math.min(4750,until-Date.now()))) : path.startsWith('/v5/') ? AbortSignal.timeout(10000) : undefined,
      });
      text = await res.text();
    } catch (error) {
      if (read && !attempt && temporaryFailure(error) &&
          (!res || ((res.ok || retryStatus.has(res.status)) && !res.headers.has('retry-after')))) continue;
      // Fetch errors can contain both socket addresses and the signed URL.
      throw Error(read ? 'MONITOR_READ_FAILED_' + label : 'MONITOR_WRITE_OUTCOME_UNKNOWN');
    }
    if (read && !attempt && retryStatus.has(res.status) && !res.headers.has('retry-after')) continue;
    if(read && attempt<2 && url.startsWith('https://api-demo.bybit.com/v5/') && res.ok){
      let code:unknown;
      try { code=JSON.parse(text)?.retCode; } catch { /* malformed responses stay failures */ }
      if(transientDemoRead(method,'demo',res,code)){
        pause=readBackoff(attempt+1);
        if(Date.now()+pause+500<until){ onRetry?.(); continue; }
      }
    }
    return {res, text};
  }
}

// Never forward raw exception text, URLs or response bodies to a health channel.
export function monitorIssue(reason: unknown): string {
  const text = String(reason ?? '');
  if (/protection|missing_sl|unsafe_untracked|unprotected|safety_close/i.test(text)) return 'Check position protection immediately.';
  if (/MONITOR_WRITE_OUTCOME_UNKNOWN/.test(text)) return 'Exchange update unconfirmed. Check the order status.';
  if (/\b429\b|rate limit|too many requests|\b10006\b/i.test(text)) return 'Exchange request limit reached.';
  if (/NO_API_KEYS|credential|unauthori[sz]ed|invalid api|\b(?:401|403)\b/i.test(text)) return 'Check exchange access permissions.';
  if (/READ_FAILED_ORDERS|open(?:Algo)?Orders|order\/realtime/i.test(text)) return 'Unable to verify open orders.';
  if (/READ_FAILED_POSITIONS|positionRisk|position\/list/i.test(text)) return 'Unable to verify positions.';
  if (/READ_FAILED_BALANCE|wallet-balance/i.test(text)) return 'Unable to verify the balance.';
  if (/RECONCILIATION|cleanup|orphan/i.test(text)) return 'Check order reconciliation.';
  if (/stale|timeout|read_failed|sending request/i.test(text)) return 'Fresh exchange data unavailable.';
  return 'Account check incomplete. Review the execution dashboard.';
}

export function safeMonitorDetail(value: string): string {
  return /https?:|(?:signature|recvWindow|api[_-]?key|x-bapi-sign)\s*[=:]|(?:\d{1,3}\.){3}\d{1,3}|[a-f0-9]{48,}/i.test(value)
    ? monitorIssue(value) : value;
}
