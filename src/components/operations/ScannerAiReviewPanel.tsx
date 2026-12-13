import { useEffect, useState } from 'react';
import { telegramAdminAction } from '../../lib/telegramContentPolicy';

type Mode = 'OFF' | 'SHADOW' | 'RERANK' | 'REVIEW';
type Policy = {
  id: number; version: number; mode: Mode; max_candidates: number; max_rank_shift: number;
  daily_review_limit: number; min_interval_seconds: number; timeout_ms: number;
  max_output_tokens: number; valid_until: string | null;
};
type Receipt = {
  batch_key: string; created_at: string; status: string; safe_reason?: string;
  baseline_order?: string[]; proposed_order?: string[]; selected_order?: string[];
  baseline_winners?: string[]; proposed_winners?: string[]; selected_winners?: string[];
  generation_id?: string; output?: unknown;
};
type ReviewDay = { reviews: number; generated: number; fallback: number; pending: number; limit: number };
type ReviewOutput = { assessment?: { text: string }[]; uncertainties?: { text: string }[]; researchSuggestions?: { hypothesis: { text: string }; validationPlan: string }[] };
const defaults: Policy = { id: 1, version: 1, mode: 'OFF', max_candidates: 12, max_rank_shift: 2, daily_review_limit: 24, min_interval_seconds: 300, timeout_ms: 8000, max_output_tokens: 2400, valid_until: null };
const input = 'mt-1 w-full rounded-lg border border-zinc-700 bg-zinc-950 p-2 text-sm';
const formatTime = (stamp: string | null) => stamp ? new Date(stamp).toLocaleString('en-GB', { timeZone: 'Africa/Nairobi' }) + ' EAT' : 'Not approved';
const policyNumbers = ['max_candidates', 'max_rank_shift', 'daily_review_limit', 'min_interval_seconds', 'timeout_ms', 'max_output_tokens'] as const;
const validPolicy = (value: unknown): value is Policy => {
  const p = value as Policy;
  return !!p && ['OFF', 'SHADOW', 'RERANK', 'REVIEW'].includes(p.mode) && Number.isInteger(p.version) && p.version > 0
    && policyNumbers.every(key => Number.isSafeInteger(p[key])) && (p.valid_until === null || Number.isFinite(Date.parse(p.valid_until)));
};
const samePolicy = (a: Policy, b: Policy) => a.mode === b.mode && policyNumbers.every(key => a[key] === b[key])
  && (a.valid_until ? Date.parse(a.valid_until) : null) === (b.valid_until ? Date.parse(b.valid_until) : null);

