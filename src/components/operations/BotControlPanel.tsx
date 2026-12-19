import {Activity, Bot, CircleDollarSign, Power, ShieldCheck, Wallet} from 'lucide-react';
import {useId} from 'react';

type Props = {
  name?: string;
  provider?: string;
  environment?: string;
  runtime: string;
  pending: boolean;
  startBlocked: string | null;
  controlsDisabled?: boolean;
  observationFresh: boolean;
  observedAt: string | null;
  finance: Record<string, number | string | null> | null;
  onToggle: () => void;
  onStop: () => void;
};

function botControlLabel(runtime: string) {
  if (runtime === 'START' || runtime === 'RESUME') return 'Start requested';
  if (runtime === 'STOP_AFTER_FLAT') return 'Stopping after positions close';
  if (runtime === 'PAUSE_NEW_ENTRIES') return 'New entries paused';
  if (runtime === 'MANAGE_ONLY') return 'Managing existing positions';
  if (runtime === 'EMERGENCY_STOP') return 'Emergency stop recorded';
  return 'Start not requested';
}

function amount(value: unknown) {
  if (value === null || value === undefined || value === '') return 'Unknown';
  const number = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(number) ? number.toLocaleString('en-KE', {minimumFractionDigits: 2, maximumFractionDigits: 2}) : 'Unknown';
}

/** Presentation only. Runtime intent and provider observations are deliberately
 * separate; only the existing account authority can accept a control request. */
