import type { ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Zap } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { authPath, purchaseDestination, purchaseIntentFromPath } from '../../lib/authJourney';

export function CommerceLayout({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const location=useLocation(),selection=purchaseIntentFromPath(location.pathname+location.search+location.hash);
  const authReturn=selection?purchaseDestination(selection):undefined;
  return (
    <div className="min-h-screen bg-zinc-950 font-sans text-zinc-100 selection:bg-blue-500 selection:text-white">
      <header className="border-b border-zinc-800/80 bg-zinc-950/90">
        <div className="mx-auto flex min-h-14 max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <Link to="/" className="flex items-center gap-2 font-black tracking-tight text-white">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-600 shadow-lg shadow-blue-900/40"><Zap size={17} /></span>
            Hashi<span className="-ml-2 text-blue-400">Bot</span>
          </Link>
          <nav aria-label="Product navigation" className="flex flex-wrap items-center gap-4 text-xs font-semibold text-zinc-400">
            <Link to="/results" className="hover:text-white">Results</Link>
            <Link to="/free" className="hover:text-white">Free</Link>
            <Link to="/vip" className="text-blue-400 hover:text-blue-300">VIP</Link>
            <Link to="/pricing" className="hover:text-white">Plans</Link>
            <Link to={session ? '/app/dashboard' : authPath('login',authReturn)} className="rounded-lg border border-zinc-700 px-3 py-2 text-zinc-100 hover:border-blue-500">{session ? 'My account' : 'Sign in'}</Link>
            {!session&&<Link to={authPath('register',authReturn)} className="rounded-lg bg-blue-600 px-3 py-2 text-white hover:bg-blue-500">Sign up</Link>}
          </nav>
        </div>
      </header>
      <main>{children}</main>
      <footer className="border-t border-zinc-800 px-4 py-8 pb-24 text-xs text-zinc-500 sm:px-6 md:pb-8"><div className="mx-auto flex max-w-6xl flex-wrap justify-between gap-4"><p>HashiBot · AI market intelligence, signals and account automation.</p><nav aria-label="Help and support" className="flex gap-5"><Link to="/faq" className="hover:text-zinc-200">FAQ</Link><Link to="/contact" className="hover:text-zinc-200">Contact support</Link><Link to="/app/billing" className="hover:text-zinc-200">Billing & access</Link></nav><p className="w-full max-w-3xl leading-5">Trading involves risk. Signal updates describe price movement on a stated feed; they do not establish your personal trading result. Returns are not guaranteed.</p></div></footer>
    </div>
  );
}
