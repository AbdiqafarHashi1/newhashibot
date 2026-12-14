import {AI_CONSUMER_PROFILE_IDS} from './ai-consumer-profiles.ts';

/** Historical advice is a bounded input to analysis, never market evidence,
 * account authority, an instruction to trade, or permission to change a plan. */
export interface OwnerGuidanceSnapshot {
  revision: number;
  active: {
    id: string; version: number; title: string; content: string;
    profileIds: string[]; periodStart: string; periodEnd: string;
    sourceFilename: string | null; sha256: string; createdAt: string;
  } | null;
}
export interface OwnerReviewDatabase {
  rpc(name: string, args?: Record<string, unknown>): PromiseLike<{data: unknown; error?: {message?: string} | null}>;
}
export const OWNER_WEEKLY_REVIEW_ACTIONS = [
  'OWNER_REVIEW_OVERVIEW', 'OWNER_REVIEW_EXPORT_START', 'OWNER_REVIEW_EXPORT_PAGE',
  'OWNER_GUIDANCE_OVERVIEW', 'SAVE_OWNER_GUIDANCE', 'ACTIVATE_OWNER_GUIDANCE',
] as const;
export const OWNER_REVIEW_SECTIONS = [
  {key: 'accounts', label: 'Registered execution accounts'},
  {key: 'signals', label: 'Signals with confirmed channel delivery'},
  {key: 'deliveries', label: 'Channel delivery receipts'},
  {key: 'signal_events', label: 'Signal lifecycle and source outcomes'},
  {key: 'executions', label: 'Account execution truth'},
  {key: 'execution_orders', label: 'Orders and commands'},
  {key: 'provider_outcomes', label: 'Verified closed account outcomes'},
  {key: 'provider_events', label: 'Provider fills, cash events and observations'},
  {key: 'account_coverage', label: 'Evidence coverage for every registered account'},
  {key: 'legacy_records', label: 'Legacy and unlinked records'},
] as const;

const object = (v: unknown): v is Record<string, any> => v !== null && typeof v === 'object' && !Array.isArray(v);
const uuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
const date = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v) && Number.isFinite(Date.parse(v));
const positive = (v: unknown): v is number => Number.isSafeInteger(v) && Number(v) > 0;
const keys = (v: Record<string, unknown>, expected: string[]) => Object.keys(v).sort().join(',') === [...expected].sort().join(',');

export function parseOwnerGuidanceSnapshot(value: unknown): OwnerGuidanceSnapshot {
  if (!object(value) || !keys(value, ['revision', 'active']) || !positive(value.revision)) throw Error('OWNER_GUIDANCE_SNAPSHOT_UNAVAILABLE');
  const a = value.active;
  if (a !== null && (!object(a) || !keys(a, ['id', 'version', 'title', 'content', 'profileIds', 'periodStart', 'periodEnd', 'sourceFilename', 'sha256', 'createdAt'])
    || !uuid(a.id) || !positive(a.version) || typeof a.title !== 'string' || !a.title.trim() || a.title.length > 160
    || typeof a.content !== 'string' || !a.content.trim() || a.content.length > 8000
    || !Array.isArray(a.profileIds) || !a.profileIds.length || a.profileIds.length > 10
    || a.profileIds.some((id: unknown) => !AI_CONSUMER_PROFILE_IDS.includes(id as any))
    || new Set(a.profileIds).size !== a.profileIds.length || a.profileIds.join(',') !== [...a.profileIds].sort().join(',')
    || !date(a.periodStart) || !date(a.periodEnd) || Date.parse(a.periodEnd) <= Date.parse(a.periodStart)
    || !date(a.createdAt) || typeof a.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(a.sha256)
    || (a.sourceFilename !== null && (typeof a.sourceFilename !== 'string' || a.sourceFilename.length > 160 || /[\\/\x00-\x1f]/.test(a.sourceFilename))))) {
    throw Error('OWNER_GUIDANCE_SNAPSHOT_INVALID');
  }
  return value as unknown as OwnerGuidanceSnapshot;
}

async function rpc(db: OwnerReviewDatabase, name: string, args: Record<string, unknown> = {}) {
  const {data, error} = await db.rpc(name, args);
  if (error) throw Error(error.message || 'OWNER_REVIEW_DATABASE_UNAVAILABLE');
  if (!object(data)) throw Error('OWNER_REVIEW_DATABASE_RESPONSE_INVALID');
  return data;
}

/** Fail closed if the saved head cannot be read. No empty-advice fallback. */
export async function loadActiveOwnerGuidance(db: OwnerReviewDatabase): Promise<OwnerGuidanceSnapshot> {
  return parseOwnerGuidanceSnapshot(await rpc(db, 'load_ai_owner_guidance'));
}