export function BotControlPanel({name, provider, environment, runtime, pending, startBlocked, controlsDisabled = false, observationFresh, observedAt, finance, onToggle, onStop}: Props) {
  const safetyId = useId();
  const started = runtime === 'START' || runtime === 'RESUME';
  const currency = typeof finance?.currency === 'string' ? finance.currency : null;
  const observation = observedAt && Number.isFinite(Date.parse(observedAt))
    ? new Date(observedAt).toLocaleString('en-KE', {timeZone: 'Africa/Nairobi', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true}) + ' EAT'
    : 'No provider observation';
  const metrics = [
    {key: 'balance', label: 'Account balance', icon: Wallet},
    {key: 'equity', label: 'Account equity', icon: Activity},
    {key: 'freeMargin', label: 'Available margin', icon: ShieldCheck},
    {key: 'unrealizedPnl', label: 'Open P&L', icon: CircleDollarSign},
  ] as const;
  return <section aria-label="Bot controls" className="relative isolate overflow-hidden rounded-3xl border border-zinc-800 bg-zinc-950 shadow-xl">
    <div aria-hidden="true" className={`pointer-events-none absolute -left-24 top-8 -z-10 h-80 w-80 rounded-full blur-3xl ${started ? 'bg-emerald-500/10' : 'bg-blue-500/10'}`}/>
    <header className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-800/80 px-5 py-5 sm:px-7">
      <div className="flex min-w-0 items-center gap-3">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-blue-400/20 bg-blue-500/10 text-blue-300"><Bot size={25} aria-hidden="true"/></div>
        <div className="min-w-0"><p className="text-[10px] font-semibold uppercase tracking-[.22em] text-blue-300">HashiBot execution</p><h3 className="mt-1 break-words text-lg font-semibold text-zinc-100">{name || 'Your trading bot'}</h3><p className="mt-1 text-xs text-zinc-400">{[provider?.toUpperCase(), environment?.toUpperCase()].filter(Boolean).join(' · ') || 'Selected trading account'}</p></div>
      </div>
      <span data-testid="bot-control-state" className={`inline-flex max-w-full items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium ${started ? 'border-emerald-400/20 bg-emerald-400/10 text-emerald-200' : 'border-zinc-700 bg-zinc-900 text-zinc-300'}`}><span aria-hidden="true" className={`h-1.5 w-1.5 shrink-0 rounded-full ${started ? 'bg-emerald-300' : 'bg-zinc-500'}`}/>{botControlLabel(runtime)}</span>
    </header>
    <div className="grid min-w-0 items-center gap-7 p-5 sm:p-7 lg:grid-cols-[minmax(0,.9fr)_minmax(0,1.1fr)] lg:gap-10">
      <div className="min-w-0 py-2 text-center">
        <div className={`mx-auto flex aspect-square w-64 max-w-full items-center justify-center rounded-full border p-4 ${started ? 'border-emerald-300/10 bg-emerald-400/[.035]' : 'border-blue-300/10 bg-blue-400/[.035]'}`}>
          <button type="button" aria-label={started ? 'Stop bot' : 'Start bot'} aria-describedby={safetyId} disabled={pending || controlsDisabled || (!started && Boolean(startBlocked))} onClick={onToggle}
            className={`flex h-full w-full flex-col items-center justify-center rounded-full border-2 px-5 transition duration-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-8 focus-visible:outline-blue-300 disabled:cursor-not-allowed disabled:opacity-50 ${started ? 'border-emerald-300/70 bg-gradient-to-b from-emerald-400/20 to-emerald-950/30 text-emerald-100 shadow-[0_0_45px_rgba(52,211,153,.13),inset_0_0_35px_rgba(52,211,153,.07)] hover:border-emerald-200 hover:bg-emerald-500/20' : 'border-blue-400/70 bg-gradient-to-b from-blue-400/20 to-blue-950/30 text-blue-100 shadow-[0_0_45px_rgba(59,130,246,.13),inset_0_0_35px_rgba(59,130,246,.07)] hover:border-blue-200 hover:bg-blue-500/20'}`}>
            <Power size={45} strokeWidth={1.5} aria-hidden="true"/>
            <span className="mt-4 text-xl font-bold tracking-wide">{pending ? 'Updating…' : started ? 'Stop bot' : 'Start bot'}</span>
            <span className="mt-2 text-[11px] text-current opacity-70">{started ? 'Stop new entries' : 'Request new entries'}</span>
          </button>
        </div>
        <p className="mx-auto mt-5 max-w-xs text-xs leading-5 text-zinc-400">{controlsDisabled ? 'Controls are unavailable in this view.' : !started && startBlocked ? startBlocked : started ? 'Your start request is saved. Each new trade still requires current account and provider checks.' : 'Start your bot when this account is ready. Its assigned strategy and risk settings stay in place.'}</p>
        {!started&&<button type="button" aria-label="Stop bot" disabled={pending||controlsDisabled} onClick={onStop} className="mt-3 rounded-lg px-3 py-2 text-xs font-medium text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100 disabled:opacity-40">Stop new entries</button>}
      </div>
      <div className="min-w-0">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2"><h4 className="text-sm font-semibold text-zinc-200">Account overview</h4><span className={`inline-flex items-center gap-1.5 text-xs ${observationFresh ? 'text-emerald-300' : 'text-amber-200'}`}><span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${observationFresh ? 'bg-emerald-300' : 'bg-amber-300'}`}/>{observationFresh ? 'Fresh provider data' : 'Awaiting fresh data'}</span></div>
        <dl className="grid min-w-0 grid-cols-2 gap-3">
          {metrics.map(({key, label, icon: Icon}) => <div key={key} className="min-w-0 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4"><dt className="flex items-center gap-2 text-xs leading-5 text-zinc-400"><Icon size={15} className="shrink-0 text-zinc-500" aria-hidden="true"/>{label}</dt><dd className="mt-3 break-words text-base font-semibold tabular-nums text-zinc-100 sm:text-2xl">{amount(finance?.[key])}</dd><span className="mt-1 block min-h-4 text-[10px] uppercase tracking-wider text-zinc-500">{currency ?? 'Currency not supplied'}</span></div>)}
        </dl>
        <p className="mt-3 text-xs leading-5 text-zinc-500">{observation}. Values reflect the latest saved provider observation.</p>
      </div>
    </div>
    <footer className="flex gap-2 border-t border-zinc-800/80 bg-zinc-900/40 px-5 py-4 text-xs leading-5 text-zinc-400 sm:px-7"><ShieldCheck size={16} className="mt-0.5 shrink-0 text-blue-300" aria-hidden="true"/><p id={safetyId}>Stop pauses new entries. Existing positions keep their protection and management; they are not closed immediately.</p></footer>
  </section>;
}