export function ScannerAiReviewPanel() {
  const [policy, setPolicy] = useState<Policy>(defaults);
  const [savedMode, setSavedMode] = useState<Mode>('OFF');
  const [savedPolicy, setSavedPolicy] = useState<Policy | null>(null);
  const [recent, setRecent] = useState<Receipt[]>([]);
  const [day, setDay] = useState<ReviewDay | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  async function load() {
    setBusy(true);
    try {
      const result = await telegramAdminAction('SCANNER_AI_OVERVIEW');
      if (!validPolicy(result?.policy)) throw Error('Scanner review settings are unavailable. Restore Supabase and deploy the matching backend first.');
      setPolicy(result.policy); setSavedPolicy(result.policy); setSavedMode(result.policy.mode);
      setRecent(Array.isArray(result.recent) ? result.recent : []);
      setDay(Number.isFinite(result.day?.reviews) ? result.day as ReviewDay : null);
      setReady(true); setMessage(''); return result.policy;
    } catch (error) { setReady(false); setMessage(error instanceof Error ? error.message : 'Scanner review settings are unavailable.'); return null; }
    finally { setBusy(false); }
  }
  useEffect(() => { void load(); }, []);

  async function save(mode: Mode) {
    if (!ready || !savedPolicy) return;
    setBusy(true);
    try {
      const basis = mode === 'OFF' ? savedPolicy : policy;
      const validUntil = mode === 'OFF' ? null : basis.valid_until && Date.parse(basis.valid_until) > Date.now() ? basis.valid_until : new Date(Date.now() + 7 * 86400_000).toISOString();
      const desired = {...basis, mode, valid_until: validUntil};
      const ack = await telegramAdminAction('SAVE_SCANNER_AI_POLICY', { ...desired, expected_version: basis.version });
      if (ack.state !== 'SAVED' || !validPolicy(ack.policy) || !samePolicy(ack.policy, desired) || ack.policy.version <= basis.version) throw Error('Scanner review change was not acknowledged.');
      const confirmed = await load();
      if (!confirmed || !samePolicy(confirmed, desired) || confirmed.version < ack.policy.version) throw Error('Policy request completed but its saved state could not be reloaded. Refresh before making another change.');
      setMessage(mode === 'OFF' ? 'AI candidate review paused. If the AI opportunity program is selected, new strategy signals remain held until required review is available.' : mode === 'SHADOW' ? 'Comparison mode saved. This does not satisfy mandatory review when the AI opportunity program is selected.' : mode === 'REVIEW' ? 'Required approval saved. Only explicitly approved candidates can become new strategy signals; missing or invalid reviews hold publication.' : 'Bounded ranking saved for the legacy optional comparison path. It does not satisfy mandatory hybrid approval.');
    } catch (error) { setReady(false); setMessage(error instanceof Error ? error.message : 'Policy update was not confirmed.'); }
    finally { setBusy(false); }
  }

  return <section id="scanner-review" aria-label="Scanner AI candidate review" className="scroll-mt-6 space-y-4 rounded-2xl border border-blue-500/30 bg-blue-950/5 p-5 sm:p-6">
    <header><p className="text-xs font-semibold uppercase tracking-widest text-blue-300">Hybrid Signal Mode</p><h2 className="mt-2 text-2xl font-bold">Review strategy setups with GPT</h2><p className="mt-3 max-w-4xl text-sm leading-7 text-zinc-400">Existing strategies supply qualified candidates with their candles and original levels. Required approval lets GPT approve or hold each candidate and rank the approved set. Independent AI opportunities use the separate source program above. Selected Personal and Prop accounts take AI-origin opportunities only; approving an older strategy here does not grant it account execution.</p></header>
    {message && <p role="status" className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-100">{message}</p>}
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-zinc-900 p-4"><p className="text-sm"><span className="text-zinc-400">Saved mode: </span><strong>{ready ? savedMode : 'Unavailable'}</strong><span className="ml-3 text-xs text-zinc-400">Approval expiry: {ready ? formatTime(savedPolicy?.valid_until ?? null) : 'Unavailable'}</span></p><button disabled={busy} onClick={() => void load()} className="text-sm text-blue-300 disabled:opacity-40">{busy ? 'Loading…' : 'Refresh review evidence'}</button></div>
    {ready && savedPolicy && !samePolicy(policy, savedPolicy) && <p className="text-xs text-amber-200">Unsaved review draft. The saved mode remains in effect until confirmed by readback.</p>}
    {ready && day && <dl className="grid grid-cols-3 gap-3 text-sm"><div className="rounded-xl bg-zinc-900 p-3"><dt className="text-xs text-zinc-400">Requests today · Nairobi</dt><dd className="mt-1 text-xl font-bold">{day.reviews} / {day.limit}</dd></div><div className="rounded-xl bg-zinc-900 p-3"><dt className="text-xs text-zinc-400">Completed comparisons</dt><dd className="mt-1 text-xl font-bold">{day.generated}</dd></div><div className="rounded-xl bg-zinc-900 p-3"><dt className="text-xs text-zinc-400">Fallback / pending</dt><dd className="mt-1 text-xl font-bold">{day.fallback} / {day.pending}</dd></div></dl>}
    <fieldset disabled={busy || !ready} className="space-y-4"><div className="grid gap-4 md:grid-cols-2">{[
      ['OFF', 'Paused', 'No review calls. Hybrid new strategy signals remain held while the AI source program is selected. Existing position management continues.'],
      ['REVIEW', 'Required approval', 'GPT explicitly approves or holds each qualified candidate. Only current, persisted approvals can publish; conflicts and immutable strategy rules still apply.'],
      ['SHADOW', 'Compare only', 'Legacy comparison mode records the AI alternative. It cannot authorize hybrid publication.'],
      ['RERANK', 'Optional ranking', 'Legacy optional ranking. This does not satisfy required approval when the AI source program is selected.'],
    ].map(([mode, title, body]) => <label key={mode} className={`cursor-pointer rounded-xl border p-4 ${policy.mode === mode ? 'border-blue-500 bg-blue-500/10' : 'border-zinc-800'}`}><span className="flex items-center gap-2 text-sm font-semibold"><input type="radio" name="scanner-ai-mode" value={mode} checked={policy.mode === mode} onChange={() => setPolicy({ ...policy, mode: mode as Mode })}/>{title}</span><span className="mt-2 block text-xs leading-6 text-zinc-400">{body}</span></label>)}</div>
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <label className="text-xs">Maximum candidates per batch<input className={input} type="number" min="1" max="20" value={policy.max_candidates} onChange={e => setPolicy({ ...policy, max_candidates: Number(e.target.value) })}/></label>
      <label className="text-xs">Maximum positions a candidate may move<input className={input} type="number" min="0" max="5" value={policy.max_rank_shift} onChange={e => setPolicy({ ...policy, max_rank_shift: Number(e.target.value) })}/></label>
      <label className="text-xs">Maximum review requests / Nairobi day<input className={input} type="number" min="1" max="96" value={policy.daily_review_limit} onChange={e => setPolicy({ ...policy, daily_review_limit: Number(e.target.value) })}/></label>
      <label className="text-xs">Minimum seconds between new reviews<input className={input} type="number" min="300" max="86400" value={policy.min_interval_seconds} onChange={e => setPolicy({ ...policy, min_interval_seconds: Number(e.target.value) })}/></label>
    </div>
    <details className="rounded-xl border border-zinc-800 p-4"><summary className="cursor-pointer text-sm text-blue-300">Response size and latency</summary><div className="mt-3 grid gap-3 sm:grid-cols-2"><label className="text-xs">Maximum response tokens, including reasoning<input className={input} type="number" min="512" max="4096" value={policy.max_output_tokens} onChange={e => setPolicy({ ...policy, max_output_tokens: Number(e.target.value) })}/></label><label className="text-xs">Model request timeout (milliseconds)<input className={input} type="number" min="1000" max="15000" step="1000" value={policy.timeout_ms} onChange={e => setPolicy({ ...policy, timeout_ms: Number(e.target.value) })}/></label></div><p className="mt-3 text-xs leading-6 text-zinc-400">Calibrate these from the first connected response. An incomplete or late answer does not change selection. The agent role’s timeout may impose a lower limit.</p></details>
    <p className="text-xs leading-6 text-zinc-400">Unchanged candidate batches reuse their recorded review while its original evidence remains valid. Required review holds new strategy publication when credentials, allowance, current approval or a valid response are unavailable. It does not stop existing lifecycle updates. The shared OpenAI limits and monthly pacing apply. New approvals default to seven days.</p>
    <div className="flex flex-wrap gap-3"><button disabled={busy || !ready} onClick={() => void save(policy.mode)} className="rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold disabled:opacity-40">Save scanner review policy</button><button disabled={busy || !ready || savedMode === 'SHADOW'} onClick={() => void save('SHADOW')} className="rounded-lg border border-blue-500/50 px-4 py-2.5 text-sm text-blue-200 disabled:opacity-40">Start comparison test</button><button disabled={busy || !ready} onClick={() => void save('OFF')} className="rounded-lg border border-zinc-700 px-4 py-2.5 text-sm disabled:opacity-40">Pause candidate review</button></div></fieldset>
    <section className="border-t border-zinc-800 pt-5"><h3 className="font-semibold">Recorded choices and reasoning</h3><p className="mt-2 text-xs leading-6 text-zinc-400">These are admin selection records, not proof of delivery, a broker fill or a measured improvement in win rate. GPT commentary is published to approved Telegram channels, not to customer website feeds.</p>
      {!recent.length ? <p className="mt-4 text-sm text-zinc-500">{ready ? 'No connected review receipts yet.' : 'Review history is unavailable until the backend is connected.'}</p> : <div className="mt-4 space-y-3">{recent.slice(0, 12).map((receipt, i) => <details key={`${receipt.batch_key}-${i}`} className="rounded-xl border border-zinc-800 bg-zinc-950 p-4"><summary className="cursor-pointer text-sm"><strong>{receipt.status}</strong><span className="ml-3 text-xs text-zinc-400">{formatTime(receipt.created_at)}</span></summary><div className="mt-3 space-y-3 text-xs leading-6 text-zinc-400"><p className="break-all">Batch: {receipt.batch_key}</p>{receipt.safe_reason && <p>{receipt.safe_reason}</p>}<dl className="grid gap-3 lg:grid-cols-3">{[['Original choice', receipt.baseline_winners ?? receipt.baseline_order], ['AI proposal', receipt.proposed_winners ?? receipt.proposed_order], ['Final selection', receipt.selected_winners ?? receipt.selected_order]].map(([label, values]) => <div key={String(label)} className="rounded-lg bg-zinc-900 p-3"><dt className="font-semibold text-zinc-200">{label as string}</dt><dd className="mt-1 break-all">{Array.isArray(values) && values.length ? values.join(' → ') : 'None recorded'}</dd></div>)}</dl>{receipt.output != null && <ReviewInterpretation value={receipt.output}/>}</div></details>)}</div>}
    </section>
  </section>;
}

function ReviewInterpretation({ value }: { value: unknown }) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const output = value as ReviewOutput;
  return <div className="space-y-3">{[
    ['Market assessment', output.assessment], ['Uncertainty', output.uncertainties],
  ].map(([label, claims]) => Array.isArray(claims) && claims.length > 0 ? <div key={String(label)}><h4 className="font-semibold text-blue-200">{String(label)}</h4><ul className="mt-1 list-disc space-y-1 pl-4">{claims.map((claim, i) => <li key={i}>{claim.text}</li>)}</ul></div> : null)}
    {Array.isArray(output.researchSuggestions) && output.researchSuggestions.length > 0 && <div><h4 className="font-semibold text-blue-200">Research ideas · not live changes</h4>{output.researchSuggestions.map((suggestion, i) => <div key={i} className="mt-2 rounded-lg bg-zinc-900 p-3"><p>{suggestion.hypothesis.text}</p><p className="mt-1 text-zinc-500">Test: {suggestion.validationPlan}</p></div>)}</div>}
    <details><summary className="cursor-pointer text-zinc-500">Exact review and evidence references</summary><pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-zinc-900 p-3 text-zinc-300">{JSON.stringify(value, null, 2)}</pre></details>
  </div>;
}