/** Nairobi has UTC+03 year-round. Boundaries are end-exclusive. */
export function previousOwnerReviewWeek(now = Date.now()) {
  const local = new Date(now + 3 * 3_600_000);
  const midnight = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  const end = midnight - ((local.getUTCDay() + 6) % 7) * 86_400_000 - 3 * 3_600_000;
  return {start: new Date(end - 7 * 86_400_000).toISOString(), end: new Date(end).toISOString(), timezone: 'Africa/Nairobi' as const};
}

export function ownerReviewPeriod(body: Record<string, unknown>, now = Date.now()) {
  if (body.start === undefined && body.end === undefined) return previousOwnerReviewWeek(now);
  if (!date(body.start) || !date(body.end)) throw Error('OWNER_REVIEW_PERIOD_INVALID');
  const start = Date.parse(body.start), end = Date.parse(body.end);
  if (end <= start || end - start > 31 * 86_400_000 || end > now) throw Error('OWNER_REVIEW_PERIOD_INVALID');
  return {start: new Date(start).toISOString(), end: new Date(end).toISOString(), timezone: 'Africa/Nairobi' as const};
}

/** The route must first verify its signed-in admin. Every SQL RPC rechecks the
 * service role and current admin actor; browser-supplied actor IDs are ignored. */
export async function handleOwnerWeeklyReviewAction(db: OwnerReviewDatabase, actor: string, body: Record<string, any>) {
  if (!uuid(actor) || !object(body)) throw Error('ADMIN_AUTHORIZATION_REQUIRED');
  if (body.action === 'OWNER_REVIEW_OVERVIEW') {
    const period = ownerReviewPeriod(body);
    const value = await rpc(db, 'owner_review_overview', {p_actor: actor});
    return {...value, period};
  }
  if (body.action === 'OWNER_REVIEW_EXPORT_START') {
    const period = ownerReviewPeriod(body);
    return await rpc(db, 'start_owner_review_export', {p_actor: actor, p_start: period.start, p_end: period.end});
  }
  if (body.action === 'OWNER_REVIEW_EXPORT_PAGE') {
    if (!uuid(body.export_id) || !OWNER_REVIEW_SECTIONS.some(s => s.key === body.section)
      || !Number.isSafeInteger(body.after ?? 0) || (body.after ?? 0) < 0
      || !Number.isSafeInteger(body.limit ?? 500) || (body.limit ?? 500) < 1 || (body.limit ?? 500) > 500) throw Error('OWNER_REVIEW_PAGE_INVALID');
    return await rpc(db, 'owner_review_export_page', {p_actor: actor, p_export_id: body.export_id, p_section: body.section, p_after: body.after ?? 0, p_limit: body.limit ?? 500});
  }
  if (body.action === 'OWNER_GUIDANCE_OVERVIEW') return await rpc(db, 'owner_guidance_overview', {p_actor: actor});
  if (!positive(body.expected_revision)) throw Error('OWNER_GUIDANCE_REVISION_REQUIRED');
  if (body.action === 'SAVE_OWNER_GUIDANCE') {
    if (typeof body.title !== 'string' || !body.title.trim() || body.title.length > 160
      || typeof body.content !== 'string' || !body.content.trim() || body.content.length > 8000
      || !Array.isArray(body.profile_ids) || !body.profile_ids.length || body.profile_ids.length > 10
      || body.profile_ids.some((id: unknown) => !AI_CONSUMER_PROFILE_IDS.includes(id as any))
      || new Set(body.profile_ids).size !== body.profile_ids.length
      || !date(body.period_start) || !date(body.period_end) || Date.parse(body.period_end) <= Date.parse(body.period_start)
      || (body.source_filename != null && (typeof body.source_filename !== 'string' || body.source_filename.length > 160 || /[\\/\x00-\x1f]/.test(body.source_filename)))) throw Error('OWNER_GUIDANCE_DOCUMENT_INVALID');
    return await rpc(db, 'save_owner_guidance', {p_actor: actor, p_expected_revision: body.expected_revision,
      p_title: body.title.trim(), p_content: body.content.trim(), p_profile_ids: [...body.profile_ids].sort(),
      p_period_start: body.period_start, p_period_end: body.period_end, p_source_filename: body.source_filename ?? null});
  }
  if (body.action === 'ACTIVATE_OWNER_GUIDANCE') {
    if (body.version_id !== null && !uuid(body.version_id)) throw Error('OWNER_GUIDANCE_VERSION_REQUIRED');
    return await rpc(db, 'activate_owner_guidance', {p_actor: actor, p_expected_revision: body.expected_revision, p_version_id: body.version_id});
  }
  throw Error('OWNER_REVIEW_ACTION_UNSUPPORTED');
}
