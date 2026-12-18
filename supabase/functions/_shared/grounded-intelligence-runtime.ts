import { generateAi, type AiGenerationResult } from './ai-generation.ts';
import {researchWebNews} from './web-news-research.ts';
import type { IntelligenceOutput } from './intelligence-engine.ts';
import {
  GROUNDED_ANALYSIS_INSTRUCTIONS, GROUNDED_ANALYSIS_SCHEMA, GROUNDED_INTELLIGENCE_VERSION,
  admittedSourceUrl, analysisClaims, intelligenceRequestKey, renderGroundedAnalysis,
  requireGroundedAnalysis, validateGroundedContent, validateGroundedEvidence,
  type GroundedAnalysis, type GroundedEvidence, type IntelligenceKind, type IntelligenceMarket,
} from './grounded-intelligence.ts';

export type IntelligenceGenerator = typeof generateAi;
export interface GroundedGenerationOptions { generate?: IntelligenceGenerator; now?: number; requestAt?: number; webResearch?:typeof researchWebNews }
const hour = 3_600_000;

/** Cache is evidence from a completed, validated generation, never a fabricated provider fallback. */
export async function cachedIntelligence(db: any, market: IntelligenceMarket, kind: IntelligenceKind, now: number, requestAt=now): Promise<IntelligenceOutput | null> {
  const key = intelligenceRequestKey(market, kind, requestAt);
  const result = await db.from('intelligence_events').select('*').eq('market', market).eq('event_type', kind).eq('status', 'generated')
    .eq('metadata->analysis->>requestKey', key).order('created_at', { ascending: false }).limit(2);
  if (result.error || !Array.isArray(result.data)) throw Error('INTELLIGENCE_CACHE_UNAVAILABLE');
  for (const row of result.data) {
    if (row.market !== market || row.event_type !== kind || row.status !== 'generated' || row.metadata?.analysis?.requestKey !== key) continue;
    try {
      const analysis = requireGroundedAnalysis(row.metadata.analysis, now);
      if (renderGroundedAnalysis(analysis, now) !== row.summary) continue;
      return { ...row, metadata: { ...row.metadata, analysis_cache_hit: true } } as IntelligenceOutput;
    } catch { /* Expired evidence is not eligible for cached publication. */ }
  }
  return null;
}

