import { groundIntelligence, type IntelligenceGenerator } from '../../supabase/functions/_shared/grounded-intelligence-runtime.ts';
import type { GroundedAnalysisContent, GroundedEvidence, IntelligenceKind, IntelligenceMarket } from '../../supabase/functions/_shared/grounded-intelligence.ts';
import type { IntelligenceOutput } from '../../supabase/functions/_shared/intelligence-engine.ts';

/** An injected provider response, never an authorization or production-generation bypass. */
export function fixtureGroundedContent(evidence: GroundedEvidence[]): GroundedAnalysisContent {
  const candles = evidence.filter(e => e.kind === 'CLOSED_CANDLES');
  const first = candles[0], second = candles[1] ?? first;
  const headline = evidence.find(e => ['ARTICLE_EXCERPT','PROVIDER_EXCERPT'].includes(e.kind)) ?? evidence.find(e => e.kind === 'NEWS_HEADLINE');
  const coverage = evidence.find(e => e.kind === 'COVERAGE') ?? first;
  const c = (text: string, source = first) => ({text,sourceIds:[source.id],factRefs:[]});
  return {
    observations: [
      {...c(`${first.symbol} closed candles show movement within the observed range.`),factRefs:[{sourceId:first.id,field:'lastClose'}]},
      headline ? c('A current reported headline supplies catalyst context without establishing a price reaction.',headline)
        : c(`${second.symbol} also has a recorded completed-candle observation.`,second),
    ],
    interpretation: [c('The observed structure may support patience until a completed candle establishes direction.')],
    baseScenario: c('If completed candles hold above the observed range high, continuation would gain support.'),
    alternativeScenario: c('If price returns below the observed range low, that interpretation would weaken.'),
    watchNext: [c('Watch whether the next completed candle holds outside the recorded range.')],
    uncertainty: [c('The evidence does not establish future direction; missing or headline-only news limits catalyst interpretation.',coverage)],
  };
}

export const fixtureIntelligenceGenerator: IntelligenceGenerator = async (_db, request) => {
  if (request.operation !== 'market_intelligence' || !request.schema) throw Error('FIXTURE_EXPECTED_STRUCTURED_AI_REQUEST');
  const input = request.input as {evidence: GroundedEvidence[];asOf: string};
  const content = fixtureGroundedContent(input.evidence);
  return {text:JSON.stringify(content),structured:content,provider:'openai',model:'gpt-6.2-sol',responseId:'fixture-response',
    requestId:'fixture-request',requestKey:request.requestKey,generationId:'fixture-generation',
    inputTokens:240,outputTokens:120,totalTokens:360,reasoningTokens:0,cachedInputTokens:0,cacheWriteTokens:0,latencyMs:25,
    estimatedCostUsd:0.00168,generatedAt:input.asOf};
};

export function fixtureIntelligenceSources(options: {now?:number;market?:IntelligenceMarket;kind?:IntelligenceKind;eventId?:string} = {}): IntelligenceOutput {
  const now = options.now ?? Date.now(), market = options.market ?? 'crypto';
  const symbols = market === 'forex' ? ['EURUSD','XAUUSD'] : ['BTCUSDT','ETHUSDT'];
  const source = market === 'forex' ? 'mt5_hashibridge:fixture-owner' : 'BINANCE_USDM_KLINES';
  return {event_id:options.eventId ?? 'source-record',event_type:options.kind ?? 'morning_brief',market,
    title:'Recorded source observations',summary:'',symbols,sentiment:{},regime:'neutral',confidence:100,
    data_sources:{candles:source},freshness:{generated_at:new Date(now).toISOString()},output_channel:['admin','free','vip'],status:'partial',
    metadata:{source_evidence_ready:true,feed_health:options.kind==='news_digest'?[{feed_type:'news',status:'available',value:{headlines:[{
      title:'Exchange publishes a market structure announcement',source:'Fixture primary publisher',url:'https://example.com/announcement',published_at:new Date(now-60000).toISOString(),
    }]}}]:[],snapshots:symbols.map(symbol=>({symbol,last:101,changePct:1,rangePct:4,
      trend:'flat',volatility:'normal',freshness:'Completed hour',dataSource:source,observedAt:new Date(now-60_000).toISOString(),
      windowStart:new Date(now-24*3600000).toISOString(),rangeHigh:104,rangeLow:99,averageClose:100}))}};
}

export async function fixtureGroundedOutput(options: Parameters<typeof fixtureIntelligenceSources>[0] = {}) {
  const source = fixtureIntelligenceSources(options);
  return groundIntelligence({},source,{now:options?.now ?? Date.now(),generate:fixtureIntelligenceGenerator});
}
