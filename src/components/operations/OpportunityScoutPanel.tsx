import {useEffect, useState} from 'react';
import {telegramAdminAction} from '../../lib/telegramContentPolicy';

type Mode = 'OFF' | 'SHADOW' | 'WATCHLIST';
type Policy = {id: number; version: number; mode: Mode; max_symbols: number; max_snapshots: number; max_hypotheses: number;
  daily_review_limit: number; min_interval_seconds: number; timeout_ms: number; max_output_tokens: number; symbols: string[]; valid_until: string | null};
type Claim = {text: string; sourceIds?: string[]; factRefs?: string[]};
type Hypothesis = {observationId: string; symbol: string; bias: string; regime: Claim; hypothesis: Claim; confirmation: Claim; invalidation: Claim; strategyIds: string[]};
type Receipt = {id: string; created_at: string; status: string; safe_reason?: string; qualified_candidate_count: number;
  source_symbols: string[]; snapshot_count: number; output?: {classification: string; assessment: Claim[]; opportunities: Hypothesis[]; uncertainty: Claim[]}};
type Day = {reviews: number; generated: number; watchlist: number; shadow: number; no_opportunity: number; held: number; pending: number; limit: number};
const defaults: Policy = {id: 1, version: 1, mode: 'OFF', max_symbols: 8, max_snapshots: 12, max_hypotheses: 3,
  daily_review_limit: 12, min_interval_seconds: 1800, timeout_ms: 8000, max_output_tokens: 2400, symbols: [], valid_until: null};
const ranges = {max_symbols: [1, 12], max_snapshots: [1, 24], max_hypotheses: [1, 4], daily_review_limit: [1, 48],
  min_interval_seconds: [900, 86400], timeout_ms: [1000, 15000], max_output_tokens: [512, 4096]} as const;
const keys = Object.keys(ranges) as (keyof typeof ranges)[];
const valid = (value: unknown): value is Policy => {const p = value as Policy; return !!p && ['OFF', 'SHADOW', 'WATCHLIST'].includes(p.mode)
  && Number.isSafeInteger(p.version) && p.version > 0 && keys.every(k => Number.isInteger(p[k]) && p[k] >= ranges[k][0] && p[k] <= ranges[k][1])
  && Array.isArray(p.symbols) && p.symbols.length <= 40 && new Set(p.symbols).size === p.symbols.length && p.symbols.every(s => typeof s === 'string' && /^[A-Z0-9]{3,24}$/.test(s)) && (p.valid_until === null || Number.isFinite(Date.parse(p.valid_until)));};
const same = (a: Policy, b: Policy) => a.mode === b.mode && keys.every(k => a[k] === b[k]) && a.symbols.join(',') === b.symbols.join(',')
  && (a.valid_until ? Date.parse(a.valid_until) : null) === (b.valid_until ? Date.parse(b.valid_until) : null);
const when = (date: string | null) => date ? new Date(date).toLocaleString('en-GB', {timeZone: 'Africa/Nairobi'}) + ' EAT' : 'Not approved';
const input = 'mt-2 min-h-11 w-full rounded-lg border border-zinc-700 bg-zinc-950 p-2 text-sm disabled:opacity-40';
const button = 'min-h-11 rounded-lg border border-zinc-700 px-4 py-2 text-sm disabled:opacity-40';

