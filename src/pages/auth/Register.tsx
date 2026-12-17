import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Mail } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { AuthShell } from '../../components/auth/AuthShell';
import { PasswordField } from '../../components/auth/PasswordField';
import { authPath, safeReturnTo } from '../../lib/authJourney';

export default function Register() {
  const { signUp } = useAuth();
  const navigate = useNavigate();
  const [search] = useSearchParams();
  const returnTo = safeReturnTo(search.get('returnTo'), '/pricing#pricing-plans');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmationRequired, setConfirmationRequired] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setError('');
    if (password.length < 8) { setError('Use at least 8 characters for your password.'); return; }
    setBusy(true);
    try {
      const result = await signUp(email, password, fullName, returnTo);
      if (result.error) { setError(result.error.message); return; }
      if (result.confirmationRequired) setConfirmationRequired(true);
      else navigate(returnTo, { replace: true });
    } finally { setBusy(false); }
  }

  return <AuthShell title="Create your account" description="Continue with email. Choose your plan now or after signup; payment is a separate step." returnTo={returnTo}
    footer={<>Already have an account? <Link to={authPath('login', returnTo)} className="font-semibold text-blue-300 hover:text-blue-200">Sign in</Link></>}>
    {error && <p role="alert" className="mb-4 rounded-xl border border-red-500/20 bg-red-500/10 px-3 py-3 text-sm text-red-300">{error}</p>}
    {confirmationRequired ? <section role="status" className="space-y-3 rounded-xl border border-blue-800 bg-blue-950/40 p-4"><h2 className="font-semibold">Check your email</h2><p className="text-sm leading-6 text-zinc-300">If this address can be registered, we have sent a confirmation link. Open it to confirm your account and continue with your selected plan.</p><Link className="inline-block text-sm text-blue-300 underline" to={authPath('login', returnTo)}>Return to sign in</Link></section> : <form onSubmit={handleSubmit} className="space-y-4">
      <div><label htmlFor="signup-name" className="mb-1.5 block text-sm font-medium text-zinc-300">Full Name</label><input id="signup-name" name="name" autoComplete="name" type="text" value={fullName} onChange={event => setFullName(event.target.value)} required maxLength={100} placeholder="Your name" className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3.5 py-3 text-sm outline-none transition-colors focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"/></div>
      <div><label htmlFor="signup-email" className="mb-1.5 block text-sm font-medium text-zinc-300">Email</label><input id="signup-email" name="email" autoComplete="email" autoCapitalize="none" spellCheck={false} type="email" value={email} onChange={event => setEmail(event.target.value)} required placeholder="you@example.com" className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3.5 py-3 text-sm outline-none transition-colors focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"/></div>
      <PasswordField id="signup-password" value={password} onChange={setPassword} isNew/>
      <button type="submit" disabled={busy} className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-blue-500 disabled:opacity-60"><Mail size={17}/>{busy ? 'Creating account…' : 'Create account with email'}</button>
      <p className="text-center text-xs leading-5 text-zinc-500">No payment or provider credentials are required to create your account.</p>
    </form>}
  </AuthShell>;
}
