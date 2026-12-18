import {useCallback, useEffect, useRef, useState} from 'react';
import {
  TELEGRAM_AUDIENCES, TELEGRAM_CHANNEL_NAMES, readTelegramOverview, readTelegramPolicy, sameTelegramPolicy,
  telegramAdminAction, telegramBusyDayPolicy, type TelegramAudience, type TelegramContentKey,
  type TelegramContentPolicy, type TelegramPolicyOverview,
} from '../../lib/telegramContentPolicy';

type GlobalMedia = {enabled: boolean; ready: boolean; busy: boolean; onToggle: () => Promise<boolean>};
type Notice = {error: boolean; text: string};
const button = 'min-h-11 rounded-lg border border-zinc-700 px-4 py-2 text-sm disabled:cursor-not-allowed disabled:opacity-40';
const groups: {title: string; description: string; items: [TelegramContentKey, string][]}[] = [
  {title: 'Signals and watchlists', description: 'Confirmed signals are the normal feed. Public WATCH posts are optional; internal monitoring continues when they are off. Published watches still receive their confirmation or closure reply.', items: [
    ['new_signals', 'Confirmed signals'], ['conditional_setups', 'Public WATCH posts'], ['opportunity_watchlist', 'AI opportunity watchlists'],
  ]},
  {title: 'Milestones and management', description: 'Delivery switches do not erase the full signal and outcome record. Keep follow-ups enabled for open plans.', items: [
    ['tp1', 'TP1 reached'], ['tp2', 'TP2 reached'], ['break_even', 'Break-even updates'],
    ['trailing_updates', 'Trailing updates'], ['management_updates', 'Other management updates'], ['expiry', 'Expiry'], ['cancellation', 'Cancellation'],
  ]},
  {title: 'Optional channel content', description: 'Saved editorial approval, schedules and allowance limits also apply.', items: [
    ['briefs', 'Market briefs'], ['news', 'News'], ['market_analysis', 'Market analysis'], ['education', 'Education'], ['daily_recap', 'Daily recaps'], ['promotions', 'Promotions'],
  ]},
];
const time = (value: string) => new Date(value).toLocaleString('en-GB', {timeZone: 'Africa/Nairobi'}) + ' EAT';

