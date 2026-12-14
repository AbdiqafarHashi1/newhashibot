import assert from 'node:assert/strict';
import test from 'node:test';
import {
  handleOwnerWeeklyReviewAction, loadActiveOwnerGuidance, ownerReviewPeriod, parseOwnerGuidanceSnapshot,
  previousOwnerReviewWeek, type OwnerReviewDatabase,
} from '../../supabase/functions/_shared/owner-weekly-review.ts';

const actor = '11111111-1111-4111-8111-111111111111';
const now = Date.parse('2026-12-14T07:00:00Z');
const period = {start: '2026-12-06T21:00:00.000Z', end: '2026-12-13T21:00:00.000Z', timezone: 'Africa/Nairobi'};
const active = {id: '22222222-2222-4222-8222-222222222222', version: 1, title: 'Reviewed evidence', content: 'Use current evidence within the standard profile.',
  profileIds: ['PERSONAL_CRYPTO', 'SIGNAL_CRYPTO'], periodStart: period.start, periodEnd: period.end, sourceFilename: 'review.md', sha256: 'a'.repeat(64), createdAt: '2026-12-14T07:00:00.000Z'};

test('backend week and bounded explicit periods use Nairobi end-exclusive time', () => {
  assert.deepEqual(previousOwnerReviewWeek(now), period);
  assert.deepEqual(previousOwnerReviewWeek(Date.parse('2026-12-13T20:59:59Z')), {start: '2026-11-29T21:00:00.000Z', end: period.start, timezone: period.timezone});
  assert.deepEqual(ownerReviewPeriod({}, now), period);
  assert.deepEqual(ownerReviewPeriod(period, now), period);
  for (const body of [{start: period.start}, {start: period.end, end: period.start}, {start: '2025-01-01T00:00:00Z', end: period.end}, {start: period.start, end: '2030-01-01T00:00:00Z'}]) assert.throws(() => ownerReviewPeriod(body, now));
});

test('guidance loader accepts only a bounded saved snapshot and never hides read errors', async () => {
  assert.deepEqual(parseOwnerGuidanceSnapshot({revision: 1, active: null}), {revision: 1, active: null});
  assert.deepEqual(parseOwnerGuidanceSnapshot({revision: 2, active}), {revision: 2, active});
  for (const broken of [{revision: 0, active: null}, {revision: 2, active: {...active, content: 'x'.repeat(8001)}},
    {revision: 2, active: {...active, profileIds: ['UNKNOWN']}}, {revision: 2, active: {...active, profileIds: ['SIGNAL_CRYPTO', 'PERSONAL_CRYPTO']}},
    {revision: 2, active: {...active, status: 'ACTIVE'}}, {revision: 2, active: {...active, sourceFilename: '../private.key'}}]) assert.throws(() => parseOwnerGuidanceSnapshot(broken));
  await assert.rejects(loadActiveOwnerGuidance({rpc: async () => ({data: null, error: {message: 'database unavailable'}})}), /database unavailable/);
  await assert.rejects(loadActiveOwnerGuidance({rpc: async () => ({data: null})}), /RESPONSE_INVALID/);
  assert.deepEqual(await loadActiveOwnerGuidance({rpc: async name => {assert.equal(name, 'load_ai_owner_guidance'); return {data: {revision: 2, active}};}}), {revision: 2, active});
});

test('admin handler routes all actions with the verified actor, strict page bounds and explicit draft/activation', async () => {
  const calls: {name: string; args?: Record<string, unknown>}[] = [];
  const db: OwnerReviewDatabase = {rpc: async (name, args) => {calls.push({name, args}); return {data: {state: 'OK'}};}};
  await handleOwnerWeeklyReviewAction(db, actor, {action: 'OWNER_REVIEW_OVERVIEW', actor: 'attacker'});
  await handleOwnerWeeklyReviewAction(db, actor, {action: 'OWNER_REVIEW_EXPORT_START', ...period});
  await handleOwnerWeeklyReviewAction(db, actor, {action: 'OWNER_REVIEW_EXPORT_PAGE', export_id: active.id, section: 'accounts', after: 1000, limit: 500});
  await handleOwnerWeeklyReviewAction(db, actor, {action: 'OWNER_GUIDANCE_OVERVIEW'});
  await handleOwnerWeeklyReviewAction(db, actor, {action: 'SAVE_OWNER_GUIDANCE', expected_revision: 1, title: active.title, content: active.content,
    profile_ids: [...active.profileIds].reverse(), period_start: active.periodStart, period_end: active.periodEnd, source_filename: active.sourceFilename});
  await handleOwnerWeeklyReviewAction(db, actor, {action: 'ACTIVATE_OWNER_GUIDANCE', expected_revision: 2, version_id: active.id});
  await handleOwnerWeeklyReviewAction(db, actor, {action: 'ACTIVATE_OWNER_GUIDANCE', expected_revision: 3, version_id: null});
  assert.deepEqual(calls.map(c => c.name), ['owner_review_overview', 'start_owner_review_export', 'owner_review_export_page', 'owner_guidance_overview', 'save_owner_guidance', 'activate_owner_guidance', 'activate_owner_guidance']);
  assert.ok(calls.every(c => c.args?.p_actor === actor)); assert.equal(calls[2].args?.p_after, 1000);
  assert.deepEqual(calls[4].args?.p_profile_ids, active.profileIds); assert.equal(calls[6].args?.p_version_id, null);
  const count = calls.length;
  for (const body of [{action: 'OWNER_REVIEW_EXPORT_PAGE', export_id: active.id, section: 'accounts', limit: 501},
    {action: 'OWNER_REVIEW_EXPORT_PAGE', export_id: active.id, section: 'accounts', after: -1},
    {action: 'ACTIVATE_OWNER_GUIDANCE', expected_revision: 2}, {action: 'ACTIVATE_OWNER_GUIDANCE', expected_revision: 0, version_id: null}]) {
    await assert.rejects(handleOwnerWeeklyReviewAction(db, actor, body));
  }
  assert.equal(calls.length, count);
});
