import {test, expect, type Page} from '@playwright/test';
import {readFile} from 'node:fs/promises';
import JSZip from 'jszip';
import {EXPECTED_SUPABASE_PROJECT_REF} from '../../src/lib/supabaseEnv';
import {AI_DEFAULT_CONSUMER_CATALOG} from '../../supabase/functions/_shared/ai-consumer-profiles';
import {assessSignalModeReadiness} from '../../supabase/functions/_shared/signal-mode-readiness';
import {OWNER_REVIEW_SECTION_KEYS} from '../../src/lib/ownerWeeklyReview';

const start = '2026-12-06T21:00:00.000Z', end = '2026-12-13T21:00:00.000Z';
async function fixture(page: Page, options: {partial?: boolean; blocked?: boolean; unavailable?: boolean; failedReadback?: boolean} = {}) {
  await page.clock.setFixedTime(new Date('2026-12-14T12:00:00Z'));
  const actions: Record<string, unknown>[] = [];
  const user = {id: '11111111-1111-4111-8111-111111111111', aud: 'authenticated', role: 'authenticated', email: 'owner@example.test', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z'};
  await page.addInitScript(({ref, user}) => {const expires_at = Math.floor(Date.now() / 1000) + 3600; localStorage.setItem(`sb-${ref}-auth-token`, JSON.stringify({access_token: `e30.${btoa(JSON.stringify({sub: user.id, role: 'authenticated', exp: expires_at}))}.fixture`, refresh_token: 'fixture', token_type: 'bearer', expires_in: 3600, expires_at, user}));}, {ref: EXPECTED_SUPABASE_PROJECT_REF, user});
  let revision = 1, active: Record<string, unknown> | null = null; const history: Record<string, unknown>[] = [];
  const profiles = AI_DEFAULT_CONSUMER_CATALOG.profiles.map(({id, label}) => ({id, label}));
  const overview = (state = 'OK') => ({state, revision, active, history, historyTotal: history.length, historyTruncated: false, profiles, edit: {editable: !options.blocked, blockers: options.blocked ? [{code: 'AI_PROFILE_ACTIVE_EXECUTION_ACCOUNTS', count: 2}] : []}});
  const executions = Array.from({length: 2001}, (_, index) => ({record_id: `execution-${index}`, account_id: index % 2 ? 'account-live' : 'account-demo', environment: index % 2 ? 'live' : 'demo', symbol: 'BTCUSDT', net_result: index % 3 ? null : -2.5}));
  const data: Record<string, Record<string, unknown>[]> = Object.fromEntries(OWNER_REVIEW_SECTION_KEYS.map(key => [key, key === 'executions' ? executions : key === 'accounts' ? [{record_id: 'account-live', environment: 'live'}, {record_id: 'account-demo', environment: 'demo'}] : []]));
  const sections = OWNER_REVIEW_SECTION_KEYS.map(key => ({key, label: key === 'executions' ? 'Account executions' : key, count: data[key].length, expectedCount: data[key].length, storedCount: data[key].length, coverage: 'SNAPSHOT_COMPLETE'}));
  await page.route('**/*.supabase.co/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/auth/v1/user')) return route.fulfill({json: user});
    if (path.endsWith('/hashibot_profiles')) return route.fulfill({json: {...user, full_name: 'Owner test', role: 'admin'}});
    if (path.endsWith('/market-scanner')) return route.fulfill({json: {telegram_enabled: false}});
    if (path.endsWith('/phase-o-agents')) {
      const body = route.request().postDataJSON();
      if (body.action === 'SIGNAL_MODE_READINESS') return route.fulfill({json: {state: 'OK', data: assessSignalModeReadiness({scanner: null, controls: null, channels: null, schedules: null, roles: null, destinations: null, guides: null, campaigns: null, feeds: null}, () => undefined)}});
      if (options.unavailable && /OWNER_/.test(body.action)) return route.fulfill({status: 503, json: {error: 'OWNER_REVIEW_UNAVAILABLE'}});
      if (body.action === 'OWNER_REVIEW_OVERVIEW') return route.fulfill({json: {state: 'OK', period: {start, end, timezone: 'Africa/Nairobi'}, sections, notes: ['Includes all registered execution accounts.']}});
      if (body.action === 'OWNER_REVIEW_EXPORT_START') {actions.push(body); return route.fulfill({json: {state: 'READY', export: {id: 'export-1', asOf: '2026-12-14T10:00:00Z', periodStart: body.start, periodEnd: body.end, expiresAt: '2026-12-15T10:00:00Z', schema: 'hashibot-owner-review/v1', timezone: 'Africa/Nairobi', expectedTotalRows: 2003, storedTotalRows: 2003, sections, coverage: {registeredAccounts: 2, notes: ['Keep demo and live results separate.', 'Signal references are separate from provider fills.']}}}});}
      if (body.action === 'OWNER_REVIEW_EXPORT_PAGE') {
        actions.push(body); const source = data[body.section], offset = Number(body.after), rows = options.partial && body.section === 'executions' && offset >= 1500 ? [] : source.slice(offset, offset + body.limit);
        return route.fulfill({json: {state: 'OK', exportId: body.export_id, section: body.section, rows, nextCursor: rows.length && offset + rows.length < source.length ? offset + rows.length : null, total: source.length}});
      }
      if (body.action === 'OWNER_GUIDANCE_OVERVIEW') {
        if (options.failedReadback && history.length) return route.fulfill({status: 503, json: {error: 'GUIDANCE_READBACK_UNAVAILABLE'}});
        return route.fulfill({json: overview()});
      }
      if (body.action === 'SAVE_OWNER_GUIDANCE') {
        actions.push(body); if (body.expected_revision !== revision) return route.fulfill({status: 409, json: {error: 'GUIDANCE_CHANGED'}});
        const version = revision; revision++; history.unshift({id: `guidance-${version}`, version, title: body.title, content: body.content, profileIds: body.profile_ids, periodStart: body.period_start, periodEnd: body.period_end, sourceFilename: body.source_filename, sha256: 'a'.repeat(64), createdAt: '2026-12-14T10:00:00Z', status: 'DRAFT'});
        return route.fulfill({json: overview('SAVED')});
      }
      if (body.action === 'ACTIVATE_OWNER_GUIDANCE') {
        actions.push(body); if (options.blocked) return route.fulfill({status: 409, json: {error: 'GUIDANCE_ENTRY_BRAINS_MUST_BE_OFF'}});
        if (body.expected_revision !== revision) return route.fulfill({status: 409, json: {error: 'GUIDANCE_CHANGED'}});
        revision++; for (const row of history) if (row.status === 'ACTIVE') row.status = 'ARCHIVED';
        active = history.find(row => row.id === body.version_id) ?? null; if (active) active.status = 'ACTIVE';
        return route.fulfill({json: overview('SAVED')});
      }
      return route.fulfill({json: {state: 'OK', data: {}, unavailable: []}});
    }
    return route.fulfill({json: []});
  });
  return actions;
}

