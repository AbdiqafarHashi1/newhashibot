import JSZip from 'jszip';

export type ReviewRow = Record<string, unknown>;
export const OWNER_REVIEW_SECTION_KEYS = ['accounts', 'signals', 'deliveries', 'signal_events', 'executions', 'execution_orders', 'provider_outcomes', 'provider_events', 'account_coverage', 'legacy_records'] as const;
export type ReviewSection = {key: string; label: string; count: number; expectedCount: number; storedCount: number; coverage: 'SNAPSHOT_COMPLETE'};
export type ReviewSnapshot = {
  id: string; asOf: string; periodStart: string; periodEnd: string; expiresAt: string;
  schema: 'hashibot-owner-review/v1'; timezone: 'Africa/Nairobi'; expectedTotalRows: number; storedTotalRows: number;
  sections: ReviewSection[]; coverage: {registeredAccounts: number; notes: string[]; [key: string]: unknown};
};
export type ReviewBundle = {snapshot: ReviewSnapshot; data: Record<string, ReviewRow[]>};
export type ReviewRequest = (action: string, payload?: Record<string, unknown>) => Promise<unknown>;
export type OwnerGuidance = {
  id: string; version: number; title: string; content: string; profileIds: string[];
  periodStart: string; periodEnd: string; sourceFilename: string | null; sha256: string;
  createdAt: string; status: 'DRAFT' | 'ACTIVE' | 'ARCHIVED';
};
export type GuidanceOverview = {
  state: 'OK' | 'SAVED'; revision: number; active: OwnerGuidance | null; history: OwnerGuidance[];
  historyTotal: number; historyTruncated: boolean;
  edit: {editable: boolean; blockers: {code: string; count: number}[]}; profiles: {id: string; label: string}[];
};
export type GuidanceDraft = {title: string; content: string; profileIds: string[]; periodStart: string; periodEnd: string; sourceFilename: string | null};

const day = 86_400_000;
const eatOffset = 3 * 3_600_000;
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const timestamp = (value: unknown): value is string => typeof value === 'string' && /T.*(?:Z|[+-]\d\d:\d\d)$/.test(value) && Number.isFinite(Date.parse(value));
const integer = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;
const simpleFilename = (value: string) => value.length <= 160 && !/[\\/]/.test(value) && ![...value].some(char => char.charCodeAt(0) < 32);
const dateOnly = (time: number) => new Date(time + eatOffset).toISOString().slice(0, 10);

export function previousNairobiWeek(now = Date.now()) {
  const local = new Date(now + eatOffset);
  const midnight = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - eatOffset;
  const end = midnight - ((local.getUTCDay() + 6) % 7) * day;
  return {start: new Date(end - 7 * day).toISOString(), end: new Date(end).toISOString()};
}

export function reviewDateInputs(start: string, end: string) {
  if (!timestamp(start) || !timestamp(end) || Date.parse(end) <= Date.parse(start)) throw Error('Review dates are invalid.');
  return {start: dateOnly(Date.parse(start)), end: dateOnly(Date.parse(end) - 1)};
}

export function reviewPeriodFromDates(startDate: string, endDate: string, now = Date.now()) {
  if (![startDate, endDate].every(value => /^\d{4}-\d{2}-\d{2}$/.test(value))) throw Error('Choose both review dates.');
  const start = Date.parse(`${startDate}T00:00:00+03:00`), end = Date.parse(`${endDate}T00:00:00+03:00`) + day;
  if (!Number.isFinite(start) || !Number.isFinite(end) || dateOnly(start) !== startDate || dateOnly(end - 1) !== endDate || end <= start || end - start > 31 * day) {
    throw Error('Choose a review period of 1–31 Nairobi days.');
  }
  if (end > now) throw Error('Choose completed Nairobi days; the current day is still in progress.');
  return {start: new Date(start).toISOString(), end: new Date(end).toISOString()};
}

