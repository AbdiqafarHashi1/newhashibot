import {usePortalAccess} from '../../lib/portalAccess';
import { isOwnerPreview } from '../../lib/ownerPreview/state';
import { ReactNode, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Zap, LayoutDashboard, Radio, MessageCircle, LogOut, Menu,
  Eye, User, ShieldCheck, Package, Server, Award, Sliders, Cpu
} from 'lucide-react';
import { usePreviewViewer } from '../../contexts/OwnerPreviewContext';
import { LiveSignalNotifier } from '../signals/LiveSignalNotifier';

export function AppLayout({ children }: { children: ReactNode }) {
  const { displayProfile: profile, signOut, isAdmin, subject } = usePreviewViewer();
  const access=usePortalAccess(subject?.id);
  const loc = useLocation();
  const nav = useNavigate();
  const [sideOpen, setSideOpen] = useState(false);

  async function handleSignOut() {
    await signOut();
    nav('/');
  }

  const isCurrent = (path: string) => loc.pathname === path || (path !== '/app/dashboard' && loc.pathname.startsWith(path));

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 flex">
      {/* Sidebar */}
      <aside className={`fixed inset-y-0 left-0 z-40 w-64 bg-zinc-900 border-r border-zinc-800 flex flex-col transition-transform duration-200 ${sideOpen ? 'translate-x-0' : '-translate-x-full'} md:translate-x-0`}>
        <div className="h-16 flex items-center justify-between px-5 border-b border-zinc-800">
          <Link to="/app/dashboard" className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-blue-600 flex items-center justify-center shadow-md shadow-blue-600/30">
              <Zap size={16} className="text-white" />
            </div>
            <div>
              <span className="font-extrabold text-sm tracking-tight text-white">HashiBot</span>
              <span className="block text-[9px] font-mono text-zinc-500 uppercase tracking-widest">{access.signals&&access.execution?'Signals & execution':access.execution?'Bot execution':access.signals?'VIP signals':'My account'}</span>
            </div>
          </Link>
        </div>

        <nav aria-label="Customer navigation" className="flex-1 space-y-6 overflow-y-auto px-3 py-4">
          {[
            {title:'Account', links:[
              {to:'/app/dashboard',label:'Overview',icon:LayoutDashboard},
              {to:'/app/billing',label:'Billing & access',icon:Package},
              {to:'/app/account',label:'My account',icon:User},
            ]},
            ...(access.signals ? [{title:'VIP Signals',links:[
              {to:'/app/signals',label:'Live signals',icon:Radio},
              {to:'/app/watchlist',label:'Watchlist',icon:Eye},
              {to:'/app/telegram',label:'Telegram VIP',icon:MessageCircle},
            ]}] : []),
            ...(access.execution ? [{title:'Bot Execution',links:[
              {to:'/app/execution-onboarding',label:'Connect a bot',icon:Cpu},
              {to:'/app/readiness',label:'Trading accounts',icon:Sliders},
            ]}] : []),
            ...(isAdmin ? [{title:'Admin tools', links:[{to:'/admin/providers/mt5',label:'MT5 operations',icon:Server}]}] : []),
            ...(!access.signals&&!access.execution&&!access.loading ? [{title:'Get started', links:[
              {to:'/app/onboarding',label:'My onboarding',icon:ShieldCheck},
              {to:'/vip',label:'Explore VIP',icon:Award},
              {to:'/app/telegram',label:'Telegram access',icon:MessageCircle},
            ]}] : []),
          ].map(group=><section key={group.title}>
            <h2 className="mb-2 px-3 text-xs font-semibold text-zinc-500">{group.title}</h2>
            {group.links.map(({to,label,icon:Icon})=><Link key={to} to={to} onClick={()=>setSideOpen(false)}
              aria-current={isCurrent(to)?'page':undefined}
              className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm ${isCurrent(to)?'bg-blue-500/15 font-semibold text-blue-300':'text-zinc-300 hover:bg-zinc-800'}`}>
              <Icon size={16}/>{label}
            </Link>)}
          </section>)}
        </nav>

        {/* Footer info & Logout */}
        <div className="hidden md:block border-t border-zinc-800 p-3 bg-zinc-950/40">
          {isAdmin && (
            <Link
              to="/admin/launch"
              className="flex items-center gap-2 px-3 py-2 text-xs font-semibold text-orange-400 hover:text-orange-300 hover:bg-orange-500/10 rounded-xl mb-2 transition-colors border border-orange-500/20"
            >
              <ShieldCheck size={14} />
              <span>Admin setup & launch</span>
            </Link>
          )}

          <div className="flex items-center gap-2 px-2 py-1.5 mb-1 bg-zinc-900 rounded-xl border border-zinc-800">
            <div className="w-7 h-7 rounded-lg bg-blue-600/20 text-blue-400 flex items-center justify-center font-bold text-xs">
              {profile?.full_name?.charAt(0) || profile?.email?.charAt(0) || 'U'}
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-xs font-bold text-white truncate">{profile?.full_name || profile?.email}</p>
              <p className="text-[10px] text-zinc-500 font-mono capitalize">{profile?.role || 'Customer'}</p>
            </div>
          </div>

          <button
            onClick={handleSignOut}
            className="w-full flex items-center gap-2 px-3 py-2 text-xs text-zinc-400 hover:text-red-400 hover:bg-red-500/10 rounded-xl transition-colors"
          >
            <LogOut size={14} />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {sideOpen && (
        <div className="fixed inset-0 z-30 bg-black/60 backdrop-blur-sm md:hidden" onClick={() => setSideOpen(false)} />
      )}

      {/* Main Header & Body */}
      <div className="flex-1 md:ml-64 flex flex-col min-h-screen min-w-0">
        <header className="h-16 border-b border-zinc-800 flex items-center justify-between px-4 md:px-6 sticky top-0 z-20 bg-zinc-950/95 backdrop-blur shrink-0">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setSideOpen(true)}
              className="md:hidden inline-flex h-9 w-9 items-center justify-center rounded-xl border border-zinc-800 bg-zinc-900 text-zinc-300 hover:text-white"
            >
              <Menu size={18} />
            </button>
            <div className="flex items-center gap-2">
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full rounded-full bg-zinc-500 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-2 w-2 bg-zinc-500"></span>
              </span>
              <span className="text-xs font-bold font-mono text-zinc-300">
                {isOwnerPreview() ? "SIMULATED SCANNER" : "ACCOUNT WORKSPACE"}
              </span>
              <span className="hidden sm:inline-flex text-[10px] text-zinc-500 font-mono bg-zinc-900 border border-zinc-800 px-2 py-0.5 rounded">
                EAT (UTC+3)
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {/* Live Audio Chime & Push Alert Controls in Top Nav */}
            {isOwnerPreview() ? <span className="text-xs text-amber-300">Demo alerts</span> : <LiveSignalNotifier />}

            {isAdmin && (
              <Link
                to="/admin/launch"
                className="hidden sm:inline-flex items-center gap-1 h-8 rounded-lg border border-orange-500/30 bg-orange-500/10 px-2.5 text-xs font-bold text-orange-300 hover:bg-orange-500/20"
              >
                ADMIN
              </Link>
            )}

            <div className="md:hidden flex items-center gap-1.5">
              <Link to="/app/account" className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900 text-zinc-300">
                <User size={14} />
              </Link>
              <button onClick={handleSignOut} className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-red-400">
                <LogOut size={14} />
              </button>
            </div>
          </div>
        </header>

        <main className="flex-1 p-4 md:p-6 max-w-7xl w-full mx-auto min-w-0 overflow-x-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
