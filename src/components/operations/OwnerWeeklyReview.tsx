import {useCallback, useEffect, useRef, useState} from 'react';
import {telegramAdminAction} from '../../lib/telegramContentPolicy';
import {
  collectOwnerReview, downloadReviewBlob, importGuidanceFile, ownerGuidanceTemplate, ownerReviewHtml,
  ownerReviewZip, parseGuidanceOverview, previousNairobiWeek, reviewDateInputs, reviewPeriodFromDates,
  validateGuidanceDraft, type GuidanceDraft, type GuidanceOverview, type OwnerGuidance, type ReviewBundle,
} from '../../lib/ownerWeeklyReview';

const field = 'mt-1 block w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100';
const button = 'min-h-11 rounded-lg border border-zinc-700 px-4 py-2 text-sm disabled:opacity-40';
const primary = 'min-h-11 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold disabled:opacity-40';
const eat = (value: string) => new Date(value).toLocaleString('en-KE', {timeZone: 'Africa/Nairobi'});
const note = (error: unknown) => error instanceof Error ? error.message : 'The requested evidence is unavailable.';
const prettyBlocker = (code: string) => ({
  AI_PROFILE_SOURCE_MUST_BE_OFF: 'Pause original AI discovery', AI_PROFILE_SCANNER_MUST_BE_OFF: 'Pause the legacy scanner',
  AI_PROFILE_ACTIVE_EXECUTION_ACCOUNTS: 'Pause AI account entry brains',
  AI_PROFILE_SOURCE_CLAIMS_PENDING: 'Wait for original AI requests to finish',
  AI_PROFILE_HYBRID_REVIEWS_PENDING: 'Wait for strategy reviews to finish',
} as Record<string, string>)[code] ?? code.toLowerCase().replaceAll('_', ' ');
const guidanceMatches = (row: OwnerGuidance, draft: GuidanceDraft) => row.title === draft.title && row.content === draft.content
  && row.periodStart === draft.periodStart && row.periodEnd === draft.periodEnd && row.sourceFilename === draft.sourceFilename
  && JSON.stringify([...row.profileIds].sort()) === JSON.stringify(draft.profileIds);

/** Owner evidence stays separate from the small operational journals. Every
 * download follows the server snapshot to completion, then permits a human review. */
