import { Link } from 'react-router-dom';
import { ArrowRight, CheckCircle, LockKeyhole, Send, ShieldCheck, Sparkles } from 'lucide-react';
import { CommerceLayout } from '../../components/layout/CommerceLayout';
import { MpesaCheckout } from '../../components/commerce/MpesaCheckout';
import { WhopCheckout } from '../../components/commerce/WhopCheckout';
import { SignalIntelligenceOverview } from '../../components/public/SignalIntelligence';
import { ManualMpesaCheckout } from '../../components/commerce/ManualMpesaCheckout';

const benefits = ['Actionable setups', 'Entry zones', 'Protective stops', 'Targets or trailing exits', 'AI market briefings', 'Risk education', 'Trade updates', 'Two private VIP channels', 'Forex + Gold + Crypto'];

export default function Vip() {
  return <CommerceLayout>
    <section className="relative overflow-hidden border-b border-zinc-800 px-4 py-9 sm:px-6 sm:py-14">
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_top,_rgba(37,99,235,.18),transparent_50%)]" />
      <div className="relative mx-auto max-w-4xl text-center">
        <div className="inline-flex items-center gap-2 rounded-full border border-blue-500/30 bg-blue-500/10 px-3 py-1.5 text-[11px] font-bold uppercase tracking-[.16em] text-blue-300"><Sparkles size={13}/> HashiBot VIP Signals</div>
        <h1 className="mt-4 text-4xl font-black leading-[1.05] tracking-tight text-white sm:text-6xl">Know the context.<br/><span className="text-blue-400">Follow a clear plan.</span></h1>
        <p className="mx-auto mt-4 max-w-2xl text-[15px] leading-6 text-zinc-300 sm:text-base sm:leading-7">One membership for Crypto VIP and Forex & Gold VIP. Get systematic setups, AI market interpretation and risk education in Telegram, with your subscription and signal records in your account.</p>
        <a href="#vip-purchase" className="mx-auto mt-6 inline-flex min-h-12 items-center justify-center rounded-xl bg-blue-600 px-7 py-3 font-bold text-white hover:bg-blue-500">Choose your payment option</a>
        <p className="mt-3 flex items-center justify-center gap-1.5 text-xs text-zinc-400"><LockKeyhole size={12}/> KES 3,500 / 30 days · USD 29/month option</p>
      </div>
    </section>

    <div className="mx-auto max-w-3xl px-4 py-5 text-center text-sm text-zinc-400">Conditional setups, entry zones, protective stops and follow-ups in one clear format. Signal frequency varies with market conditions.</div>
    <SignalDemo />
    <SignalIntelligenceOverview/>

    <section id="vip-purchase" className="scroll-mt-20 border-b border-zinc-800 bg-zinc-900/30 px-4 py-10 sm:px-6"><div className="mx-auto max-w-5xl"><div className="text-center"><p className="text-xs font-black uppercase tracking-widest text-emerald-400">Choose your VIP term</p><h2 className="mt-2 text-3xl font-black text-white">Pay, confirm access, link Telegram.</h2><p className="mx-auto mt-3 max-w-2xl text-sm leading-6 text-zinc-400">Pay the confirmed amount, then send your transaction code and Telegram contact to our WhatsApp. We verify payment and help with registration and access. Your account shows the subscription status and next Telegram step.</p></div><div id="manual-mpesa" className="mx-auto mt-7 max-w-2xl scroll-mt-20"><ManualMpesaCheckout/></div><details className="mt-5 rounded-xl border border-zinc-800 p-4"><summary className="cursor-pointer text-sm font-bold text-zinc-200">Automatic and international checkout</summary><div className="mt-4 grid gap-4 lg:grid-cols-2"><MpesaCheckout termDays={30}/><WhopCheckout product="HASHIBOT_VIP_SIGNALS"/></div></details></div></section>



    <section className="mx-auto max-w-5xl px-4 py-9 sm:px-6"><div className="grid overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900/50 md:grid-cols-[1.15fr_.85fr]"><div className="p-5 sm:p-7"><p className="text-[11px] font-bold uppercase tracking-[.16em] text-blue-400">Everything you need to act</p><h2 className="mt-2 text-2xl font-extrabold text-white">The complete setup, at a glance.</h2><div className="mt-5 grid grid-cols-2 gap-x-4 gap-y-3">{benefits.map(item => <div key={item} className="flex gap-2 text-sm text-zinc-300"><CheckCircle className="mt-0.5 shrink-0 text-emerald-400" size={15}/>{item}</div>)}</div></div><div className="border-t border-zinc-800 bg-zinc-950/60 p-5 md:border-l md:border-t-0 sm:p-7"><ShieldCheck className="text-blue-400" size={22}/><h2 className="mt-3 text-xl font-extrabold text-white">Clarity over noise</h2><p className="mt-3 text-sm leading-6 text-zinc-400">AI briefings explain market conditions around rule-based strategies. Receive clear trade levels, a TP1 milestone image when eligible, and text follow-ups for all other outcomes.</p><p className="mt-4 text-xs text-zinc-600">Trading involves risk. Signals are informational, and returns are not guaranteed.</p></div></div></section>

    <section className="mx-auto max-w-4xl px-4 py-9 text-center sm:px-6"><h2 className="text-2xl font-extrabold text-white sm:text-3xl">Ready for the full signal stream?</h2><a href="#vip-purchase" className="mt-5 inline-flex rounded-xl bg-blue-600 px-7 py-3 text-sm font-bold text-white">Choose your VIP term</a><p className="mt-4 text-xs text-zinc-500">Prefer to start with Free? <Link to="/free" className="text-zinc-300 underline">Join Free</Link></p></section>
  </CommerceLayout>;
}