test('weekly review exports every page beyond 2000 records and a complete downloadable ZIP', async ({page}) => {
  const actions = await fixture(page); await page.goto('/admin/operator/signals?tab=review');
  const region = page.getByRole('region', {name: 'Owner weekly evidence and guidance'});
  await expect(region.getByRole('heading', {name: 'Weekly evidence & reviewed guidance'})).toBeVisible();
  await region.getByLabel('Review start Nairobi date').fill('2026-12-07'); await region.getByLabel('Review end Nairobi date').fill('2026-12-13');
  await region.getByRole('button', {name: 'Prepare complete review'}).click();
  await expect(region.getByRole('status').filter({hasText: 'All snapshot rows received'})).toBeVisible();
  await expect(region.getByRole('table', {name: 'Review dataset completeness'})).toContainText('2,001 / 2,001');
  expect(actions.filter(action => action.action === 'OWNER_REVIEW_EXPORT_PAGE' && action.section === 'executions').map(action => action.after)).toEqual([0, 500, 1000, 1500, 2000]);
  const pending = page.waitForEvent('download'); await region.getByRole('button', {name: 'Download all records · ZIP'}).click(); const download = await pending;
  expect(download.suggestedFilename()).toBe('HashiBot_Review_2026-12-07_2026-12-13.zip');
  const file = await download.path(); expect(file).toBeTruthy(); const zip = await JSZip.loadAsync(await readFile(file!));
  const bundle = JSON.parse(await zip.file('all-records.json')!.async('string')); expect(bundle.data.executions).toHaveLength(2001); expect(bundle.snapshot.coverage.registeredAccounts).toBe(2);
  expect(zip.file('review-template.md')).toBeTruthy(); expect(zip.file('summary.html')).toBeTruthy();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
});

test('an incomplete page never becomes a downloadable complete review', async ({page}) => {
  await fixture(page, {partial: true}); await page.goto('/admin/operator/signals?tab=review'); const region = page.getByRole('region', {name: 'Owner weekly evidence and guidance'});
  await region.getByRole('button', {name: 'Prepare complete review'}).click();
  await expect(region.getByRole('alert')).toContainText('stopped before all rows arrived');
  await expect(region.getByRole('button', {name: 'Download all records · ZIP'})).toHaveCount(0);
});

