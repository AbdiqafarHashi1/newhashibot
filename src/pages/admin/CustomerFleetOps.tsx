import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';
import { AdminLayout } from '../../components/layout/AdminLayout';
import { AccountSnapshot } from '../../components/operations/AccountSnapshot';
import { AccountTradingControls, type TradingControlAccount } from '../../components/operations/AccountTradingControls';
import { AccountStrategySelection } from '../../components/operations/AccountStrategySelection';
import { phaseHApi } from '../../lib/phaseHApi';
import { supabase } from '../../lib/supabase';
import { isOwnerPreview } from '../../lib/ownerPreview/state';
import { accountEntryState, accountFirmRules, accountStage, executionWorkspace, fleetQueryFilters, fleetScope, tradingWorkspaces } from '../../lib/adminModeWorkspace';

type FleetAccount = TradingControlAccount & {
  display_label: string; environment: string; account_mode: string; provider_health: string;
  execution_enabled: boolean; runtime_control: string; phase_h_asset_class: string | null;
  phase_h_readiness: string | null; last_synchronized_at: string | null;
};
const columns = 'id,customer_id,display_label,provider,environment,account_mode,provider_health,execution_enabled,runtime_control,policy_overrides,phase_h_asset_class,phase_h_readiness,last_synchronized_at';
const pageSize = 50;
const field = 'mt-1 block w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm';