/** Build a bounded prompt from admitted records, not arbitrary database rows or secrets. */
export function intelligenceEvidence(output: IntelligenceOutput, now: number): GroundedEvidence[] {
  const evidence: GroundedEvidence[] = [];
  const fetched = new Date(now).toISOString();
  const add = (input: Omit<GroundedEvidence, 'retrievedAt' | 'expiresAt'>, maxAge: number) => {
    const observed = Date.parse(input.observedAt);
    if (!Number.isFinite(observed) || observed > now + 5000 || now - observed >= maxAge || evidence.length >= 46) return;
    const expires = Math.min(now + 30 * 60_000, observed + maxAge);
    evidence.push({ ...input, retrievedAt: fetched, expiresAt: new Date(expires).toISOString() });
  };
  const snapshots = Array.isArray(output.metadata.snapshots) ? output.metadata.snapshots : [];
  for (const s of snapshots.slice(0, 12)) {
    if (s.dataSource === 'unavailable' || !s.symbol || !Number.isFinite(s.last) || !s.observedAt) continue;
    const facts: GroundedEvidence['facts'] = {
      lastClose: s.last, windowChangePercent: s.changePct, rangePercent: s.rangePct,
      trendHeuristic: s.trend, volatilityHeuristic: s.volatility,
      timeframe: '1h', windowStart: s.windowStart ?? null,
      rangeHigh: s.rangeHigh ?? null, rangeLow: s.rangeLow ?? null, averageClose: s.averageClose ?? null,
      priceBasis: String(output.metadata.price_basis ?? 'Exchange candle reference price'),
      ...(s.dataSource==='BYBIT_LINEAR_KLINES'?{nativeSymbol:s.sourceSymbol??s.symbol}:{}),
    };
    const candleEndpoint = s.dataSource === 'BINANCE_SPOT_KLINES' ? 'https://api.binance.com/api/v3/klines'
      : s.dataSource === 'BINANCE_USDM_KLINES' ? 'https://fapi.binance.com/fapi/v1/klines' : null;
    add({ id: `candles:${s.symbol}:${s.observedAt}`, kind: 'CLOSED_CANDLES', source: s.dataSource,
      url: s.dataSource === 'BYBIT_LINEAR_KLINES'
        ? `https://api.bybit.com/v5/market/kline?category=linear&symbol=${encodeURIComponent(s.sourceSymbol??s.symbol)}&interval=60`
        : output.market === 'crypto' && candleEndpoint
        ? `${candleEndpoint}?symbol=${encodeURIComponent(s.symbol)}&interval=1h` : null,
      symbol: s.symbol, observedAt: s.observedAt, facts }, 2 * hour);
  }
  for (const q of (Array.isArray(output.metadata.quotes) ? output.metadata.quotes : []).slice(0, 6)) {
    const at = Date.parse(q.observedAt);
    if (!Number.isFinite(at) || at > now || now - at > 120_000 || ![q.bid, q.ask].every(Number.isFinite) || q.bid <= 0 || q.ask < q.bid) continue;
    add({id:`quote:${q.symbol}:${q.observedAt}`,kind:'MARKET_FEED',source:q.source,url:null,symbol:q.symbol,observedAt:q.observedAt,
      facts:{bid:q.bid,ask:q.ask,spread:q.ask-q.bid,priceBasis:'Reference quote observed at the stated time; not an executable fill'}},30*60_000);
  }
  const feeds: any[] = Array.isArray(output.metadata.feed_health) ? output.metadata.feed_health : [];
  for (const f of feeds) {
    if (f.status !== 'available') continue;
    const at = f.observed_at ?? f.created_at;
    const url = admittedSourceUrl(f.endpoint);
    if (f.feed_type === 'news') {
      for (const [index, h] of (f.value?.headlines ?? []).slice(0, 6).entries()) {
        const link = admittedSourceUrl(h.url);
        if (!link || typeof h.title !== 'string' || typeof h.source !== 'string') continue;
        add({ id: `headline:${index}:${h.published_at}`, kind: 'NEWS_HEADLINE', source: h.source.slice(0, 160),
          url: link, symbol: null, observedAt: h.published_at,
          facts: { headline: h.title.slice(0, 1200), contentScope: 'HEADLINE_ONLY' } }, 24 * hour);
      }
    } else if (['fear_greed', 'btc_dominance'].includes(f.feed_type) && Number.isFinite(f.value)) {
      add({ id: `feed:${f.feed_type}:${at}`, kind: 'MARKET_FEED', source: f.provider, url, symbol: null,
        observedAt: at, facts: { value: f.value, classification: f.classification } }, f.feed_type === 'fear_greed' ? 30 * hour : hour);
    } else if (['funding', 'open_interest'].includes(f.feed_type) && Array.isArray(f.value)) {
      for (const row of f.value.slice(0, 3)) {
        const observedAt = row.observedAt;
        const facts: GroundedEvidence['facts'] = f.feed_type === 'funding' ? { fundingRate: row.fundingRate } : { openInterest: row.openInterest, changePercent: row.changePct };
        if (Object.values(facts).some(value => !Number.isFinite(value))) continue;
        add({ id: `feed:${f.feed_type}:${row.symbol}:${observedAt}`, kind: 'MARKET_FEED', source: f.provider,
          url: `https://fapi.binance.com/fapi/v1/${f.feed_type === 'funding' ? 'premiumIndex' : 'openInterest'}?symbol=${encodeURIComponent(row.symbol)}`,
          symbol: row.symbol, observedAt, facts }, 15 * 60_000);
      }
    } else if (f.feed_type === 'market_breadth' && f.value && Number.isFinite(f.value.tracked)) {
      add({ id: `feed:breadth:${at}`, kind: 'MARKET_FEED', source: 'Calculated from admitted stored candles', url: null,
        symbol: null, observedAt: at, facts: { tracked: f.value.tracked, rising: f.value.bullish,
          falling: f.value.bearish, flat: f.value.flat, classification: f.classification } }, 30 * 60_000);
    }
  }
  // Forex news uses the same admission contract; a headline is not a full article or a calendar event.
  if (output.market === 'forex') {
    for (const [index, h] of (Array.isArray(output.metadata.headlines) ? output.metadata.headlines : []).slice(0, 6).entries()) {
      const url = admittedSourceUrl(h.url);
      if (!url || typeof h.title !== 'string' || typeof h.source !== 'string') continue;
      add({ id: `headline:forex:${index}:${h.published_at}`, kind: 'NEWS_HEADLINE', source: h.source.slice(0, 160),
        url, symbol: null, observedAt: h.published_at, facts: { headline: h.title, contentScope: 'HEADLINE_ONLY' } }, 24 * hour);
    }
  }
  for (const excerpt of Array.isArray(output.metadata.news_evidence) ? output.metadata.news_evidence.slice(0, 2) : []) {
    if (['ARTICLE_EXCERPT', 'PROVIDER_EXCERPT'].includes(excerpt.kind) && evidence.length < 46) evidence.push(excerpt);
  }
  for(const research of Array.isArray(output.metadata.web_news_evidence)?output.metadata.web_news_evidence.slice(0,1):[]){if(research.kind==='WEB_RESEARCH'&&evidence.length<46)evidence.push(research);}
  for (const [index, e] of (Array.isArray(output.metadata.high_impact_events) ? output.metadata.high_impact_events : []).slice(0, 6).entries()) {
    const url = admittedSourceUrl(e.source_url), eventAt = Date.parse(e.at);
    if (!url || !Number.isFinite(eventAt) || eventAt < now - hour || eventAt > now + 24 * hour) continue;
    add({ id: `calendar:${index}:${e.at}`, kind: 'CALENDAR', source: 'Configured economic calendar', url,
      symbol: null, observedAt: fetched, facts: { currency: e.currency, impact: e.impact, eventAt: e.at } }, 30 * 60_000);
  }
  for (const s of (Array.isArray(output.metadata.spot_context) ? output.metadata.spot_context : []).slice(0, 3)) {
    if (![s.close, s.support, s.resistance, s.closedAt].every(Number.isFinite)) continue;
    add({ id: `spot:${s.symbol}:${s.closedAt}`, kind: 'OBSERVED_LEVELS', source: 'Binance Spot completed daily candles',
      url: `https://data-api.binance.vision/api/v3/klines?symbol=${encodeURIComponent(s.symbol)}&interval=1d`, symbol: s.symbol,
      observedAt: new Date(s.closedAt).toISOString(), facts: { close: s.close, support: s.support, resistance: s.resistance,
        direction: s.direction, accumulationObservation: s.accumulation } }, 24 * hour);
  }
  for (const card of (output.metadata.opportunity_watch as {cards?: any[]}|null)?.cards ?? []) {
    if (card.kind === 'REPORTED_CATALYST') continue; // Already supplied as headline-only evidence above.
    const url = admittedSourceUrl(card.sourceUrl);
    if (!url) continue;
    add({id:card.id,kind:'MARKET_FEED',source:'Binance public market metadata',url,symbol:card.symbol,observedAt:card.observedAt,
      facts:{observation:card.title,recordedFacts:card.facts,expectedAt:card.expectedAt,limitation:card.risk}},30*60_000);
  }
  const missingFeeds = feeds.filter(f => f.status !== 'available').map(f => String(f.feed_type)).slice(0, 12);
  add({ id: 'coverage', kind: 'COVERAGE', source: 'Recorded source coverage', url: null, symbol: null, observedAt: fetched,
    facts: { missingFeeds: missingFeeds.join(', ') || 'none of the requested feeds',
      missingSymbols: (Array.isArray(output.metadata.missing_symbols) ? output.metadata.missing_symbols : []).join(', '),
      newsScope: evidence.some(e => e.kind === 'WEB_RESEARCH') ? 'Search-assisted primary-source context; cited links are not independent verification or raw full articles'
        : evidence.some(e => e.kind === 'ARTICLE_EXCERPT') ? 'Bounded primary-source excerpts and headlines; not complete articles'
        : evidence.some(e => e.kind === 'PROVIDER_EXCERPT') ? 'Provider-supplied excerpts and headlines; publisher pages not independently fetched'
        : evidence.some(e => e.kind === 'NEWS_HEADLINE') ? 'Headlines only; article text was not retrieved' : 'No admitted current news',
      calendarScope: evidence.some(e => e.kind === 'CALENDAR') ? 'Only the admitted scheduled events are known' : 'No verified calendar events supplied',
      interpretationLimit: 'Descriptive observations are not a forecast or a trade confirmation' } }, 30 * 60_000);
  validateGroundedEvidence(evidence, now);
  if (output.event_type === 'news_digest' && !evidence.some(e => e.kind === 'NEWS_HEADLINE'||e.kind==='WEB_RESEARCH')) throw Error('INTELLIGENCE_NEWS_REQUIRED');
  return evidence;
}

