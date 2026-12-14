import assert from 'node:assert/strict';
import test from 'node:test';
import JSZip from 'jszip';
import {
  collectOwnerReview, importGuidanceFile, ownerGuidanceTemplate, ownerReviewHtml, ownerReviewZip, OWNER_REVIEW_SECTION_KEYS,
  parseGuidanceOverview, parseReviewSnapshot, previousNairobiWeek, reviewCsv, reviewDateInputs,
  reviewPeriodFromDates, validateGuidanceDraft, type GuidanceDraft, type ReviewBundle, type ReviewRequest,
} from '../../src/lib/ownerWeeklyReview.ts';

const period = {start: '2026-12-06T21:00:00.000Z', end: '2026-12-13T21:00:00.000Z'};
const now = Date.parse('2026-12-14T10:00:00Z');
const snapshot = (count = 2001) => ({id: 'review-1', asOf: '2026-12-14T10:00:00Z', periodStart: period.start, periodEnd: period.end,
  expiresAt: '2026-12-15T10:00:00Z', schema: 'hashibot-owner-review/v1' as const, timezone: 'Africa/Nairobi' as const,
  expectedTotalRows: count + 3, storedTotalRows: count + 3,
  sections: OWNER_REVIEW_SECTION_KEYS.map(key => {const rows = key === 'executions' ? count : key === 'accounts' ? 3 : 0; return {key, label: key === 'executions' ? 'Account executions' : key, count: rows, expectedCount: rows, storedCount: rows, coverage: 'SNAPSHOT_COMPLETE' as const};}),
  coverage: {registeredAccounts: 3, notes: ['Open and unknown outcomes remain unresolved.']}});
const records = Array.from({length: 2001}, (_, i) => ({record_id: `execution-${i}`, account_id: `account-${i % 3}`, environment: i % 2 ? 'live' : 'demo', net_result: i % 4 ? null : -2.5}));
const accounts = Array.from({length: 3}, (_, i) => ({record_id: `account-${i}`}));
const data = Object.fromEntries(OWNER_REVIEW_SECTION_KEYS.map(key => [key, key === 'executions' ? records : key === 'accounts' ? accounts : []]));

test('Nairobi week is Monday–Sunday and date controls preserve exclusive UTC boundaries', () => {
  assert.deepEqual(previousNairobiWeek(Date.parse('2026-12-13T21:00:00Z')), period);
  assert.deepEqual(reviewDateInputs(period.start, period.end), {start: '2026-12-07', end: '2026-12-13'});
  assert.deepEqual(reviewPeriodFromDates('2026-12-07', '2026-12-13', now), period);
  assert.deepEqual(previousNairobiWeek(Date.parse('2026-12-13T20:59:59Z')), {start: '2026-11-29T21:00:00.000Z', end: '2026-12-06T21:00:00.000Z'});
  for (const [start, end] of [['2026-02-30', '2026-03-02'], ['2026-12-14', '2026-12-13'], ['2026-01-01', '2026-12-31']]) assert.throws(() => reviewPeriodFromDates(start, end));
  assert.throws(() => reviewPeriodFromDates('2026-12-14', '2026-12-14', now), /completed Nairobi days/);
});

test('complete export fetches all 2001 rows beyond REST defaults and verifies empty sections', async () => {
  const pages: {section: string; after: number}[] = [], progress: number[] = [];
  const request: ReviewRequest = async (action, body) => {
    if (action === 'OWNER_REVIEW_EXPORT_START') return {state: 'READY', export: snapshot()};
    const source = data[String(body!.section)], after = Number(body!.after); pages.push({section: String(body!.section), after});
    const rows = source.slice(after, after + Number(body!.limit));
    return {state: 'OK', exportId: 'review-1', section: body!.section, rows, nextCursor: after + rows.length < source.length ? after + rows.length : null, total: source.length};
  };
  const bundle = await collectOwnerReview(request, period, {progress: count => progress.push(count)});
  assert.equal(bundle.data.executions.length, 2001); assert.equal(bundle.data.executions.at(-1)?.record_id, 'execution-2000');
  assert.deepEqual(bundle.data.signals, []); assert.deepEqual(pages.filter(page => page.section === 'executions').map(page => page.after), [0, 500, 1000, 1500, 2000]);
  assert.equal(pages.length, 14); assert.equal(progress.at(-1), 2004);
  assert.equal(bundle.snapshot.sections.find(section => section.key === 'executions')!.storedCount, 2001);
});