test('imported guidance stays local until saved and requires a separate verified activation', async ({page}) => {
  const actions = await fixture(page); await page.goto('/admin/operator/signals?tab=review'); const region = page.getByRole('region', {name: 'Reviewed owner guidance'});
  await expect(region.getByText('No active owner guidance', {exact: false})).toBeVisible();
  await region.getByLabel('Guidance title').fill('Reviewed December lessons');
  await region.getByLabel('Prepared guidance file').setInputFiles({name: 'review.md', mimeType: 'text/markdown', buffer: Buffer.from('Use the reviewed trend evidence. Preserve every account risk limit. Do not force a signal.')});
  await expect(region.getByLabel('Reviewed guidance content')).toHaveValue(/Preserve every account risk limit/);
  expect(actions.filter(action => /GUIDANCE/.test(String(action.action)))).toHaveLength(0);
  await region.getByRole('button', {name: 'Save guidance draft'}).click();
  await expect(region.getByRole('status')).toContainText('draft 1 saved and verified');
  expect(actions.some(action => action.action === 'ACTIVATE_OWNER_GUIDANCE')).toBe(false);
  await region.getByRole('button', {name: 'Activate selected guidance'}).click();
  await expect(region.getByRole('status')).toContainText('Guidance version 1 is active');
  expect(actions.find(action => action.action === 'ACTIVATE_OWNER_GUIDANCE')).toMatchObject({expected_revision: 2, version_id: 'guidance-1'});
  await region.getByRole('button', {name: 'Pause active guidance'}).click();
  await expect(region.getByRole('status')).toContainText('Owner guidance is paused');
  expect(actions.every(action => !['SAVE_AI_OPPORTUNITY_PROGRAM', 'SAVE_AI_EXECUTION_POLICY'].includes(String(action.action)))).toBe(true);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
});

test('running brains block guidance activation while a reviewed draft can still be prepared', async ({page}) => {
  const actions = await fixture(page, {blocked: true}); await page.goto('/admin/operator/signals?tab=review'); const region = page.getByRole('region', {name: 'Reviewed owner guidance'});
  await expect(region.getByLabel('Guidance activation blockers')).toContainText('Pause AI account entry brains (2)');
  await region.getByLabel('Guidance title').fill('Draft only'); await region.getByLabel('Reviewed guidance content').fill('A reviewed observation to evaluate when all relevant entry controls are paused.');
  await region.getByRole('button', {name: 'Save guidance draft'}).click(); await expect(region.getByRole('status')).toContainText('draft 1 saved and verified');
  await expect(region.getByRole('button', {name: 'Activate selected guidance'})).toBeDisabled();
  expect(actions.some(action => action.action === 'ACTIVATE_OWNER_GUIDANCE')).toBe(false);
});

test('failed guidance readback blocks further changes without reporting a successful save', async ({page}) => {
  await fixture(page, {failedReadback: true}); await page.goto('/admin/operator/signals?tab=review'); const region = page.getByRole('region', {name: 'Reviewed owner guidance'});
  await region.getByLabel('Guidance title').fill('Unverified save'); await region.getByLabel('Reviewed guidance content').fill('Keep evidence explicit and do not claim a confirmed state if its readback fails.');
  await region.getByRole('button', {name: 'Save guidance draft'}).click();
  await expect(region.getByRole('status')).toContainText('GUIDANCE_READBACK_UNAVAILABLE');
  await expect(region.getByText(/Saved state is unverified/)).toBeVisible();
  await expect(region.getByRole('button', {name: 'Save guidance draft'})).toBeDisabled();
  await expect(region.getByRole('button', {name: 'Activate selected guidance'})).toBeDisabled();
  await expect(region.getByText(/saved and verified/)).toHaveCount(0);
});

test('unavailable reporting cannot offer an empty export or default active guidance', async ({page}) => {
  await fixture(page, {unavailable: true}); await page.goto('/admin/operator/signals?tab=review'); const region = page.getByRole('region', {name: 'Owner weekly evidence and guidance'});
  await expect(region.getByRole('button', {name: 'Prepare complete review'})).toBeDisabled();
  await expect(region.getByRole('button', {name: 'Download all records · ZIP'})).toHaveCount(0);
  await expect(region.getByRole('button', {name: 'Activate selected guidance'})).toHaveCount(0);
  await expect(region.getByRole('region', {name: 'Complete weekly review export'}).getByRole('alert')).toContainText('OWNER_REVIEW_UNAVAILABLE');
});
