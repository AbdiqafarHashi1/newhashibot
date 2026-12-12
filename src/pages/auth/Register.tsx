import { useState, FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { Zap } from 'lucide-react';

export default function Register() {
  const { signUp } = useAuth();
  const nav = useNavigate();
  const [search] = useSearchParams();

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [confirmationRequired, setConfirmationRequired] = useState(false);
  const requestedReturn=search.get('returnTo');
  const returnTo=requestedReturn?.startsWith('/')&&!requestedReturn.startsWith('//')&&!requestedReturn.includes('\\')?requestedReturn:'/app/dashboard';

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    if (password.length < 6) {
      setError('Password must be at least 6 characters');
      return;
    }
    setLoading(true);
    const { error, confirmationRequired: confirmEmail } = await signUp(email, password, fullName, returnTo);
    setLoading(false);
    if (error) {
      setError(error.message);
    } else if(confirmEmail) { setConfirmationRequired(true); } else { nav(returnTo); }
  }

  return (
    <div className="min-h-screen bg-zinc-950 flex items-center justify-center px-4">
      <div className="w-full max-w-sm">
        <div className="flex justify-center mb-8">
          <Link to="/" className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-lg bg-blue-600 flex items-center justify-center">
              <Zap size={18} className="text-white" />
            </div>
            <span className="font-bold text-lg">HashiBot</span>
          </Link>
        </div>

        <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-6">
          <h1 className="text-xl font-bold mb-1">Create your account</h1>
          <p className="text-sm text-zinc-400 mb-6">Create a free account. Choose a paid plan when you are ready.</p>

          {error && (
            <div className="bg-red-500/10 border border-red-500/20 text-red-400 text-xs px-3 py-2 rounded-lg mb-4">
              {error}
            </div>
          )}

          {confirmationRequired?<section role="status" className="space-y-3 rounded-xl border border-blue-800 bg-blue-950/40 p-4"><h2 className="font-semibold">Check your email</h2><p className="text-sm text-zinc-300">If this address can be registered, we have sent a confirmation link. Open it to confirm your account and continue to your selected page.</p><Link className="inline-block text-sm text-blue-300 underline" to={'/login?returnTo='+encodeURIComponent(returnTo)}>Return to sign in</Link></section>:<form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="signup-name" className="block text-xs text-zinc-400 mb-1.5">Full Name</label>
              <input
                id="signup-name" autoComplete="name"
                type="text"
                value={fullName}
                onChange={e => setFullName(e.target.value)}
                required
                className="w-full bg-zinc-800 border border-zinc-700 rounded-lg px-3 py-2.5 text-sm text-white placeholder-zinc-600 focus:outline-none focus:border-blue-500 transition-colors"
                placeholder="Jane Smith"
              />
            </div>
            <div>
              <label htmlFor="signup-email" className="block text-xs text-zinc-400 mb-1.5">Email</label>
              <input
                id="signup-email" autoComplete="email"
                type="email"
                value={email}
                onChange={e => setEmail(e.target.value)}
                required
                className="w-full bg-zinc-800 border border-zinc-700 rounded-lg px-3 py-2.5 text-sm text-white placeholder-zinc-600 focus:outline-none focus:border-blue-500 transition-colors"
                placeholder="you@example.com"
              />
            </div>
            <div>
              <label htmlFor="signup-password" className="block text-xs text-zinc-400 mb-1.5">Password</label>
              <input
                id="signup-password" autoComplete="new-password" minLength={6}
                type="password"
                value={password}
                onChange={e => setPassword(e.target.value)}
                required
                className="w-full bg-zinc-800 border border-zinc-700 rounded-lg px-3 py-2.5 text-sm text-white placeholder-zinc-600 focus:outline-none focus:border-blue-500 transition-colors"
                placeholder="Min 6 characters"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white py-2.5 rounded-lg text-sm font-medium transition-colors"
            >
              {loading ? 'Creating account...' : 'Create Account'}
            </button>
          </form>}
        </div>

        <p className="text-center text-xs text-zinc-600 mt-4">
          Already have an account?{' '}
          <Link to={'/login?returnTo='+encodeURIComponent(returnTo)} className="text-zinc-400 hover:text-white transition-colors">Sign in</Link>
        </p>
      </div>
    </div>
  );
}
