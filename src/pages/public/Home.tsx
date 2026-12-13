import { Link } from 'react-router-dom';
import { ArrowRight, Bell, BookOpen, Check, ChevronRight, PlayCircle, Radio, ShieldCheck, Smartphone, TrendingUp } from 'lucide-react';
import { PublicLayout } from '../../components/layout/PublicLayout';
import { SignalIntelligenceOverview } from '../../components/public/SignalIntelligence';

const products = [
  { name: 'Free community', label: 'Start here', price: 'Free', term: 'No payment required', to: '/free', action: 'Explore Free', color: 'emerald',
    description: 'Get to know the markets and the way HashiBot explains a setup.',
    features: ['Market context and trading education', 'Selected previews with private levels hidden', 'Price-based follow-ups and risk reminders'] },
  { name: 'VIP Signals', label: 'Crypto + Forex & Gold', price: 'KES 3,500', term: '30 days · USD 29/month option', to: '/vip', action: 'Explore VIP Signals', color: 'blue',
    description: 'One membership, two focused Telegram rooms and signals in your dashboard.',
    features: ['Entry conditions, stop and target or trailing plan', 'AI market briefings, context and education', 'TP1 / TP2, stop, expiry and cancellation updates'] },
  { name: 'Auto Execution', label: 'Personal + Prop accounts', price: 'USD 100', term: 'Monthly per connected account', to: '/execution', action: 'Explore Auto Execution', color: 'cyan',
    description: 'Connect an eligible account, choose its setup and control new trading from your dashboard.',
    features: ['Crypto exchange or MT5 account connection', 'Clear Start, Pause and Stop after flat controls', 'Account status, protection and activity history'] },
] as const;

