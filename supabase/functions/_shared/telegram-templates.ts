import { containsAccountResult } from './subscriber-delivery.ts';
import {escapeSubscriberHtml as html,compactSubscriberText,subscriberDisplayTime,subscriberSymbol,subscriberSourceLabel,subscriberSourceLink} from './subscriber-copy.ts';
/**
 * HashiBot Phase 7A-2A Centralized Message Template Engine
 * Renders normalized, provider-aware, market-aware, HTML/Markdown safe Telegram messages.
 */

export const TEMPLATE_VERSION = "v3.0.0";

/**
 * Format subscriber display timestamps in East Africa Time; UTC payloads are unchanged.
 */
export function formatEastAfricaTime(dateInput: string | number | Date = new Date(), includeDate = true): string {
  try { return subscriberDisplayTime(dateInput, includeDate); } catch { return "—"; }
}

/**
 * Sanitize text to redact sensitive tokens, passwords, API keys.
 */
export function safeSanitize(value: unknown): string {
  if (value === null || value === undefined) return "";
  const str = String(value);
  return str
    .replace(/(?:sk_live|service_role|apikey|token|secret|password|bearer)[=:]\S+/gi, "[REDACTED]")
    .replace(/[\u0000-\u001f]/g, " ")
    .trim();
}

/**
 * Escape Markdown special characters to prevent Telegram API Markdown parsing errors.
 */