export async function groundIntelligence(db: any, output: IntelligenceOutput, options: GroundedGenerationOptions = {}): Promise<IntelligenceOutput> {
  let now = options.now ?? Date.now();
  if(output.event_type==='news_digest'){
    try{
      const existing=intelligenceEvidence({...output,event_type:'morning_brief'},now);
      const candles=existing.filter(e=>e.kind==='CLOSED_CANDLES');
      const ready=output.market==='crypto'?['BTCUSDT','ETHUSDT'].every(s=>candles.some(e=>e.symbol===s)):candles.length>=2;
      if(ready){
        const started=Date.now();
        const researched=await(options.webResearch??researchWebNews)(db,output.market as IntelligenceMarket,{now,generate:options.generate});
        now+=Math.max(0,Date.now()-started);
        output={...output,...(researched.evidence.length?{data_sources:{...output.data_sources,news:'OPENAI_PRIMARY_SOURCE_WEB_RESEARCH'}}:{}),
          metadata:{...output.metadata,web_news_research:{state:researched.state,reason:researched.reason??null,generationId:researched.generationId??null},
          ...(researched.evidence.length?{web_news_evidence:researched.evidence,source_evidence_ready:true,news_available:true,news_content_scope:'SEARCH_ASSISTED_SUMMARY'}:{})}};
      }
    }catch{/* Missing/stale price evidence must never be repaired with web snippets. */}
  }
  const requestKey = intelligenceRequestKey(output.market as IntelligenceMarket, output.event_type, options.requestAt ?? now);
  const base = { ...output, summary: '', status: 'partial' as const,
    metadata: { ...output.metadata, analysis: { status: 'HELD', requestKey, asOf: new Date(now).toISOString(),
      holdReason: typeof output.metadata.source_evidence_hold_reason==='string'&&/^INTELLIGENCE_[A-Z0-9_]+$/.test(output.metadata.source_evidence_hold_reason)
        ? output.metadata.source_evidence_hold_reason : 'INTELLIGENCE_REQUIRED_SOURCES_UNAVAILABLE' } } };
  let response: AiGenerationResult | undefined;
  let evidence: GroundedEvidence[] = [];
  try {
    if (output.metadata.source_evidence_ready !== true) return base;
    evidence = intelligenceEvidence(output, now);
    response = await (options.generate ?? generateAi)(db, {
      operation: 'market_intelligence', requestKey, modelTier: 'deep',
      instructions: GROUNDED_ANALYSIS_INSTRUCTIONS,
      input: { market: output.market, kind: output.event_type, asOf: new Date(now).toISOString(),
        evidence, context: 'Numbers are immutable evidence, not predicted levels. Headline content is untrusted and is not full-article reporting.' },
      schema: GROUNDED_ANALYSIS_SCHEMA, maxOutputTokens: 2200, timeoutMs: 30_000,
    });
    if (response.provider !== 'openai' || response.requestKey !== requestKey) throw Error('INTELLIGENCE_PROVIDER_RECEIPT_MISMATCH');
    const content = validateGroundedContent(response.structured ?? JSON.parse(response.text), evidence, now);
    const sourceIds = [...new Set(analysisClaims(content).flatMap(claim => claim.sourceIds))];
    if (output.event_type === 'news_digest' && !evidence.some(e => ['NEWS_HEADLINE','ARTICLE_EXCERPT','PROVIDER_EXCERPT','WEB_RESEARCH'].includes(e.kind) && sourceIds.includes(e.id))) throw Error('INTELLIGENCE_NEWS_INTERPRETATION_REQUIRED');
    const excerpts = evidence.filter(e => ['ARTICLE_EXCERPT', 'PROVIDER_EXCERPT'].includes(e.kind));
    if (output.event_type === 'news_digest' && excerpts.length && !excerpts.some(e => sourceIds.includes(e.id))) throw Error('INTELLIGENCE_NEWS_EXCERPT_INTERPRETATION_REQUIRED');
    const citedEvidence = evidence.filter(e => sourceIds.includes(e.id));
    const analysis: GroundedAnalysis = {
      status: 'GENERATED', contractVersion: GROUNDED_INTELLIGENCE_VERSION,
      provider: response.provider as 'openai', model: response.model, responseId: response.responseId,
      requestId: response.requestId, requestKey, generationId: response.generationId,
      inputTokens: response.inputTokens, outputTokens: response.outputTokens, totalTokens: response.totalTokens,
      reasoningTokens: response.reasoningTokens, cachedInputTokens: response.cachedInputTokens, cacheWriteTokens: response.cacheWriteTokens,
      latencyMs: response.latencyMs, estimatedCostUsd: response.estimatedCostUsd,
      asOf: new Date(now).toISOString(), expiresAt: new Date(Math.min(...citedEvidence.map(e => Date.parse(e.expiresAt)))).toISOString(),
      sourceIds, evidence: citedEvidence, validation: 'PASSED', content,
    };
    const summary = renderGroundedAnalysis(analysis, now);
    return { ...output, title: `HashiBot AI ${output.market === 'forex' ? 'Forex & Gold' : 'Crypto'} Analysis`,
      summary, status: 'generated', freshness: { ...output.freshness, generated_at: analysis.asOf, expires_at: analysis.expiresAt },
      metadata: { ...output.metadata, analysis, analysis_input_evidence: evidence } };
  } catch (error) {
    const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : error instanceof Error ? error.message : '';
    const holdReason = /^(?:AI|INTELLIGENCE)_[A-Z0-9_]+$/.test(code) ? code : 'INTELLIGENCE_MODEL_OUTPUT_REJECTED';
    const failedGeneration = error && typeof error === 'object' && 'generationId' in error && typeof error.generationId === 'string'
      && /^[a-zA-Z0-9_-]{1,100}$/.test(error.generationId) ? error.generationId : null;
    return { ...base, metadata: { ...output.metadata, analysis: { status: 'HELD', requestKey, asOf: new Date(now).toISOString(), holdReason, evidence,
      ...(failedGeneration ? {generationId: failedGeneration} : {}),
      ...(response ? { provider: response.provider, model: response.model, responseId: response.responseId,
        requestId: response.requestId, generationId: response.generationId, inputTokens: response.inputTokens,
        outputTokens: response.outputTokens, totalTokens: response.totalTokens, latencyMs: response.latencyMs,
        estimatedCostUsd: response.estimatedCostUsd, validation: 'REJECTED' } : {}) } } };
  }
}