export default function Home() {
  return <PublicLayout>
    <section className="relative overflow-hidden border-b border-zinc-800 px-4 py-12 sm:px-6 sm:py-20">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_75%_20%,rgba(37,99,235,.18),transparent_65%)]" />
      <div className="relative mx-auto grid max-w-7xl items-center gap-10 lg:grid-cols-[1.1fr_.9fr]">
        <div>
          <p className="inline-flex items-center gap-2 rounded-full border border-blue-500/30 bg-blue-500/10 px-3 py-1.5 text-xs font-bold text-blue-300"><Radio size={14}/> Crypto · Forex · Gold</p>
          <h1 className="mt-5 text-4xl font-black leading-[1.08] tracking-tight text-white sm:text-6xl">AI market intelligence.<br/><span className="text-blue-400">Signals with a clear plan.</span></h1>
          <p className="mt-5 max-w-xl text-base leading-7 text-zinc-300 sm:text-lg">Understand the market, evaluate the setup and follow what happens next. Get systematic signals, AI market briefings and practical risk education in Telegram. Manage your access and signal history in your account.</p>
          <div className="mt-7 flex flex-col gap-3 sm:flex-row"><Link to="/vip" className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-blue-600 px-6 py-3 font-bold text-white hover:bg-blue-500">Explore VIP Signals <ArrowRight size={17}/></Link><Link to="/free" className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-zinc-700 bg-zinc-900 px-6 py-3 font-bold text-zinc-100 hover:border-emerald-500">Start free</Link></div>
          <div className="mt-6 flex flex-wrap gap-x-5 gap-y-2 text-xs text-zinc-400"><span className="flex items-center gap-1.5"><Smartphone size={14}/> Mobile dashboard</span><span className="flex items-center gap-1.5"><Bell size={14}/> Telegram updates</span><span className="flex items-center gap-1.5"><ShieldCheck size={14}/> Clear risk plans</span></div>
        </div>
        <article aria-label="Illustrative signal update" className="rounded-3xl border border-zinc-700 bg-zinc-900/80 p-5 shadow-2xl sm:p-7">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 pb-4"><p className="font-bold text-zinc-100">HashiBot · Forex & Gold</p><span className="rounded-full bg-zinc-800 px-3 py-1 text-[10px] font-bold uppercase tracking-wide text-zinc-400">Format example</span></div>
          <div className="mt-5 flex items-center gap-3"><span className="text-3xl font-black text-white">XAUUSD</span><span className="rounded-lg bg-emerald-500/10 px-3 py-1 text-xs font-bold text-emerald-300">BUY SETUP</span></div>
          <p className="mt-3 text-sm leading-6 text-zinc-300">Price has reclaimed a support area. Wait for the published entry condition; leave the setup if its deadline expires.</p>
          <dl className="mt-5 grid grid-cols-2 gap-2">{[['Entry', 'Published price zone'], ['Protection', 'Defined stop level'], ['Targets', 'TP1 + optional TP2'], ['Risk', 'Size from your stop']].map(([label, value]) => <div key={label} className="rounded-xl border border-zinc-800 bg-zinc-950 p-3"><dt className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">{label}</dt><dd className="mt-1 text-sm font-semibold text-zinc-200">{value}</dd></div>)}</dl>
          <div className="mt-4 rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-4"><p className="flex items-center gap-2 text-sm font-bold text-emerald-300"><Check size={16}/> TP1 reached</p><p className="mt-1 text-xs leading-5 text-zinc-400">A price milestone on the stated feed. Follow the original management plan and check your own broker price.</p></div>
          <p className="mt-4 text-[11px] leading-5 text-zinc-500">Illustrative format, not a live signal or a result. Some strategies use a trailing exit instead of fixed targets.</p>
        </article>
      </div>
    </section>

    <SignalIntelligenceOverview/>

    <section id="product-modes" className="mx-auto max-w-7xl scroll-mt-20 px-4 py-12 sm:px-6 sm:py-16">
      <div className="mb-7 max-w-2xl"><p className="text-xs font-bold uppercase tracking-widest text-blue-400">Choose your access</p><h2 className="mt-2 text-3xl font-black text-white">A clear place to start.</h2><p className="mt-3 leading-7 text-zinc-400">Free learning, the complete signal stream, or an execution setup for your own account.</p></div>
      <div className="grid gap-4 lg:grid-cols-3">{products.map(product => <article key={product.name} className={`flex flex-col rounded-2xl border p-6 ${product.color === 'blue' ? 'border-blue-500/50 bg-blue-950/15' : 'border-zinc-800 bg-zinc-900/50'}`}>
        <p className="text-xs font-semibold text-zinc-400">{product.label}</p><h3 className="mt-2 text-2xl font-extrabold text-white">{product.name}</h3><p className="mt-3 min-h-14 text-sm leading-6 text-zinc-400">{product.description}</p><p className="mt-5 text-2xl font-black text-white">{product.price}</p><p className="mt-1 text-xs text-zinc-400">{product.term}</p>
        <ul className="mb-7 mt-6 space-y-3">{product.features.map(feature => <li key={feature} className="flex gap-2 text-sm leading-5 text-zinc-300"><Check size={16} className="mt-0.5 shrink-0 text-blue-400"/>{feature}</li>)}</ul>
        <Link to={product.to} className={`mt-auto inline-flex min-h-12 items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-bold ${product.color === 'blue' ? 'bg-blue-600 text-white hover:bg-blue-500' : 'border border-zinc-700 text-zinc-200 hover:bg-zinc-800'}`}>{product.action}<ChevronRight size={16}/></Link>
      </article>)}</div>
      <p className="mt-4 text-xs leading-5 text-zinc-500">Your checkout shows the available payment methods and confirmed price. Execution availability depends on the connected account and completed setup.</p>
    </section>

    <section className="border-y border-zinc-800 bg-zinc-900/30 px-4 py-12 sm:px-6"><div className="mx-auto max-w-7xl"><div className="mb-7"><p className="text-xs font-bold uppercase tracking-widest text-blue-400">From signup to your VIP rooms</p><h2 className="mt-2 text-3xl font-black text-white">Know your next step.</h2></div><ol className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{[
      ['Create your account', 'Sign up with your email and complete its confirmation. Your account keeps your access and updates together.'],
      ['Choose your plan', 'Start free or choose VIP. For manual M-Pesa, send your payment code and Telegram contact on WhatsApp. We verify payment and can help you register.'],
      ['Link Telegram', 'Open your account’s secure bot link, press Start in Telegram, then use your personal invitations for the correct rooms.'],
      ['Follow the setup', 'Read the entry condition, risk plan and later price updates. Your subscription and signals also appear in the dashboard.'],
    ].map(([title, body], i) => <li key={title} className="rounded-2xl border border-zinc-800 bg-zinc-950 p-5"><span className="text-xs font-black text-blue-400">0{i + 1}</span><h3 className="mt-3 text-base font-bold text-white">{title}</h3><p className="mt-2 text-sm leading-6 text-zinc-400">{body}</p></li>)}</ol></div></section>

    <section className="mx-auto grid max-w-7xl gap-6 px-4 py-12 sm:px-6 lg:grid-cols-2"><article className="rounded-2xl border border-zinc-800 p-6 sm:p-8"><BookOpen className="text-blue-400"/><h2 className="mt-4 text-2xl font-black text-white">Understand every message.</h2><p className="mt-3 text-sm leading-7 text-zinc-400">A signal explains the setup and its entry conditions. Updates report observed price milestones, stops and expiry. AI market analysis and education arrive in Telegram. A branded TP1 image marks a verified first target; other outcomes remain clear text updates in the full record.</p><Link to="/signal-mode" className="mt-5 inline-flex items-center gap-2 text-sm font-bold text-blue-300">How Signal Mode works <ArrowRight size={15}/></Link></article><article className="rounded-2xl border border-zinc-800 p-6 sm:p-8"><PlayCircle className="text-cyan-400"/><h2 className="mt-4 text-2xl font-black text-white">Control your execution account.</h2><p className="mt-3 text-sm leading-7 text-zinc-400">See your plan, selected account and connection status before starting. Pause new entries when needed, or stop after current positions are flat. Your phone controls the dashboard; MT5 automation runs on the connected Windows terminal or VPS.</p><Link to="/execution" className="mt-5 inline-flex items-center gap-2 text-sm font-bold text-cyan-300">Explore account automation <ArrowRight size={15}/></Link></article></section>

    <section className="border-t border-zinc-800 px-4 py-12 text-center sm:px-6"><div className="mx-auto max-w-3xl"><TrendingUp className="mx-auto text-blue-400"/><h2 className="mt-3 text-3xl font-black text-white">Choose the service that fits you.</h2><p className="mt-4 leading-7 text-zinc-400">Review the signal format, start with the free community, and keep your risk within your own plan. Trading can result in losses; returns and challenge outcomes are not guaranteed.</p><div className="mt-6 flex flex-col justify-center gap-3 sm:flex-row"><Link to="/free" className="rounded-xl bg-emerald-600 px-6 py-3 font-bold text-white hover:bg-emerald-500">Start free</Link><Link to="/pricing" className="rounded-xl border border-zinc-700 px-6 py-3 font-bold text-white">View plans & payment</Link></div></div></section>
  </PublicLayout>;
}
