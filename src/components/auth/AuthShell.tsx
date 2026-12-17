import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Check, Mail, Zap } from 'lucide-react';
import { purchaseIntentFromPath, purchaseSelectionLabel } from '../../lib/authJourney';

export function AuthShell({ title, description, returnTo, children, footer }: {
  title: string; description: string; returnTo: string; children: ReactNode; footer: ReactNode;
}) {
  const selection = purchaseIntentFromPath(returnTo);
  return <main className="flex min-h-screen items-center justify-center bg-zinc-950 px-4 py-10 text-zinc-100">
    <div className="w-full max-w-md">
      <Link to="/" className="mb-8 flex items-center justify-center gap-2.5 text-xl font-bold"><span className="rounded-xl bg-blue-600 p-2.5"><Zap size={21}/></span>HashiBot</Link>
      <section className="rounded-2xl border border-zinc-800 bg-zinc-900/80 p-6 shadow-xl shadow-black/20 sm:p-8">
        <span className="mb-4 inline-flex rounded-xl border border-blue-500/20 bg-blue-500/10 p-2.5 text-blue-300"><Mail size={21}/></span>
        <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
        <p className="mt-2 text-sm leading-6 text-zinc-400">{description}</p>
        {selection && <aside aria-label="Your selected plan" className="mt-5 rounded-xl border border-blue-500/30 bg-blue-500/5 p-4">
          <p className="flex gap-2 text-sm font-semibold text-blue-200"><Check size={16} className="mt-0.5 shrink-0"/>{purchaseSelectionLabel(selection)}</p>
          <p className="mt-2 text-xs leading-5 text-zinc-400">{selection.product === 'FREE_SIGNALS' ? 'Next: activate Free access and connect Telegram. No payment needed.' : selection.product === 'VIP_SIGNALS' ? 'Next: review your selected term and payment method. Creating an account does not charge you.' : 'Next: review your provider and account setup. The owner arranges the account before its payment and connection steps.'}</p>
          <Link to="/pricing#pricing-plans" className="mt-2 inline-block text-xs font-medium text-blue-300 underline underline-offset-4">Change plan</Link>
        </aside>}
        <div className="mt-6">{children}</div>
      </section>
      <div className="mt-5 text-center text-sm text-zinc-400">{footer}</div>
    </div>
  </main>;
}
