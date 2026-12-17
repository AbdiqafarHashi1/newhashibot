import { useState, useEffect, type FormEvent } from 'react';
import { Link, useNavigate, useLocation, useSearchParams } from 'react-router-dom';
import { Mail } from 'lucide-react';
import { useAuth, type SafeAuthError } from '../../contexts/AuthContext';
import { AuthShell } from '../../components/auth/AuthShell';
import { PasswordField } from '../../components/auth/PasswordField';
import { authPath, safeReturnTo } from '../../lib/authJourney';

function friendlyError(error: SafeAuthError): string {
  const message = (error.message ?? '').toLowerCase();
  if (message.includes('email not confirmed')) return 'Please confirm your email before signing in.';
  if (message.includes('too many requests') || String(error.status) === '429') return 'Too many attempts. Please wait a moment and try again.';
  if (message.includes('invalid login') || message.includes('invalid credentials') || String(error.status) === '400') return 'Invalid email or password.';
  if (String(error.status) === '0' || message.includes('fetch') || message.includes('network')) return 'Please check your connection and try again.';
  return 'Sign in is unavailable right now. Please try again shortly.';
}

export default function Login() {
  const { signIn, user, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [search] = useSearchParams();
  const stateFrom = (location.state as { from?: { pathname?: string; search?: string; hash?: string } } | null)?.from;
  const storedReturn = stateFrom?.pathname ? stateFrom.pathname + (stateFrom.search ?? '') + (stateFrom.hash ?? '') : '/dashboard';
  const returnTo = safeReturnTo(search.get('returnTo'), safeReturnTo(storedReturn));
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setError(''); setBusy(true);
    try {
      const result = await signIn(email, password);
      if (result.error) { setError(friendlyError(result.error)); return; }
      navigate(returnTo, { replace: true });
    } finally { setBusy(false); }
  }
  useEffect(() => { if (user && !authLoading) navigate(returnTo, { replace: true }); }, [user, authLoading, navigate, returnTo]);

  return <AuthShell title="Welcome back" description="Sign in with the email and password for your HashiBot account." returnTo={returnTo}
    footer={<>New to HashiBot? <Link to={authPath('register', returnTo === '/dashboard' ? undefined : returnTo)} className="font-semibold text-blue-300 hover:text-blue-200">Create an account</Link></>}>
    {error && <p role="alert" className="mb-4 rounded-xl border border-red-500/20 bg-red-500/10 px-3 py-3 text-sm text-red-300">{error}</p>}
    <form onSubmit={handleSubmit} className="space-y-4">
      <div><label htmlFor="login-email" className="mb-1.5 block text-sm font-medium text-zinc-300">Email</label><input id="login-email" name="email" autoComplete="email" autoCapitalize="none" spellCheck={false} type="email" value={email} onChange={event => setEmail(event.target.value)} required placeholder="you@example.com" className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3.5 py-3 text-sm outline-none transition-colors focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"/></div>
      <PasswordField id="login-password" value={password} onChange={setPassword}/>
      <div className="text-right"><Link to={authPath('forgot-password', returnTo === '/dashboard' ? undefined : returnTo)} className="text-sm text-blue-300 hover:text-blue-200">Forgot your password?</Link></div>
      <button type="submit" disabled={busy} className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-blue-500 disabled:opacity-60"><Mail size={17}/>{busy ? 'Signing in…' : 'Sign in with email'}</button>
    </form>
  </AuthShell>;
}
