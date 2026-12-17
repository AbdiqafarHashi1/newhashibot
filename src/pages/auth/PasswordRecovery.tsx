import { useEffect, useState, useSyncExternalStore, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Zap } from 'lucide-react';
import { isSupabaseClientEnabled, supabase } from '../../lib/supabase';
import { hasPasswordRecoverySession, subscribePasswordRecovery, updateRecoveredPassword } from '../../lib/passwordRecovery';
import { authPath, safeReturnTo } from '../../lib/authJourney';

const inputClass = 'mt-1.5 w-full rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-2.5 text-sm text-white focus:border-blue-500 focus:outline-none';
const buttonClass = 'w-full rounded-lg bg-blue-600 py-2.5 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-60';

export default function PasswordRecovery({ mode }: { mode: 'request' | 'reset' }) {
  const { pathname, search, hash } = useLocation();
  const navigate = useNavigate();
  // Capture the safe destination before Auth removes recovery tokens and query parameters.
  const [returnTo] = useState(() => safeReturnTo(new URLSearchParams(search).get('returnTo'), ''));
  const recovering = useSyncExternalStore(subscribePasswordRecovery, hasPasswordRecoverySession, () => false);
  const [checking, setChecking] = useState(mode === 'reset');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [updated, setUpdated] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (mode !== 'reset') return;
    setChecking(true);
    let alive = true;
    void (async () => {
      try { if (isSupabaseClientEnabled) await supabase.auth.getSession(); } catch { /* Invalid links remain blocked. */ }
      // Auth emits PASSWORD_RECOVERY after completing URL initialization.
      await new Promise(resolve => setTimeout(resolve, 0));
      if (!alive) return;
      // A second link may change only this route's fragment without remounting.
      // Keep Router state and the address bar clean after Auth has consumed it.
      if (search || hash) navigate({ pathname, search: '', hash: '' }, { replace: true });
      setChecking(false);
    })();
    return () => { alive = false; };
  }, [mode, pathname, search, hash, navigate]);

  async function requestEmail(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError('');
    try {
      if (!isSupabaseClientEnabled) throw Error('Account service unavailable');
      const redirect = new URL('/reset-password', window.location.origin);
      if (returnTo) redirect.searchParams.set('returnTo', returnTo);
      const result = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: redirect.href });
      if (result.error) throw result.error;
      setSent(true);
    } catch { setError('Password recovery is unavailable right now. Please try again shortly.'); }
    finally { setBusy(false); }
  }

  async function changePassword(event: FormEvent) {
    event.preventDefault(); setError('');
    if (password.length < 8) { setError('Use at least 8 characters for your new password.'); return; }
    if (password !== confirmation) { setError('Your passwords do not match.'); return; }
    setBusy(true);
    const result = await updateRecoveredPassword(password);
    setBusy(false);
    if (result === 'updated') { setPassword(''); setConfirmation(''); setUpdated(true); }
    else if (result === 'unavailable') setError('Your password could not be updated. Try a different password, or request a new recovery link.');
  }

  return <div className="flex min-h-screen items-center justify-center bg-zinc-950 px-4 py-8">
    <div className="w-full max-w-sm">
      <Link to="/" className="mb-8 flex items-center justify-center gap-2 font-bold text-lg"><span className="rounded-lg bg-blue-600 p-2.5"><Zap size={18}/></span>HashiBot</Link>
      <section className="rounded-2xl border border-zinc-800 bg-zinc-900 p-6">
        <h1 className="text-xl font-bold">{mode === 'request' ? 'Forgot your password?' : 'Set a new password'}</h1>
        {error && <p role="alert" className="mt-4 rounded-lg border border-red-500/20 bg-red-500/10 p-3 text-sm text-red-300">{error}</p>}
        {mode === 'request' ? sent ? <div role="status" className="mt-4 space-y-3 text-sm text-zinc-300"><h2 className="font-semibold text-white">Check your email</h2><p>If an account exists for this email address, you will receive a password recovery link. Check your inbox and spam folder.</p></div> : <>
          <p className="mt-2 text-sm text-zinc-400">Enter your account email to request a recovery link.</p>
          <form onSubmit={requestEmail} className="mt-5 space-y-4"><label htmlFor="recovery-email" className="block text-sm text-zinc-300">Email<input id="recovery-email" type="email" autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)} className={inputClass}/></label><button type="submit" disabled={busy} className={buttonClass}>{busy ? 'Requesting link…' : 'Send recovery link'}</button></form>
        </> : updated ? <div role="status" className="mt-4 space-y-3 text-sm text-zinc-300"><h2 className="font-semibold text-white">Password updated</h2><p>You can now sign in with your new password.</p></div> : checking ? <p role="status" className="mt-4 text-sm text-zinc-400">Checking recovery link…</p> : !recovering ? <div role="alert" className="mt-4 space-y-3 text-sm text-zinc-300"><p>This recovery link is missing, invalid or expired. Request a new link to reset your password.</p><Link to={authPath('forgot-password', returnTo)} className="inline-block text-blue-300 underline">Request a new recovery link</Link></div> : <>
          <p className="mt-2 text-sm text-zinc-400">Choose a new password with at least 8 characters.</p>
          <form onSubmit={changePassword} className="mt-5 space-y-4"><label htmlFor="recovery-password" className="block text-sm text-zinc-300">New password<input id="recovery-password" type="password" autoComplete="new-password" minLength={8} required value={password} onChange={e => setPassword(e.target.value)} className={inputClass}/></label><label htmlFor="recovery-confirmation" className="block text-sm text-zinc-300">Confirm new password<input id="recovery-confirmation" type="password" autoComplete="new-password" minLength={8} required value={confirmation} onChange={e => setConfirmation(e.target.value)} className={inputClass}/></label><button type="submit" disabled={busy} className={buttonClass}>{busy ? 'Updating password…' : 'Update password'}</button></form>
          <Link to={authPath('forgot-password', returnTo)} className="mt-4 inline-block text-sm text-blue-300 underline">Request a new recovery link</Link>
        </>}
      </section>
      <p className="mt-4 text-center text-sm"><Link to={authPath('login', returnTo)} className="text-zinc-400 hover:text-white">Back to sign in</Link></p>
    </div>
  </div>;
}
