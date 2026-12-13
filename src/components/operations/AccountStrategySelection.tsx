import { useCallback, useEffect, useRef, useState } from 'react';
import { EXPANDED_GROWTH_20_ID } from '../../../supabase/functions/_shared/crypto-expanded-growth';
import { isExecutionCandidateSelection, isRetiredCryptoExecutionSelection } from '../../../supabase/functions/_shared/execution-strategy-selection';
import { executionCandidatePresets, executionStrategyPresets, executionStrategyDisplayName, executionStrategyEvidence } from '../../../supabase/functions/_shared/execution-strategy-presets';
import { useAuth } from '../../contexts/AuthContext';
import { supabase, isSupabaseClientEnabled } from '../../lib/supabase';
import { adminRequestError } from '../../lib/adminRequestError';
import { accountStrategyAuthorityKey, accountStrategyAuthorityState, requestAccountStrategyAuthority, type AccountStrategyObservation } from '../../lib/accountStrategyAuthority';
import { GoldTurboControls } from './GoldTurboControls';

type Account = { id: string; customer_id: string; provider: string; environment: string; account_mode?: string; policy_overrides: Record<string, unknown> };

export function AccountStrategySelection({ account, onSaved }: { account: Account; onSaved: () => Promise<void> }) {
  const { session, isAdmin } = useAuth();
  const configuration = account.policy_overrides?.policy_configuration as { allowedStrategies?: string[] } | undefined;
  const trialProfile = account.policy_overrides?.owner_crypto_personal_trial as { strategy_lineup?: string[]; risk_pct?: number } | undefined;
  const hasTrialProfile = Boolean(trialProfile);
  const hasPrivateTrial = hasTrialProfile || Boolean(account.policy_overrides?.owner_forex_phase3_trial);
  const [replacePrivateTrial, setReplacePrivateTrial] = useState(false);
  const [trial, setTrial] = useState(hasTrialProfile);
  const [trialRisk, setTrialRisk] = useState(String(trialProfile?.risk_pct ?? (account.environment === 'live' ? .25 : 1)));
  const initial = trial ? trialProfile?.strategy_lineup ?? [] : configuration?.allowedStrategies ?? [];
  const initialKey = JSON.stringify(initial);
  const [selected, setSelected] = useState(initial);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState('');
  const authorityKey = accountStrategyAuthorityKey(account, session?.user.id ?? null);
  const enabled = Boolean(session && isAdmin && isSupabaseClientEnabled && !account.policy_overrides?.ai_execution);
  const generation = useRef(0);
  const mutationGeneration = useRef(0);
  const invalidate = useCallback(() => { generation.current++; mutationGeneration.current++; }, []);
  const [read, setRead] = useState<{ key: string; observation: AccountStrategyObservation | null; loading: boolean; error: string | null }>({ key: authorityKey, observation: null, loading: enabled, error: null });
  const [now, setNow] = useState(Date.now);

  // Read retries never reset the draft; account changes and saved selections do.
  useEffect(() => { setSelected(JSON.parse(initialKey) as string[]); setNotice(''); }, [authorityKey, initialKey]);
  useEffect(() => { setReplacePrivateTrial(false); setPending(false); }, [authorityKey, hasPrivateTrial]);
  useEffect(() => {
    setTrial(hasTrialProfile);
    setTrialRisk(String(trialProfile?.risk_pct ?? (account.environment === 'live' ? .25 : 1)));
  }, [authorityKey, account.environment, trialProfile?.risk_pct, hasTrialProfile]);

  const refresh = useCallback(async () => {
    const run = ++generation.current;
    if (!enabled) {
      setRead({ key: authorityKey, observation: null, loading: false, error: 'Sign in as an administrator with a connected backend to load this account’s strategy availability.' });
      return;
    }
    setRead(previous => ({ key: authorityKey, observation: previous.key === authorityKey ? previous.observation : null, loading: true, error: null }));
    try {
      const observation = await requestAccountStrategyAuthority(async signal => {
        const { data, error } = await supabase.functions.invoke('phase-h-authority', { body: {
          action: 'admin_strategy_choices', customer_id: account.customer_id, execution_account_id: account.id,
        }, signal });
        if (error || data?.state !== 'LOADED') throw new Error(await adminRequestError(data, error));
        return data;
      });
      if (run === generation.current) { setNow(Date.now()); setRead({ key: authorityKey, observation, loading: false, error: null }); }
    } catch (error) {
      if (run === generation.current) setRead(previous => ({ key: authorityKey, observation: previous.key === authorityKey ? previous.observation : null, loading: false, error: error instanceof Error ? error.message : 'Strategy availability could not be loaded. Retry after checking the backend.' }));
    }
  }, [authorityKey, enabled, account.customer_id, account.id]);
  useEffect(() => { void refresh(); return invalidate; }, [refresh, invalidate]);
  // Age the observation locally; an unavailable backend is only retried explicitly.
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 30_000); return () => window.clearInterval(timer); }, []);

  const current = read.key === authorityKey ? read : { observation: null, loading: enabled, error: null };
  const authorityState = accountStrategyAuthorityState(current.observation, current.loading, current.error, now);
  const authorityCurrent = enabled && authorityState === 'CURRENT';
  const release = current.observation?.authority;
  const mode = account.account_mode ?? (account.provider.toUpperCase() === 'MT5_PROP' ? 'PROP_EVALUATION' : 'PERSONAL');
  const crypto = ['BINANCE', 'BYBIT'].includes(account.provider.toUpperCase());
  const choices = (trial ? release?.trialChoices ?? [] : release?.choices ?? []).filter(choice => !isRetiredCryptoExecutionSelection(choice.id));
  const reviewed = choices.filter(choice => executionStrategyEvidence(choice.id));
  const other = choices.filter(choice => !executionStrategyEvidence(choice.id));
  const isUnreleased = (id: string) => !trial && isExecutionCandidateSelection(id) && !release?.releasedIds.includes(id) && !release?.ownerApprovedIds.includes(id);
  const presets = trial ? choices.map(choice => ({ id: choice.id, label: choice.label, ids: [choice.id] })) : [
    ...executionStrategyPresets(account.provider, account.environment, mode, release?.ownerApprovedIds ?? []),
    ...choices.filter(choice => release?.ownerApprovedIds.includes(choice.id)).map(choice => ({ id: 'owner-approved:' + choice.id, label: choice.label + ' · owner-approved', ids: [choice.id] })),
    ...executionCandidatePresets(account.provider, mode, choices.filter(choice => release?.releasedIds.includes(choice.id)).map(choice => choice.id), account.environment),
  ].filter(preset => preset.ids.every(id => choices.some(choice => choice.id === id) && !isUnreleased(id)));
  const retired = selected.filter(isRetiredCryptoExecutionSelection);
  const unavailableSelection = selected.filter(id => !choices.some(choice => choice.id === id));
  const invalidRisk = trial && (!Number.isFinite(Number(trialRisk)) || Number(trialRisk) < .1 || Number(trialRisk) > (account.environment === 'live' ? .25 : 2));
  const canSave = authorityCurrent && !pending && selected.length > 0 && !selected.some(isUnreleased) && !retired.length && !unavailableSelection.length && !invalidRisk && (!trial || release?.trialAvailable);
  const requireCurrentAuthority = () => {
    if (enabled && accountStrategyAuthorityState(current.observation, current.loading, current.error) === 'CURRENT') return true;
    setNotice('Refresh current strategy availability before saving this account. Your draft is retained.');
    return false;
  };
  const save = async () => {
    if (!requireCurrentAuthority() || !canSave) return;
    const run = ++mutationGeneration.current;
    setPending(true); setNotice('');
    try {
      const { data, error } = await supabase.functions.invoke('phase-h-authority', { body: {
        action: 'admin_account_strategies', customer_id: account.customer_id, execution_account_id: account.id,
        expected_strategies: configuration?.allowedStrategies ?? [], strategies: selected,
        ...(trial ? { owner_trial: true, risk_pct: Number(trialRisk) } : { replace_private_trial: replacePrivateTrial }),
      } });
      if (error || data?.state !== 'SAVED') throw new Error(await adminRequestError(data, error));
      if (run !== mutationGeneration.current) return;
      await onSaved();
      if (run === mutationGeneration.current) setNotice('Strategy selection saved for this account. Start execution from account controls when ready.');
    } catch (error) {
      if (run === mutationGeneration.current) setNotice(error instanceof Error ? error.message : 'Strategy selection was not saved.');
    } finally { if (run === mutationGeneration.current) setPending(false); }
  };
  const applyDefault = async () => {
    if (trial || pending || !requireCurrentAuthority()) return;
    const run = ++mutationGeneration.current;
    setPending(true); setNotice('');
    try {
      const { data, error } = await supabase.functions.invoke('phase-h-authority', { body: {
        action: 'admin_apply_tier_preset', customer_id: account.customer_id, execution_account_id: account.id,
        expected_strategies: configuration?.allowedStrategies ?? [], replace_private_trial: replacePrivateTrial,
      } });
      if (error || data?.state !== 'SAVED') throw new Error(await adminRequestError(data, error));
      if (run !== mutationGeneration.current) return;
      await onSaved();
      if (run === mutationGeneration.current) setNotice('Default tier selection saved for this account. New entries remain paused.');
    } catch (error) {
      if (run === mutationGeneration.current) setNotice(error instanceof Error ? error.message : 'Default preset was not saved.');
    } finally { if (run === mutationGeneration.current) setPending(false); }
  };
  const toggle = (id: string, checked: boolean) => setSelected(previous => checked ? [...new Set([...previous, id])] : previous.filter(value => value !== id));

  if(account.policy_overrides?.ai_execution)return <section aria-label="Account signal source" className="mt-5 rounded border border-cyan-900 p-4 text-sm"><b>Signal source: AI-generated only</b><p className="mt-1 text-zinc-400">The account brain selects from original AI opportunities. Use the AI account controls for watched assets, capital and objectives.</p></section>;
  return <section aria-label="Account strategy selection" className="mt-6 rounded-lg border border-zinc-700 p-4">
    <h3 className="font-semibold">{crypto ? mode === 'PERSONAL' ? 'Crypto Personal · configurations' : 'Crypto Prop · configurations' : 'Strategy deployment for this account'}</h3>
    <p className="mt-2 break-words text-xs text-zinc-400">Selection changes apply to account {account.id} only.</p>
    <div className="mt-3 rounded border border-cyan-900 p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-3"><p role="status">{authorityState === 'LOADING' ? 'Checking current strategy availability…' : authorityState === 'UNAVAILABLE' ? 'Strategy availability unavailable' : authorityState === 'STALE' ? 'Previous strategy availability · refresh required' : `Customer availability: ${release!.ownerApprovedIds.length} owner-approved configurations for this account mode and environment`}</p>
        <button type="button" disabled={current.loading || pending || !enabled} onClick={() => void refresh()} className="rounded border border-zinc-600 px-3 py-2 text-xs disabled:opacity-40">{current.loading ? 'Checking…' : current.error ? 'Retry strategy availability' : 'Refresh strategy availability'}</button></div>
      {current.error && <p role="alert" className="mt-2 text-amber-200">{current.error} Your draft is retained.</p>}
      {current.observation && <p className="mt-2 text-xs text-zinc-400">Last checked {new Date(current.observation.checkedAt).toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' })} EAT. {authorityState === 'STALE' && 'Refresh before saving.'}</p>}
      <p className="mt-2 text-xs text-zinc-400">Availability comes from the current account, provider, environment and release permissions. Owner approval records external testing reported by the owner; research results remain historical. Saving a selection keeps new entries paused.</p>
    </div>
    {hasPrivateTrial && <label className="mt-3 block rounded border border-amber-800 p-3 text-sm"><input type="checkbox" checked={replacePrivateTrial} disabled={pending} onChange={event => { setReplacePrivateTrial(event.target.checked); setTrial(event.target.checked ? false : hasTrialProfile); setSelected([]); }}/> Replace this private trial with the approved customer selection when saved. New entries stay paused; unresolved execution must be settled first.</label>}
    {release?.trialAvailable && <div className="mt-3 space-y-2 rounded border border-cyan-700 p-3 text-sm"><label className="flex items-center gap-2"><input type="checkbox" checked={trial} disabled={pending || hasTrialProfile} onChange={event => { setTrial(event.target.checked); setSelected([]); }}/> Owner strategy trial (no profitability-release requirement)</label>{trial && <><p className="text-xs text-zinc-400">Uses native Bybit orders, account-specific selection, hard risk limits and protection. Live accounts need explicit bounded consent and protected demo settlement for the selected strategy IDs. No profitability is claimed.</p><label className="block">Risk per trade (%)<input className="ml-2 rounded bg-zinc-900 p-2" type="number" min="0.1" max={account.environment === 'live' ? .25 : 2} step="0.05" value={trialRisk} disabled={pending} onChange={event => setTrialRisk(event.target.value)}/></label></>}</div>}
    {!trial && crypto && mode === 'PERSONAL' && <div className="mt-3 rounded border border-zinc-700 p-3 text-sm"><p className="font-medium">Historical research candidate: H4 pullback · 20 assets</p><p className="mt-1 text-xs text-zinc-400">One strategy. Hourly proxy: 2025 +73.05%, Jan–Oct 2026 +17.19%; adverse costs +58.95% and +14.53%. Compared at 1% modeled entry risk and two slots. These are not live returns.</p><p className="mt-1 text-xs text-amber-200">{!authorityCurrent ? 'Refresh current account availability to inspect selection permission.' : release?.ownerApprovedIds.includes(EXPANDED_GROWTH_20_ID) ? 'Owner-approved for customer selection. Account permissions and risk limits apply.' : release?.releasedIds.includes(EXPANDED_GROWTH_20_ID) ? 'Measured release present. Account permissions and risk limits apply.' : 'This configuration is not currently available for this account.'}</p></div>}
    {retired.length > 0 && <p className="mt-2 text-xs text-amber-200">This account has a retired Turbo selection. Choose a retained configuration or <button type="button" disabled={pending} className="underline" onClick={() => setSelected(selected.filter(id => !isRetiredCryptoExecutionSelection(id)))}>remove retired selection</button>. Existing trades are not changed by editing this draft.</p>}
    {authorityCurrent && unavailableSelection.length > 0 && <p className="mt-2 break-words text-xs text-amber-200">Draft selections unavailable for this account: {unavailableSelection.join(', ')}. Choose an available configuration before saving.</p>}
    <p className="mt-2 text-xs leading-6 text-zinc-400">Choose a preset or individual configurations from this account’s current availability. Presets replace the draft selection and keep account risk settings. Default tier selections follow the current server configuration. Saving pauses new entries until you start this account again. Shared source activation is in Command Center.</p>
    <button disabled={trial || pending || !authorityCurrent} type="button" onClick={() => void applyDefault()} className="mt-3 rounded border border-cyan-700 p-2 text-sm disabled:opacity-40">Apply default account tier preset</button>
    <label className="mt-3 block text-sm">Choose a configuration<select aria-label="Strategy configuration" value="" disabled={pending || !presets.length} onChange={event => { const preset = presets.find(item => item.id === event.target.value); if (preset) setSelected([...preset.ids]); }} className="mt-1 block w-full rounded border border-zinc-700 bg-zinc-900 p-2"><option value="">{presets.length ? 'Select a configuration' : authorityCurrent ? 'No eligible configuration available' : 'Current availability required'}</option>{presets.map(preset => <option key={preset.id} value={preset.id}>{preset.label} · {preset.ids.length}</option>)}</select></label>
    <fieldset disabled={pending} className="mt-4 grid gap-3 sm:grid-cols-2"><legend className="mb-2 text-sm">Reviewed configurations · {selected.length} selected</legend>{reviewed.map(choice => {
      const review = executionStrategyEvidence(choice.id)!;
      return <label key={choice.id} className="rounded border border-zinc-700 p-3 text-sm"><span className="flex items-start gap-2"><input type="checkbox" checked={selected.includes(choice.id)} onChange={event => toggle(choice.id, event.target.checked)}/><span>{executionStrategyDisplayName(choice.id, choice.label)}</span></span><span className="mt-2 block text-xs leading-5 text-zinc-400">{review.periods.map(period => <span key={period.reportSha256} className="block">{period.start.slice(0, 10)} → {period.end.slice(0, 10)} · net {period.metrics.netReturnPct.toFixed(2)}% · DD {period.metrics.maximumDrawdownPct.toFixed(2)}% · {period.metrics.closedTrades} closed · risk {period.riskPct}%</span>)}</span></label>;
    })}</fieldset>
    {reviewed.length > 0 && <p className="mt-3 text-xs leading-5 text-zinc-400">Historical results use the displayed period and risk. Target R describes the planned reward, not realized returns. Combining selections has different exposure. Current release permissions, provider compatibility and account limits apply to each order.</p>}
    {other.length > 0 && <details className="mt-4 rounded border border-zinc-800 p-3"><summary className="cursor-pointer text-sm">Other configurations · {selected.filter(id => other.some(choice => choice.id === id)).length} selected</summary><fieldset disabled={pending} className="mt-3 grid gap-3 sm:grid-cols-2">{other.map(choice => <label key={choice.id} className="text-sm"><input type="checkbox" disabled={isUnreleased(choice.id) && !selected.includes(choice.id)} checked={selected.includes(choice.id)} onChange={event => toggle(choice.id, event.target.checked)}/> {choice.label}{choice.demoOnly && account.environment !== 'live' && <span className="ml-2 text-xs text-zinc-400">{isExecutionCandidateSelection(choice.id) ? release?.ownerApprovedIds.includes(choice.id) ? 'Owner-approved · external test reported' : release?.releasedIds.includes(choice.id) ? 'Measured demo release' : 'Release authority required' : 'Historical hourly reference'}</span>}</label>)}</fieldset></details>}
    <button disabled={!canSave} onClick={() => void save()} className="mt-4 rounded bg-cyan-700 px-4 py-2 text-sm disabled:opacity-40">{pending ? 'Saving…' : 'Save selected strategies'}</button>
    <GoldTurboControls account={account} onSaved={onSaved}/>
    {notice && <p role="status" className="mt-3 text-sm text-cyan-200">{notice}</p>}
  </section>;
}
