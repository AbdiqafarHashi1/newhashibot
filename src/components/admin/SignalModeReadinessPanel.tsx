import { Link } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { isOwnerPreview } from '../../lib/ownerPreview/state';
import { useSignalModeReadiness, type SignalMarketScope } from '../../hooks/useSignalModeReadiness';

const featureLabels = { signals: 'Signals & lifecycle', intelligence: 'Market briefings', incentives: 'Free guides & invitations', membership: 'Subscriber access' };
const audienceLabels = { VIP_CRYPTO: 'Crypto VIP', VIP_FOREX_GOLD: 'Forex & Gold VIP', FREE: 'Free', ADMIN: 'Admin' };

function readinessNextStep(key: string): { label: string; to: string } {
  if(key==='VIP_ARBITRATION_MODE'||key==='VIP_CRYPTO_SYMBOL_BUDGET'||key==='CONDITIONAL_SIGNALS_ENABLED'||key==='scanner_config.markets'||key==='unavailable.runtime')return {label:'Review Signal runtime',to:'/admin/telegram?tab=setup#signal-runtime-settings'};
  if (key === 'ai.source.program' || key === 'ai.source.roster' || key === 'ai.source.consumers') return { label: 'Review original AI source', to: '/admin/telegram?tab=content#ai-opportunity-program' };
  if (key === 'ai.strategy.review') return { label: 'Review hybrid GPT approval', to: '/admin/telegram?tab=content#scanner-review' };
  if (key === 'OPENAI_API_KEY') return {label:'Check the OpenAI connection',to:'/admin/telegram?tab=setup#signal-openai-connection'};
  if (key === 'TELEGRAM_BOT_TOKEN'||key === 'TELEGRAM_WORKER_SECRET'||key === 'TELEGRAM_WEBHOOK_SECRET') return {label:'Check the Telegram connection',to:'/admin/telegram?tab=setup#signal-telegram-connection'};
  if (key.startsWith('channel.')) return { label: 'Review channel setup', to: '/admin/telegram?tab=channels' };
  if (key.startsWith('schedule.') || key === 'scanner_config.schedule_enabled'||key === 'phase_o.CONTENT_PROOF') return { label: 'Review service start', to: '/admin/telegram?tab=setup#signal-service-start' };
  if (key === 'ai.analysis.model') return {label:'Review prepared models',to:'/admin/telegram?tab=setup#signal-model-settings'};
  if (key === 'ai.credit_period') return {label:'Confirm spending allowance',to:'/admin/telegram?tab=content#api-allowance'};
  if (key.startsWith('phase_o.')) return { label: 'Prepare approved content', to: '/admin/telegram?tab=content' };
  if (key === 'approved_strategy_scope') return { label: 'Review approved strategies', to: '/admin/operator/signals?tab=strategies' };
  if (['VIP_MARKET_DATA', 'MT5_MARKET_DATA_FEED_ID', 'VIP_FX_CALENDAR_URL','SIGNAL_FOREX_PROVIDER','OANDA_SIGNAL_CONFIGURATION'].includes(key)) return { label: 'Review Forex & Gold feed', to: '/admin/telegram?tab=setup#signal-forex-data-setup' };
  if (key.startsWith('scanner_config.') || key === 'VIP_CRYPTO_SYMBOL_BUDGET' || key === 'CONDITIONAL_SIGNALS_ENABLED' || key === 'VIP_ARBITRATION_MODE') return { label: 'Review scanner settings', to: '/admin/scanner-config' };
  return { label: 'Review backend setup', to: '/admin/launch' };
}

