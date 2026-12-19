import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { BybitApiOnboarding } from '../../components/operations/BybitApiOnboarding';
import { AccountStrategySelection } from '../../components/operations/AccountStrategySelection';
import { AccountSnapshot } from '../../components/operations/AccountSnapshot';
import { AdminLayout } from '../../components/layout/AdminLayout';
import { useAuth } from '../../contexts/AuthContext';
import { accountEntryState, accountStage, fleetQueryFilters, fleetScope, tradingWorkspaces } from '../../lib/adminModeWorkspace';
import { supabase } from '../../lib/supabase';
import { providerProofUrl } from '../../lib/executionAccounts';
import { isOwnerPreview } from '../../lib/ownerPreview/state';

type Account = {
  id: string; customer_id: string; provider: string; environment: string; account_mode: string;
  display_label: string; provider_health: string; phase_h_readiness: string;
  runtime_control: string; last_synchronized_at: string | null; execution_enabled: boolean;
  phase_h_asset_class: string | null; policy_overrides: Record<string, unknown>;
};
const columns = 'id,customer_id,provider,environment,account_mode,display_label,provider_health,phase_h_readiness,runtime_control,last_synchronized_at,execution_enabled,phase_h_asset_class,policy_overrides';
const pageSize = 50;
const field = 'mt-1 block w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm';
const providerName = (value: string) => value.toUpperCase().startsWith('MT5') ? 'MT5' : value.toUpperCase();