export function OwnerWeeklyReview() {
  const initialPeriod = useRef(previousNairobiWeek());
  const [dates, setDates] = useState(() => reviewDateInputs(initialPeriod.current.start, initialPeriod.current.end));
  const [reportReady, setReportReady] = useState(false), [reportError, setReportError] = useState('');
  const [reportNotes, setReportNotes] = useState<string[]>([]), [bundle, setBundle] = useState<ReviewBundle | null>(null);
  const [exporting, setExporting] = useState(false), [progress, setProgress] = useState(''), [downloadNotice, setDownloadNotice] = useState('');
  const [guidance, setGuidance] = useState<GuidanceOverview | null>(null), [guidanceError, setGuidanceError] = useState('');
  const [loading, setLoading] = useState(false), [saving, setSaving] = useState(false), [reloadRequired, setReloadRequired] = useState(false);
  const [selected, setSelected] = useState(''), [notice, setNotice] = useState('');
  const [draft, setDraft] = useState<GuidanceDraft>({title: '', content: '', profileIds: [], periodStart: initialPeriod.current.start, periodEnd: initialPeriod.current.end, sourceFilename: null});
  const generation = useRef(0), exportGeneration = useRef(0), draftTouched = useRef(false);
  const invalidate = useCallback(() => {generation.current++; exportGeneration.current++;}, []);
  const load = useCallback(async () => {
    const current = ++generation.current; exportGeneration.current++; setExporting(false); setBundle(null); setProgress(''); setDownloadNotice(''); setLoading(true); setNotice('');
    const results = await Promise.allSettled([telegramAdminAction('OWNER_REVIEW_OVERVIEW'), telegramAdminAction('OWNER_GUIDANCE_OVERVIEW')]);
    if (generation.current !== current) return;
    const report = results[0];
    if (report.status === 'fulfilled' && report.value.state === 'OK' && Array.isArray(report.value.sections) && report.value.sections.length && Array.isArray(report.value.notes)) {
      setReportReady(true); setReportError(''); setReportNotes(report.value.notes.filter((value: unknown) => typeof value === 'string'));
    } else {setReportReady(false); setReportError(report.status === 'rejected' ? note(report.reason) : 'The complete review export is unavailable.');}
    try {
      const result = results[1]; if (result.status === 'rejected') throw result.reason;
      const view = parseGuidanceOverview(result.value); setGuidance(view); setGuidanceError(''); setReloadRequired(false);
      setSelected(previous => view.history.some(row => row.id === previous) ? previous : view.active?.id ?? view.history[0]?.id ?? '');
      if (!draftTouched.current) setDraft(previous => ({...previous, profileIds: view.profiles.map(profile => profile.id)}));
    } catch (error) {setGuidance(null); setGuidanceError(note(error)); setReloadRequired(true);}
    setLoading(false);
  }, []);
  useEffect(() => {void load(); return invalidate;}, [load, invalidate]);

  const changeDraft = (changes: Partial<GuidanceDraft>) => {draftTouched.current = true; setDraft(previous => ({...previous, ...changes})); setNotice('');};
  const exportReport = async () => {
    if (!reportReady) return;
    const current = ++exportGeneration.current; setExporting(true); setBundle(null); setReportError(''); setDownloadNotice(''); setProgress('Creating an immutable review snapshot…');
    try {
      const period = reviewPeriodFromDates(dates.start, dates.end);
      const result = await collectOwnerReview(telegramAdminAction, period, {
        cancelled: () => current !== exportGeneration.current,
        progress: (received, total, label) => {if (current === exportGeneration.current) setProgress(`Loading ${received.toLocaleString('en-KE')} of ${total.toLocaleString('en-KE')} rows · ${label}`);},
      });
      if (current === exportGeneration.current) {setBundle(result); setProgress('All snapshot rows received. The complete download is ready.');}
    } catch (error) {if (current === exportGeneration.current) {setBundle(null); setReportError(note(error)); setProgress('');}}
    finally {if (current === exportGeneration.current) setExporting(false);}
  };
  const cancelExport = () => {exportGeneration.current++; setExporting(false); setBundle(null); setProgress('Review download cancelled. No partial file was offered.');};
  const download = async () => {
    if (!bundle) return; const current = ++exportGeneration.current; setExporting(true); setDownloadNotice('');
    try {
      const blob = await ownerReviewZip(bundle), period = reviewDateInputs(bundle.snapshot.periodStart, bundle.snapshot.periodEnd);
      if (current !== exportGeneration.current) return;
      downloadReviewBlob(blob, `HashiBot_Review_${period.start}_${period.end}.zip`);
      setDownloadNotice('Complete review ZIP prepared for download. The file includes all manifest rows, CSV ledgers, JSON, a printable summary and guidance templates.');
    } catch (error) {if (current === exportGeneration.current) setDownloadNotice(note(error));}
    finally {if (current === exportGeneration.current) setExporting(false);}
  };
  const printSummary = () => {
    if (!bundle) return;
    downloadReviewBlob(new Blob([ownerReviewHtml(bundle)], {type: 'text/html;charset=utf-8'}), 'HashiBot_Review_Summary.html');
    setDownloadNotice('Printable summary downloaded. Open it in a browser and choose Print → Save as PDF. The ZIP holds the complete trade and signal ledgers.');
  };
  const importFile = async (file?: File) => {
    if (!file) return;
    try {
      if (file.size > 65_536) throw Error('Import a guidance file up to 64 KB.');
      changeDraft(importGuidanceFile(file.name, await file.text(), draft));
      setNotice('File loaded into the editable draft. Review its contents and profile scope before saving. Nothing is active yet.');
    } catch (error) {setNotice(note(error));}
  };
  const saveDraft = async () => {
    if (!guidance || reloadRequired) return; setSaving(true); setNotice('');
    try {
      const input = validateGuidanceDraft(draft, guidance.profiles.map(profile => profile.id));
      const saved = parseGuidanceOverview(await telegramAdminAction('SAVE_OWNER_GUIDANCE', {
        expected_revision: guidance.revision, title: input.title, content: input.content, profile_ids: input.profileIds,
        period_start: input.periodStart, period_end: input.periodEnd, source_filename: input.sourceFilename,
      }));
      if (saved.state !== 'SAVED' || saved.revision !== guidance.revision + 1 || saved.active?.id !== guidance.active?.id || saved.active?.sha256 !== guidance.active?.sha256) throw Error('The guidance draft save was not confirmed.');
      const row = saved.history.find(item => item.version === guidance.revision && item.status === 'DRAFT' && guidanceMatches(item, input)); if (!row) throw Error('The returned draft does not match the reviewed content.');
      const fresh = parseGuidanceOverview(await telegramAdminAction('OWNER_GUIDANCE_OVERVIEW'));
      if (fresh.revision !== saved.revision || !fresh.history.some(item => item.id === row.id && item.sha256 === row.sha256 && guidanceMatches(item, input)) || fresh.active?.id !== saved.active?.id) throw Error('The saved guidance could not be verified. Refresh before another change.');
      setGuidance(fresh); setDraft(input); setSelected(row.id); setNotice(`Guidance draft ${row.version} saved and verified. It is not active until you explicitly activate it while entry controls are off.`);
    } catch (error) {setReloadRequired(true); setNotice(note(error));}
    finally {setSaving(false);}
  };
  const activate = async (id: string | null) => {
    if (!guidance || !guidance.edit.editable || reloadRequired) return; setSaving(true); setNotice('');
    try {
      const target = id === null ? null : guidance.history.find(row => row.id === id) ?? (guidance.active?.id === id ? guidance.active : null);
      if (id !== null && !target) throw Error('Refresh the saved guidance before activating this version.');
      const saved = parseGuidanceOverview(await telegramAdminAction('ACTIVATE_OWNER_GUIDANCE', {expected_revision: guidance.revision, version_id: id}));
      if (saved.state !== 'SAVED' || saved.revision !== guidance.revision + 1 || (saved.active?.id ?? null) !== id || saved.active?.sha256 !== target?.sha256) throw Error('The guidance activation was not confirmed.');
      const fresh = parseGuidanceOverview(await telegramAdminAction('OWNER_GUIDANCE_OVERVIEW'));
      if (fresh.revision !== saved.revision || (fresh.active?.id ?? null) !== id || fresh.active?.sha256 !== saved.active?.sha256) throw Error('The active guidance readback is unverified. Refresh before another change.');
      setGuidance(fresh); setNotice(id ? `Guidance version ${fresh.active!.version} is active for its selected profiles. Activation does not restart entry controls; open positions retain their original terms.` : 'Owner guidance is paused. No source or execution control was restarted.');
    } catch (error) {setReloadRequired(true); setNotice(note(error));}
    finally {setSaving(false);}
  };
  let draftValid = false;
  try {if (guidance) {validateGuidanceDraft(draft, guidance.profiles.map(profile => profile.id)); draftValid = true;}} catch { /* Show field bounds; validate again before saving. */ }
  const guidanceVersions = guidance ? (guidance.active && !guidance.history.some(row => row.id === guidance.active!.id) ? [guidance.active, ...guidance.history] : guidance.history) : [];
  const selectedGuidance = guidanceVersions.find(row => row.id === selected);
  const total = bundle?.snapshot.sections.reduce((sum, section) => sum + section.count, 0) ?? 0;
  let guidanceDates: {start: string; end: string};
  try {guidanceDates = reviewDateInputs(draft.periodStart, draft.periodEnd);} catch {guidanceDates = {start: '', end: ''};}

  return <section id="owner-weekly-review" aria-label="Owner weekly evidence and guidance" className="min-w-0 space-y-6 rounded-2xl border border-zinc-800 p-4 sm:p-6">
    <header className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="text-2xl font-semibold">Weekly evidence &amp; reviewed guidance</h2><p className="mt-2 max-w-3xl text-sm leading-6 text-zinc-400">Download published signals and their reference outcomes, together with every registered execution account’s available orders, fills and outcomes. Review the evidence with ChatGPT, then prepare and activate your own guidance.</p></div><button type="button" className={button} disabled={loading || saving || exporting} onClick={() => void load()}>{loading ? 'Loading saved review controls…' : 'Refresh review controls'}</button></header>

    <section aria-label="Complete weekly review export" className="space-y-4 rounded-xl border border-zinc-800 p-4">
      <h3 className="text-lg font-semibold">Download the complete review</h3>
      <p className="text-sm text-zinc-400">This export covers all supported markets and registered execution accounts, including demo and live records with their environment labels. The market buttons above do not restrict it. Dates are inclusive Nairobi dates; outcomes are captured at the snapshot time.</p>
      <div className="grid max-w-xl gap-3 sm:grid-cols-2"><label className="text-sm">From · Nairobi date<input aria-label="Review start Nairobi date" className={field} type="date" value={dates.start} disabled={exporting} onChange={event => {setDates({...dates, start: event.target.value}); setBundle(null);}}/></label><label className="text-sm">Through · Nairobi date<input aria-label="Review end Nairobi date" className={field} type="date" value={dates.end} disabled={exporting} onChange={event => {setDates({...dates, end: event.target.value}); setBundle(null);}}/></label></div>
      <p className="text-xs text-zinc-500">Defaults to the previous complete Monday–Sunday week. Choose 1–31 completed Nairobi days. Complete ledgers are paged from one stable snapshot; a large account history is not cut off at 1,000 rows.</p>
      <div className="flex flex-wrap gap-3"><button type="button" className={primary} disabled={!reportReady || loading || exporting} onClick={() => void exportReport()}>Prepare complete review</button>{exporting && <button type="button" className={button} onClick={cancelExport}>Cancel review download</button>}</div>
      {reportError && <p role="alert" className="rounded-lg border border-amber-900 p-3 text-sm text-amber-200">{reportError} No complete download is available from this request.</p>}
      {progress && <p role="status" className="text-sm text-blue-200">{progress}</p>}
      {!!reportNotes.length && <details className="text-sm text-zinc-400"><summary className="cursor-pointer">What the review includes</summary><ul className="mt-2 list-disc space-y-1 pl-5">{reportNotes.map((value, index) => <li key={index}>{value}</li>)}</ul></details>}
      {bundle && <div className="space-y-3 rounded-lg bg-zinc-900 p-4">
        <p className="font-semibold">Complete snapshot · {total.toLocaleString('en-KE')} rows · {bundle.snapshot.coverage.registeredAccounts.toLocaleString('en-KE')} registered accounts</p>
        <p className="text-xs text-zinc-400">Observed {eat(bundle.snapshot.asOf)} EAT. The server copy expires {eat(bundle.snapshot.expiresAt)} EAT; this completed local review retains its captured time.</p>
        <div className="overflow-x-auto"><table aria-label="Review dataset completeness" className="w-full text-left text-sm"><thead><tr><th className="py-2">Dataset</th><th className="py-2 text-right">Received / expected</th></tr></thead><tbody>{bundle.snapshot.sections.map(section => <tr key={section.key} className="border-t border-zinc-800"><th scope="row" className="py-2 font-normal">{section.label}</th><td className="py-2 text-right">{bundle.data[section.key].length.toLocaleString('en-KE')} / {section.count.toLocaleString('en-KE')}</td></tr>)}</tbody></table></div>
        <ul className="list-disc space-y-1 pl-5 text-xs leading-5 text-zinc-400">{bundle.snapshot.coverage.notes.map((value, index) => <li key={index}>{value}</li>)}</ul>
        <div className="flex flex-wrap gap-3"><button type="button" className={primary} disabled={exporting} onClick={() => void download()}>Download all records · ZIP</button><button type="button" className={button} disabled={exporting} onClick={printSummary}>Download printable summary</button></div>
        <p className="text-xs text-zinc-400">ZIP: complete CSV ledgers, original JSON, coverage manifest and review templates. The printable summary can be saved as PDF from your browser; the full row-level evidence remains in the ZIP.</p>
      </div>}
      {downloadNotice && <p role="status" className="text-sm text-blue-200">{downloadNotice}</p>}
    </section>

    <section aria-label="Reviewed owner guidance" className="space-y-4 rounded-xl border border-cyan-900 p-4">
      <h3 className="text-lg font-semibold">Bring back our reviewed guidance</h3>
      <p className="text-sm leading-6 text-zinc-400">Import a prepared Markdown, text or JSON file, or paste the agreed summary below. Importing is a local preview. Saving creates a draft; activation is a separate action while entry controls are off. Guidance adds context to GPT and cannot override profiles, evidence checks, account risk or provider rules.</p>
      {guidanceError && <p role="alert" className="text-sm text-amber-200">{guidanceError}</p>}
      {notice && <p role="status" className="rounded-lg border border-cyan-900 p-3 text-sm text-cyan-100">{notice}</p>}
      {guidance && <>
        <p className="text-sm">{reloadRequired ? <>Last verified review revision <strong>{guidance.revision}</strong> · Current active guidance is unverified. Refresh the saved state.</> : <>Saved review revision <strong>{guidance.revision}</strong> · {guidance.active ? `Active guidance: version ${guidance.active.version} · ${guidance.active.title}` : 'No active owner guidance'}</>}</p>
        <fieldset disabled={saving || loading || reloadRequired} className="space-y-4">
          <div className="flex flex-wrap items-center gap-3"><label className="min-w-0 text-sm">Prepared guidance file<input aria-label="Prepared guidance file" type="file" accept=".md,.txt,.json,text/plain,text/markdown,application/json" className="mt-2 block max-w-full text-xs" onChange={event => {void importFile(event.target.files?.[0]); event.target.value = '';}}/></label><button type="button" className={button} onClick={() => downloadReviewBlob(new Blob([JSON.stringify(ownerGuidanceTemplate({start: draft.periodStart, end: draft.periodEnd}, draft.profileIds), null, 2)], {type: 'application/json'}), 'HashiBot_Guidance_Template.json')}>Download guidance template</button></div>
          <p className="text-xs text-zinc-500">Supported imports: .md, .txt, .json, up to 64 KB. A reviewed PDF can be converted with ChatGPT to one of these editable formats. The final guidance text is limited to 8,000 characters.</p>
          <label className="block text-sm">Review title<input aria-label="Guidance title" maxLength={160} className={field} value={draft.title} onChange={event => changeDraft({title: event.target.value})}/></label>
          <div className="grid gap-3 sm:grid-cols-2">{(['start', 'end'] as const).map(key => <label key={key} className="text-sm">Evidence period {key === 'start' ? 'from' : 'through'} · Nairobi date<input aria-label={`Guidance evidence ${key} Nairobi date`} className={field} type="date" value={guidanceDates[key]} onChange={event => {try {const period = reviewPeriodFromDates(key === 'start' ? event.target.value : guidanceDates.start, key === 'end' ? event.target.value : guidanceDates.end); changeDraft({periodStart: period.start, periodEnd: period.end});} catch (error) {setNotice(note(error));}}}/></label>)}</div>
          <fieldset className="rounded-lg border border-zinc-800 p-3"><legend className="px-1 text-sm">Profiles this guidance applies to</legend><div className="grid gap-2 sm:grid-cols-2">{guidance.profiles.map(profile => <label key={profile.id} className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={draft.profileIds.includes(profile.id)} onChange={event => changeDraft({profileIds: event.target.checked ? [...draft.profileIds, profile.id] : draft.profileIds.filter(id => id !== profile.id)})}/>{profile.label}</label>)}</div></fieldset>
          <label className="block text-sm">Agreed observations and suggestions<textarea aria-label="Reviewed guidance content" rows={12} maxLength={8000} className={field} value={draft.content} onChange={event => changeDraft({content: event.target.value})}/><span className="mt-1 block text-xs text-zinc-500">{draft.content.length.toLocaleString('en-KE')} / 8,000 characters{draft.sourceFilename ? ` · Imported from ${draft.sourceFilename}` : ''}</span></label>
          <button type="button" className={primary} disabled={!draftValid} onClick={() => void saveDraft()}>Save guidance draft</button>
        </fieldset>
        <div className="space-y-3 border-t border-zinc-800 pt-4">
          <h4 className="font-semibold">Activate or restore a reviewed version</h4>
          <p className="text-sm text-zinc-400">Original discovery, scanner entry work and account entry brains must be off before activation. Open-position management continues. Activating a prior version restores its guidance without rewriting the historical records.</p>
          {!!guidance.edit.blockers.length && <ul aria-label="Guidance activation blockers" className="list-disc space-y-1 pl-5 text-sm text-amber-200">{guidance.edit.blockers.map(blocker => <li key={blocker.code}>{prettyBlocker(blocker.code)}{blocker.count > 1 ? ` (${blocker.count})` : ''}</li>)}</ul>}
          <label className="block text-sm">Saved guidance version<select aria-label="Saved guidance version" className={field} value={selected} disabled={saving || loading || reloadRequired || !guidanceVersions.length} onChange={event => setSelected(event.target.value)}><option value="">Choose a saved version</option>{guidanceVersions.map(row => <option key={row.id} value={row.id}>Version {row.version} · {row.title} · {row.status.toLowerCase()}</option>)}</select></label>
          {guidance.historyTruncated && <p className="text-xs text-zinc-400">The latest {guidance.history.length} of {guidance.historyTotal} saved versions are shown, together with the active version. Earlier history remains stored.</p>}
          {selectedGuidance && <details className="rounded-lg border border-zinc-800 p-3"><summary className="cursor-pointer text-sm">Review selected version before activation</summary><p className="mt-3 text-xs text-zinc-400">{eat(selectedGuidance.createdAt)} EAT · Profiles: {selectedGuidance.profileIds.join(', ')}</p><pre className="mt-3 whitespace-pre-wrap break-words text-sm text-zinc-300">{selectedGuidance.content}</pre></details>}
          <div className="flex flex-wrap gap-3"><button type="button" className={primary} disabled={saving || loading || reloadRequired || !guidance.edit.editable || !selected || selected === guidance.active?.id} onClick={() => void activate(selected)}>Activate selected guidance</button><button type="button" className={button} disabled={saving || loading || reloadRequired || !guidance.edit.editable || !guidance.active} onClick={() => void activate(null)}>Pause active guidance</button></div>
          {reloadRequired && <p className="text-sm text-amber-200">Saved state is unverified. Refresh review controls before another change.</p>}
        </div>
      </>}
    </section>
  </section>;
}