export function SignalModeReadinessPanel({ compact = false, market = 'ALL' }: { compact?: boolean; market?: SignalMarketScope }) {
  const { session } = useAuth();
  const preview = isOwnerPreview();
  const sessionKey = session ? `${session.user.id}:${session.expires_at ?? 'session'}` : null;
  const { data, loading, error, freshness, refresh } = useSignalModeReadiness(sessionKey, !preview);
  const current = freshness === 'CURRENT';
  const strategies = data?.strategies.filter(strategy => market === 'ALL' || strategy.channel === market) ?? [];
  const pilot=data?.scope.source_mode==='AI_ONLY';
  const channels = data?.channels.filter(channel => (!pilot||channel.audience==='VIP_CRYPTO'&&data.scope.markets.includes('crypto')||channel.audience==='VIP_FOREX_GOLD'&&data.scope.markets.includes('forex'))&&(market === 'ALL' || channel.audience === market || channel.audience === 'FREE' || channel.audience === 'ADMIN')) ?? [];
  const blockers = data?.checks.filter(check => !check.ready) ?? [];
  const title = freshness === 'LOADING' ? 'Checking configuration' : freshness === 'UNAVAILABLE' ? 'Configuration unavailable' : freshness === 'STALE' ? 'Last observation · refresh required' : data?.state === 'PREPARATION_REQUIRED' ? 'Preparation required' : data?.state === 'PREPARED_SCANNER_PAUSED' ? 'Prepared · scanner paused' : 'Configured · scanner switch on';
  const at = data ? new Date(data.observedAt).toLocaleString('en-KE', { timeZone: 'Africa/Nairobi', dateStyle: 'medium', timeStyle: 'short' }) : null;
  return <section aria-label="Signal Mode readiness" className="space-y-4 rounded-2xl border border-zinc-800 bg-zinc-900/50 p-4 sm:p-5">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div><h2 className="text-lg font-semibold">Signal Mode readiness</h2><p className="mt-1 text-sm text-zinc-400">Check the deployed configuration before enabling publication.</p></div>
      <button type="button" disabled={loading || !session || preview} onClick={() => void refresh()} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-zinc-700 px-3 py-2 text-sm disabled:opacity-40"><RefreshCw size={14} className={loading ? 'animate-spin' : ''}/>{loading ? 'Checking…' : 'Refresh readiness'}</button>
    </header>
    <p role="status" className={`text-sm font-semibold ${current && data?.scannerOnlyConfigurationReady ? 'text-cyan-200' : 'text-amber-200'}`}>{title}</p>
    {at && <p className="text-xs text-zinc-400">Observed {at} EAT{freshness === 'STALE' ? ' · previous evidence, not current readiness' : ''}</p>}
    {!data && !loading && <p className="text-sm text-zinc-400">{preview ? 'Preview does not inspect production readiness.' : !session ? 'Sign in as an administrator to inspect the backend configuration.' : error ?? 'No readiness observation is available. Check backend deployment and retry.'}</p>}
    {data && error && <p role="alert" className="text-sm text-amber-200">{error} Previous evidence is retained below.</p>}
    {data && <>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{Object.entries(featureLabels).map(([key, label]) => {
        const feature = data.features[key];
        return <article key={key} className="rounded-xl border border-zinc-800 bg-zinc-950/50 p-3"><h3 className="text-sm font-medium">{label}</h3><p className="mt-2 text-sm text-zinc-400">{!current ? 'Previous observation: ' : ''}{!feature.inScope?'Not selected for this pilot':feature.configured ? 'Configuration prepared' : `${feature.blockers.length} preparation item${feature.blockers.length === 1 ? '' : 's'}`}</p></article>;
      })}</div>
      <div aria-label="Independent AI controls" className="rounded-xl border border-zinc-800 bg-zinc-950/50 p-3">
        <dl className="grid gap-3 text-sm sm:grid-cols-3">
          <div><dt className="text-xs text-zinc-400">Original AI source{!current && ' · previous observation'}</dt><dd className="mt-1 font-medium">{data.ai.sourceMode}</dd></div>
          <div><dt className="text-xs text-zinc-400">Hybrid strategy review{!current && ' · previous observation'}</dt><dd className="mt-1 font-medium">{data.ai.reviewMode}</dd></div>
          <div><dt className="text-xs text-zinc-400">Standard profile catalog</dt><dd className="mt-1 font-medium">{data.ai.profileRevision === null ? 'Deployment not verified' : `Revision ${data.ai.profileRevision} verified${!current ? ' at last observation' : ''}`}</dd></div>
        </dl>
        <p className="mt-3 text-xs leading-5 text-zinc-400">The runtime lane and the approved source programme must agree. Off pauses new discovery; Shadow holds subscriber entries. Existing active plans continue their observed lifecycle. AI-only mode skips legacy discovery and its extra GPT strategy reviews.</p>
        <div className="mt-2 flex flex-wrap gap-4 text-sm text-blue-300"><Link to="/admin/telegram?tab=content#ai-opportunity-program">Review original AI source →</Link><Link to="/admin/telegram?tab=content#scanner-review">Review hybrid GPT approval →</Link></div>
      </div>
      <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-zinc-300"><span>{pilot?'AI-only pilot · ':''}{!pilot&&<>{strategies.filter(strategy => strategy.ready).length} / {strategies.length} {market === 'ALL' ? 'source-approved' : audienceLabels[market]} strategy controls prepared</>}</span><span>Scanner switch {data.finalSwitch.enabled ? 'on' : 'off'}{!current && ' at last observation'}</span></div>
      <p className="text-xs leading-5 text-zinc-400">Prepared strategy controls describe the saved source scope. Every new candidate still needs a compatible track, an actual bounded holding contract and current GPT approval. Source reapproval cannot override these checks.</p>
      <p className="text-xs leading-5 text-zinc-400">Configuration does not prove delivery. Verify current feeds, worker receipts, Telegram messages and membership fulfillment. {pilot?'Preparation checks only the selected runtime markets and their VIP rooms.':'The market selection narrows details; preparation checks the full hybrid service.'}</p>
      <details open={!compact && blockers.length > 0} className="rounded-xl border border-zinc-800 p-3">
        <summary className="cursor-pointer text-sm font-medium">{blockers.length ? `${blockers.length} preparation items` : 'Configuration checks prepared'}{!current && ' · previous observation'}</summary>
        <ul className="mt-3 space-y-3">{(compact ? blockers.slice(0, 5) : blockers).map(check => {
          const next = readinessNextStep(check.key);
          return <li key={check.key} className="rounded-lg bg-zinc-950/60 p-3"><p className="text-sm leading-6 text-zinc-300">{check.reason}</p><Link to={next.to} className="mt-2 inline-block text-sm text-blue-300">{next.label} →</Link><p className="mt-2 break-all font-mono text-[10px] text-zinc-500">{check.key}</p></li>;
        })}</ul>
        {compact && blockers.length > 5 && <Link to="/admin/operator/signals?tab=readiness" className="mt-3 inline-block text-sm text-blue-300">Review all preparation items →</Link>}
        {!blockers.length && <p className="mt-3 text-sm text-zinc-400">All inspected settings were prepared at the observation time. Connected delivery and account operation require their own receipts.</p>}
      </details>
      {!compact && <>
        <div className="grid gap-3 sm:grid-cols-2">{channels.map(channel => <article key={channel.audience} className="rounded-xl border border-zinc-800 p-3"><h3 className="font-medium">{audienceLabels[channel.audience]}</h3><p className="mt-2 text-sm text-zinc-400">{channel.ready ? 'Saved and permission-verified' : 'Preparation required'}{!current && ' · previous observation'}</p><p className="mt-1 break-all text-xs text-zinc-500">Destination {channel.chatId ?? 'not configured'}</p><Link to="/admin/telegram?tab=channels" className="mt-2 inline-block text-sm text-blue-300">Review channel →</Link></article>)}</div>
        {!pilot&&<details className="rounded-xl border border-zinc-800 p-3"><summary className="cursor-pointer text-sm">Strategy preparation by version and instrument</summary><ul className="mt-3 space-y-3">{strategies.map(strategy => <li key={`${strategy.id}:${strategy.version}`} className="rounded-lg bg-zinc-950/60 p-3"><p className="break-words text-sm font-medium">{strategy.id} · v{strategy.version}</p><p className="mt-1 text-xs text-zinc-400">{strategy.state.replaceAll('_', ' ')} · {strategy.frame}</p><p className="mt-2 break-words text-xs text-zinc-400">{strategy.symbols.join(', ')}</p></li>)}</ul></details>}
        <details className="rounded-xl border border-zinc-800 p-3"><summary className="cursor-pointer text-sm">Connected checks still required</summary><ul className="mt-3 list-disc space-y-2 pl-5 text-sm text-zinc-400">{data.remainingLiveEvidence.map(item => <li key={item}>{item}</li>)}</ul></details>
      </>}
    </>}
  </section>;
}
