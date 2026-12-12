import { Link } from 'react-router-dom';
import { ArrowUpRight } from 'lucide-react';
import { tradingWorkspaces, executionWorkspace, type ModeAccount } from '../../lib/adminModeWorkspace';
import type { LaunchStatus } from '../../lib/launchOverview';

export function TradingModeOverview({ status, now, busy }: { status: LaunchStatus | null; now: number; busy: boolean }) {
  const age = status ? now - Date.parse(status.observedAt) : NaN;
  const current = Number.isFinite(age) && age >= -30_000 && age <= 300_000;
  const observation = current ? status?.checks.find(check => check.name === 'accounts') : undefined;
  const accounts = observation?.state === 'LOADED' && Array.isArray(observation.data)
    && observation.data.every(row => typeof row?.provider === 'string' && typeof row?.account_mode === 'string')
    ? observation.data as ModeAccount[] : null;
  return <section aria-label="Trading modes" className="space-y-3">
    <div><h2 className="text-xl font-bold">Trading modes</h2><p className="mt-1 text-sm text-zinc-400">Choose a service, then control its channels or individual accounts.</p></div>
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{tradingWorkspaces.map(mode => {
      const matched = accounts?.filter(account => executionWorkspace(account) === mode.id);
      const requested = matched?.filter(account => account.execution_enabled && ['START', 'RESUME'].includes(account.runtime_control ?? '')).length;
      return <article key={mode.id} className="flex flex-col rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4 sm:p-5">
        <p className="text-[10px] font-semibold uppercase tracking-widest text-blue-400">{mode.family}</p>
        <Link to={mode.to} className="mt-2 flex items-center justify-between gap-3 text-lg font-semibold text-zinc-100"><span>{mode.title}</span><ArrowUpRight size={17} className="shrink-0 text-blue-400"/></Link>
        <p className="mt-2 text-sm leading-6 text-zinc-400">{mode.description}</p>
        <p className="mt-3 rounded-lg border border-zinc-800 bg-zinc-950/70 px-3 py-2 text-xs leading-5 text-zinc-400">
          {mode.family === 'Signals' ? 'Channel and scanner prerequisites appear in Signal readiness below.' : busy ? 'Checking recorded accounts…' : matched ? `${matched.length} of the latest ${accounts!.length} returned accounts · ${requested} with entries requested. Open the fleet for current account checks.` : 'Account activity unavailable. Open controls to review setup and retry.'}
        </p>
        {mode.id.endsWith('-prop') && <div className="mt-auto flex flex-wrap gap-3 pt-3 text-xs font-semibold text-blue-300">{[['Evaluation', 'PROP_EVALUATION'], ['Funded', 'PROP_FUNDED'], ['Instant', 'PROP_INSTANT']].map(([label, stage]) => <Link key={stage} to={`${mode.to}&stage=${stage}`}>{label} →</Link>)}</div>}
      </article>;
    })}</div>
    <p className="text-xs leading-5 text-zinc-500">Account observations are bounded to the latest 20 records. An entry request is not proof of a connected runner, a fill or a return.</p>
  </section>;
}