export default function ProviderOverview() {
  const { user } = useAuth();
  const ownerId = user?.id;
  const [params, setParams] = useSearchParams(), scopeKey = params.toString(), scope = fleetScope(params);
  const ownership = params.get('ownership') ?? 'ALL', pageValue = params.get('page') ?? '1';
  const validPage = /^[1-9][0-9]*$/.test(pageValue) && Number(pageValue) <= 10000;
  const page = validPage ? Number(pageValue) - 1 : 0;
  const scopeError = scope.error || (!['ALL', 'ADMIN', 'CUSTOMER'].includes(ownership) ? 'The account role filter is invalid. Clear the filters and select it again.' : !validPage ? 'The account page is invalid. Clear the filters and select it again.' : '');
  const [rows, setRows] = useState<Account[]>([]), [loadedScope, setLoadedScope] = useState('');
  const [selection, setSelection] = useState({ scope: scopeKey, id: scope.account });
  const [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true), [hasNext, setHasNext] = useState(false);
  const generation = useRef(0), request = useRef<AbortController | null>(null), activeScope = useRef(scopeKey);
  activeScope.current = scopeKey;

  const load = useCallback(async () => {
    if (activeScope.current !== scopeKey) return false;
    const run = ++generation.current, current = fleetScope(new URLSearchParams(scopeKey));
    request.current?.abort();
    const controller = new AbortController(); request.current = controller;
    setLoading(true); setError(''); setNotice(''); setRows([]); setHasNext(false);
    try {
      if (scopeError) throw new Error(scopeError);
      if (ownership !== 'ALL' && !ownerId) throw new Error('Sign in to load accounts by owner. No account role filter has been removed.');
      let query = supabase.from('execution_accounts_safe').select(columns);
      const filters = fleetQueryFilters(current);
      for (const [key, value] of filters.eq) query = query.eq(key, value);
      for (const [key, values] of filters.inside) query = query.in(key, values);
      if (filters.market) query = query.or(filters.market);
      if (ownership === 'ADMIN') query = query.eq('customer_id', ownerId!);
      if (ownership === 'CUSTOMER') query = query.neq('customer_id', ownerId!);
      // One extra row proves whether another page exists, without claiming a total.
      const result = await query.order('id').range(page * pageSize, page * pageSize + pageSize).abortSignal(controller.signal);
      if (run !== generation.current || controller.signal.aborted || activeScope.current !== scopeKey) return false;
      if (result.error || !Array.isArray(result.data)) throw new Error('Trading accounts could not be loaded. Check the backend connection, then retry.');
      setRows(result.data.slice(0, pageSize) as Account[]);
      setHasNext(result.data.length > pageSize); setLoadedScope(scopeKey);
      return true;
    } catch (cause) {
      if (run === generation.current && !controller.signal.aborted && activeScope.current === scopeKey) {
        setRows([]); setHasNext(false); setLoadedScope(scopeKey);
        setError(cause instanceof Error ? cause.message : 'Trading accounts could not be loaded.');
      }
      return false;
    } finally {
      if (run === generation.current && !controller.signal.aborted && activeScope.current === scopeKey) setLoading(false);
    }
  }, [ownership, page, scopeError, scopeKey, ownerId]);

  useEffect(() => {
    setSelection({ scope: scopeKey, id: fleetScope(new URLSearchParams(scopeKey)).account });
    void load();
    const controller = request.current;
    return () => { controller?.abort(); };
  }, [load, scopeKey]);

  const pending = !scopeError && (loading || loadedScope !== scopeKey);
  const currentError = scopeError || (loadedScope === scopeKey ? error : '');
  const visible = !pending && !currentError && loadedScope === scopeKey ? rows : [];
  const selectedId = selection.scope === scopeKey ? selection.id : scope.account;
  const selected = visible.find(account => account.id === selectedId);
  const proofUrl = selected ? providerProofUrl(selected) : null;
  const fleetParams = new URLSearchParams(params); fleetParams.delete('ownership'); fleetParams.delete('page');
  const fleetUrl = `/admin/customer-fleet${fleetParams.size ? `?${fleetParams}` : ''}`;

  function changeScope(key: string, value: string) {
    generation.current++; request.current?.abort(); setRows([]); setLoading(true); setNotice('');
    const next = new URLSearchParams(params);
    if (value === 'ALL' || !value) next.delete(key); else next.set(key, value);
    next.delete('page'); next.delete('account');
    setSelection({ scope: next.toString(), id: '' }); setParams(next);
  }
  function changePage(nextPage: number) {
    generation.current++; request.current?.abort(); setRows([]); setLoading(true); setNotice('');
    const next = new URLSearchParams(params);
    if (nextPage === 0) next.delete('page'); else next.set('page', String(nextPage + 1));
    setSelection({ scope: next.toString(), id: '' }); setParams(next);
  }
  async function saved() {
    const refreshed = await load();
    if (activeScope.current !== scopeKey) throw new Error('The account scope changed. Refresh the intended account to review the saved change.');
    if (!refreshed) {
      const message = 'The server accepted the change, but the refreshed account could not be loaded. Refresh before another change.';
      setError(message); throw new Error(message);
    }
    setNotice('Change accepted. The current account records have been refreshed.');
  }

  return <AdminLayout><main className="mx-auto max-w-7xl space-y-5 pb-10 text-zinc-100">
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div><p className="text-xs font-semibold uppercase tracking-widest text-blue-400">Connections</p><h1 className="mt-2 text-3xl font-bold">Providers &amp; accounts</h1><p className="mt-2 max-w-3xl text-sm leading-6 text-zinc-400">Choose an account to review its connection, balance, positions, results and strategies. Each account keeps its own environment, customer and trading permission.</p></div>
      <Link to="/app/execution-onboarding" className="rounded-xl bg-blue-500 px-4 py-2.5 text-sm font-semibold">Connect my account</Link>
    </header>
    <nav aria-label="Provider workspaces" className="flex flex-wrap gap-4 text-sm text-blue-300">
      <Link to={fleetUrl}>Account trading controls</Link>
      <Link to="/admin/risk">Risk &amp; capital</Link><Link to="/admin/strategies">Strategies</Link>
      <Link to={scope.customer && !scopeError ? `/admin/customers?customer=${encodeURIComponent(scope.customer)}` : '/admin/customers'}>Customers &amp; access</Link>
    </nav>
    {(scope.customer || scope.account) && <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-800/50 bg-blue-950/20 p-3 text-xs">
      <span className="break-all">{scope.customer ? `Customer ${scope.customer}` : 'Selected account'}{scope.account ? ` · Account ${scope.account}` : ''}</span>
      <button className="font-semibold text-blue-300" onClick={() => {
        const next = new URLSearchParams(params); next.delete('customer'); next.delete('account'); next.delete('page');
        generation.current++; request.current?.abort(); setRows([]); setLoading(true); setNotice('');
        setSelection({ scope: next.toString(), id: '' }); setParams(next);
      }}>Clear customer / account scope</button>
    </div>}
    <section aria-label="Provider connections" className="grid gap-3 sm:grid-cols-3">{['MT5', 'BINANCE', 'BYBIT'].map(provider => <article key={provider} className="rounded-2xl border border-zinc-800 bg-zinc-900 p-4">
      <h2 className="font-semibold">{provider}</h2><p className="mt-2 text-sm text-zinc-400">{currentError ? 'Account count unavailable' : pending ? 'Loading accounts…' : `${visible.filter(account => providerName(account.provider) === provider).length} accounts on this filtered page`}</p>
      <Link className="mt-3 inline-block text-xs text-blue-300" to={`/admin/providers/${provider.toLowerCase()}`}>{provider === 'MT5' ? 'Bridge & Forex feed' : 'Provider diagnostics'} →</Link>
    </article>)}</section>
    <section aria-label="Provider account filters" className="grid gap-3 rounded-2xl border border-zinc-800 p-4 sm:grid-cols-2 lg:grid-cols-3">
      <label className="text-xs text-zinc-400">Account role<select aria-label="Account role" className={field} value={ownership} onChange={event => changeScope('ownership', event.target.value)}><option value="ALL">All accounts</option><option value="ADMIN">My admin trading accounts</option><option value="CUSTOMER">Customer trading accounts</option></select></label>
      <label className="text-xs text-zinc-400">Trading mode<select aria-label="Provider trading mode" className={field} value={scope.mode} onChange={event => changeScope('mode', event.target.value)}><option value="ALL">All trading modes</option>{tradingWorkspaces.filter(workspace => workspace.family === 'Execution').map(workspace => <option key={workspace.id} value={workspace.id}>{workspace.title}</option>)}</select></label>
      <label className="text-xs text-zinc-400">Provider<select aria-label="Provider filter" className={field} value={scope.provider} onChange={event => changeScope('provider', event.target.value)}>{['ALL', 'MT5', 'BINANCE', 'BYBIT'].map(value => <option key={value} value={value}>{value === 'ALL' ? 'All providers' : value}</option>)}</select></label>
      <label className="text-xs text-zinc-400">Environment<select aria-label="Environment filter" className={field} value={scope.environment} onChange={event => changeScope('environment', event.target.value)}>{['ALL', 'demo', 'testnet', 'live'].map(value => <option key={value} value={value}>{value === 'ALL' ? 'All environments' : value}</option>)}</select></label>
      <label className="text-xs text-zinc-400">Account stage<select aria-label="Provider account stage" className={field} value={scope.stage} onChange={event => changeScope('stage', event.target.value)}><option value="ALL">All stages</option><option value="PERSONAL">Personal</option><option value="PROP_EVALUATION">Evaluation / Verification</option><option value="PROP_FUNDED">Funded</option><option value="PROP_INSTANT">Instant</option></select></label>
      <div className="flex flex-wrap items-end gap-3"><button disabled={pending} onClick={() => void load()} className="rounded-lg border border-zinc-700 px-3 py-2 text-sm disabled:opacity-40">Refresh accounts</button><Link to="/admin/providers" className="py-2 text-xs text-blue-300">Clear filters</Link></div>
    </section>
    <p className="text-xs text-zinc-500">All filters and customer / account links apply before pagination. Counts describe this page only.</p>
    {currentError && <p role="alert" className="rounded-xl border border-amber-800/50 bg-amber-950/20 p-4 text-sm text-amber-200">{currentError}</p>}
    {notice && !currentError && loadedScope === scopeKey && <p role="status" className="text-sm text-cyan-200">{notice}</p>}
    <section aria-label="Provider account results" aria-busy={pending} className="grid gap-3 md:grid-cols-2">
      {pending ? <p className="text-sm text-zinc-400">Loading accounts…</p> : visible.map(account => <button key={account.id} onClick={() => setSelection({ scope: scopeKey, id: account.id })} aria-pressed={selectedId === account.id} className={`min-w-0 rounded-2xl border p-4 text-left ${selectedId === account.id ? 'border-blue-500 bg-blue-500/10' : 'border-zinc-800 bg-zinc-900'}`}>
        <p className={`text-xs font-bold ${account.environment === 'live' ? 'text-amber-300' : 'text-blue-300'}`}>{providerName(account.provider)} · {account.environment.toUpperCase()} · {accountStage(account)}</p>
        <h2 className="mt-2 break-words font-semibold">{account.display_label || account.id}</h2>
        <p className="mt-2 text-sm">Connection: {account.provider_health || 'Unknown'} · Setup: {account.phase_h_readiness || 'Not assessed'}</p>
        <p className="mt-2 break-all text-xs leading-5 text-zinc-400">{accountEntryState(account)}<br/>Customer {account.customer_id}<br/>Account {account.id}</p>
      </button>)}
      {!pending && !currentError && !visible.length && <p role="status" className="text-sm text-zinc-400">{scope.account ? 'No account matches this customer and account scope. Check the link or clear the scope.' : 'No accounts match the selected filters.'}</p>}
    </section>
    <nav aria-label="Provider account pages" className="flex flex-wrap items-center gap-4 text-sm">
      <button disabled={pending || !!currentError || page === 0} onClick={() => changePage(page - 1)} className="disabled:opacity-40">Previous</button>
      <span>Page {page + 1}{!pending && !currentError ? ` · ${visible.length} matching accounts` : ''}</span>
      <button disabled={pending || !!currentError || !hasNext} onClick={() => changePage(page + 1)} className="disabled:opacity-40">Next</button>
    </nav>
    {selected && <section aria-label="Selected provider account" className="space-y-4 rounded-2xl border border-blue-900/70 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="break-words text-lg font-bold">{selected.display_label || selected.provider} · {selected.environment}</h2><p className="mt-1 break-all text-xs text-zinc-500">{selected.customer_id} · {selected.id}</p></div><button className="text-sm text-zinc-400" onClick={() => setSelection({ scope: scopeKey, id: '' })}>Close account</button></div>
      <AccountSnapshot key={selected.id} accountId={selected.id} customerId={selected.customer_id} admin compactAccount={selected} controlsDisabled={isOwnerPreview()} onControlSaved={saved}/>
      <details className="rounded-2xl border border-blue-900/50 bg-blue-950/10 p-5"><summary className="cursor-pointer text-sm font-semibold text-blue-200">God Mode · Account configuration</summary><div className="mt-4 space-y-4"><p className="text-xs leading-5 text-zinc-400">Admin controls for this selected account. Saved account policies and provider permissions still govern every trade.</p>
       {proofUrl && <Link className="inline-block rounded-lg border border-blue-700 px-3 py-2 text-sm font-semibold text-blue-300" to={proofUrl}>Open this account's provider operations &amp; evidence →</Link>}
       <AccountStrategySelection key={`${selected.id}:${JSON.stringify(selected.policy_overrides)}`} account={selected} onSaved={saved}/>
       <Link className="inline-block text-sm text-blue-300" to={`/admin/customer-fleet?customer=${encodeURIComponent(selected.customer_id)}&account=${encodeURIComponent(selected.id)}`}>Open this account's risk and execution controls →</Link>
      </div></details>
    </section>}
    {!pending && !currentError && (!scope.account || selected) && <details className="rounded-2xl border border-zinc-800 p-4">
      <summary className="cursor-pointer font-semibold">Connect another Personal API account</summary>
      <p className="my-3 break-all text-xs leading-5 text-zinc-400">{scope.customer || selected?.customer_id ? `For customer ${scope.customer || selected?.customer_id}.` : 'For your signed-in account.'} Credentials are verified through the existing secure account setup. Connecting does not start trading.</p>
      <BybitApiOnboarding key={`${scopeKey}:${scope.customer || selected?.customer_id || 'self'}`} customerId={scope.customer || selected?.customer_id || undefined} allowBinance onSaved={saved}/>
    </details>}
  </main></AdminLayout>;
}
