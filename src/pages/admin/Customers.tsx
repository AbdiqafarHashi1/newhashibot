import {useEffect, useRef, useState} from 'react';
import {Link, useSearchParams} from 'react-router-dom';
import {AdminLayout} from '../../components/layout/AdminLayout';
import {CustomerAccessActions} from '../../components/operations/CustomerAccessActions';
import {supabase} from '../../lib/supabase';
import {
  businessAccessLabels, businessDate, businessEntitlementCurrent, businessProductCodes,
  customerBusinessAccess, customerWorkspaceUrl, type BusinessAccessKind, type BusinessEntitlement,
} from '../../lib/phase4Business';

type Customer = {id: string; email: string; full_name: string};
type Membership = {customer_id: string; audience: string; state: string};
type CustomerAccount = {
  id: string; customer_id: string; display_label: string; provider: string;
  environment: string; account_mode: string; execution_enabled: boolean; runtime_control: string;
};
type Directory = {scope: string; rows: Customer[]; access: BusinessEntitlement[]; members: Membership[]; accounts: CustomerAccount[]; more: boolean};
const pageSize = 50;
const evidenceLimit = 1000;

export default function Customers() {
  const [params, setParams] = useSearchParams();
  const [observation, setDirectory] = useState<Directory | null>(null);
  const [selection, setSelection] = useState<{customer: Customer; scope: string} | null>(null);
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [cursors, setCursors] = useState<string[]>(['']);
  const [accessFilter, setAccessFilter] = useState<'ALL' | BusinessAccessKind>('ALL');
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [now, setNow] = useState(Date.now);
  const generation = useRef(0);
  const cursor = cursors.at(-1) ?? '';
  const requested = params.get('customer') ?? '';
  const scope = JSON.stringify([requested, search, cursor]);
  const directory = observation?.scope === scope ? observation : null;
  const selected = selection?.scope === scope ? selection.customer : undefined;
  const selectedId = selected?.id ?? '';

  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 30_000);
    const resume = () => setNow(Date.now());
    window.addEventListener('focus', resume);
    return () => {clearInterval(interval); window.removeEventListener('focus', resume);};
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const run = ++generation.current;
    setBusy(true); setError(''); setDirectory(null);
    void (async () => {
      try {
        let request = supabase.from('hashibot_profiles').select('id,email,full_name').eq('role', 'user').order('id', {ascending: false});
        if (requested) request = request.eq('id', requested);
        else if (search) request = request.eq('email', search.toLowerCase());
        else if (cursor) request = request.lt('id', cursor);
        const result = await request.limit(pageSize + 1).abortSignal(controller.signal);
        if (result.error || !Array.isArray(result.data)) throw Error('Customer directory unavailable. Restore the backend connection, then retry.');
        const rows = result.data.slice(0, pageSize) as Customer[];
        const ids = rows.map(row => row.id);
        let access: BusinessEntitlement[] = [], members: Membership[] = [], accounts: CustomerAccount[] = [];
        if (ids.length) {
          const evidence = await Promise.all([
            supabase.from('phase_h_entitlements').select('customer_id,product_code,state,source,valid_from,valid_until,revoked_at', {count: 'exact'})
              .in('customer_id', ids).in('product_code', [...businessProductCodes]).limit(evidenceLimit).abortSignal(controller.signal),
            supabase.from('telegram_memberships').select('customer_id,audience,state', {count: 'exact'})
              .in('customer_id', ids).limit(evidenceLimit).abortSignal(controller.signal),
            supabase.from('execution_accounts_safe').select('id,customer_id,display_label,provider,environment,account_mode,execution_enabled,runtime_control', {count: 'exact'})
              .in('customer_id', ids).order('id').limit(evidenceLimit).abortSignal(controller.signal),
          ]);
          if (evidence.some(item => item.error || !Array.isArray(item.data) || item.count === null)) throw Error('Customer access or trading-account records could not be verified. Retry before relying on their status.');
          if (evidence.some(item => item.count !== item.data?.length)) throw Error('This directory page has more access history than can be shown at once. Find a customer by email to inspect their complete records.');
          access = (evidence[0].data ?? []) as BusinessEntitlement[];
          members = (evidence[1].data ?? []) as Membership[];
          accounts = (evidence[2].data ?? []) as CustomerAccount[];
        }
        if (controller.signal.aborted || run !== generation.current) return;
        setDirectory({scope, rows, access, members, accounts, more: (result.data?.length ?? 0) > pageSize});
        setNow(Date.now());
        setSelection(current => {
          const customer = requested ? rows[0] : current?.scope === scope ? rows.find(row => row.id === current.customer.id) : undefined;
          return customer ? {customer, scope} : null;
        });
      } catch (caught) {
        if (!controller.signal.aborted && run === generation.current) setError(caught instanceof Error ? caught.message : 'Customer records unavailable.');
      } finally {
        if (!controller.signal.aborted && run === generation.current) setBusy(false);
      }
    })();
    return () => controller.abort();
  }, [cursor, search, requested, refresh, scope]);

  const visible = directory?.rows.filter(row => accessFilter === 'ALL' || customerBusinessAccess(row.id, directory.access, now).kind === accessFilter) ?? [];
  const clearScope = () => {
    const next = new URLSearchParams(params); next.delete('customer'); setParams(next);
    setSearch(''); setQuery(''); setCursors(['']); setSelection(null); setRefresh(value => value + 1);
  };

  return <AdminLayout><main className="mx-auto max-w-6xl space-y-5 pb-16">
    <header>
      <h1 className="text-3xl font-bold">Customers &amp; access</h1>
      <p className="mt-2 max-w-3xl text-sm text-zinc-400">Manage Free, VIP Signals and execution customers in one place. Access, Telegram membership and trading-account controls each show their own recorded state.</p>
      <nav className="mt-3 flex flex-wrap gap-4 text-sm text-cyan-300" aria-label="Customer workspaces">
        <Link to={requested ? customerWorkspaceUrl('/admin/commerce', requested) : '/admin/commerce'}>Payment records &amp; recovery →</Link>
        <Link to={requested ? customerWorkspaceUrl('/admin/customer-fleet', requested) : '/admin/customer-fleet'}>Execution fleet →</Link>
        <Link to="/admin/telegram?tab=members">Channel membership &amp; reconciliation →</Link>
      </nav>
    </header>
    {requested && <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-500/30 bg-blue-500/5 p-3 text-sm"><span>Showing one customer and their linked records.</span><button className="text-cyan-300" onClick={clearScope}>View all customers</button></div>}
    <form onSubmit={event => {
      event.preventDefault();
      const next = new URLSearchParams(params); next.delete('customer'); setParams(next);
      setSearch(query.trim()); setCursors(['']); setSelection(null);
    }} className="flex flex-wrap gap-3">
      <input aria-label="Find customer by email" type="email" placeholder="Exact customer email" className="min-w-0 flex-1 rounded-lg border border-zinc-700 bg-zinc-950 p-2" value={query} onChange={event => setQuery(event.target.value)}/>
      <button className="rounded-lg border border-zinc-700 px-3 py-2 disabled:opacity-40" disabled={busy}>Find customer</button>
      <button type="button" disabled={busy} onClick={() => setRefresh(value => value + 1)} className="rounded-lg border border-zinc-700 px-3 py-2 disabled:opacity-40">Refresh directory</button>
      {search && <button type="button" className="text-sm text-cyan-300" onClick={clearScope}>Clear search</button>}
    </form>
    <label className="block text-sm">Recorded grants on this page<select aria-label="Customer access filter" value={accessFilter} onChange={event => setAccessFilter(event.target.value as typeof accessFilter)} className="ml-2 max-w-full rounded-lg border border-zinc-700 bg-zinc-900 p-2">
      <option value="ALL">All recorded grant types</option>{Object.entries(businessAccessLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </select></label>
    <p className="text-xs leading-5 text-zinc-400">These badges group current recorded grants. Actual VIP admission requires verified payment or owner-grant evidence. Execution also requires account-specific permission and provider checks; the server enforces access.</p>
    <CustomerAccessActions email={selected?.email} customerId={selected?.id} onChanged={() => setRefresh(value => value + 1)}/>
    {error && <div role="alert" className="rounded-xl border border-amber-800/60 bg-amber-950/20 p-4 text-sm text-amber-200"><p>{error}</p><button className="mt-2 underline" onClick={() => setRefresh(value => value + 1)}>Retry customer records</button></div>}
    {busy && <p role="status" className="text-sm text-zinc-400">Loading customer records…</p>}
    {!busy && !error && directory && !visible.length && <p className="text-sm text-zinc-400">{directory.rows.length ? 'No customers with that access type on this page.' : 'No matching customer. They can create their account through /free.'}</p>}
    <div className="grid gap-3 md:grid-cols-2">
      {directory && visible.map(customer => {
        const state = customerBusinessAccess(customer.id, directory.access, now);
        const entitlements = directory.access.filter(row => row.customer_id === customer.id);
        const accounts = directory.accounts.filter(row => row.customer_id === customer.id);
        const memberships = directory.members.filter(row => row.customer_id === customer.id);
        return <article key={customer.id} className={`min-w-0 rounded-xl border bg-zinc-900/30 p-4 ${selectedId === customer.id ? 'border-cyan-500' : 'border-zinc-800'}`}>
          <div className="flex flex-wrap items-start justify-between gap-2"><h2 className="min-w-0 break-words font-semibold">{customer.full_name || customer.email}</h2><span className={`rounded px-2 py-1 text-xs ${state.kind === 'NONE' ? 'bg-zinc-800 text-zinc-400' : 'bg-blue-500/10 text-blue-200'}`}>{businessAccessLabels[state.kind]}</span></div>
          <p className="mt-1 break-all text-sm text-zinc-400">{customer.email}</p>
          <dl className="mt-3 space-y-2 text-xs">
            <div><dt className="font-medium text-zinc-300">Access records</dt><dd className="mt-1 space-y-1 text-zinc-400">{entitlements.length ? entitlements.map((row, index) => <p key={`${row.product_code}-${index}`} className="break-words">{row.product_code.replaceAll('_', ' ')} · {row.revoked_at ? 'REVOKED' : businessEntitlementCurrent(row, now) ? row.state : row.state === 'ACTIVE' || row.state === 'TRIAL' || row.state === 'GRACE' ? 'NOT CURRENT' : row.state}<br/>{row.valid_from && `From ${businessDate(row.valid_from)} EAT · `}{row.valid_until ? `Until ${businessDate(row.valid_until)} EAT` : 'No expiry recorded'} · Source: {row.source}</p>) : 'No supported access recorded.'}</dd></div>
            <div><dt className="font-medium text-zinc-300">Telegram membership</dt><dd className="mt-1 text-zinc-400">{memberships.map(row => `${row.audience}: ${row.state}`).join(' · ') || 'No channel membership recorded.'}</dd></div>
            <div><dt className="font-medium text-zinc-300">Execution accounts · {accounts.length}</dt><dd className="mt-1 space-y-1 text-zinc-400">{accounts.length ? accounts.map(account => <p key={account.id}><Link className="break-words text-cyan-300" to={customerWorkspaceUrl('/admin/customer-fleet', customer.id, account.id)}>{account.display_label || account.provider} →</Link><br/>{account.provider.toUpperCase()} · {account.environment.toUpperCase()} · {account.account_mode.replaceAll('_', ' ')}<br/>Entries {account.execution_enabled ? 'enabled in saved control' : 'disabled'} · {account.runtime_control.replaceAll('_', ' ')}</p>) : 'No trading account recorded. Access alone does not start trading.'}</dd></div>
          </dl>
          <div className="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-sm text-cyan-300">
            <button aria-pressed={selectedId === customer.id} onClick={() => setSelection({customer, scope})}>Manage this customer</button>
            <Link to={customerWorkspaceUrl('/admin/customer-fleet', customer.id)}>Trading accounts</Link>
            <Link to={customerWorkspaceUrl('/admin/providers', customer.id)}>Provider setup</Link>
            <Link to={customerWorkspaceUrl('/admin/commerce', customer.id)}>Billing &amp; history</Link>
          </div>
        </article>;
      })}
    </div>
    <nav aria-label="Customer directory pages" className="flex flex-wrap gap-4 text-sm"><button disabled={busy || cursors.length === 1} className="disabled:opacity-40" onClick={() => setCursors(value => value.slice(0, -1))}>Previous</button><span>Page {cursors.length} · up to {pageSize} customers · filters apply to this page</span><button disabled={busy || !directory?.more} className="disabled:opacity-40" onClick={() => setCursors(value => [...value, directory!.rows.at(-1)!.id])}>Next</button></nav>
  </main></AdminLayout>;
}