export function TelegramGodModePanel({media}: {media: GlobalMedia}) {
  const [selected, setSelected] = useState<TelegramAudience>('FREE');
  const [snapshot, setSnapshot] = useState<TelegramPolicyOverview | null>(null);
  const [drafts, setDrafts] = useState<Partial<Record<TelegramAudience, TelegramContentPolicy>>>({});
  const [notices, setNotices] = useState<Partial<Record<TelegramAudience, Notice>>>({});
  const [ready, setReady] = useState(false), [busy, setBusy] = useState(false), [loadError, setLoadError] = useState('');
  const observed = useRef<TelegramPolicyOverview | null>(null), request = useRef(0);
  const saved = snapshot?.policies.find(p => p.audience === selected), draft = drafts[selected];
  const changed = !!saved && !!draft && !sameTelegramPolicy(saved, draft);
  const staleDraft = !!saved && !!draft && saved.version !== draft.version;
  const allowed = ready && !busy && !!saved && !!draft;
  const usage = snapshot?.media_usage.find(u => u.audience === selected);
  const prerequisites = snapshot?.prerequisites.find(p => p.audience === selected);
  const label = TELEGRAM_CHANNEL_NAMES[selected];

  const applySnapshot = useCallback((next: TelegramPolicyOverview) => {
    const previous = observed.current;
    setDrafts(current => Object.fromEntries(next.policies.map(policy => {
      const old = previous?.policies.find(p => p.audience === policy.audience), edit = current[policy.audience];
      return [policy.audience, edit && old && !sameTelegramPolicy(edit, old) ? edit : policy];
    })));
    observed.current = next; setSnapshot(next); setReady(true); setLoadError(''); setNotices({});
  }, []);

  const refresh = useCallback(async () => {
    const id = ++request.current; setBusy(true); setLoadError('');
    try {
      const next = readTelegramOverview(await telegramAdminAction('TELEGRAM_CONTENT_POLICY'));
      if (id !== request.current) return;
      applySnapshot(next);
    } catch (error) {
      if (id !== request.current) return;
      setReady(false); setLoadError(error instanceof Error ? error.message : 'Channel policies are unavailable.');
    } finally { if (id === request.current) setBusy(false); }
  }, [applySnapshot]);
  const invalidatePendingRequest = useCallback(() => { request.current++; }, []);
  useEffect(() => { void refresh(); return invalidatePendingRequest; }, [refresh, invalidatePendingRequest]);

  async function save(pause = false) {
    if (!allowed || !saved || !draft || staleDraft && !pause) return;
    const audience = selected, wanted = pause ? {...saved, enabled: false} : draft;
    if (!Number.isInteger(wanted.tp1_image_daily_cap) || wanted.tp1_image_daily_cap < 0 || wanted.tp1_image_daily_cap > 3) return;
    const id = ++request.current; setBusy(true); setNotices(current => ({...current, [audience]: undefined}));
    try {
      const result = await telegramAdminAction('SAVE_TELEGRAM_CONTENT_POLICY', {
        audience, expected_version: wanted.version, enabled: wanted.enabled,
        content: wanted.content, tp1_image_daily_cap: wanted.tp1_image_daily_cap,
      });
      if (result.state !== 'SAVED') throw Error('Channel policy save was not acknowledged.');
      const acknowledgement = readTelegramPolicy(result.policy);
      if (!sameTelegramPolicy(acknowledgement, wanted) || acknowledgement.version <= wanted.version) throw Error('Channel policy response did not confirm the requested change.');
      const next = readTelegramOverview(await telegramAdminAction('TELEGRAM_CONTENT_POLICY'));
      const readback = next.policies.find(p => p.audience === audience);
      if (!readback || readback.version < acknowledgement.version || !sameTelegramPolicy(readback, wanted)) throw Error('The requested policy could not be confirmed by readback. Refresh before changing this channel again.');
      if (id !== request.current) return;
      applySnapshot(next);
      setDrafts(current => ({...current, [audience]: pause && changed ? {...draft, enabled: false, version: readback.version} : readback}));
      setNotices(current => ({...current, [audience]: {error: false, text: pause
        ? `${TELEGRAM_CHANNEL_NAMES[audience]} sending policy paused and reloaded.${changed ? ' Your other draft changes remain unsaved.' : ''} An in-flight request cannot be retracted.`
        : `${TELEGRAM_CHANNEL_NAMES[audience]} policy saved and reloaded. Connection, approval and delivery checks still apply.`}}));
    } catch (error) {
      if (id !== request.current) return;
      setReady(false);
      setNotices(current => ({...current, [audience]: {error: true, text: `${error instanceof Error ? error.message : 'Channel change was not confirmed.'} Saved state is unverified; refresh before another change.`}}));
    } finally { if (id === request.current) setBusy(false); }
  }

  function toggle(key: TelegramContentKey, checked: boolean) {
    if (!draft) return;
    setDrafts(current => ({...current, [selected]: {...draft, content: {...draft.content, [key]: checked}}}));
  }
  function switchRow(key: TelegramContentKey, title: string) {
    const differs = !!saved && !!draft && saved.content[key] !== draft.content[key];
    return <label key={key} className={`flex min-h-16 items-center justify-between gap-4 rounded-xl border p-3 ${differs ? 'border-amber-500/50 bg-amber-500/5' : 'border-zinc-800 bg-zinc-950/40'}`}>
      <span className="min-w-0 text-sm"><span className="block font-medium">{title}</span><span className="mt-1 block text-xs text-zinc-400">{ready && saved ? `Saved: ${saved.content[key] ? 'On' : 'Off'}${differs ? ' · draft changed' : ''}` : 'Saved state unavailable'}</span></span>
      <input type="checkbox" role="switch" aria-label={`${title} — ${label}`} checked={draft?.content[key] ?? false} disabled={!allowed} onChange={event => toggle(key, event.target.checked)} className="h-5 w-5 shrink-0 accent-blue-500 disabled:opacity-40"/>
    </label>;
  }

  const imageState = !ready || !saved ? 'Saved image policy unavailable'
    : !saved.enabled ? 'Blocked by this channel’s master sending policy'
    : !saved.content.tp1_images || saved.tp1_image_daily_cap === 0 ? 'TP1 images paused for this channel'
    : !media.ready ? 'Global image approval is unavailable'
    : !media.enabled ? 'Blocked by the global result image gate'
    : !prerequisites ? 'Channel connection state is unavailable'
    : !prerequisites.channel_enabled || !prerequisites.channel_ready ? 'Channel connection is paused or unverified'
    : !usage ? 'Today’s image quota is unavailable'
    : usage.remaining === 0 ? 'Today’s TP1 image allowance is exhausted'
    : 'Policy allows TP1 images; each event still needs verified source and same-room text receipts';

  return <section aria-label="Telegram per-channel controls" className="space-y-5 rounded-2xl border border-blue-500/30 bg-blue-950/5 p-4 sm:p-6">
    <header className="flex flex-wrap items-start justify-between gap-4"><div className="max-w-3xl"><p className="text-xs font-semibold uppercase tracking-widest text-blue-300">Telegram God Mode</p><h3 className="mt-2 text-2xl font-bold">Choose what each channel receives</h3><p className="mt-3 text-sm leading-6 text-zinc-400">Control each message type independently. These policies allow or pause delivery; they do not activate the scanner, verify a channel, approve spending or prove a message was sent.</p></div><button className={button} disabled={busy} onClick={() => void refresh()}>{busy ? 'Checking saved policies…' : 'Refresh saved policies'}</button></header>
    {loadError && <p role="alert" className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-100">{loadError} Controls stay disabled until a confirmed policy is available.</p>}
    <p className="text-xs leading-6 text-zinc-400">Combined posts need every included category enabled. For example, an education post with a VIP invitation needs both Education and Promotions. Muting either pauses the complete combined post.</p>
    <div role="tablist" aria-label="Channel policy scope" className="grid grid-cols-2 gap-2 lg:grid-cols-4">{TELEGRAM_AUDIENCES.map(audience => <button type="button" role="tab" aria-selected={selected === audience} key={audience} onClick={() => setSelected(audience)} className={`${button} ${selected === audience ? 'border-blue-500 bg-blue-600 text-white' : 'bg-zinc-950 text-zinc-300'}`}>{TELEGRAM_CHANNEL_NAMES[audience]}{snapshot?.policies.find(p => p.audience === audience) && drafts[audience] && !sameTelegramPolicy(snapshot.policies.find(p => p.audience === audience)!, drafts[audience]!) && <span aria-label="Unsaved draft" className="ml-2 text-amber-200">●</span>}</button>)}</div>
    <div role="tabpanel" aria-label={`${label} policy`} className="space-y-5">
      <div className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-900/70 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3"><div><h4 className="font-semibold">{label}</h4><p data-testid="channel-saved-state" className="mt-2 text-sm">{!ready || !saved ? 'Saved sending policy unavailable' : saved.enabled ? 'Saved master policy: sending allowed' : 'Saved master policy: paused'}</p><p className="mt-1 text-xs text-zinc-400">{snapshot && ready ? `Observed ${time(snapshot.observed_at)} · revision ${saved?.version}` : 'A default form is not a saved policy.'}</p></div><span className={`rounded-full px-3 py-1 text-xs ${changed ? 'bg-amber-500/15 text-amber-200' : 'bg-zinc-800 text-zinc-300'}`}>{changed ? `Unsaved changes for ${label}` : ready ? 'No unsaved changes' : 'Not verified'}</span></div>
        {prerequisites && ready && <p className="text-xs leading-6 text-zinc-400">Channel connection: {prerequisites.channel_enabled && prerequisites.channel_ready ? 'saved and verified' : 'paused or needs verification'}. Editorial approval: {prerequisites.editorial_enabled && prerequisites.editorial_valid_until && Date.parse(prerequisites.editorial_valid_until) > Date.now() ? `valid until ${time(prerequisites.editorial_valid_until)}` : 'paused or expired'}. These are saved prerequisites, not a live delivery test.</p>}
        <label className="flex min-h-11 items-center justify-between gap-4 text-sm font-medium"><span>Master sending policy <span className="ml-1 font-normal text-zinc-400">(draft)</span></span><input type="checkbox" role="switch" aria-label={`Master sending — ${label}`} checked={draft?.enabled ?? false} disabled={!allowed} onChange={event => draft && setDrafts(current => ({...current, [selected]: {...draft, enabled: event.target.checked}}))} className="h-5 w-5 accent-blue-500 disabled:opacity-40"/></label>
        <div className="flex flex-wrap gap-3"><button className={button} disabled={!allowed || !saved?.enabled} onClick={() => void save(true)}>Pause this channel now</button>{selected !== 'ADMIN' && <button className={button} disabled={!allowed} onClick={() => {if (saved) {setDrafts(current => ({...current, [selected]: telegramBusyDayPolicy(saved)}));setNotices(current => ({...current, [selected]: {error: false, text: 'Busy-day preset staged. Optional posts and result images are off in this draft; saved signal and management settings are retained. Review and save this channel.'}}));}}}>Stage busy-day preset</button>}</div>
      </div>
      {notices[selected] && <p role={notices[selected]?.error ? 'alert' : 'status'} className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-100">{notices[selected]?.text}</p>}
      {staleDraft && ready && <p role="alert" className="text-sm text-amber-200">The saved revision changed while this draft was open. Discard this draft and apply your changes to the latest policy.</p>}
      {selected === 'ADMIN' ? <div className="space-y-3"><p className="text-sm leading-6 text-zinc-400">Stop outcomes arrive here so you can add your personal follow-up publicly. Verified SL images reply to the Admin outcome text. Operational alerts and this channel’s master policy must also be on. Private customer execution messages keep their own settings.</p><div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{switchRow('admin_alerts', 'Operational alerts')}{switchRow('stop_loss', 'SL outcome text')}{switchRow('result_images', 'SL outcome images')}</div></div> : <>
        <p className="rounded-xl border border-zinc-800 p-3 text-sm leading-6 text-zinc-300">Stop outcomes go to Private admin for your personal follow-up. Original signals still show their SL, and recaps keep the complete outcome record.</p>
        {groups.map(group => <section key={group.title} className="space-y-3"><div><h4 className="font-semibold">{group.title}</h4><p className="mt-1 text-xs leading-5 text-zinc-400">{group.description}</p></div><div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{group.items.map(([key, title]) => switchRow(key, title))}</div></section>)}
        <section className="space-y-3 rounded-xl border border-zinc-800 p-4"><h4 className="font-semibold">Result images · {label}</h4><p className="text-xs leading-6 text-zinc-400">Branded images report verified targets and reply to the original signal. They do not claim account profit. Signals and watch updates remain text; stop outcomes go only to Private admin.</p><div className="grid gap-3 sm:grid-cols-2">{switchRow('tp1_images', 'TP1 images')}{switchRow('result_images', 'TP2 images')}<label className="text-sm">TP1 image cap per Nairobi day<input aria-label={`TP1 image daily cap — ${label}`} type="number" min="0" max="3" step="1" value={draft && Number.isFinite(draft.tp1_image_daily_cap) ? draft.tp1_image_daily_cap : ''} disabled={!allowed} onChange={event => draft && setDrafts(current => ({...current, [selected]: {...draft, tp1_image_daily_cap: event.target.value === '' ? NaN : Number(event.target.value)}}))} className="mt-2 block min-h-11 w-full rounded-lg border border-zinc-700 bg-zinc-950 p-2 disabled:opacity-40"/><span className="mt-1 block text-xs text-zinc-400">0–3 TP1 images per channel, resetting at midnight EAT. Zero pauses TP1 images. TP2 images use their separate switch.</span></label></div>
          {draft && (!Number.isInteger(draft.tp1_image_daily_cap) || draft.tp1_image_daily_cap < 0 || draft.tp1_image_daily_cap > 3) && <p role="alert" className="text-sm text-amber-200">Choose a whole-number image cap from 0 to 3.</p>}
          <p data-testid="tp1-image-effective-state" className="text-sm text-blue-200">{imageState}</p><p className="text-xs text-zinc-400">{ready && usage ? `${usage.day} EAT · consumed image slots: ${usage.used} / ${usage.cap} · remaining: ${usage.remaining}` : 'Today’s image usage is unavailable.'} Reserved or uncertain sends are not a confirmed delivered-photo count. Policies mapped to the same physical Telegram room share its daily allowance.</p>
        </section>
      </>}
      <div className="flex flex-wrap items-center gap-3 border-t border-zinc-800 pt-4"><button className="min-h-11 rounded-lg bg-blue-600 px-5 py-2 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-40" disabled={!allowed || !changed || staleDraft || !draft || !Number.isInteger(draft.tp1_image_daily_cap) || draft.tp1_image_daily_cap < 0 || draft.tp1_image_daily_cap > 3} onClick={() => void save()}>Save this channel policy</button><button className={button} disabled={!allowed || !changed && !staleDraft} onClick={() => saved && setDrafts(current => ({...current, [selected]: saved}))}>Discard this channel draft</button><p className="text-xs text-zinc-400">Only {label} is changed by these controls.</p></div>
    </div>
    <section className="space-y-3 border-t border-zinc-800 pt-5"><h4 className="font-semibold">Global result image gate</h4><p className="text-sm leading-6 text-zinc-400">Enable this gate to allow result images. Each channel’s image switches still apply, and TP1 remains limited to three images per EAT day. This does not activate signal scanning or trading.</p><p className="text-sm">Saved global image approval: <strong>{!media.ready ? 'Unavailable' : media.enabled ? 'Enabled' : 'Paused'}</strong></p><button disabled={media.busy || !media.ready} onClick={async () => {if (await media.onToggle()) await refresh();}} className={button}>{!media.ready ? 'Image setting unavailable' : media.enabled ? 'Pause result images' : 'Enable result images'}</button></section>
  </section>;
}