function SignalDemo() {
  const evidence = ['Structure aligned', 'Momentum confirmed', 'Volatility acceptable', 'Timing/liquidity filter passed', 'Risk filters passed'];

  return <section className="border-b border-zinc-800/80 bg-zinc-900/20 px-4 py-8 sm:px-6 sm:py-10">
    <div className="mx-auto max-w-3xl">
      <div className="mb-4">
        <p className="text-[11px] font-bold uppercase tracking-[.18em] text-blue-400">Example VIP signal</p>
        <h2 className="mt-1 text-xl font-extrabold text-white sm:text-2xl">See exactly what arrives in VIP.</h2>
        <p className="mt-2 text-sm leading-6 text-zinc-400">A complete setup, followed by management updates as the trade develops.</p>
      </div>

      <div className="rounded-2xl border border-zinc-700/80 bg-[#070a10] p-2.5 shadow-2xl shadow-black/30 sm:p-4">
        <article aria-label="Illustrative HashiBot VIP signal message" className="overflow-hidden rounded-xl border border-blue-500/20 bg-[#10141d]">
          <header className="flex items-center justify-between gap-3 border-b border-zinc-800 bg-[#131925] px-3.5 py-3 sm:px-4">
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-blue-500 to-blue-700 text-white ring-2 ring-blue-400/20"><Send size={16}/></span>
              <div className="min-w-0"><h3 className="truncate text-sm font-extrabold text-white">HashiBot VIP</h3><p className="text-[11px] font-medium text-blue-300">Private VIP Signal</p></div>
            </div>
            <span className="shrink-0 rounded-full border border-amber-400/25 bg-amber-400/10 px-2 py-1 text-[9px] font-bold uppercase tracking-wider text-amber-200">Example template</span>
          </header>

          <div className="px-3.5 py-4 sm:px-5">
            <p className="text-[11px] font-black uppercase tracking-[.16em] text-blue-300">HashiBot VIP Signal</p>
            <div className="mt-3 flex flex-wrap items-center gap-2"><span className="text-2xl font-black tracking-tight text-white">EURUSD</span><span className="rounded-md bg-emerald-500/15 px-2.5 py-1 text-xs font-black text-emerald-400 ring-1 ring-inset ring-emerald-500/30">BUY</span><span className="rounded-md bg-blue-500/15 px-2.5 py-1 text-xs font-black text-blue-300 ring-1 ring-inset ring-blue-500/30">A+ QUALIFIED</span></div>

            <dl className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
              {[['Market', 'FOREX'], ['Strategy', 'Example: Structure + Momentum'], ['Timeframe', '15M'], ['Status', '🟢 SIGNAL ACTIVE']].map(([label, value]) => <div key={label} className={`${label === 'Strategy' ? 'col-span-2 sm:col-span-1' : ''} rounded-lg border border-zinc-800 bg-zinc-950/60 px-3 py-2.5`}><dt className="text-[9px] font-bold uppercase tracking-wider text-zinc-500">{label}</dt><dd className={`mt-1 text-xs font-bold ${label === 'Status' ? 'text-emerald-400' : 'text-zinc-200'}`}>{value}</dd></div>)}
            </dl>

            <div className="mt-3 grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-zinc-800 bg-zinc-800 sm:grid-cols-4">
              <div className="col-span-2 bg-zinc-950 p-3 sm:col-span-1"><p className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">Entry</p><p className="mt-1 whitespace-nowrap font-mono text-sm font-bold text-white">1.17320 – 1.17345</p></div>
              <div className="bg-zinc-950 p-3"><p className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">Stop loss</p><p className="mt-1 font-mono text-sm font-bold text-red-300">1.17180</p></div>
              <div className="bg-zinc-950 p-3"><p className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">Risk</p><p className="mt-1 font-mono text-sm font-bold text-white">0.5%</p></div>
              <div className="col-span-2 bg-zinc-950 p-3 sm:col-span-1"><p className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">Take profit</p><p className="mt-1 font-mono text-sm font-bold text-emerald-300">TP1: 1.17480</p><p className="mt-0.5 font-mono text-sm font-bold text-emerald-300">TP2: 1.17640</p></div>
            </div>
            <p className="mt-2 text-[10px] leading-4 text-zinc-500"><strong className="text-zinc-400">R:R from 1.17345:</strong> TP1 0.82R · TP2 1.79R (calculated from the top of the entry range to the stop).</p>

            <div className="mt-4"><p className="text-[10px] font-bold uppercase tracking-[.14em] text-zinc-400">Setup context <span className="font-medium normal-case tracking-normal text-zinc-600">· illustrative checks</span></p><div className="mt-2 flex flex-wrap gap-1.5">{evidence.map(item => <span key={item} className="rounded-full border border-zinc-700 bg-zinc-800/70 px-2.5 py-1 text-[10px] font-medium text-zinc-300"><span className="mr-1 text-emerald-400">✓</span>{item}</span>)}</div></div>
          </div>
        </article>

        <div aria-label="Illustrative signal lifecycle" className="my-2.5 flex flex-wrap items-center justify-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-950/70 px-2 py-2 text-[9px] font-bold uppercase tracking-wide sm:gap-2 sm:text-[10px]"><span className="text-emerald-400">Signal active</span><ArrowRight className="text-zinc-600" size={11}/><span className="text-emerald-400">TP1 hit</span><ArrowRight className="text-zinc-600" size={11}/><span className="text-blue-300">Break even</span><ArrowRight className="text-zinc-600" size={11}/><span className="text-white">TP2 active</span></div>

        <article aria-label="Illustrative HashiBot management update message" className="ml-auto max-w-[95%] overflow-hidden rounded-xl rounded-tr-sm border border-blue-500/25 bg-blue-950/25 sm:max-w-[88%]">
          <header className="flex items-center gap-2 border-b border-blue-500/15 px-3.5 py-2.5"><span className="flex h-7 w-7 items-center justify-center rounded-full bg-blue-600 text-white"><Send size={12}/></span><div><h3 className="text-xs font-bold text-white">HashiBot Management Update</h3><p className="text-[10px] text-blue-300">EURUSD BUY</p></div></header>
          <div className="space-y-1 px-3.5 py-3 text-xs leading-5 text-zinc-300"><p className="font-extrabold text-emerald-400">✅ TP1 REACHED · 1.17480</p><p>The reference feed reached the first target.</p><p>For this example plan, protect the remainder at your entry if you chose to follow its TP2 runner.</p><p>TP2 remains the next published level. Check your own broker price and fills.</p><p className="pt-1 text-[11px] text-zinc-500">A price update does not report money earned or change a signal subscriber’s account.</p></div>
        </article>
      </div>

      <p className="mt-3 rounded-lg border border-zinc-800 bg-zinc-950/40 px-3 py-2 text-center text-[10px] leading-4 text-zinc-500">Example only — this demonstrates the VIP signal format. It is not a live signal, historical trade, or performance claim.</p>
      <p className="mx-auto mt-4 max-w-2xl text-center text-sm font-semibold leading-6 text-zinc-300">This is what VIP means: the full setup, the levels, and the management updates — not just a direction.</p>
    </div>
  </section>;
}
