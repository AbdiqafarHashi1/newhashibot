import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CheckCircle, Clock3, RefreshCw, ShieldAlert } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { CommerceLayout } from '../../components/layout/CommerceLayout';
import { paymentResultView, type PaymentResultView } from '../../lib/paymentResultState';
import { updatePurchaseAttemptByCheckout } from '../../lib/purchaseIntent';
import { onboardingAfterPayment } from '../../lib/authJourney';

const initial: PaymentResultView = { title: 'Checking payment progress…', body: 'We are reading your account’s verified payment and access records.', tone: 'waiting', entitlementActive: false };

function CheckoutStatus({ checkoutId }: { checkoutId: string | null }) {
  const [view, setView] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [productCode, setProductCode] = useState('');
  const request = useRef<AbortController | null>(null);
  const loading = useRef(false), captureAttempted = useRef(false), settled = useRef(false);
  const load = useCallback(async (manual = false) => {
    const controller = request.current;
    if (!controller || controller.signal.aborted || loading.current || settled.current && !manual) return;
    const current = () => request.current === controller && !controller.signal.aborted;
    loading.current = true;
    setBusy(true);
    try {
      if (!checkoutId) {
        setView({ title: 'Checkout not found', body: 'Open Billing to find your saved purchase before starting another payment.', tone: 'warning', entitlementActive: false });
        settled.current = true;
        return;
      }
      const readCheckout = async () => {
        const result = await supabase.from('commerce_checkout_sessions').select('id,status,product_code,customer_id,provider').eq('id', checkoutId).abortSignal(controller.signal).maybeSingle();
        if (result.error) throw result.error;
        return result.data;
      };
      let checkout = await readCheckout();
      if (!current()) return;
      if (!checkout) {
        setView({ title: 'Checkout not available', body: 'This checkout does not belong to the signed-in account, or it no longer exists.', tone: 'warning', entitlementActive: false });
        settled.current = true;
        return;
      }
      setProductCode(checkout.product_code);
      if (checkout.provider === 'PAYPAL' && ['PROVIDER_PENDING', 'ACTION_REQUIRED', 'REVIEW_REQUIRED'].includes(checkout.status) && (manual || !captureAttempted.current)) {
        captureAttempted.current = true;
        const confirmation = await supabase.functions.invoke('paypal-checkout', { body: { checkout_id: checkoutId } });
        if (!current()) return;
        if (confirmation.error) throw confirmation.error;
        checkout = await readCheckout();
        if (!current()) return;
        if (!checkout) throw new Error('CHECKOUT_UNAVAILABLE');
      }
      const payments = await supabase.from('commerce_payment_attempts').select('id,state,reason_code').eq('checkout_session_id', checkoutId).order('requested_at', { ascending: false }).limit(1).abortSignal(controller.signal);
      if (!current()) return;
      if (payments.error) throw payments.error;
      const payment = payments.data?.[0];
      const now = new Date().toISOString();
      const entitlements = payment?.id
        ? await supabase.from('phase_h_entitlements').select('state,source_payment_id').eq('customer_id', checkout.customer_id).eq('product_code', checkout.product_code).eq('source_payment_id', payment.id).in('state', ['ACTIVE', 'GRACE']).lte('valid_from', now).gt('valid_until', now).limit(1).abortSignal(controller.signal)
        : { data: null, error: null };
      if (!current()) return;
      if (entitlements.error) throw entitlements.error;
      const next = paymentResultView({ checkoutState: checkout.status, paymentState: payment?.state, hasLineageEntitlement: Boolean(entitlements.data?.length), productCode: checkout.product_code });
      const terminalState = checkout.status === 'COMPLETED' ? 'COMPLETED' : checkout.status === 'CANCELLED' ? 'CANCELLED' : checkout.status === 'EXPIRED' ? 'EXPIRED' : checkout.status === 'FAILED' ? 'FAILED' : null;
      // A local cache failure must not replace verified server evidence.
      if (terminalState) { try { updatePurchaseAttemptByCheckout(checkoutId, terminalState); } catch { /* Billing still has the canonical purchase. */ } }
      settled.current = next.entitlementActive || ['CANCELLED', 'EXPIRED', 'FAILED'].includes(checkout.status);
      setView(next);
    } catch {
      if (current()) setView({ title: 'Payment status unavailable', body: 'We could not confirm the latest status. Do not pay again. Refresh or open Billing to recover this purchase.', tone: 'warning', entitlementActive: false });
    } finally {
      if (current()) { loading.current = false; setBusy(false); }
    }
  }, [checkoutId]);

  useEffect(() => {
    const controller = new AbortController();
    request.current = controller;
    loading.current = false;
    void load();
    const timer = window.setInterval(() => void load(), 8000);
    return () => { controller.abort(); window.clearInterval(timer); if (request.current === controller) request.current = null; };
  }, [load]);

  const onboardingPath = onboardingAfterPayment(productCode);
  const Icon = view.tone === 'success' ? CheckCircle : view.tone === 'warning' ? ShieldAlert : Clock3;
  return <main className="mx-auto max-w-xl px-5 py-20 text-center text-white">
    <Icon className={view.tone === 'success' ? 'mx-auto text-emerald-400' : view.tone === 'warning' ? 'mx-auto text-amber-400' : 'mx-auto text-blue-400'} size={34}/>
    <h1 className="mt-4 text-3xl font-black">{view.title}</h1><p className="mt-4 leading-7 text-zinc-400">{view.body}</p>
    <button disabled={busy} onClick={() => void load(true)} className="mx-auto mt-6 flex items-center gap-2 rounded-xl border border-zinc-700 px-5 py-3 text-sm font-bold"><RefreshCw size={15} className={busy ? 'animate-spin' : ''}/>Refresh status</button>
    {view.entitlementActive && <Link to={onboardingPath} className="mt-4 inline-flex rounded-xl bg-blue-600 px-6 py-3 font-bold">{onboardingPath === '/app/readiness' ? 'Continue execution setup' : onboardingPath === '/app/billing' ? 'View access in Billing' : 'Continue Telegram setup'}</Link>}
    <Link to="/app/billing" className="mt-4 block text-sm text-blue-300">Open Billing &amp; recovery</Link>
    {productCode === 'VIP_SIGNALS' && <p className="mt-6 text-xs text-zinc-600">Linking your Telegram account, receiving an invite, needing an action, and confirmed channel membership are separate steps.</p>}
  </main>;
}

export default function PaymentResult() {
  const [params] = useSearchParams();
  const checkoutId = params.get('checkout');
  // A different checkout must never inherit a previous checkout's success view.
  return <CommerceLayout><CheckoutStatus key={checkoutId ?? 'missing'} checkoutId={checkoutId}/></CommerceLayout>;
}
