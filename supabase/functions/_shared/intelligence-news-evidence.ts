import { admittedSourceUrl, type GroundedEvidence } from './grounded-intelligence.ts';

export interface AdmittedHeadline {
  title: string; url: string; source: string; published_at: string;
  source_excerpt?: string;
}
const MAX_BYTES = 180_000, EXCERPT_CHARS = 2400;
const approvedPaths: Record<string, RegExp> = {
  'www.sec.gov': /^\/(?:newsroom|news)\//,
  'sec.gov': /^\/(?:newsroom|news)\//,
  'www.federalreserve.gov': /^\/(?:newsevents|monetarypolicy)\//,
  'federalreserve.gov': /^\/(?:newsevents|monetarypolicy)\//,
  'www.bls.gov': /^\/news.release\//,
  'bls.gov': /^\/news.release\//,
  'www.ecb.europa.eu': /^\/press\//,
  'ecb.europa.eu': /^\/press\//,
  'www.bankofengland.co.uk': /^\/(?:news|monetary-policy-summary-and-minutes)\//,
  'www.boj.or.jp': /^\/en\/(?:mopo|announcements|statistics)\//,
  'www.binance.com': /^\/(?:en\/)?(?:support\/announcement|blog)\//,
  'www.coinbase.com': /^\/blog\//,
  'coinbase.com': /^\/blog\//,
};

export function approvedPrimaryNewsUrl(value: unknown): string | null {
  const safe = admittedSourceUrl(value);
  if (!safe) return null;
  const url = new URL(safe);
  return (!url.port || url.port === '443') && approvedPaths[url.hostname]?.test(url.pathname) ? safe : null;
}

/** Extract readable content, not executable markup. Retrieved content remains untrusted evidence. */
export function newsExcerpt(raw: string): string | null {
  const withoutScripts = raw.replace(/<(script|style|nav|header|footer|aside)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ');
  const main = withoutScripts.match(/<(?:article|main)\b[^>]*>([\s\S]*?)<\/(?:article|main)\s*>/i)?.[1] ?? withoutScripts;
  const text = main.replace(/<[^>]*>/g, ' ').replace(/&(?:nbsp|#160);/gi, ' ')
    .replace(/&amp;/gi, '&').replace(/&quot;/gi, '"').replace(/&#(?:39|x27);/gi, "'")
    .replace(/&(?:lt|gt);/gi, ' ').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (text.length < 120 || text.split(' ').length < 24 || /access denied|verify you are human|enable javascript|request blocked|captcha/i.test(text.slice(0, 800))) return null;
  return text.slice(0, EXCERPT_CHARS);
}
async function digest(text: string) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))))
    .map(byte => byte.toString(16).padStart(2, '0')).join('');
}
async function boundedText(response: Response): Promise<string> {
  if (Number(response.headers.get('content-length')) > MAX_BYTES) throw Error('NEWS_BODY_BOUND');
  const reader = response.body?.getReader();
  if (!reader) throw Error('NEWS_BODY_REQUIRED');
  let length = 0;
  const chunks: Uint8Array[] = [];
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      length += part.value.byteLength;
      if (length > MAX_BYTES) throw Error('NEWS_BODY_BOUND');
      chunks.push(part.value);
    }
  } finally { await reader.cancel(); }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder().decode(bytes);
}

/** Two primary-source GETs at most (plus checked redirects), or explicitly supplied provider excerpts.
 * A failure cannot upgrade a headline into an article or dispatch to an unapproved host. */
export async function retrieveNewsEvidence(headlines: readonly AdmittedHeadline[], options: {
  now?: number; fetcher?: typeof fetch;
} = {}): Promise<{ evidence: GroundedEvidence[]; held: Array<{url:string;reason:string}> }> {
  const now = options.now ?? Date.now(), started = Date.now(), fetcher = options.fetcher ?? fetch;
  const selected = headlines.filter(h => {
    const published = Date.parse(h.published_at);
    return admittedSourceUrl(h.url) && Number.isFinite(published) && published <= now && now - published <= 86_400_000 &&
      (typeof h.source_excerpt === 'string' || approvedPrimaryNewsUrl(h.url));
  }).slice(0, 2);
  const results = await Promise.allSettled(selected.map(async (headline, index): Promise<GroundedEvidence> => {
    let url = admittedSourceUrl(headline.url)!;
    let raw: string, kind: GroundedEvidence['kind'];
    if (typeof headline.source_excerpt === 'string') {
      raw = headline.source_excerpt.slice(0, 12_000); kind = 'PROVIDER_EXCERPT';
    } else {
      url = approvedPrimaryNewsUrl(url)!;
      const signal = AbortSignal.timeout(4500);
      let response: Response | undefined;
      for (let redirect = 0; redirect < 3; redirect++) {
        response = await fetcher(url, {method:'GET',redirect:'manual',credentials:'omit',
          headers:{Accept:'text/html,application/xhtml+xml,text/plain'},signal});
        if (![301,302,303,307,308].includes(response.status)) break;
        const location = response.headers.get('location');
        const next = location ? approvedPrimaryNewsUrl(new URL(location, url).toString()) : null;
        await response.body?.cancel();
        if (!next || redirect === 2) throw Error('NEWS_REDIRECT_NOT_APPROVED');
        url = next;
      }
      if (!response?.ok) throw Error('NEWS_PRIMARY_UNAVAILABLE');
      const contentType = response.headers.get('content-type') ?? '';
      if (!/^(?:text\/(?:html|plain)|application\/xhtml\+xml)(?:;|$)/i.test(contentType)) throw Error('NEWS_CONTENT_TYPE_REJECTED');
      raw = await boundedText(response); kind = 'ARTICLE_EXCERPT';
    }
    const excerpt = newsExcerpt(raw);
    if (!excerpt) throw Error('NEWS_READABLE_EXCERPT_UNAVAILABLE');
    const received = now + Math.max(0,Date.now()-started);
    const retrievedAt = new Date(received).toISOString(), expiresAt = new Date(Math.min(received+30*60_000,Date.parse(headline.published_at)+86_400_000)).toISOString();
    return {id:`${kind.toLowerCase()}:${index}:${await digest(url+headline.published_at)}`,kind,
      source:headline.source.slice(0,160),url,symbol:null,observedAt:headline.published_at,retrievedAt,expiresAt,
      facts:{headline:headline.title.slice(0,220),excerpt,contentHash:await digest(raw),
        contentScope:kind==='ARTICLE_EXCERPT'?'RETRIEVED_PRIMARY_SOURCE_EXCERPT':'PROVIDER_SUPPLIED_EXCERPT',
        retrievalNote:kind==='ARTICLE_EXCERPT'?'A bounded readable excerpt was fetched from the linked primary source.'
          :'The configured news response supplied this excerpt; the publisher page was not independently fetched.'}};
  }));
  return {evidence:results.flatMap(result=>result.status==='fulfilled'?[result.value]:[]),
    held:results.flatMap((result,index)=>result.status==='rejected'?[{url:admittedSourceUrl(selected[index].url)!,reason:
      result.reason instanceof Error && /^NEWS_[A-Z0-9_]+$/.test(result.reason.message)?result.reason.message:'NEWS_PRIMARY_UNAVAILABLE'}]:[])};
}