test('partial pages, repeated identities, changing manifests and nonadvancing cursors never yield a complete export', async () => {
  const cases = [
    {rows: records.slice(0, 1), nextCursor: null, total: 2},
    {rows: [records[0], records[0]], nextCursor: null, total: 2},
    {rows: records.slice(0, 2), nextCursor: 0, total: 2},
    {rows: records.slice(0, 2), nextCursor: null, total: 3},
    {rows: records.slice(0, 1), nextCursor: 500, total: 2},
  ];
  for (const result of cases) await assert.rejects(collectOwnerReview(async (action, body) => action === 'OWNER_REVIEW_EXPORT_START'
    ? {state: 'READY', export: snapshot(2)} : {state: 'OK', exportId: 'review-1', section: body!.section,
      ...(body!.section === 'executions' ? result : {rows: data[String(body!.section)], nextCursor: null, total: data[String(body!.section)].length})}, period));
  await assert.rejects(collectOwnerReview(async () => ({state: 'READY', export: {...snapshot(), periodStart: '2026-12-01T00:00:00Z'}}), period), /period/);
  assert.throws(() => parseReviewSnapshot({state: 'READY', export: {...snapshot(), sections: [{key: '../private', label: 'Bad', count: 0}]}}));
  assert.throws(() => parseReviewSnapshot({state: 'READY', export: {...snapshot(), expectedTotalRows: 2003}}), /every dataset/);
  assert.throws(() => parseReviewSnapshot({state: 'READY', export: {...snapshot(), sections: snapshot().sections.slice(0, 9)}}), /every dataset/);
  assert.throws(() => parseReviewSnapshot({state: 'READY', export: {...snapshot(), sections: snapshot().sections.map(section => ({...section, expectedCount: section.count + 1}))}}), /section manifest/);
});

test('a cancelled or failed download cannot return a partial bundle', async () => {
  let cancelled = false;
  await assert.rejects(collectOwnerReview(async action => {
    if (action === 'OWNER_REVIEW_EXPORT_START') return {state: 'READY', export: snapshot()};
    cancelled = true; return {state: 'OK', exportId: 'review-1', section: 'executions', rows: records.slice(0, 500), total: 2001, nextCursor: 500};
  }, period, {cancelled: () => cancelled}), /cancelled/);
  await assert.rejects(collectOwnerReview(async action => {if (action === 'OWNER_REVIEW_EXPORT_START') return {state: 'READY', export: snapshot()}; throw Error('provider unavailable');}, period), /provider unavailable/);
});

test('an already pending page cannot restore a review cancelled by a new range or unmount', async () => {
  let cancelled = false, pageStarted!: () => void, releasePage!: (value: unknown) => void;
  const started = new Promise<void>(resolve => {pageStarted = resolve;});
  const result = collectOwnerReview(async action => {
    if (action === 'OWNER_REVIEW_EXPORT_START') return {state: 'READY', export: snapshot(1)};
    pageStarted(); return new Promise(resolve => {releasePage = resolve;});
  }, period, {cancelled: () => cancelled});
  await started; cancelled = true;
  releasePage({state: 'OK', exportId: 'review-1', section: 'executions', rows: records.slice(0, 1), total: 1, nextCursor: null});
  await assert.rejects(result, /cancelled/);
});

