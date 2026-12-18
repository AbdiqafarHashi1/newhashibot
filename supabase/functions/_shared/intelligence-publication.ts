import { subscriberCopySafe } from './subscriber-copy.ts';
import { spotContextSection } from './spot-market-context.ts';
import { groundedSourceSections, requireGroundedAnalysis, renderGroundedAnalysis } from './grounded-intelligence.ts';
import { groundedSubscriberSections } from './grounded-subscriber-sections.ts';
import type { IntelligenceOutput } from './intelligence-engine.ts';
import type { EditorialPublication } from './telegram-product.ts';

/** Current analysis must carry a real model receipt and revalidated, unexpired source bindings. */
export function intelligencePublication(output: IntelligenceOutput, audience: 'free' | 'vip', now = Date.now()): EditorialPublication {
  if (!subscriberCopySafe(`${output.title}\n${output.summary}`)) throw Error('SUBSCRIBER_DIAGNOSTIC_BLOCKED');
  const failedFeeds = Array.isArray(output.metadata?.feed_health) ? output.metadata.feed_health : [];
  if (failedFeeds.some((f: any) => f.status !== 'available' && typeof f.error_message === 'string' &&
      f.error_message.length > 0 && output.summary.includes(f.error_message))) throw Error('INTELLIGENCE_SOURCE_DIAGNOSTIC_IN_SUMMARY');
  if (output.status !== 'generated' || !['crypto', 'forex'].includes(output.market)) throw Error('INTELLIGENCE_EVIDENCE_INSUFFICIENT');
  const analysis = requireGroundedAnalysis(output.metadata?.analysis, now);
  if (!analysis.requestKey.startsWith(`intelligence:${output.market}:${output.event_type}:`) ||
      output.summary !== renderGroundedAnalysis(analysis, now) ||
      output.freshness.generated_at !== analysis.asOf) throw Error('INTELLIGENCE_SOURCE_BINDING_INVALID');
  return {
    content_id: analysis.requestKey,
    content_type: output.event_type === 'news_digest' ? 'NEWS_DIGEST' : output.event_type === 'market_wrap' ? 'MARKET_WRAP'
      : output.event_type === 'watchlist_pattern_update' ? 'WATCHLIST_UPDATE' : 'MORNING_BRIEF',
    audience, title: output.title,
    sections: [
      // The complete source-bound summary and every scenario remain in the
      // stored IntelligenceOutput. Subscriber copy selects whole claims only.
      ...groundedSubscriberSections(analysis, now),
      ...(audience === 'vip' && output.market === 'crypto' && output.event_type === 'watchlist_pattern_update' && Array.isArray(output.metadata.spot_context)
        ? spotContextSection(output.metadata.spot_context, now) : []),
      // Raw tracked_setups remain Admin metadata. Their status alone does not
      // establish current admission, expiry or an original-channel receipt.
      // Subscriber plans are published by the canonical lifecycle path.
      { heading: 'Sources', body: groundedSourceSections(analysis) },
    ],
    source_type: 'APPROVED_INTELLIGENCE', source_ids: [output.event_id, ...analysis.sourceIds],
    market_scope: [output.market], generated_at: analysis.asOf, expires_at: analysis.expiresAt,
    evidence_class: 'LIVE', author_type: 'SYSTEM', requires_approval: false,
    approval_state: 'NOT_REQUIRED', compliance_state: 'APPROVED',
    dedupe_key: `${audience}:${analysis.requestKey}`,
  };
}