export function OpportunityScoutPanel() {
  const [draft, setDraft] = useState<Policy>(defaults), [saved, setSaved] = useState<Policy | null>(null);
  const [symbolInput, setSymbolInput] = useState('');
  const [ready, setReady] = useState(false), [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  const [recent, setRecent] = useState<Receipt[]>([]), [day, setDay] = useState<Day | null>(null);
  async function load() {
    setBusy(true);
    try {
      const result = await telegramAdminAction('OPPORTUNITY_SCOUT_OVERVIEW');
      if (result.state !== 'OK' || !valid(result.policy)) throw Error('Opportunity scout settings are unavailable.');
      setSaved(result.policy); setDraft(result.policy); setSymbolInput(result.policy.symbols.join(', ')); setReady(true); setMessage('');
      setRecent(Array.isArray(result.recent) ? result.recent : []);
      setDay(result.day && ['reviews', 'generated', 'watchlist', 'shadow', 'no_opportunity', 'held', 'pending', 'limit'].every(k => Number.isSafeInteger(result.day[k]) && result.day[k] >= 0) ? result.day : null);
      return result.policy as Policy;
    } catch (error) {setReady(false); setMessage(error instanceof Error ? error.message : 'Opportunity scout settings are unavailable.'); return null;}
    finally {setBusy(false);}
  }
  useEffect(() => {void load();}, []);
  async function save(mode: Mode) {
    if (!ready || !saved) return;
    setBusy(true);
    try {
      const basis = mode === 'OFF' ? saved : draft;
      const desired: Policy = {...basis, mode, valid_until: mode === 'OFF' ? null : basis.valid_until && Date.parse(basis.valid_until) > Date.now() ? basis.valid_until : new Date(Date.now() + 7 * 86400_000).toISOString()};
      const result = await telegramAdminAction('SAVE_OPPORTUNITY_SCOUT_POLICY', {...desired, expected_version: basis.version});
      if (result.state !== 'SAVED' || !valid(result.policy) || !same(result.policy, desired) || result.policy.version <= basis.version) throw Error('Opportunity scout save was not acknowledged.');
      const confirmed = await load();
      if (!confirmed || !same(confirmed, desired) || confirmed.version < result.policy.version) throw Error('Opportunity scout request completed but saved state could not be reloaded. Refresh before another change.');
      setMessage(mode === 'OFF' ? 'Opportunity scout paused and reloaded.' : mode === 'SHADOW' ? 'Admin comparison mode saved and reloaded. Hypotheses remain private to Admin.' : 'Watchlist mode saved and reloaded. Channel permissions, approvals and caps still decide publication; a watchlist is not a confirmed signal.');
    } catch (error) {setReady(false); setMessage(error instanceof Error ? error.message : 'Opportunity scout change was not confirmed.');}
    finally {setBusy(false);}
  }
  function prepareWatchlist() {
    if (!ready || busy) return;
    setDraft(current => ({...current, mode: 'WATCHLIST', daily_review_limit: 48, min_interval_seconds: 1800}));
    setMessage('Active watchlist draft prepared: up to 48 research requests per Nairobi day, at least 30 minutes apart. Save the policy to apply it. Public post limits remain separate.');
  }
  const dirty = !!saved && !same(saved, draft);
  return <section id="opportunity-scout" aria-label="AI opportunity scout" className="scroll-mt-6 space-y-4 rounded-2xl border border-blue-500/30 bg-blue-950/5 p-4 sm:p-6">
    <header><p className="text-xs font-semibold uppercase tracking-widest text-blue-300">Independent opportunity research</p><h2 className="mt-2 text-2xl font-bold">Explore the evidence before a setup qualifies</h2><p className="mt-3 max-w-4xl text-sm leading-6 text-zinc-400">The scout reviews a bounded set of already fetched candles, derived facts and admitted news, even when no strategy candidate qualifies. It can record a hypothesis, confirmation conditions and invalidation. It cannot create a confirmed trade, change a strategy or place an order.</p></header>
    {message && <p role="status" className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-100">{message}</p>}
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-zinc-900 p-4"><p className="text-sm">Saved scout mode: <strong>{ready && saved ? saved.mode : 'Unavailable'}</strong><span className="mt-1 block text-xs text-zinc-400">Approval expiry: {ready && saved ? when(saved.valid_until) : 'Unavailable'}</span></p><button className={button} disabled={busy} onClick={() => void load()}>Refresh scout evidence</button></div>
    {dirty && ready && <p className="text-xs text-amber-200">Unsaved scout draft. The saved mode remains in effect.</p>}
    <dl className="grid gap-3 sm:grid-cols-3">{[['Requests today · EAT', day ? `${day.reviews} / ${day.limit}` : 'Unavailable'], ['Completed reviews', day?.generated ?? 'Unavailable'], ['No opportunity found', day?.no_opportunity ?? 'Unavailable']].map(([label, value]) => <div key={label} className="rounded-xl bg-zinc-900 p-3"><dt className="text-xs text-zinc-400">{label}</dt><dd className="mt-1 text-xl font-semibold">{ready ? value : 'Unavailable'}</dd></div>)}</dl>
    <fieldset disabled={!ready || busy} className="space-y-4">
      <div className="grid gap-3 md:grid-cols-3">{[
        ['OFF', 'Scout paused', 'No opportunity research calls.'], ['SHADOW', 'Admin comparison', 'Choose private Admin research when you want to review hypotheses without public posts.'], ['WATCHLIST', 'Labelled VIP watchlists', 'Choose public research for the owner-selected Phase 5 trial. Eligible watchlists may enter the matching VIP channels; channel policy, fresh evidence and editorial limits still apply.'],
      ].map(([mode, label, detail]) => <label key={mode} className={`rounded-xl border p-4 ${draft.mode === mode ? 'border-blue-500 bg-blue-500/10' : 'border-zinc-800'}`}><span className="flex items-center gap-2 text-sm font-semibold"><input type="radio" name="opportunity-scout-mode" value={mode} checked={draft.mode === mode} onChange={() => setDraft({...draft, mode: mode as Mode})}/>{label}</span><span className="mt-2 block text-xs leading-6 text-zinc-400">{detail}</span></label>)}</div>
      <div className="flex flex-wrap items-center gap-3"><button type="button" className={button} onClick={prepareWatchlist}>Prepare active watchlist</button><p className="max-w-2xl text-xs leading-6 text-zinc-400">Stages WATCHLIST with a 48-request daily ceiling and at least 30 minutes between research requests. Nothing changes until you save; existing response, symbol and API spending limits stay as configured.</p></div>
      <div className="grid gap-3 sm:grid-cols-2"><label className="text-xs">Scout requests per Nairobi day<input className={input} type="number" min="1" max="48" value={draft.daily_review_limit} onChange={e => setDraft({...draft, daily_review_limit: Number(e.target.value)})}/></label><label className="text-xs">Scout minimum interval (seconds)<input className={input} type="number" min="900" max="86400" value={draft.min_interval_seconds} onChange={e => setDraft({...draft, min_interval_seconds: Number(e.target.value)})}/></label></div>
      <details className="rounded-xl border border-zinc-800 p-4"><summary className="cursor-pointer text-sm text-blue-300">Research scope and response limits</summary><div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{[
        ['max_symbols', 'Maximum symbols'], ['max_snapshots', 'Maximum candle snapshots'], ['max_hypotheses', 'Maximum hypotheses'], ['timeout_ms', 'Scout timeout (milliseconds)'], ['max_output_tokens', 'Scout response token limit'],
      ].map(([key, label]) => {const field = key as keyof typeof ranges; return <label key={field} className="text-xs">{label}<input className={input} type="number" min={ranges[field][0]} max={ranges[field][1]} value={draft[field]} onChange={e => setDraft({...draft, [field]: Number(e.target.value)})}/></label>;})}</div><label className="mt-4 block text-xs">Restrict to symbols (comma-separated; blank uses the bounded scanned universe)<input className={input} value={symbolInput} onChange={e => {setSymbolInput(e.target.value);setDraft({...draft, symbols: e.target.value.toUpperCase().split(/[\s,]+/).filter(Boolean)});}}/></label></details>
      <p className="text-xs leading-6 text-zinc-400">This uses the same saved OpenAI dollar and token allowance above. Research requests are not public posts: no opportunity, channel limits or expired evidence can mean nothing is published. No additional market feed is purchased by this control. Approvals default to seven days. WATCHLIST means eligible for queueing, not delivered or confirmed.</p>
      {ready && !valid(draft) && <p role="alert" className="text-sm text-amber-200">Use the displayed whole-number limits and unique symbol names of 3–24 letters or digits before saving.</p>}
      <div className="flex flex-wrap gap-3"><button className="min-h-11 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold disabled:opacity-40" disabled={!ready || busy || !valid(draft)} onClick={() => void save(draft.mode)}>Save opportunity scout policy</button><button className={button} disabled={!ready || busy || saved?.mode === 'SHADOW' || !valid(draft)} onClick={() => void save('SHADOW')}>Start scout comparison test</button><button className={button} disabled={!ready || busy} onClick={() => void save('OFF')}>Pause opportunity scout</button></div>
    </fieldset>
    <section className="space-y-3 border-t border-zinc-800 pt-4"><h3 className="font-semibold">Recorded research and conditions</h3>{!ready ? <p className="text-sm text-zinc-400">Scout history is unavailable until the backend is connected.</p> : recent.length === 0 ? <p className="text-sm text-zinc-400">No connected scout receipts yet.</p> : recent.slice(0, 6).map(receipt => <details key={receipt.id} className="rounded-xl border border-zinc-800 p-4"><summary className="cursor-pointer text-sm"><strong>{receipt.status}</strong><span className="ml-3 text-xs text-zinc-400">{when(receipt.created_at)}</span></summary><div className="mt-3 space-y-3 text-sm"><p className="text-xs text-zinc-400">{receipt.qualified_candidate_count} qualified candidates · {receipt.snapshot_count} recorded snapshots · {receipt.source_symbols?.join(', ')}</p>{receipt.safe_reason && <p>{receipt.safe_reason}</p>}{receipt.output?.classification === 'NO_OPPORTUNITY' && <p className="text-blue-200">Review completed without a supported opportunity.</p>}{Array.isArray(receipt.output?.opportunities) && receipt.output.opportunities.map(item => <article key={item.observationId} className="space-y-2 rounded-lg bg-zinc-900 p-3"><h4 className="font-semibold">{item.symbol} · {item.bias} hypothesis</h4>{[['Hypothesis', item.hypothesis], ['Confirmation required', item.confirmation], ['Invalidation', item.invalidation]].map(([label, claim]) => {const evidence = claim as Claim; return typeof evidence?.text === 'string' ? <p key={String(label)} className="text-xs leading-6"><strong className="text-zinc-300">{String(label)}: </strong><span className="text-zinc-400">{evidence.text}</span></p> : null;})}</article>)}{receipt.output && <details><summary className="cursor-pointer text-xs text-blue-300">Recorded source and fact references</summary><pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-zinc-950 p-3 text-xs text-zinc-400">{JSON.stringify(receipt.output, null, 2)}</pre></details>}</div></details>)}</section>
  </section>;
}