export function parseReviewSnapshot(value: unknown): ReviewSnapshot {
  if (!object(value) || value.state !== 'READY' || !object(value.export)) throw Error('The review snapshot was not confirmed.');
  const v = value.export;
  if (typeof v.id !== 'string' || !v.id || !timestamp(v.asOf) || !timestamp(v.periodStart) || !timestamp(v.periodEnd) || !timestamp(v.expiresAt)
    || Date.parse(v.periodEnd) <= Date.parse(v.periodStart) || Date.parse(v.periodEnd) > Date.parse(v.asOf) || Date.parse(v.expiresAt) <= Date.parse(v.asOf)
    || v.schema !== 'hashibot-owner-review/v1' || v.timezone !== 'Africa/Nairobi'
    || !integer(v.expectedTotalRows) || !integer(v.storedTotalRows)
    || !Array.isArray(v.sections) || !v.sections.length || !object(v.coverage) || !integer(v.coverage.registeredAccounts)
    || !Array.isArray(v.coverage.notes) || v.coverage.notes.some(note => typeof note !== 'string')) throw Error('The review manifest is incomplete.');
  const keys = new Set<string>();
  const sections = v.sections.map(section => {
    if (!object(section) || typeof section.key !== 'string' || !/^[a-z][a-z0-9_]{0,63}$/.test(section.key) || keys.has(section.key)
      || typeof section.label !== 'string' || !section.label || !integer(section.count)
      || section.expectedCount !== section.count || section.storedCount !== section.count || section.coverage !== 'SNAPSHOT_COMPLETE') throw Error('The review section manifest is invalid.');
    keys.add(section.key); return {...section} as ReviewSection;
  });
  const total = sections.reduce((sum, section) => sum + section.count, 0);
  if (keys.size !== OWNER_REVIEW_SECTION_KEYS.length || OWNER_REVIEW_SECTION_KEYS.some(key => !keys.has(key))
    || !Number.isSafeInteger(total) || total !== v.expectedTotalRows || total !== v.storedTotalRows
    || sections.find(section => section.key === 'accounts')?.count !== v.coverage.registeredAccounts) throw Error('The review manifest does not confirm every dataset and row count.');
  return {...v, sections} as ReviewSnapshot;
}

/** A download is available only after every snapshot page matches the server's
 * immutable manifest. A cap or transport failure cannot become a complete file. */
export async function collectOwnerReview(request: ReviewRequest, period: {start: string; end: string}, options: {
  progress?: (received: number, total: number, label: string) => void; cancelled?: () => boolean;
} = {}): Promise<ReviewBundle> {
  const check = () => { if (options.cancelled?.()) throw Error('Review download cancelled.'); };
  check();
  const snapshot = parseReviewSnapshot(await request('OWNER_REVIEW_EXPORT_START', period));
  if (Date.parse(snapshot.periodStart) !== Date.parse(period.start) || Date.parse(snapshot.periodEnd) !== Date.parse(period.end)) throw Error('The exported period does not match your requested dates.');
  const total = snapshot.sections.reduce((sum, section) => sum + section.count, 0), data: Record<string, ReviewRow[]> = {};
  if (!Number.isSafeInteger(total)) throw Error('The review row count is invalid.');
  let received = 0;
  for (const section of snapshot.sections) {
    const rows: ReviewRow[] = [], identities = new Set<string>(); let cursor = 0;
    do {
      check();
      const value = await request('OWNER_REVIEW_EXPORT_PAGE', {export_id: snapshot.id, section: section.key, after: cursor, limit: 500});
      check();
      if (!object(value) || value.state !== 'OK' || value.exportId !== snapshot.id || value.section !== section.key
        || value.total !== section.count || !Array.isArray(value.rows) || value.rows.some(row => !object(row))
        || value.rows.length > 500 || value.nextCursor !== null && (!integer(value.nextCursor) || value.nextCursor <= cursor)) throw Error(`Incomplete export page: ${section.label}.`);
      for (const row of value.rows as ReviewRow[]) {
        if (typeof row.record_id === 'string') {
          if (identities.has(row.record_id)) throw Error(`Repeated export record: ${section.label}.`);
          identities.add(row.record_id);
        }
        rows.push(row);
      }
      if (rows.length > section.count || value.nextCursor !== null && (!value.rows.length || rows.length >= section.count || value.nextCursor !== rows.length)) throw Error(`Inconsistent export cursor: ${section.label}.`);
      received += value.rows.length; options.progress?.(received, total, section.label);
      if (value.nextCursor === null) break;
      cursor = value.nextCursor as number;
    } while (cursor < section.count);
    if (rows.length !== section.count) throw Error(`The ${section.label} export stopped before all rows arrived.`);
    data[section.key] = rows;
  }
  check();
  return {snapshot, data};
}

