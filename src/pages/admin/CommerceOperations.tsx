import {useEffect, useState} from 'react';
import {Link, useSearchParams} from 'react-router-dom';
import {AdminLayout} from '../../components/layout/AdminLayout';
import {CommerceConnections} from '../../components/operations/CommerceConnections';
import {ManualPaymentReview} from '../../components/operations/ManualPaymentReview';
import {supabase} from '../../lib/supabase';
import {
  businessDate, businessMoney, businessProductCodes, confirmedPaymentTotals,
  customerWorkspaceUrl, type BusinessPayment,
} from '../../lib/phase4Business';

type Subscription = {
  id: string; customer_id: string; product_code: string; provider: string; status: string;
  current_period_end: string | null; amount_minor: number | string; currency: string; entitlement_state: string;
};
type AuditEvent = {id: string; customer_id: string | null; event_type: string; created_at: string};
type CommerceSnapshot = {
  customer: string;
  payments: BusinessPayment[]; subscriptions: Subscription[]; audit: AuditEvent[];
  paymentCount: number | null; subscriptionCount: number | null; pendingCount: number | null; expiryCount: number | null;
  observedAt: string;
};
const recordLimit = 25;

export default function CommerceOperations() {
  const [params, setParams] = useSearchParams();
  const customer = params.get('customer') ?? '';
  const [observation, setSnapshot] = useState<CommerceSnapshot | null>(null);
  const snapshot = observation?.customer === customer ? observation : null;
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [tab, setTab] = useState<'payments' | 'subscriptions' | 'history'>('payments');

  useEffect(() => {
    const controller = new AbortController();
    setSnapshot(null); setBusy(true); setError('');
    void (async () => {
      try {
        const now = Date.now();
        const observedAt = new Date(now).toISOString();
        const from = new Date(now - 30 * 86_400_000).toISOString();
        const until = new Date(now + 7 * 86_400_000).toISOString();
        let payments = supabase.from('commerce_payment_attempts')
          .select('id,customer_id,provider,amount_minor,currency,state,requested_at,confirmed_at', {count: 'exact'})
          .gte('requested_at', from).order('requested_at', {ascending: false}).limit(recordLimit);
        let subscriptions = supabase.from('commerce_subscriptions')
          .select('id,customer_id,product_code,provider,status,current_period_end,amount_minor,currency,entitlement_state', {count: 'exact'})
          .in('status', ['ACTIVE', 'GRACE', 'PAST_DUE', 'CANCEL_AT_PERIOD_END', 'SUSPENDED', 'DISPUTED'])
          .order('current_period_end', {ascending: true, nullsFirst: false}).limit(recordLimit);
        let pending = supabase.from('commerce_payment_attempts').select('id', {count: 'exact', head: true})
          .in('state', ['CREATED', 'PENDING', 'AUTHORIZED', 'REVIEW_REQUIRED']);
        let expiring = supabase.from('phase_h_entitlements').select('id', {count: 'exact', head: true})
          .in('product_code', businessProductCodes.filter(code => code !== 'FREE_SIGNALS'))
          .in('state', ['ACTIVE', 'TRIAL', 'GRACE']).is('revoked_at', null)
          .or(`valid_from.is.null,valid_from.lte.${observedAt}`).gt('valid_until', observedAt).lte('valid_until', until);
        let audit = supabase.from('commerce_audit_events').select('id,customer_id,event_type,created_at')
          .order('created_at', {ascending: false}).limit(recordLimit);
        if (customer) {
          payments = payments.eq('customer_id', customer);
          subscriptions = subscriptions.eq('customer_id', customer);
          pending = pending.eq('customer_id', customer);
          expiring = expiring.eq('customer_id', customer);
          audit = audit.eq('customer_id', customer);
        }
        const [p, s, n, e, a] = await Promise.all([
          payments.abortSignal(controller.signal), subscriptions.abortSignal(controller.signal),
          pending.abortSignal(controller.signal), expiring.abortSignal(controller.signal), audit.abortSignal(controller.signal),
        ]);
        if ([p, s, n, e, a].some(result => result.error) || !Array.isArray(p.data) || !Array.isArray(s.data) || !Array.isArray(a.data)) throw Error('Commerce records are unavailable. Restore the backend connection and retry; payments and access counts have not been verified.');
        if (controller.signal.aborted) return;
        setSnapshot({customer, payments: p.data ?? [], subscriptions: s.data ?? [], audit: a.data ?? [], paymentCount: p.count, subscriptionCount: s.count, pendingCount: n.count, expiryCount: e.count, observedAt});
      } catch (caught) {
        if (!controller.signal.aborted) setError(caught instanceof Error ? caught.message : 'Commerce records unavailable.');
      } finally {
        if (!controller.signal.aborted) setBusy(false);
      }
    })();
    return () => controller.abort();
  }, [customer, refresh]);

  const totals = confirmedPaymentTotals(snapshot?.payments ?? []);
  const customerLink = (id: string) => customerWorkspaceUrl('/admin/customers', id);
  const count = (value: number | null | undefined) => busy ? 'Loading…' : value === null || value === undefined ? 'Unavailable' : value.toLocaleString('en-KE');

  return <AdminLayout><main className="mx-auto max-w-6xl space-y-5 pb-16">
    <header>
      <h1 className="text-3xl font-bold">Payments &amp; commerce</h1>
      <p className="mt-3 max-w-3xl text-sm text-zinc-400">Review payment evidence, subscriptions and upcoming access expiry. Configure and verify M-Pesa or Whop, then control checkout through the existing provider actions.</p>
      <nav className="mt-3 flex flex-wrap gap-4 text-sm text-cyan-300" aria-label="Commerce workspaces">
        <Link to={customer ? customerLink(customer) : '/admin/customers'}>Customer access &amp; support →</Link>
        <Link to={customer ? customerWorkspaceUrl('/admin/customer-fleet', customer) : '/admin/customer-fleet'}>Execution accounts →</Link>
        <Link to="/admin/telegram?tab=members">Telegram membership &amp; reconciliation →</Link>
        <Link to="/admin/growth-goal?tab=payments">Renewal follow-up →</Link>
      </nav>
    </header>
    <section aria-label="Commerce evidence" className="space-y-4 rounded-2xl border border-zinc-800 bg-zinc-900/30 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-semibold">{customer ? 'Selected customer billing' : 'Business overview'}</h2><p className="mt-1 text-xs text-zinc-400">{customer ? 'Records and counts are limited to the selected customer.' : 'Records and counts cover all customers.'} {snapshot && `Loaded ${businessDate(snapshot.observedAt)} EAT.`}</p></div><div className="flex gap-3 text-sm">{customer && <button className="text-cyan-300" onClick={() => {const next = new URLSearchParams(params); next.delete('customer'); setParams(next);}}>All customer billing</button>}<button className="rounded-lg border border-zinc-700 px-3 py-2 disabled:opacity-40" disabled={busy} onClick={() => setRefresh(value => value + 1)}>Refresh billing</button></div></div>
      {error && <p role="alert" className="rounded-lg border border-amber-800/60 bg-amber-950/20 p-3 text-sm text-amber-200">{error}</p>}
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          ['Payment attempts · last 30 days', snapshot?.paymentCount],
          ['Open payments · all dates', snapshot?.pendingCount],
          ['Current / attention subscriptions', snapshot?.subscriptionCount],
          ['Access grants expiring in 7 days', snapshot?.expiryCount],
        ].map(([label, value]) => <div key={String(label)} className="rounded-xl border border-zinc-800 bg-zinc-950/40 p-3"><dt className="text-xs text-zinc-400">{label}</dt><dd className="mt-2 text-xl font-semibold">{count(value as number | null | undefined)}</dd></div>)}
      </dl>
      <p className="text-xs text-zinc-500">Access counts include paid or manually granted access; they are not a count of paying customers. Current / attention subscriptions includes grace, past-due, scheduled cancellation, suspension and dispute states.</p>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Commerce record views">{(['payments', 'subscriptions', 'history'] as const).map(value => <button key={value} aria-pressed={tab === value} onClick={() => setTab(value)} className={`rounded-lg border px-3 py-2 text-sm ${tab === value ? 'border-blue-500 bg-blue-500/10 text-blue-200' : 'border-zinc-700 text-zinc-400'}`}>{value === 'payments' ? 'Payment records' : value === 'subscriptions' ? 'Subscriptions' : 'Audit history'}</button>)}</div>
      {busy && <p role="status" className="text-sm text-zinc-400">Loading commerce evidence…</p>}
      {snapshot && tab === 'payments' && <div className="space-y-3">
        <p className="text-xs text-zinc-400">Latest {snapshot.payments.length} payment attempts in the last 30 days{snapshot.paymentCount !== null && snapshot.paymentCount > recordLimit ? ` · ${snapshot.paymentCount.toLocaleString('en-KE')} matching records in total. Select a customer to narrow the history.` : '.'}</p>
        {totals.length > 0 && <p className="text-sm text-zinc-300">Confirmed gross in these displayed records: {totals.map(total => businessMoney(total.amountMinor, total.currency)).join(' · ')}.<span className="block text-xs text-zinc-500">Succeeded payments only. Provider fees and refunds are not subtracted; this is not net revenue.</span></p>}
        {snapshot.payments.length ? <div className="overflow-x-auto rounded-lg border border-zinc-800"><table className="w-full text-left text-xs"><thead className="bg-zinc-900 text-zinc-400"><tr>{['Payment / customer', 'Provider', 'Amount', 'State', 'Requested · EAT'].map(label => <th key={label} className="whitespace-nowrap p-3 font-medium">{label}</th>)}</tr></thead><tbody>{snapshot.payments.map(payment => <tr key={payment.id} className="border-t border-zinc-800"><td className="p-3"><span className="font-mono">{payment.id.slice(0, 8)}</span><Link className="mt-1 block text-cyan-300" to={customerLink(payment.customer_id)}>Customer {payment.customer_id.slice(0, 8)} →</Link></td><td className="p-3">{payment.provider}</td><td className="whitespace-nowrap p-3">{businessMoney(payment.amount_minor, payment.currency)}</td><td className="p-3">{payment.state.replaceAll('_', ' ')}</td><td className="whitespace-nowrap p-3">{businessDate(payment.requested_at)}</td></tr>)}</tbody></table></div> : <p className="text-sm text-zinc-400">No payment attempts recorded in this 30-day scope.</p>}
      </div>}
      {snapshot && tab === 'subscriptions' && <div className="space-y-3"><p className="text-xs text-zinc-400">Up to {recordLimit} current or attention subscriptions, ordered by period end. Access is enforced by the entitlement service.</p><div className="grid gap-3 sm:grid-cols-2">{snapshot.subscriptions.map(subscription => <article key={subscription.id} className="min-w-0 rounded-lg border border-zinc-800 p-3 text-sm"><h3 className="font-medium">{subscription.product_code.replaceAll('_', ' ')}</h3><p className="mt-1 text-xs text-zinc-400">{subscription.provider} · {businessMoney(subscription.amount_minor, subscription.currency)} · {subscription.status.replaceAll('_', ' ')}</p><p className="mt-2 text-xs text-zinc-400">Period end: {businessDate(subscription.current_period_end)} EAT<br/>Recorded entitlement: {subscription.entitlement_state.replaceAll('_', ' ')}</p><Link className="mt-3 inline-block text-xs text-cyan-300" to={customerLink(subscription.customer_id)}>Customer {subscription.customer_id.slice(0, 8)} · manage access →</Link></article>)}</div>{!snapshot.subscriptions.length && <p className="text-sm text-zinc-400">No current or attention subscriptions in this scope.</p>}</div>}
      {snapshot && tab === 'history' && <div className="space-y-3"><p className="text-xs text-zinc-400">Latest {recordLimit} commerce audit events. Provider references, credentials and restricted evidence are not displayed here.</p>{snapshot.audit.map(event => <article key={event.id} className="flex flex-wrap items-start justify-between gap-2 border-b border-zinc-800 py-2 text-xs"><div><p className="break-words text-zinc-200">{event.event_type.replaceAll('_', ' ')}</p>{event.customer_id && <Link className="mt-1 inline-block text-cyan-300" to={customerLink(event.customer_id)}>Customer {event.customer_id.slice(0, 8)} →</Link>}</div><time className="text-zinc-500" dateTime={event.created_at}>{businessDate(event.created_at)} EAT</time></article>)}{!snapshot.audit.length && <p className="text-sm text-zinc-400">No commerce audit events recorded in this scope.</p>}</div>}
    </section>
    <ManualPaymentReview customerId={customer || undefined}/>
    <section aria-label="Shared checkout configuration"><h2 className="font-semibold">Shared checkout settings</h2><p className="mt-1 text-sm text-zinc-400">Provider connections and prices below apply to checkout for all customers, including when the billing records above are filtered to one customer.</p><CommerceConnections/></section>
  </main></AdminLayout>;
}