export default function CustomerFleetOps() {
  const [params, setParams] = useSearchParams(), scope = fleetScope(params), scopeKey = params.toString();
  const [observation, setObservation] = useState<{ key: string; rows: FleetAccount[] }>({ key: '', rows: [] }), [selectedId, setSelectedId] = useState(scope.account);
  const [filter, setFilter] = useState(params.get('preset') ?? ''), [page, setPage] = useState(0);
  const [busy, setBusy] = useState(true), [error, setError] = useState(''), [stopping, setStopping] = useState('');
  const [notice, setNotice] = useState<{ account: string; text: string } | null>(null);
  const generation = useRef(0), request = useRef<AbortController | null>(null);
  const viewKey = `${page}:${scopeKey}`, currentView = useRef(viewKey);
  currentView.current = viewKey;
  const rows = observation.key === viewKey ? observation.rows : [];

  const load = useCallback(async () => {
    if (currentView.current !== `${page}:${scopeKey}`) return false;
    const current = fleetScope(new URLSearchParams(scopeKey)), run = ++generation.current;
    request.current?.abort(); const controller = new AbortController(); request.current = controller;
    setBusy(true); setError('');
    try {
      if (current.error) throw new Error(current.error);
      let query = supabase.from('execution_accounts_safe').select(columns);
      const filters = fleetQueryFilters(current);
      for (const [key, value] of filters.eq) query = query.eq(key, value);
      for (const [key, values] of filters.inside) query = query.in(key, values);
      if (filters.market) query = query.or(filters.market);
      const result = await query.order('id').range(page * pageSize, page * pageSize + pageSize - 1).abortSignal(controller.signal);
      if (run !== generation.current || controller.signal.aborted) return false;
      if (result.error || !Array.isArray(result.data)) throw new Error('Trading accounts could not be loaded. Check the backend connection, then retry.');
      setObservation({key:`${page}:${scopeKey}`,rows:result.data as FleetAccount[]}); return true;
    } catch (cause) {
      if (run === generation.current && !controller.signal.aborted) {
        setObservation({key:`${page}:${scopeKey}`,rows:[]}); setError(cause instanceof Error ? cause.message : 'Trading accounts could not be loaded.');
      }
      return false;
    } finally { if (run === generation.current && !controller.signal.aborted) setBusy(false); }
  }, [page, scopeKey]);
  const cancelRead = useCallback(() => { generation.current++; request.current?.abort(); }, []);
  useEffect(() => { void load(); return cancelRead; }, [load, cancelRead]);
  useEffect(() => { setSelectedId(fleetScope(new URLSearchParams(scopeKey)).account); setNotice(null); }, [scopeKey]);
  const selected = rows.find(row => row.id === selectedId);
  const visible = rows.filter(row => [row.display_label, row.provider, row.account_mode, accountFirmRules(row).firm_profile, accountFirmRules(row).firm_name, accountStage(row)].join(' ').toLowerCase().includes(filter.trim().toLowerCase()));

  function changeScope(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (value === 'ALL' || !value) next.delete(key); else next.set(key, value);
    next.delete('account'); if (key === 'mode') next.delete('stage');
    setPage(0); setSelectedId(''); setNotice(null); setParams(next);
  }
  async function saved() {
    if (!await load()) throw new Error('The server accepted the change, but the refreshed account could not be loaded. Refresh before another change.');
  }
  async function control(account: FleetAccount, action: 'PAUSE_NEW_ENTRIES' | 'START') {
    if (stopping) return;
    setStopping(account.id); setNotice(null);
    try {
      const result = await phaseHApi.control(account.id, action);
      if (result.state !== 'RECORDED') throw new Error(result.reason ?? 'Request declined.');
      const refreshed = await load();
      const confirmed = action === 'START' ? 'Start request recorded for this account. Current account, provider and protection checks still govern every entry.' : 'New entries paused for this account. Existing positions remain managed.';
      setNotice({ account: account.id, text: refreshed ? confirmed : 'Account control was recorded. Refresh to read the current state.' });
    } catch (cause) {
      setNotice({ account: account.id, text: cause instanceof Error ? cause.message.replaceAll('_', ' ') : 'The account control could not be confirmed.' });
    } finally { setStopping(''); }
  }

  return <AdminLayout><div className="mx-auto max-w-7xl space-y-5 pb-10">
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div><p className="text-xs font-semibold uppercase tracking-widest text-blue-400">Trading modes</p><h1 className="mt-2 text-3xl font-bold">Prop &amp; Execution Fleet</h1><p className="mt-2 max-w-3xl text-sm leading-6 text-zinc-400">Control each account's strategies, risk, firm program and execution. Saved configuration, permission and a request to start remain separate.</p></div>
      <Link to={scope.customer ? `/admin/providers?customer=${encodeURIComponent(scope.customer)}` : '/admin/providers'} className="rounded-xl bg-blue-500 px-4 py-2.5 text-sm font-semibold">Providers &amp; onboarding</Link>
    </header>
    <nav aria-label="Execution workspaces" className="flex flex-wrap gap-2">
      {[{ id: 'ALL', title: 'All execution' }, ...tradingWorkspaces.filter(w => w.family === 'Execution')].map(mode => <button key={mode.id} aria-pressed={scope.mode === mode.id} onClick={() => changeScope('mode', mode.id)} className={`rounded-xl border px-3 py-2.5 text-sm ${scope.mode === mode.id ? 'border-blue-500 bg-blue-500/15 text-blue-200' : 'border-zinc-700 text-zinc-400'}`}>{mode.title}</button>)}
    </nav>
    {(scope.customer || scope.account) && <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-800/50 bg-blue-950/20 p-3 text-xs"><span className="break-all">{scope.customer ? `Customer ${scope.customer}` : 'Selected account'}{scope.account ? ` · Account ${scope.account}` : ''}</span><button className="font-semibold text-blue-300" onClick={() => { const next = new URLSearchParams(params); next.delete('customer'); next.delete('account'); setPage(0); setParams(next); }}>Clear customer / account scope</button></div>}
    <section aria-label="Fleet filters" className="grid gap-3 rounded-2xl border border-zinc-800 p-4 sm:grid-cols-2 lg:grid-cols-4">
      <label className="text-xs text-zinc-400">Provider<select aria-label="Fleet provider" className={field} value={scope.provider} onChange={event => changeScope('provider', event.target.value)}>{['ALL', 'BINANCE', 'BYBIT', 'MT5'].map(value => <option key={value} value={value}>{value === 'ALL' ? 'All providers' : value}</option>)}</select></label>
      <label className="text-xs text-zinc-400">Environment<select aria-label="Fleet environment" className={field} value={scope.environment} onChange={event => changeScope('environment', event.target.value)}>{['ALL', 'demo', 'testnet', 'live'].map(value => <option key={value} value={value}>{value === 'ALL' ? 'All environments' : value}</option>)}</select></label>
      <label className="text-xs text-zinc-400">Account stage<select aria-label="Fleet stage" className={field} value={scope.stage} onChange={event => changeScope('stage', event.target.value)}><option value="ALL">All stages</option><option value="PERSONAL">Personal</option><option value="PROP_EVALUATION">Evaluation / Verification</option><option value="PROP_FUNDED">Funded</option><option value="PROP_INSTANT">Instant</option></select></label>
      <label className="text-xs text-zinc-400">Search this page<input aria-label="Filter accounts" value={filter} onChange={event => setFilter(event.target.value)} placeholder="Name, provider or firm" className={field}/></label>
    </section>
    <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-zinc-400"><span>Mode, provider, environment and customer scope apply before pagination. Name and firm search applies to the displayed page.</span><button onClick={() => void load()} disabled={busy} className="inline-flex items-center gap-2 rounded-lg border border-zinc-700 px-3 py-2 disabled:opacity-50"><RefreshCw size={13} className={busy ? 'animate-spin' : ''}/>Refresh accounts</button></div>
    {error && <p role="alert" className="rounded-xl border border-amber-800/50 bg-amber-950/20 p-4 text-sm text-amber-200">{error}</p>}
    <div className="overflow-x-auto rounded-2xl border border-zinc-800" aria-busy={busy}>
      <table className="w-full text-left text-sm"><thead className="bg-zinc-900 text-zinc-400"><tr>{['Account', 'Mode & stage', 'Provider', 'Firm / program', 'Control state', 'Provider health'].map(label => <th key={label} className="whitespace-nowrap px-4 py-3 font-medium">{label}</th>)}</tr></thead><tbody>{visible.map(row => {
        const rules = accountFirmRules(row), mode = tradingWorkspaces.find(w => w.id === executionWorkspace(row));
        return <tr key={row.id} className={`border-t border-zinc-800 ${selectedId === row.id ? 'bg-blue-500/10' : ''}`}>
          <td className="p-4"><button disabled={busy} aria-pressed={selectedId === row.id} className="text-left font-semibold text-blue-300 disabled:opacity-50" onClick={() => { setSelectedId(row.id); setNotice(null); }}>{row.display_label || row.provider}</button></td>
          <td className="p-4"><span className="block whitespace-nowrap">{mode?.title ?? row.account_mode}</span><span className="text-xs text-zinc-400">{accountStage(row)}</span></td>
          <td className="whitespace-nowrap p-4">{rules.firm_profile === 'BREAKOUT_1STEP_MANUAL' ? 'Breakout Telegram' : row.provider.toUpperCase()}<span className={`mt-1 block text-xs ${row.environment === 'live' ? 'text-amber-300' : 'text-zinc-400'}`}>{row.environment.toUpperCase()}</span></td>
          <td className="p-4 text-xs">{String(rules.firm_profile ?? rules.program_id ?? rules.firm_name ?? 'Personal policy')}</td>
          <td className="p-4 text-xs">{accountEntryState(row)}</td><td className="p-4 text-xs">{row.provider_health || 'Unknown'}<span className="mt-1 block text-zinc-500">{row.phase_h_readiness || 'Readiness not assessed'}</span></td>
        </tr>;
      })}</tbody></table>
      {!visible.length && <p role="status" className="p-4 text-sm text-zinc-400">{busy ? 'Loading accounts…' : error ? 'Account data is unavailable.' : 'No matching accounts in this scope.'}</p>}
    </div>
    <nav aria-label="Fleet pages" className="flex items-center gap-4 text-sm"><button disabled={busy || page === 0} className="disabled:opacity-40" onClick={() => { setSelectedId(''); setPage(page - 1); }}>Previous</button><span>Page {page + 1}</span><button disabled={busy || rows.length < pageSize} className="disabled:opacity-40" onClick={() => { setSelectedId(''); setPage(page + 1); }}>Next</button></nav>
    {selected && !error && <section aria-label="Selected execution account" className="space-y-4 rounded-2xl border border-blue-900/70 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="text-lg font-bold">{selected.display_label || selected.provider}</h2><p className="mt-1 break-all text-xs text-zinc-500">{selected.environment.toUpperCase()} · {selected.id}</p></div></div>
      {notice?.account === selected.id && <p role="status" className="text-sm text-amber-200">{notice.text}</p>}
      <AccountSnapshot key={selected.id} accountId={selected.id} customerId={selected.customer_id} admin compactAccount={selected} controlsDisabled={busy||Boolean(stopping)||isOwnerPreview()} onControlSaved={saved}/>
      <details open className="rounded-2xl border border-blue-900/50 bg-blue-950/10 p-5"><summary className="cursor-pointer text-sm font-semibold text-blue-200">God Mode · Strategies &amp; account limits</summary><div className="mt-4"><div className="flex flex-wrap gap-2"><button disabled={Boolean(stopping) || busy || isOwnerPreview() || ['START','RESUME'].includes(selected.runtime_control)} onClick={() => void control(selected,'START')} className="rounded-lg border border-blue-700 px-3 py-2 text-sm text-blue-200 disabled:opacity-40">{stopping === selected.id ? 'Updating…' : 'Start new entries'}</button><button disabled={Boolean(stopping) || busy || isOwnerPreview() || selected.runtime_control === 'PAUSE_NEW_ENTRIES'} onClick={() => void control(selected,'PAUSE_NEW_ENTRIES')} className="rounded-lg border border-amber-700 px-3 py-2 text-sm text-amber-200 disabled:opacity-40">{stopping === selected.id ? 'Updating…' : 'Pause new entries'}</button></div></div><fieldset disabled={busy||Boolean(stopping)} className="mt-4 min-w-0 space-y-4"><AccountStrategySelection key={`strategies:${selected.id}`} account={{...selected,policy_overrides:selected.policy_overrides??{}}} onSaved={saved}/>
      <AccountTradingControls key={`risk:${selected.id}`} account={selected} onSaved={saved}/></fieldset></details>
      <div className="flex flex-wrap gap-4 text-sm text-blue-300"><Link to={`/admin/providers?customer=${selected.customer_id}&account=${selected.id}`}>Provider connection</Link><Link to={`/admin/customers?customer=${selected.customer_id}`}>Customer access</Link><Link to="/admin/audit">Audit history</Link></div>
    </section>}
    <Link className="inline-block text-sm text-blue-300" to="/admin/execution">Open execution readiness and audited recovery commands →</Link>
  </div></AdminLayout>;
}