test('CSV protects spreadsheet formulas while preserving negative numeric outcomes and nested evidence', () => {
  const csv = reviewCsv([{symbol: '=HYPERLINK("https://example.test")', label: '\tformula', loss: -2.5, unknown: null, detail: {kind: 'stop', quote: '"'}, multiline: 'a\nb'}]);
  assert.ok(csv.startsWith('\uFEFF')); assert.match(csv, /"'=HYPERLINK/); assert.match(csv, /"'\tformula"/); assert.match(csv, /"-2.5"/);
  assert.doesNotMatch(csv, /"'-2.5"/); assert.match(csv, /"a\nb"/); assert.match(csv, /""kind""/);
  assert.match(reviewCsv([{'=bad_header': '+command'}]), /"'=bad_header"/);
});

test('ZIP retains all original records, complete CSVs, coverage and safe printable summary', async () => {
  const bundle: ReviewBundle = {snapshot: {...snapshot(), coverage: {registeredAccounts: 3, notes: ['<script>alert(1)</script>']}}, data};
  const blob = await ownerReviewZip(bundle), zip = await JSZip.loadAsync(await blob.arrayBuffer());
  const all = JSON.parse(await zip.file('all-records.json')!.async('string'));
  assert.equal(all.data.executions.length, 2001); assert.equal(all.data.executions[0].net_result, -2.5);
  const manifest = JSON.parse(await zip.file('manifest.json')!.async('string')); assert.equal(manifest.downloadComplete, true); assert.equal(manifest.coverage.registeredAccounts, 3);
  assert.equal(manifest.expectedTotalRows, 2004); assert.equal(manifest.sections.find((section: {key: string}) => section.key === 'executions').storedCount, 2001);
  assert.equal((await zip.file('csv/executions.csv')!.async('string')).trim().split('\r\n').length, 2002);
  assert.ok(zip.file('review-template.json')); assert.ok(zip.file('review-template.md'));
  const printed = ownerReviewHtml(bundle); assert.ok(printed.includes('&lt;script&gt;')); assert.ok(!printed.includes('<script>')); assert.ok(printed.includes('not a substitute for the full ledgers'));
});

const draft: GuidanceDraft = {title: 'December review', content: 'Use the reviewed evidence and keep the existing risk limits.', profileIds: ['SIGNAL_CRYPTO'], periodStart: period.start, periodEnd: period.end, sourceFilename: null};
test('guidance file import is explicit, scoped and bounded, and the exported template is reusable', () => {
  const template = ownerGuidanceTemplate(period, draft.profileIds), imported = importGuidanceFile('review.json', JSON.stringify(template), draft);
  assert.equal(imported.sourceFilename, 'review.json'); assert.deepEqual(imported.profileIds, ['SIGNAL_CRYPTO']);
  assert.doesNotThrow(() => validateGuidanceDraft(imported, ['SIGNAL_CRYPTO'], now));
  const text = importGuidanceFile('review.md', '# Accepted guidance\nObserve current trends.', draft);
  assert.equal(text.title, draft.title); assert.equal(text.sourceFilename, 'review.md'); assert.equal(text.periodStart, period.start);
  assert.throws(() => importGuidanceFile('review.pdf', 'binary', draft), /\.md/);
  assert.throws(() => importGuidanceFile('review.json', '{"content":"bad"}', draft), /template/);
  assert.throws(() => importGuidanceFile('review.txt', 'x'.repeat(65_537), draft), /64 KB/);
  assert.throws(() => validateGuidanceDraft({...draft, profileIds: ['UNKNOWN']}, ['SIGNAL_CRYPTO']), /supported profile/);
  assert.throws(() => validateGuidanceDraft({...draft, content: 'x'.repeat(8001)}, ['SIGNAL_CRYPTO']), /8,000/);
  assert.throws(() => validateGuidanceDraft({...draft, periodEnd: '2026-12-15T00:00:00Z'}, ['SIGNAL_CRYPTO'], now), /completed evidence period/);
  assert.throws(() => validateGuidanceDraft({...draft, periodStart: '2025-01-01T00:00:00Z'}, ['SIGNAL_CRYPTO'], now), /366 days/);
});

test('guidance readback validates actual revision, active state and paused blockers, normalizing SQL timestamps', () => {
  const row = {id: 'guidance-1', version: 1, ...draft, periodStart: period.start.replace('.000Z', '+00:00'), periodEnd: period.end.replace('.000Z', '+00:00'), sha256: 'a'.repeat(64), createdAt: '2026-12-14T10:00:00Z', status: 'DRAFT'};
  const view = {state: 'OK', revision: 1, active: null, history: [row], historyTotal: 1, historyTruncated: false, edit: {editable: false, blockers: [{code: 'AI_PROFILE_ACTIVE_EXECUTION_ACCOUNTS', count: 2}]}, profiles: [{id: 'SIGNAL_CRYPTO', label: 'Crypto signals'}]};
  assert.equal(parseGuidanceOverview(view).history[0].periodStart, draft.periodStart);
  assert.throws(() => parseGuidanceOverview({...view, active: row}), /inconsistent/);
  assert.throws(() => parseGuidanceOverview({...view, edit: {editable: true, blockers: view.edit.blockers}}), /inconsistent/);
  assert.throws(() => parseGuidanceOverview({...view, history: [row, row]}), /inconsistent/);
  assert.throws(() => parseGuidanceOverview({...view, historyTotal: 51, historyTruncated: false}), /inconsistent/);
  const truncated = {...view, active: {...row, id: 'older-active', status: 'ACTIVE'}, history: Array.from({length: 50}, (_, i) => ({...row, id: `guidance-${i}`})), historyTotal: 51, historyTruncated: true};
  assert.equal(parseGuidanceOverview(truncated).active?.id, 'older-active');
});
