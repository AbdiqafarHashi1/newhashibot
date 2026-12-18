import {supabase} from './supabase';

export const TELEGRAM_AUDIENCES = ['FREE', 'VIP_CRYPTO', 'VIP_FOREX_GOLD', 'ADMIN'] as const;
export type TelegramAudience = typeof TELEGRAM_AUDIENCES[number];
export const TELEGRAM_CHANNEL_NAMES: Record<TelegramAudience, string> = {
  FREE: 'Free community', VIP_CRYPTO: 'Crypto VIP', VIP_FOREX_GOLD: 'Forex & Gold VIP', ADMIN: 'Private admin',
};
export const TELEGRAM_CONTENT_KEYS = [
  'new_signals', 'conditional_setups', 'tp1', 'tp2', 'stop_loss', 'break_even', 'trailing_updates',
  'management_updates', 'expiry', 'cancellation', 'briefs', 'news', 'market_analysis',
  'opportunity_watchlist', 'education', 'daily_recap', 'promotions', 'tp1_images', 'result_images', 'admin_alerts',
] as const;
export type TelegramContentKey = typeof TELEGRAM_CONTENT_KEYS[number];
export type TelegramContentPolicy = {
  audience: TelegramAudience; version: number; enabled: boolean; content: Record<TelegramContentKey, boolean>;
  tp1_image_daily_cap: number; updated_at: string; updated_by: string | null;
};
export type TelegramMediaUsage = {audience: TelegramAudience; day: string; used: number; remaining: number; cap: number};
export type TelegramPolicyPrerequisite = {
  audience: TelegramAudience; channel_enabled: boolean; channel_ready: boolean; permission_verified_at: string | null;
  editorial_enabled: boolean; editorial_valid_until: string | null; media_enabled: boolean;
};
export type TelegramPolicyOverview = {
  policies: TelegramContentPolicy[]; media_usage: TelegramMediaUsage[]; prerequisites: TelegramPolicyPrerequisite[];
  timezone: 'Africa/Nairobi'; observed_at: string;
};

/** This is an authenticated admin request. Errors and incomplete responses never become default policies. */
export async function telegramAdminAction(action: string, payload: Record<string, unknown> = {}) {
  // Building a complete immutable report can outlast an ordinary settings read.
  // Its SQL operation is bounded to120seconds; subsequent small pages keep the
  // normal transport deadline and never turn a timeout into a partial download.
  const timeout = action === 'OWNER_REVIEW_EXPORT_START' ? 125_000 : 12_000;
  const {data, error} = await supabase.functions.invoke('phase-o-agents', {
    body: {action, ...payload}, signal: AbortSignal.timeout(timeout),
  });
  if (error) {
    let message = error.message;
    if (error.context instanceof Response) {
      try { const body = await error.context.clone().json(); if (typeof body?.error === 'string') message = body.error; } catch { /* Keep the transport error. */ }
    }
    throw Error(message || 'Telegram settings request failed.');
  }
  if (!data || typeof data !== 'object' || data.error || ['BLOCKED', 'DENIED'].includes(data.state)) {
    throw Error(data?.error || data?.reason || 'Telegram settings are unavailable.');
  }
  return data;
}

export function readTelegramPolicy(value: unknown): TelegramContentPolicy {
  if (!value || typeof value !== 'object') throw Error('Channel policy is unavailable.');
  const p = value as TelegramContentPolicy;
  if (!TELEGRAM_AUDIENCES.includes(p.audience) || !Number.isSafeInteger(p.version) || p.version < 1
    || typeof p.enabled !== 'boolean' || !p.content || TELEGRAM_CONTENT_KEYS.some(key => typeof p.content[key] !== 'boolean')
    || !Number.isInteger(p.tp1_image_daily_cap) || p.tp1_image_daily_cap < 0 || p.tp1_image_daily_cap > 3) {
    throw Error('Channel policy response is incomplete. Refresh after the matching backend is available.');
  }
  return {...p, content: Object.fromEntries(TELEGRAM_CONTENT_KEYS.map(key => [key, p.content[key]])) as TelegramContentPolicy['content']};
}

export function readTelegramOverview(value: unknown): TelegramPolicyOverview {
  const r = value as Record<string, unknown> | null;
  if (!r || r.state !== 'OK' || r.timezone !== 'Africa/Nairobi' || !Array.isArray(r.policies)
    || typeof r.observed_at !== 'string' || !Number.isFinite(Date.parse(r.observed_at))) throw Error('Channel policies are unavailable. Refresh after the backend is connected.');
  const policies = r.policies.map(readTelegramPolicy);
  if (policies.length !== TELEGRAM_AUDIENCES.length || TELEGRAM_AUDIENCES.some(audience => policies.filter(p => p.audience === audience).length !== 1)) throw Error('A channel policy is missing. No replacement defaults have been applied.');
  const media_usage = Array.isArray(r.media_usage) ? r.media_usage.filter((u): u is TelegramMediaUsage => !!u && typeof u === 'object'
    && TELEGRAM_AUDIENCES.includes(u.audience) && /^\d{4}-\d{2}-\d{2}$/.test(u.day)
    && ['used', 'remaining', 'cap'].every(k => Number.isSafeInteger(u[k]) && u[k] >= 0) && u.cap <= 3) : [];
  const prerequisites = Array.isArray(r.prerequisites) ? r.prerequisites.filter((p): p is TelegramPolicyPrerequisite => !!p && typeof p === 'object'
    && TELEGRAM_AUDIENCES.includes(p.audience) && ['channel_enabled', 'channel_ready', 'editorial_enabled', 'media_enabled'].every(k => typeof p[k] === 'boolean')) : [];
  return {policies, media_usage, prerequisites, timezone: 'Africa/Nairobi', observed_at: r.observed_at};
}

export function sameTelegramPolicy(a: TelegramContentPolicy, b: TelegramContentPolicy) {
  return a.audience === b.audience && a.enabled === b.enabled && a.tp1_image_daily_cap === b.tp1_image_daily_cap
    && TELEGRAM_CONTENT_KEYS.every(key => a.content[key] === b.content[key]);
}

export function telegramBusyDayPolicy(saved: TelegramContentPolicy): TelegramContentPolicy {
  const content = {...saved.content};
  for (const key of ['briefs', 'news', 'market_analysis', 'opportunity_watchlist', 'education', 'daily_recap', 'promotions', 'tp1_images', 'result_images'] as const) content[key] = false;
  return {...saved, content};
}