function csvCell(value: unknown) {
  let text = value == null ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
  if (typeof value === 'string' && (/^\s*[=+\-@]/u.test(text) || /^[\t\r\n]/.test(text))) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

export function reviewCsv(rows: readonly ReviewRow[]) {
  const fields = [...new Set(rows.flatMap(row => Object.keys(row)))].sort();
  return '\uFEFF' + (fields.length ? [fields.map(csvCell).join(','), ...rows.map(row => fields.map(field => csvCell(row[field])).join(','))].join('\r\n') + '\r\n' : '');
}

const html = (value: unknown) => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
const eat = (value: string) => new Date(value).toLocaleString('en-KE', {timeZone: 'Africa/Nairobi'});
export function ownerReviewHtml(bundle: ReviewBundle) {
  const {snapshot} = bundle;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>HashiBot weekly review</title><style>body{font:15px/1.6 system-ui,sans-serif;color:#18202b;max-width:960px;margin:36px auto;padding:0 22px}h1{font-size:30px;margin-bottom:5px}h2{font-size:20px;margin-top:30px}small,p{color:#475569}table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:10px;border-bottom:1px solid #cbd5e1;vertical-align:top}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#f1f5f9;padding:14px}li{margin-bottom:6px}@media print{body{margin:0;max-width:none}h2{break-after:avoid}tr{break-inside:avoid}}</style></head><body><h1>HashiBot weekly review</h1><p>${html(eat(snapshot.periodStart))} — ${html(eat(snapshot.periodEnd))} EAT (end exclusive)</p><p>Snapshot: ${html(snapshot.id)}<br>Observed: ${html(eat(snapshot.asOf))} EAT<br>Registered execution accounts covered: <strong>${snapshot.coverage.registeredAccounts}</strong></p><h2>Complete exported datasets</h2><table><thead><tr><th>Dataset</th><th>Rows</th></tr></thead><tbody>${snapshot.sections.map(section => `<tr><td>${html(section.label)}</td><td>${section.count.toLocaleString('en-KE')}</td></tr>`).join('')}</tbody></table><h2>Coverage and interpretation</h2><ul>${snapshot.coverage.notes.map(note => `<li>${html(note)}</li>`).join('')}</ul><p>The ZIP contains every exported row in CSV and JSON. This printable document is a manifest and coverage summary, not a substitute for the full ledgers. Signal reference outcomes and provider execution outcomes must be analysed separately. Open, unresolved and missing outcomes remain explicit. Demo and live records must not be combined into a live-performance claim.</p><h2>Review questions</h2><ul><li>Which modes, symbols and setup families have enough observations to draw a conclusion?</li><li>What were net outcomes after recorded fees, holding times and available favourable/adverse excursions?</li><li>Which signals expired, failed to trigger, or were not executed? Which provider records remain unresolved?</li><li>Which changes should be tested before any new guidance or profile settings are activated?</li></ul><p>Use the included review template to prepare guidance with the owner. Publishing a reviewed guidance version requires entry controls to be paused. Existing positions retain their original management.</p></body></html>`;
}

export function ownerGuidanceTemplate(period: {start: string; end: string}, profileIds: string[] = []) {
  return {
    schema: 'hashibot-owner-guidance/v1', title: 'Reviewed weekly guidance',
    periodStart: period.start, periodEnd: period.end, profileIds,
    content: 'Evidence reviewed:\n- State the sample period, modes, symbols and sample counts.\n\nSupported observations:\n- Separate signal reference outcomes from actual account results.\n- Keep losses, open trades and missing outcomes visible.\n\nGuidance for future analysis:\n- Include only the conclusions we reviewed and accepted.\n- These suggestions do not override profile limits, confirmation, risk or provider rules.\n\nChanges to test separately:\n- List hypotheses and the evidence needed before adoption.',
  };
}

export function ownerGuidanceMarkdown(period: {start: string; end: string}) {
  const template = ownerGuidanceTemplate(period);
  return `# ${template.title}\n\nPeriod: ${period.start} to ${period.end} (end exclusive).\n\n${template.content}\n`;
}

export async function ownerReviewZip(bundle: ReviewBundle) {
  const zip = new JSZip();
  const manifest = {...bundle.snapshot, schema: 'hashibot-owner-review/v1', downloadComplete: true, timezone: 'Africa/Nairobi', files: ['manifest.json', 'all-records.json', 'summary.html', 'review-template.md', 'review-template.json', 'README.txt', ...bundle.snapshot.sections.map(section => `csv/${section.key}.csv`)]};
  zip.file('manifest.json', JSON.stringify(manifest, null, 2));
  zip.file('all-records.json', JSON.stringify(bundle, null, 2));
  zip.file('summary.html', ownerReviewHtml(bundle));
  zip.file('review-template.md', ownerGuidanceMarkdown({start: bundle.snapshot.periodStart, end: bundle.snapshot.periodEnd}));
  zip.file('review-template.json', JSON.stringify(ownerGuidanceTemplate({start: bundle.snapshot.periodStart, end: bundle.snapshot.periodEnd}), null, 2));
  zip.file('README.txt', 'HASHIBOT OWNER REVIEW\n\nAll datasets have been fetched to their manifest counts. CSV files use UTF-8 with a BOM, quoted fields, and spreadsheet-formula protection for text. Nested values are JSON. Blank cells indicate null/missing values; they do not prove zero. all-records.json retains original values.\n\nsummary.html can be opened in a browser and printed or saved as PDF. It is a summary; CSV and JSON contain the complete records.\n\nUse source identifiers to link publications, signals, execution accounts, orders and fills. Do not count one source signal routed to multiple accounts as several independent signal wins. Keep environments and currencies separate. See manifest coverage notes for unmatched or historical data.\n\nReview with the owner before importing a guidance file. Importing only prepares a draft; activation is a separate action while entry brains are off.\n');
  for (const section of bundle.snapshot.sections) zip.file(`csv/${section.key}.csv`, reviewCsv(bundle.data[section.key]));
  return zip.generateAsync({type: 'blob', compression: 'DEFLATE', compressionOptions: {level: 6}});
}

function parseGuidance(value: unknown): OwnerGuidance {
  if (!object(value) || typeof value.id !== 'string' || !value.id || !integer(value.version) || value.version < 1
    || typeof value.title !== 'string' || !value.title || typeof value.content !== 'string' || !value.content
    || !Array.isArray(value.profileIds) || !value.profileIds.length || value.profileIds.some(id => typeof id !== 'string')
    || !timestamp(value.periodStart) || !timestamp(value.periodEnd) || !timestamp(value.createdAt)
    || typeof value.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(value.sha256)
    || value.sourceFilename !== null && typeof value.sourceFilename !== 'string'
    || !['DRAFT', 'ACTIVE', 'ARCHIVED'].includes(String(value.status))) throw Error('Saved guidance is incomplete.');
  return {...value, periodStart: new Date(value.periodStart).toISOString(), periodEnd: new Date(value.periodEnd).toISOString(), createdAt: new Date(value.createdAt).toISOString()} as OwnerGuidance;
}

export function parseGuidanceOverview(value: unknown): GuidanceOverview {
  if (!object(value) || !['OK', 'SAVED'].includes(String(value.state)) || !integer(value.revision) || value.revision < 1
    || !Array.isArray(value.history) || !integer(value.historyTotal) || typeof value.historyTruncated !== 'boolean'
    || !object(value.edit) || typeof value.edit.editable !== 'boolean' || !Array.isArray(value.edit.blockers)
    || value.edit.blockers.some(blocker => !object(blocker) || typeof blocker.code !== 'string' || !integer(blocker.count))
    || !Array.isArray(value.profiles) || !value.profiles.length || value.profiles.some(profile => !object(profile) || typeof profile.id !== 'string' || typeof profile.label !== 'string')) throw Error('Owner guidance settings are unavailable.');
  const history = value.history.map(parseGuidance), active = value.active === null ? null : parseGuidance(value.active);
  if (active && active.status !== 'ACTIVE' || new Set(history.map(row => row.id)).size !== history.length
    || history.length !== Math.min(value.historyTotal, 50) || value.historyTruncated !== (value.historyTotal > 50)
    || value.edit.editable !== (value.edit.blockers.length === 0)) throw Error('Owner guidance state is inconsistent.');
  return {...value, history, active} as GuidanceOverview;
}

export function validateGuidanceDraft(draft: GuidanceDraft, knownProfiles: readonly string[], now = Date.now()): GuidanceDraft {
  const title = draft.title.trim(), content = draft.content.trim(), profileIds = [...new Set(draft.profileIds)].sort();
  if (!title || title.length > 160 || !content || content.length > 8000 || !profileIds.length || profileIds.length > 10
    || profileIds.some(id => !knownProfiles.includes(id)) || !timestamp(draft.periodStart) || !timestamp(draft.periodEnd)
    || Date.parse(draft.periodEnd) <= Date.parse(draft.periodStart)) throw Error('Add a title, reviewed guidance up to 8,000 characters, valid dates, and at least one supported profile.');
  if (Date.parse(draft.periodEnd) > now || Date.parse(draft.periodEnd) - Date.parse(draft.periodStart) > 366 * day) throw Error('Use a completed evidence period of no more than 366 days.');
  if (draft.sourceFilename !== null && (!/\.(md|txt|json)$/i.test(draft.sourceFilename) || !simpleFilename(draft.sourceFilename))) throw Error('Use a Markdown, text or JSON guidance file with a simple filename up to 160 characters.');
  return {...draft, title, content, profileIds, periodStart: new Date(draft.periodStart).toISOString(), periodEnd: new Date(draft.periodEnd).toISOString()};
}

export function importGuidanceFile(filename: string, content: string, current: GuidanceDraft): GuidanceDraft {
  if (!/\.(md|txt|json)$/i.test(filename) || !simpleFilename(filename) || new TextEncoder().encode(content).length > 65_536) throw Error('Import a .md, .txt or .json guidance file up to 64 KB with a simple filename.');
  if (/\.json$/i.test(filename)) {
    let parsed: unknown; try { parsed = JSON.parse(content); } catch { throw Error('The guidance JSON could not be read.'); }
    if (!object(parsed) || parsed.schema !== 'hashibot-owner-guidance/v1' || typeof parsed.title !== 'string' || typeof parsed.content !== 'string'
      || !Array.isArray(parsed.profileIds) || parsed.profileIds.some(id => typeof id !== 'string') || !timestamp(parsed.periodStart) || !timestamp(parsed.periodEnd)) throw Error('Use the downloaded HashiBot guidance JSON template.');
    return {title: parsed.title, content: parsed.content, profileIds: parsed.profileIds as string[], periodStart: parsed.periodStart, periodEnd: parsed.periodEnd, sourceFilename: filename};
  }
  return {...current, content: content.trim(), sourceFilename: filename};
}

export function downloadReviewBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob), anchor = document.createElement('a');
  anchor.href = url; anchor.download = filename; document.body.append(anchor); anchor.click(); anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