export function escapeMarkdown(value: unknown): string {
  const str = safeSanitize(value);
  return str
    .replace(/\\/g, "\\\\")
    .replace(/\*/g, "\\*")
    .replace(/_/g, "\\_")
    .replace(/`/g, "\\`")
    .replace(/\[/g, "\\[");
}

/**
 * Format price according to instrument precision requirements.
 */
export function formatInstrumentPrice(price: number | undefined | null, market = "crypto", symbol = ""): string {
  if (price === undefined || price === null || !Number.isFinite(price)) return "—";

  const sym = symbol.toUpperCase().trim();
  const mkt = market.toLowerCase().trim();

  if (sym === "XAUUSD" || mkt === "metals") {
    return price.toFixed(2);
  }

  if (mkt === "forex") {
    if (sym.endsWith("JPY")) {
      return price.toFixed(3);
    }
    return price.toFixed(5);
  }

  const absPrice = Math.abs(price);
  if (absPrice >= 1000) return price.toFixed(2);
  if (absPrice >= 1) return price.toFixed(4);
  return price.toFixed(6);
}

/**
 * Mask customer reference for public safety
 */
export function maskCustomerRef(ref: string | undefined | null): string {
  if (!ref) return "—";
  const clean = safeSanitize(ref);
  if (clean.length <= 8) return clean;
  return `${clean.slice(0, 4)}...${clean.slice(-4)}`;
}

export interface TemplateMessagePayload {
  eventType: string;
  market?: string;
  symbol?: string;
  direction?: string;
  grade?: string;
  confidence?: number;
  entryLow?: number;
  entryHigh?: number;
  stopLoss?: number;
  tp1?: number;
  tp2?: number;
  tp3?: number;
  riskReward?: number;
  strategyName?: string;
  regime?: string;
  reason?: string;
  eventPrice?: number;
  realizedR?: number;
  provider?: string;
  executionMode?: string;
  accountRef?: string;
  customerRef?: string;
  severity?: string;
  details?: string;
  timestamp?: string;
  warning?: string;
  expiresAt?: string;
  holdUntil?: string;
  sourceUrls?: readonly string[];
  track?: string;
  timeframe?: string;

  // Phase 7A-2A Fields
  publicationMode?: "preview" | "delayed" | "full";
  session?: string;
  keyLevels?: string[];
  cta?: string;
  topic?: string;
  keyTakeaway?: string;
  exampleScenario?: string;
  totalSignalsCount?: number;
  qualifiedFreeSignalsCount?: number;
  winRatePct?: number;
  topPerformingStrategy?: string;
  topPerformingMarket?: string;
  keyHighlights?: string[];
  monthName?: string;
  platformUpgrades?: string[];
  educationalMilestones?: string[];
}

export const FREE_UPGRADE_BANNER = '💎 VIP: full plans and reply-linked updates.';

const text = (value: unknown, words = 24, chars = 210) => html(compactSubscriberText(value, words, chars));
const stamp = (payload: TemplateMessagePayload) => `🕒 ${formatEastAfricaTime(payload.timestamp ?? new Date(), false)}`;
const sources = (payload: TemplateMessagePayload) => subscriberSourceLink([...(payload.sourceUrls ?? []), payload.details, payload.reason, ...(payload.keyLevels ?? [])]);
const present = (value: number | undefined): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0;
const displayPrice = (value: number, payload: TemplateMessagePayload) => `<b>${formatInstrumentPrice(value, payload.market, payload.symbol)}</b>`;
const invitation = (payload: TemplateMessagePayload) => payload.cta ? subscriberSourceLink([payload.cta], 'VIP details') || text(payload.cta, 14) : '';

/** Legacy free previews remain redacted. Selected complete AI samples have their own qualified renderer. */
export function renderFreeChannelSignalTemplate(payload: TemplateMessagePayload): string {
  const symbol = payload.symbol?.toUpperCase();
  if (!symbol || !/^[A-Z0-9]{3,20}$/.test(symbol)) throw Error('FREE_SIGNAL_SYMBOL_INVALID');
  const direction = /^(buy|long)$/i.test(payload.direction ?? '') ? 'LONG' : /^(sell|short)$/i.test(payload.direction ?? '') ? 'SHORT' : '';
  return [
    `<b>🔎 ${html(subscriberSymbol(symbol))} · VIP PREVIEW</b>`,
    direction ? `Bias: ${direction}` : '',
    'Preview only · no entry instruction.',
    'Entry, stop and targets are available in VIP.',
    invitation(payload), stamp(payload),
  ].filter(Boolean).join('\n');
}

/** At most three observations and one short takeaway; missing context is never invented. */
export function renderMarketOutlookTemplate(payload: TemplateMessagePayload): string {
  const observations = [payload.regime, payload.details, ...(payload.keyLevels ?? [])]
    .filter((value): value is string => Boolean(value?.trim())).slice(0, 3);
  return [
    `<b>🗞 MARKET BRIEF${payload.market ? ' · '+text(payload.market.toUpperCase(), 4, 35) : ''}</b>`,
    ...observations.map(value => `• ${text(value, 18, 160)}`),
    observations.length ? '' : 'No approved market observations supplied.',
    `💡 ${text(payload.keyTakeaway ?? payload.reason ?? 'Wait for a confirmed signal before considering entry.', 18, 170)}`,
    sources(payload), stamp(payload),
  ].filter(Boolean).join('\n');
}

export function renderNoTradeTemplate(payload: TemplateMessagePayload): string {
  return [
    '<b>☕ NO CONFIRMED SIGNAL</b>',
    text(payload.details ?? 'No qualifying setup is available.'),
    payload.warning ? `⚠️ ${text(payload.warning, 18)}` : '',
    'Wait for confirmation.', stamp(payload),
  ].filter(Boolean).join('\n');
}

export function renderEducationalTemplate(payload: TemplateMessagePayload): string {
  return [
    `<b>📚 ${text(payload.topic ?? 'Trading discipline', 8, 75)}</b>`,
    text(payload.keyTakeaway ?? 'Choose your maximum acceptable loss before entering.', 30, 260),
    payload.exampleScenario ? `Example: ${text(payload.exampleScenario, 30, 260)}` : '',
    sources(payload), stamp(payload),
  ].filter(Boolean).join('\n');
}

export function renderWeeklySummaryTemplate(payload: TemplateMessagePayload): string {
  return [
    '<b>🧾 WEEKLY RECAP</b>',
    payload.totalSignalsCount != null ? `Published signals: ${html(payload.totalSignalsCount)}` : '',
    payload.qualifiedFreeSignalsCount != null ? `Free previews: ${html(payload.qualifiedFreeSignalsCount)}` : '',
    ...(payload.keyHighlights ?? []).slice(0, 3).map(value => `• ${text(value, 18, 160)}`),
    !payload.keyHighlights?.length ? 'No verified outcome highlights supplied.' : '',
    invitation(payload), sources(payload), stamp(payload),
  ].filter(Boolean).join('\n');
}

export function renderMonthlySummaryTemplate(payload: TemplateMessagePayload): string {
  return [
    `<b>🗓 MONTHLY SUMMARY${payload.monthName ? ' · '+text(payload.monthName, 4, 40) : ''}</b>`,
    payload.totalSignalsCount != null ? `Published signals: ${html(payload.totalSignalsCount)}` : '',
    ...(payload.platformUpgrades ?? []).slice(0, 3).map(value => `• ${text(value, 18, 160)}`),
    !payload.platformUpgrades?.length ? 'No verified platform updates supplied.' : '',
    sources(payload), stamp(payload),
  ].filter(Boolean).join('\n');
}

/** All returns are trusted Telegram HTML; dynamic values are escaped before interpolation. */
export function renderTelegramTemplate(payload: TemplateMessagePayload, channelKey = 'vip'): string {
  const eventType = payload.eventType.toUpperCase();
  const subscriber = channelKey !== 'admin';
  if (subscriber && containsAccountResult([payload.details, payload.reason, payload.warning, payload.keyTakeaway, payload.exampleScenario,
    payload.cta, ...(payload.keyHighlights ?? []), ...(payload.keyLevels ?? [])].filter(Boolean).join(' '))) throw Error('SUBSCRIBER_ACCOUNT_RESULT_BLOCKED');
  const symbol = html(subscriberSymbol(payload.symbol ?? 'GLOBAL'));
  const direction = /^(buy|long)$/i.test(payload.direction ?? '') ? 'BUY' : /^(sell|short)$/i.test(payload.direction ?? '') ? 'SELL' : '';

  if (eventType === 'MARKET_OUTLOOK') return renderMarketOutlookTemplate(payload);
  if (eventType === 'NO_TRADE_EXPLANATION') return renderNoTradeTemplate(payload);
  if (eventType === 'EDUCATIONAL_POST') return renderEducationalTemplate(payload);
  if (eventType === 'WEEKLY_SUMMARY') return renderWeeklySummaryTemplate(payload);
  if (eventType === 'MONTHLY_SUMMARY') return renderMonthlySummaryTemplate(payload);
  if (['MORNING_BRIEF','NEWS_DIGEST','MARKET_WRAP','AI_ANALYSIS','WATCHLIST_PATTERN_UPDATE'].includes(eventType) || eventType.startsWith('INTELLIGENCE_')) {
    const title = eventType === 'MORNING_BRIEF' ? '🌅 MORNING BRIEF' : eventType === 'NEWS_DIGEST' ? '📰 NEWS BRIEF' : eventType === 'MARKET_WRAP' ? '🌙 MARKET WRAP' : '🗞 MARKET BRIEF';
    return renderMarketOutlookTemplate(payload).replace('<b>🗞 MARKET BRIEF', `<b>${title}`);
  }

  // Resolve lifecycle events before the generic SIGNAL_ prefix so an expiry cannot become an entry.
  const terminal = /(?:SIGNAL|WATCH)_(?:EXPIRED|CANCELLED|INVALIDATED)$/.test(eventType);
  const target = /(?:^|_)TP[12](?:_HIT|_REACHED)?$/.test(eventType);
  const protection = eventType.startsWith('PROTECTION_') || eventType.includes('BREAK_EVEN') || eventType.includes('TRAILING_STOP');
  const stopped = /(?:^|_)(?:STOP|SL)(?:_HIT|_REACHED)?$/.test(eventType);
  if (subscriber && (terminal || target || protection || stopped || eventType.startsWith('EXECUTION_') || eventType.startsWith('POSITION_'))) {
    const terminalLabel=eventType.startsWith('WATCH_')?'WATCH':'SIGNAL';
    const title = terminal ? (/EXPIRED/.test(eventType) ? `⌛ ${terminalLabel} EXPIRED` : `🚫 ${terminalLabel} CANCELLED`)
      : target ? (eventType.includes('TP1') ? '🎯 TP1 REACHED' : '🏁 TP2 REACHED')
      : stopped ? '🛑 STOP REACHED' : protection ? '🛡 STOP UPDATE' : '📍 PRICE UPDATE';
    return [
      `<b>${title} · ${symbol}</b>`,
      terminal ? 'No new entry authorized.' : present(payload.eventPrice) ? `Observed price: ${displayPrice(payload.eventPrice, payload)}` : '',
      target && eventType.includes('TP1') && present(payload.tp2) ? `Next target: ${displayPrice(payload.tp2, payload)}` : '',
      !terminal && present(payload.stopLoss) ? `SL: ${displayPrice(payload.stopLoss, payload)}` : '',
      stamp(payload),
    ].filter(Boolean).join('\n').replace('</b>\n','</b>\n\n');
  }

  if (eventType === 'WATCH' || eventType.includes('CONDITIONAL') || ['SIGNAL_WAITING','SIGNAL_ARMED'].includes(eventType)) {
    return [`<b>👀 ${symbol} — WATCH</b>`, '⏳ WAIT · no entry',
      text(payload.reason ?? payload.details ?? 'Confirmation pending.', 24, 220),
      present(payload.stopLoss)?`Cancel level: ${displayPrice(payload.stopLoss,payload)}`:'',
      payload.expiresAt ? `Watch expires ${formatEastAfricaTime(payload.expiresAt)}` : '', stamp(payload),
    ].filter(Boolean).join('\n').replace('</b>\n','</b>\n\n');
  }

  if (eventType === 'FREE_SELECTED_SIGNAL' || (channelKey === 'free' && (eventType.startsWith('SIGNAL_') || eventType === 'NEW_SIGNAL'))) return renderFreeChannelSignalTemplate(payload);
  if (eventType.startsWith('SIGNAL_') || ['NEW_SIGNAL','INITIAL_SIGNAL','AUTO_SIGNAL','SIGNAL'].includes(eventType)) {
    const low = present(payload.entryLow) ? payload.entryLow : payload.entryHigh;
    const high = present(payload.entryHigh) ? payload.entryHigh : payload.entryLow;
    const entry = present(low) && present(high) ? `${displayPrice(low, payload)}${high !== low ? '–'+displayPrice(high, payload) : ''}` : '';
    const levels=[entry ? `📍 Entry: ${entry}` : '',
      present(payload.stopLoss) ? `🛑 SL: ${displayPrice(payload.stopLoss, payload)}` : '',
      present(payload.tp1) ? `🎯 ${!present(payload.tp2) || payload.tp1 === payload.tp2 ? 'Target' : 'TP1'}: ${displayPrice(payload.tp1, payload)}` : '',
      present(payload.tp2) && payload.tp2 !== payload.tp1 ? `🎯 TP2: ${displayPrice(payload.tp2, payload)}` : '',
    ].filter(Boolean);
    return [
      `<b>${direction === 'SELL' ? '🔴' : direction === 'BUY' ? '🟢' : '📍'} ${symbol} — ${direction||'SIGNAL'}</b>`,
      `✅ CONFIRMED${payload.track?' · '+text(payload.track,2,30):''}${payload.timeframe?' · '+text(payload.timeframe,1,10):''}`,'',...levels,'',
      ...(payload.expiresAt ? [`⏳ Entry until ${formatEastAfricaTime(payload.expiresAt)}`] : []),
      ...(payload.holdUntil ? [`⏱ Exit by ${formatEastAfricaTime(payload.holdUntil)}`] : []),
      ...(payload.provider ? [`📊 ${html(subscriberSourceLabel(payload.provider))}`] : []),
      stamp(payload), 'Skip a missed entry.',
    ].join('\n');
  }

  if (!subscriber) {
    return [
      `<b>⚙️ ${html(eventType.replace(/_/g, ' '))}</b>`,
      payload.symbol ? `Symbol: ${symbol}` : '',
      payload.provider ? `Provider: ${html(safeSanitize(payload.provider))}` : '',
      payload.executionMode ? `Mode: ${html(safeSanitize(payload.executionMode))}` : '',
      payload.direction ? `Direction: ${html(payload.direction.toUpperCase())}` : '',
      present(payload.eventPrice) ? `Execution price: ${displayPrice(payload.eventPrice, payload)}` : '',
      payload.realizedR !== undefined ? `Realized PnL: ${html(payload.realizedR.toFixed(2))}R` : '',
      payload.accountRef ? `Account: ${html(safeSanitize(payload.accountRef))}` : '',
      payload.customerRef ? `Customer: ${html(maskCustomerRef(payload.customerRef))}` : '',
      payload.details ? html(safeSanitize(payload.details)) : '',
      payload.warning ? html(safeSanitize(payload.warning)) : '', stamp(payload),
    ].filter(Boolean).join('\n');
  }
  return [`<b>ℹ️ UPDATE${payload.symbol ? ' · '+symbol : ''}</b>`, text(payload.details ?? payload.reason ?? 'Status updated.'), stamp(payload)].join('\n');
}

/**
 * Split text safely into chunks
 */
export function splitMessageSafely(text: string, maxLength = 4000): string[] {
  if (!Number.isSafeInteger(maxLength) || maxLength < 128 || maxLength > 4096) throw Error("INVALID_TELEGRAM_CHUNK_LIMIT");
  if (text.length <= maxLength) return [text];
  const limit = maxLength - 48, chunks: string[] = [];
  let current = "";
  for (const point of text) {
    // Code points preserve emoji; the UTF-16 bound is conservative for Telegram.
    if (current.length + point.length > limit) {
      // Do not end a Markdown part with the first half of an escape sequence.
      const trailing = current.match(/\\+$/)?.[0].length ?? 0;
      if (trailing % 2) { chunks.push(current.slice(0,-1)); current = "\\"; }
      else { chunks.push(current); current = ""; }
    }
    current += point;
  }
  if (current) chunks.push(current);
  return chunks.map((part, i) => `${part}\n\n_(Part ${i+1}/${chunks.length})_`);
}
