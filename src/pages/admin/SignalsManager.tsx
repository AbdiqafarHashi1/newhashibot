import {callEdgeFunction} from '../../lib/edgeFunctionStatus';
import {isOwnerPreview} from '../../lib/ownerPreview/state';
import {ConditionalSignalsPanel} from '../../components/operations/ConditionalSignalsPanel';
import {OwnerWeeklyReview} from '../../components/operations/OwnerWeeklyReview';
import { useEffect, useState, useCallback, useRef } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AdminLayout } from '../../components/layout/AdminLayout';
import { SignalModeReadinessPanel } from '../../components/admin/SignalModeReadinessPanel';
import { SignalModeStrategies } from '../../components/operations/SignalModeStrategies';
import { hasTelegramReceipt, signalMarketScope, signalMarketTypes, signalPublicationDestinations, signalPublicationTerms, type SignalMarketScope } from '../../hooks/useSignalModeReadiness';
import { supabase } from '../../lib/supabase';
import { Signal } from '../../lib/types';
import { gradeBadge, directionBadge, statusBadge, Badge } from '../../components/ui/Badge';
import { RiskGuidanceDetail } from '../../components/ui/RiskGuidance';
import { useAuth } from '../../contexts/AuthContext';
import { RefreshCw, AlertTriangle, CheckCircle, XCircle, ChevronDown, ChevronUp } from 'lucide-react';
import { getFrontendSupabaseUrl } from '../../lib/supabaseEnv';

interface TelegramDelivery {
  id: string;
  signal_id: string;
  delivery_type: string;
  status: 'pending' | 'sent' | 'failed' | 'skipped';
  telegram_message_id: string;
  error_message: string;
  created_at: string;
}

const FILTER_OPTIONS = [
  { key: 'active', label: 'Active / Waiting' },
  { key: 'all', label: 'All recorded states' },
  { key: 'real_data', label: 'Market-data records' },
  { key: 'historical_demo', label: 'Historical Demo' },
  { key: 'sent_tg', label: 'Sent to TG' },
  { key: 'tp1_hit', label: 'TP1 Hit' },
  { key: 'tp2_hit', label: 'TP2 Hit' },
  { key: 'sl_hit', label: 'SL Hit' },
  { key: 'expired', label: 'Expired' },
  { key: 'cancelled', label: 'Cancelled' },
];

type Publication = { id: string; entity_type: string; entity_id: string; event_type: string; event_version: number; destination: string; status: string; last_error: string | null; created_at: string; uncertain_parts: number };
type PublicationPart = { publication_work_id: string; message_part: number; state: string; telegram_message_id: string | null };
type PublicationTruth = { id: string; event_type: string; event_version: number; payload: unknown };

function PublicationJournal({ market }: { market: SignalMarketScope }) {
  const generation = useRef(0);
  const invalidate = useCallback(() => { generation.current++; }, []);
  const [view, setView] = useState<{ market: SignalMarketScope; rows: Publication[]; parts: PublicationPart[]; truth: PublicationTruth[]; loading: boolean; error: string; receiptError: boolean; truthError: boolean; observedAt: string | null }>({ market, rows: [], parts: [], truth: [], loading: true, error: '', receiptError: false, truthError: false, observedAt: null });
  const load = useCallback(async () => {
    const request = ++generation.current;
    setView({ market, rows: [], parts: [], truth: [], loading: true, error: '', receiptError: false, truthError: false, observedAt: null });
    try {
      const result = await supabase.from('canonical_reporting_operations')
        .select('id,entity_type,entity_id,event_type,event_version,destination,status,last_error,created_at,uncertain_parts')
        .in('destination', signalPublicationDestinations(market)).neq('event_type', 'EDITORIAL')
        .order('created_at', { ascending: false }).limit(150);
      if (result.error) throw new Error('Publication evidence is unavailable. Check backend deployment and administrator access, then retry.');
      const rows = (result.data ?? []) as Publication[];
      const lifecycleIds = [...new Set(rows.filter(row => row.entity_type === 'lifecycle_event').map(row => row.entity_id))];
      const [receipts, truth] = await Promise.all([
        rows.length ? supabase.from('canonical_telegram_delivery_parts').select('publication_work_id,message_part,state,telegram_message_id').in('publication_work_id', rows.map(row => row.id)).limit(1000) : Promise.resolve({ data: [], error: null }),
        lifecycleIds.length ? supabase.from('canonical_lifecycle_events').select('id,event_type,event_version,payload').in('id', lifecycleIds).limit(150) : Promise.resolve({ data: [], error: null }),
      ]);
      if (request === generation.current) setView({ market, rows, parts: (receipts.data ?? []) as PublicationPart[], truth: (truth.data ?? []) as PublicationTruth[], loading: false, error: '', receiptError: Boolean(receipts.error), truthError: Boolean(truth.error), observedAt: new Date().toISOString() });
    } catch (error) {
      if (request === generation.current) setView({ market, rows: [], parts: [], truth: [], loading: false, error: error instanceof Error ? error.message : 'Publication evidence could not be loaded.', receiptError: true, truthError: true, observedAt: null });
    }
  }, [market]);
  useEffect(() => { void load(); return invalidate; }, [load, invalidate]);
  const current = view.market === market ? view : null;
  return <section aria-label="Canonical signal publication" className="space-y-4 rounded-2xl border border-zinc-800 p-4 sm:p-5">
    <header className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="text-xl font-semibold">Setups, confirmations & outcomes</h2><p className="mt-2 max-w-3xl text-sm leading-6 text-zinc-400">Latest publication events from the selected VIP audience. Each strategy keeps its own confirmation, entry deadline and stop, target, trailing or timed-exit rules.</p></div><button disabled={!current || current.loading} onClick={() => void load()} className="min-h-10 rounded-lg border border-zinc-700 px-3 py-2 text-sm disabled:opacity-40">{!current || current.loading ? 'Loading…' : 'Refresh activity'}</button></header>
    {current?.observedAt && <p className="text-xs text-zinc-500">Loaded {new Date(current.observedAt).toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' })} EAT · latest 150 events · editorial messages excluded</p>}
    {current?.error && <p role="alert" className="text-sm text-amber-200">{current.error}</p>}
    {current?.receiptError && !current.error && <p role="alert" className="text-sm text-amber-200">Message receipts could not be loaded. Publication states alone do not establish delivery.</p>}
    {current?.truthError && !current.error && <p role="alert" className="text-sm text-amber-200">Stored strategy terms could not be loaded. Publication records remain available below.</p>}
    {!current || current.loading ? <p role="status" className="text-sm text-zinc-400">Loading canonical publication evidence…</p> : current.error ? null : !current.rows.length ? <p className="text-sm text-zinc-400">No publication events were returned for this market. Review readiness and scanner receipts to confirm whether the service is running.</p> : <div className="space-y-3">{current.rows.map(row => {
      const parts = current.parts.filter(part => part.publication_work_id === row.id);
      const acknowledged = parts.filter(hasTelegramReceipt);
      const truth = current.truth.find(item => item.id === row.entity_id && item.event_type === row.event_type && item.event_version === row.event_version);
      const terms = signalPublicationTerms(truth?.payload);
      return <article key={row.id} className="rounded-xl border border-zinc-800 bg-zinc-950/50 p-3"><div className="flex flex-wrap justify-between gap-2"><h3 className="text-sm font-semibold">{terms.symbol ? `${terms.symbol} · ${terms.direction ?? ""} · ${(terms.status ?? row.event_type).replaceAll("_", " ")}` : row.event_type.replaceAll("_", " ")}</h3><span className="text-xs text-zinc-400">{row.destination === 'vip_crypto' ? 'Crypto VIP' : 'Forex & Gold VIP'} · {row.status}</span></div>{truth && <div className="mt-3 space-y-2"><p className="break-words text-xs text-zinc-400">{terms.strategy ?? 'Recorded strategy'}{terms.management && ` · ${terms.management.replaceAll('_', ' ')}`}</p><div className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-zinc-300">{terms.entry !== null && <span>Reference entry {terms.entry}</span>}{terms.stop !== null && <span>Initial stop {terms.stop}</span>}{terms.target !== null && <span>Target {terms.target}</span>}{terms.exitLevel !== null && <span>{terms.status === 'TRAIL_UPDATE' ? 'Updated reference stop' : 'Outcome level'} {terms.exitLevel}</span>}{terms.netR !== null && <span>Reference result {terms.netR.toFixed(2)}R</span>}</div>{terms.entryDeadline && <p className="text-xs text-zinc-400">Entry deadline {new Date(terms.entryDeadline).toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' })} EAT</p>}</div>}<p className="mt-2 break-all text-xs text-zinc-400">Reference {terms.reference ?? row.entity_id} · revision {row.event_version}</p><time className="mt-1 block text-xs text-zinc-500" dateTime={row.created_at}>{new Date(row.created_at).toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' })} EAT</time><p className={`mt-2 text-sm ${acknowledged.length && !current.receiptError ? 'text-cyan-200' : 'text-zinc-400'}`}>{current.receiptError ? 'Receipt evidence unavailable' : acknowledged.length ? `${acknowledged.length} acknowledged message part${acknowledged.length === 1 ? '' : 's'}` : 'No acknowledged message parts returned'}</p>{Number(row.uncertain_parts) > 0 && <p className="mt-2 text-xs text-amber-200">Uncertain message submission requires reconciliation.</p>}{row.last_error && <details className="mt-2"><summary className="cursor-pointer text-xs text-amber-200">Delivery diagnostic</summary><p className="mt-2 break-words text-xs text-zinc-400">{row.last_error}</p></details>}{acknowledged.length > 0 && <details className="mt-2"><summary className="cursor-pointer text-xs text-blue-300">Message receipt IDs</summary><ul className="mt-2 space-y-1 text-xs text-zinc-400">{acknowledged.map(part => <li key={part.message_part}>Part {part.message_part + 1} · {part.telegram_message_id}</li>)}</ul></details>}</article>;
    })}</div>}
    <div className="flex flex-wrap gap-4 text-sm text-blue-300"><Link to="/admin/telegram?tab=delivery">Delivery recovery for all channels →</Link><Link to="/admin/scanner">Scanner runs and feed health →</Link></div>
  </section>;
}

export default function SignalsManager() {
  const { session } = useAuth();
  const [params, setParams] = useSearchParams();
  const market = signalMarketScope(params.get('market') ?? params.get('mode'));
  const requestedTab = params.get('tab');
  const tab = requestedTab && ['readiness', 'strategies', 'activity', 'archive', 'review'].includes(requestedTab) ? requestedTab : 'activity';
  const changeView = (key: 'market' | 'tab', value: string) => setParams(previous => { const next = new URLSearchParams(previous); next.set(key, value); if (key === 'market') next.delete('mode'); return next; });
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const loadGeneration = useRef(0);
  const invalidateLegacy = useCallback(() => { loadGeneration.current++; }, []);
  const [signals, setSignals] = useState<Signal[]>([]);
  const [deliveries, setDeliveries] = useState<TelegramDelivery[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('active');
  const [msg, setMsg] = useState('');
  const [msgType, setMsgType] = useState<'ok' | 'err'>('ok');
  const [allowDemoTg, setAllowDemoTg] = useState(false);
  const [autoSendTg, setAutoSendTg] = useState(false);
  const [minAutoSendGrade, setMinAutoSendGrade] = useState('A');
  const [telegramConfigPresent, setTelegramConfigPresent] = useState<boolean | null>(null);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [scanning,setScanning]=useState(false),[scanStatus,setScanStatus]=useState('');
  const [loadedMarket, setLoadedMarket] = useState<SignalMarketScope | null>(null);
  const [configError, setConfigError] = useState(false);

  const load = useCallback(async () => {
    const request = ++loadGeneration.current;
    setLoading(true); setMsg('');
    try {
    const [cfgRes, delivRes] = await Promise.all([
      supabase.from('scanner_config').select('allow_demo_telegram_sending,auto_send_telegram,min_auto_send_grade,min_signal_grade').eq('id', 1).maybeSingle(),
      supabase.from('telegram_deliveries').select('*').order('created_at', { ascending: false }).limit(200),
    ]);
    if (request !== loadGeneration.current) return;
    setConfigError(Boolean(cfgRes.error) || !cfgRes.data);
    setAllowDemoTg(cfgRes.data?.allow_demo_telegram_sending ?? false);
    setAutoSendTg(cfgRes.data?.auto_send_telegram ?? false);
    setMinAutoSendGrade(cfgRes.data?.min_auto_send_grade ?? cfgRes.data?.min_signal_grade ?? 'A');
    setDeliveries(delivRes.data ?? []);
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      const runtimeRes = await fetch(`${getFrontendSupabaseUrl()}/functions/v1/market-scanner`, {
        method: 'POST',
        headers: { ...(session ? { Authorization: `Bearer ${session.access_token}` } : {}), 'Content-Type': 'application/json' },
        body: JSON.stringify({ debug_provider_config: true }),
        signal: controller.signal,
      }).finally(() => clearTimeout(timer));
      const runtimeJson = await runtimeRes.json();
      if (request !== loadGeneration.current) return;
      setTelegramConfigPresent(runtimeRes.ok ? Boolean(runtimeJson.telegram_enabled && runtimeJson.enable_signal_mode_output && runtimeJson.telegram_bot_token_set && (runtimeJson.telegram_default_channel_id_set || runtimeJson.telegram_chat_id_set)) : null);
    } catch {
      if (request === loadGeneration.current) setTelegramConfigPresent(null);
    }

    let q = supabase.from('signals').select('*').in('market_type', signalMarketTypes(market)).order('created_at', { ascending: false }).limit(150);
    if (filter === 'active') q = q.in('status', ['waiting', 'active', 'tp1_hit']).eq('data_source', 'REAL DATA');
    else if (filter === 'real_data') q = q.eq('data_source', 'REAL DATA');
    else if (filter === 'historical_demo') q = q.neq('data_source', 'REAL DATA');
    else if (filter === 'sent_tg') { /* will filter by delivery below */ }
    else if (filter !== 'all') q = q.eq('status', filter);

    const sigRes = await q;
    if (request !== loadGeneration.current) return;
    let sigs:Signal[] = (sigRes.data ?? []) as Signal[];
    if(sigRes.error||delivRes.error){setMsg("Signal or delivery evidence unavailable. Missing data does not mean no failures.");setMsgType("err")}else setMsg("");

    if (filter === 'sent_tg') {
      const sentIds = new Set((delivRes.data ?? []).filter((d:TelegramDelivery) => d.status === 'sent' && Boolean(d.telegram_message_id)).map((d:TelegramDelivery) => d.signal_id));
      sigs = sigs.filter(s => sentIds.has(s.id));
    }

    setSignals(sigs as Signal[]);setLoadedMarket(market);
    } catch {
      if (request === loadGeneration.current) { setSignals([]); setDeliveries([]); setLoadedMarket(market); setConfigError(true); setTelegramConfigPresent(null); setMsg('Legacy signal evidence is unavailable. Check backend availability and retry.'); setMsgType('err'); }
    } finally { if (request === loadGeneration.current) setLoading(false); }
  }, [filter, session, market]);

  useEffect(() => { if (tab === 'archive') void load(); return invalidateLegacy; }, [load, tab, invalidateLegacy]);

  async function runManualScan(){
    if(scanning||isOwnerPreview()||!session?.access_token)return;
    setScanning(true);setScanStatus('');
    try{
      const result=await callEdgeFunction('admin-operator-action',{action:'run_scanner_now'},session.access_token,130000);
      const receipt=result.data as {success?:boolean;exact_error?:string;result_summary?:string}|null;
      if(!result.ok||receipt?.success!==true||receipt.exact_error)throw new Error('Scanner completion was not confirmed. Check the scanner run log.');
      if (tab === 'archive') await load();setScanStatus(receipt.result_summary??'Shared scanner run completed. Refresh the selected activity view to inspect new records.');
    }catch(e){setScanStatus(e instanceof Error?e.message:'Scanner completion was not confirmed.');}
    finally{setScanning(false);}
  }

  function getDeliveryStatusForSignal(sigId: string, kind: 'initial' | 'outcome' = 'initial'): { sent: boolean; failed: boolean; skipped: boolean; error?: string; created_at?: string; reason?: string; delivery_type?: string } {
    const matches = deliveries.filter(d => d.signal_id === sigId && (kind === 'outcome' ? d.delivery_type.startsWith('outcome_') : !d.delivery_type.startsWith('outcome_')));
    const sent = matches.find(d => d.status === 'sent' && Boolean(d.telegram_message_id));
    if (sent) return { sent: true, failed: false, skipped: false, created_at: sent.created_at, delivery_type: sent.delivery_type };
    const failed = matches.find(d => d.status === 'failed');
    if (failed) return { sent: false, failed: true, skipped: false, error: failed.error_message, created_at: failed.created_at, delivery_type: failed.delivery_type };
    const skipped = matches.find(d => d.status === 'skipped');
    if (skipped) return { sent: false, failed: false, skipped: true, reason: skipped.error_message, created_at: skipped.created_at, delivery_type: skipped.delivery_type };
    return { sent: false, failed: false, skipped: false };
  }

  const gradeRank: Record<string, number> = { A: 4, B: 3, C: 2, D: 1, F: 0 };

  function hasValidRiskFields(sig: Signal) {
    return Boolean(sig.symbol && sig.direction && Number.isFinite(Number(sig.entry_low)) && Number.isFinite(Number(sig.stop_loss)) && Number.isFinite(Number(sig.tp1)));
  }

  function canSendToTelegram(sig: Signal, alreadySent = false): { allowed: boolean; reason: string } {
    const isRealData = (sig.data_source ?? '').toUpperCase() === 'REAL DATA';
    const arb = sig.arbitrator_decision as Record<string, unknown> | null;
    const isApproved = !arb || arb.final_decision === 'approved';
    const grade = String(sig.grade ?? '').toUpperCase();
    const minGrade = String(minAutoSendGrade || 'A').toUpperCase();

    if (alreadySent) return { allowed: false, reason: 'already_sent' };
    if (configError || telegramConfigPresent === null) return { allowed: false, reason: 'configuration_unavailable' };
    if (!autoSendTg) return { allowed: false, reason: 'auto_telegram_off' };
    if (telegramConfigPresent === false) return { allowed: false, reason: 'missing_telegram_config' };
    if (!isRealData && !allowDemoTg) return { allowed: false, reason: 'not_real_data' };
    if (!isApproved) return { allowed: false, reason: 'not_approved' };
    if ((gradeRank[grade] ?? -1) < (gradeRank[minGrade] ?? gradeRank.A)) return { allowed: false, reason: 'low_grade' };
    if (!hasValidRiskFields(sig)) return { allowed: false, reason: 'invalid_trade_fields' };
    if (['sl_hit', 'tp2_hit', 'expired', 'cancelled'].includes(sig.status)) return { allowed: false, reason: `terminal_status_${sig.status}` };
    return { allowed: true, reason: '' };
  }

  function sendBlockReasonLabel(reason: string) {
    const labels: Record<string, string> = {
      already_sent: 'duplicate / already sent',
      auto_telegram_off: 'auto Telegram off',
      missing_telegram_config: 'missing Telegram config',
      configuration_unavailable: 'configuration evidence unavailable',
      not_approved: 'not approved',
      low_grade: 'below grade',
      invalid_trade_fields: 'invalid risk fields',
      not_real_data: 'not real data',
      forex_disabled_for_mvp: 'forex disabled',
      forex_disabled: 'forex disabled',
    };
    return labels[reason] ?? reason.replace(/_/g, ' ');
  }

  function toggleExpand(id: string) {
    setExpanded(prev => ({ ...prev, [id]: !prev[id] }));
  }
  const legacyConfigKnown = !configError && loadedMarket === market && !loading;

  return (
    <AdminLayout><main className="mx-auto max-w-7xl space-y-5 pb-8">
      <header><p className="text-xs font-semibold uppercase tracking-widest text-blue-300">Trading modes</p><h1 className="mt-2 text-3xl font-bold">Signals &amp; Scanner</h1><p className="mt-3 max-w-3xl text-sm leading-6 text-zinc-400">Manage Crypto VIP and Forex &amp; Gold VIP strategies, scanner preparation, publication and reference outcomes.</p></header>
      <nav aria-label="Signal markets" className="flex flex-wrap gap-2">{([['all', 'Both VIP channels', 'ALL'], ['crypto', 'Crypto VIP', 'VIP_CRYPTO'], ['forex', 'Forex & Gold VIP', 'VIP_FOREX_GOLD']] as const).map(([value, label, scope]) => <button type="button" key={value} aria-pressed={market === scope} onClick={() => changeView('market', value)} className={`min-h-11 rounded-xl border px-4 py-2 text-sm font-medium ${market === scope ? 'border-blue-500 bg-blue-600 text-white' : 'border-zinc-700 text-zinc-300'}`}>{label}</button>)}</nav>
      <nav aria-label="Signal workspace sections" className="flex flex-wrap gap-2">{([['activity', 'Publication & outcomes'], ['strategies', 'Strategies & watchlists'], ['review', 'Weekly evidence & guidance'], ['readiness', 'Activation readiness'], ['archive', 'Legacy signal records']] as const).map(([value, label]) => <button type="button" key={value} aria-current={tab === value ? 'page' : undefined} onClick={() => changeView('tab', value)} className={`min-h-10 rounded-lg border px-3 py-2 text-sm ${tab === value ? 'border-cyan-600 bg-cyan-950 text-cyan-200' : 'border-zinc-800 text-zinc-400'}`}>{label}</button>)}</nav>
      <SignalModeReadinessPanel compact={tab !== 'readiness'} market={market}/>
      {tab === 'activity' && <PublicationJournal key={market} market={market}/>}
      {tab === 'strategies' && <SignalModeStrategies market={market}/>}
      {tab === 'review' && <OwnerWeeklyReview/>}
      {tab === 'archive' && <section className="space-y-4 rounded-2xl border border-zinc-800 p-4 sm:p-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between mb-6 gap-3">
        <div>
          <h2 className="text-xl font-semibold">Legacy signal records</h2>
          <p className="text-sm text-zinc-400 mt-2">Selected-market records from the earlier signal table. The current approved native and legacy publication stream is in Publication &amp; outcomes.</p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button onClick={load} disabled={loading}
            className="inline-flex items-center gap-1.5 border border-zinc-700 hover:border-zinc-500 text-zinc-400 hover:text-white px-3 py-2 rounded-lg text-xs transition-colors disabled:opacity-50">
            <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
            Refresh
          </button>
          <Link to="/admin/signals/new"
            className="inline-flex items-center gap-2 bg-blue-600 hover:bg-blue-500 text-white px-4 py-2.5 rounded-lg text-sm font-medium transition-colors">
            Trace setup lifecycle
          </Link>
        </div>
      </div>

      {/* Config status banners */}
      <div className="flex flex-wrap gap-2 mb-4">
        <span className={`inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full border ${legacyConfigKnown && autoSendTg ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400' : 'bg-zinc-800 border-zinc-700 text-zinc-500'}`}>
          <span className={`w-1.5 h-1.5 rounded-full ${legacyConfigKnown && autoSendTg ? 'bg-emerald-400 animate-pulse' : 'bg-zinc-600'}`} />
          Legacy auto Telegram: {!legacyConfigKnown ? 'UNKNOWN' : autoSendTg ? 'ON' : 'OFF'}
        </span>
        <span className={`inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full border ${legacyConfigKnown && allowDemoTg ? 'bg-orange-500/10 border-orange-500/20 text-orange-400' : 'bg-zinc-800 border-zinc-700 text-zinc-500'}`}>
          Legacy demo Telegram: {!legacyConfigKnown ? 'UNKNOWN' : allowDemoTg ? 'ALLOWED' : 'BLOCKED'}
        </span>
        <Link to="/admin/scanner-config" className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full border border-zinc-700 text-zinc-500 hover:text-zinc-300 transition-colors">
          Configure
        </Link>
      </div>

      {msg && (
        <div className={`mb-4 px-4 py-3 rounded-xl text-sm border flex items-center gap-2 ${
          msgType === 'err' ? 'bg-red-500/10 border-red-500/20 text-red-400' : 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400'
        }`}>
          {msgType === 'err' ? <AlertTriangle size={13} className="shrink-0" /> : <CheckCircle size={13} className="shrink-0" />}
          {msg}
        </div>
      )}

      {/* Filter tabs */}
      <div className="flex gap-1.5 mb-5 overflow-x-auto pb-1 -mx-1 px-1">
        {FILTER_OPTIONS.map(f => (
          <button key={f.key} onClick={() => setFilter(f.key)}
            className={`shrink-0 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
              filter === f.key ? 'bg-blue-600 text-white' : 'bg-zinc-800 text-zinc-400 hover:text-white hover:bg-zinc-700'
            }`}>
            {f.label}
          </button>
        ))}
      </div>

      {loading || loadedMarket !== market ? (
        <div className="flex items-center justify-center h-48">
          <div className="w-5 h-5 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
        </div>
      ) : signals.length === 0 ? (
        <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-10 text-center text-sm text-zinc-500">
          {msgType === 'err' && msg ? 'Signal evidence is unavailable for this view.' : 'No legacy signals were returned for this market and filter. Current publication activity is shown in Publication & outcomes.'}
        </div>
      ) : (
        <div className="space-y-2">
          {signals.map(sig => {
            const isRealData = (sig.data_source ?? '').toUpperCase() === 'REAL DATA';
            const isHistoricalDemoForex = sig.market_type === 'forex' && !isRealData;
            const arb = sig.arbitrator_decision as Record<string, unknown> | null;
            const arbApproved = !arb || arb.final_decision === 'approved';
            const tgStatus = getDeliveryStatusForSignal(sig.id, 'initial');
            const outcomeStatus = getDeliveryStatusForSignal(sig.id, 'outcome');
            const sendCheck = canSendToTelegram(sig, tgStatus.sent);
            const isOpen = expanded[sig.id] ?? false;

            return (
              <div key={sig.id} className={`bg-zinc-900 border rounded-xl overflow-hidden transition-colors ${
                isHistoricalDemoForex ? 'border-orange-500/20' : isRealData ? 'border-zinc-800' : 'border-zinc-800'
              }`}>
                <div className="p-4">
                  <div className="flex flex-col sm:flex-row sm:items-start gap-3">
                    <div className="flex-1 min-w-0">
                      {/* Header badges */}
                      <div className="flex items-center gap-1.5 flex-wrap mb-2">
                        <span className="font-mono font-bold text-sm text-zinc-100 break-all">{sig.symbol}</span>
                        <span className="text-xs text-zinc-600">{sig.timeframe}</span>
                        {directionBadge(sig.direction)}
                        {gradeBadge(sig.grade)}
                        {statusBadge(sig.status)}
                        {/* Data source badge */}
                        {isRealData ? (
                          <Badge variant="green">REAL DATA</Badge>
                        ) : isHistoricalDemoForex ? (
                          <Badge variant="orange">HISTORICAL DEMO FOREX</Badge>
                        ) : (
                          <Badge variant="orange">PROVIDER UNVERIFIED</Badge>
                        )}
                        {/* Market type */}
                        <Badge variant={sig.market_type === 'crypto' ? 'blue' : 'cyan'}>
                          {sig.market_type.toUpperCase()}
                        </Badge>
                        {/* Telegram status */}
                        {tgStatus.sent && (
                          <span className="inline-flex items-center gap-1 text-xs bg-blue-500/10 text-blue-400 border border-blue-500/20 px-1.5 py-0.5 rounded">
                            <CheckCircle size={10} /> TG sent
                          </span>
                        )}
                        {tgStatus.skipped && (
                          <span className="inline-flex items-center gap-1 text-xs bg-yellow-500/10 text-yellow-400 border border-yellow-500/20 px-1.5 py-0.5 rounded">
                            <XCircle size={10} /> TG skipped
                          </span>
                        )}
                        {tgStatus.failed && (
                          <span className="inline-flex items-center gap-1 text-xs bg-red-500/10 text-red-400 border border-red-500/20 px-1.5 py-0.5 rounded">
                            <XCircle size={10} /> TG failed
                          </span>
                        )}
                        {outcomeStatus.sent && (
                          <span className="inline-flex items-center gap-1 text-xs bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 px-1.5 py-0.5 rounded">
                            <CheckCircle size={10} /> Outcome TG sent
                          </span>
                        )}
                        {outcomeStatus.skipped && (
                          <span className="inline-flex items-center gap-1 text-xs bg-yellow-500/10 text-yellow-400 border border-yellow-500/20 px-1.5 py-0.5 rounded">
                            <XCircle size={10} /> Outcome TG skipped
                          </span>
                        )}
                        {outcomeStatus.failed && (
                          <span className="inline-flex items-center gap-1 text-xs bg-red-500/10 text-red-400 border border-red-500/20 px-1.5 py-0.5 rounded">
                            <XCircle size={10} /> Outcome TG failed
                          </span>
                        )}
                        {/* Arbitrator */}
                        {arb && (
                          <span className={`inline-flex items-center gap-1 text-xs px-1.5 py-0.5 rounded border ${
                            arbApproved
                              ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                              : 'bg-red-500/10 text-red-400 border-red-500/20'
                          }`}>
                            {arbApproved ? <CheckCircle size={10} /> : <XCircle size={10} />}
                            {String(arb.final_decision ?? 'unknown').replace(/_/g, ' ')}
                          </span>
                        )}
                        {sig.source === 'manual' && <Badge variant="cyan">MANUAL</Badge>}
                      </div>

                      {/* Price levels */}
                      <div className="grid grid-cols-1 sm:grid-cols-5 gap-2 text-xs mb-1.5 min-w-0">
                        <div><span className="text-zinc-600">Entry:</span> <span className="font-mono text-zinc-300 break-all">{Number(sig.entry_low).toFixed(5)}–{Number(sig.entry_high).toFixed(5)}</span></div>
                        <div><span className="text-zinc-600">SL:</span> <span className="font-mono text-red-400 break-all">{Number(sig.stop_loss).toFixed(5)}</span></div>
                        <div><span className="text-zinc-600">TP1:</span> <span className="font-mono text-cyan-400 break-all">{Number(sig.tp1).toFixed(5)}</span></div>
                        <div><span className="text-zinc-600">TP2:</span> <span className="font-mono text-emerald-400 break-all">{Number(sig.tp2).toFixed(5)}</span></div>
                        <div><span className="text-zinc-600">R/R:</span> <span className="text-zinc-300">{sig.risk_reward}R · {sig.confidence_score}%</span></div>
                      </div>
                      <div className="text-xs text-zinc-600">
                        {sig.strategy_name} · {sig.regime} · {new Date(sig.created_at).toLocaleString()}
                      </div>

                      {/* Telegram block reason */}
                      {!sendCheck.allowed && !tgStatus.sent && (
                        <div className="mt-1.5 text-xs text-zinc-600 flex items-center gap-1">
                          <XCircle size={10} className="text-zinc-700" />
                          Legacy delivery diagnostic: {sendBlockReasonLabel(sendCheck.reason)}
                        </div>
                      )}
                    </div>

                    {/* Actions */}
                    <div className="flex sm:flex-col gap-1.5 shrink-0 flex-wrap">
                      <Link to="/admin/telegram?tab=delivery" className="rounded border border-zinc-700 px-3 py-2 text-xs text-cyan-300">Reporting evidence</Link>
                      <select
                        value={sig.status}
                        disabled aria-label="Canonical signal status (read-only)"
                        className="bg-zinc-800 border border-zinc-700 text-zinc-300 rounded-lg px-2 py-1.5 text-xs focus:outline-none focus:border-blue-500">
                        {['waiting', 'active', 'tp1_hit', 'tp2_hit', 'sl_hit', 'expired', 'cancelled'].map(s => (
                          <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>
                        ))}
                      </select>
                      <button
                        onClick={() => toggleExpand(sig.id)}
                        className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg text-xs bg-zinc-800 hover:bg-zinc-700 text-zinc-500 hover:text-zinc-300 border border-zinc-700 transition-colors">
                        {isOpen ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
                        Detail
                      </button>
                    </div>
                  </div>

                  {/* Expanded detail */}
                  {isOpen && (
                    <div className="mt-3 pt-3 border-t border-zinc-800 grid sm:grid-cols-2 gap-3 text-xs">
                      <div className="space-y-1">
                        <div className="text-zinc-500 font-medium mb-1">Signal Info</div>
                        <div><span className="text-zinc-600">ID:</span> <span className="font-mono text-zinc-400">{sig.id.slice(0, 16)}…</span></div>
                        <div><span className="text-zinc-600">Mode:</span> <span className="text-zinc-300">{sig.mode_slug ?? '—'}</span></div>
                        <div><span className="text-zinc-600">Source:</span> <span className="text-zinc-300">{sig.source}</span></div>
                        <div><span className="text-zinc-600">Data source:</span> <span className={isRealData ? 'text-emerald-400' : 'text-orange-400'}>{sig.data_source ?? 'unknown'}</span></div>
                        <div><span className="text-zinc-600">Reason:</span> <span className="text-zinc-400">{sig.reason || '—'}</span></div>
                        <div><span className="text-zinc-600">Invalidation:</span> <span className="text-zinc-400">{sig.invalidation || '—'}</span></div>
                        <div><span className="text-zinc-600">Updated:</span> <span className="text-zinc-400">{new Date(sig.updated_at).toLocaleString()}</span></div>
                      </div>
                      <div className="sm:col-span-2">
                        <RiskGuidanceDetail signal={sig} admin />
                      </div>
                      {arb && (
                        <div className="space-y-1">
                          <div className="text-zinc-500 font-medium mb-1">Arbitrator Decision</div>
                          <div><span className="text-zinc-600">Mode:</span> <span className="text-zinc-300">{String(arb.selected_mode ?? '—')}</span></div>
                          <div><span className="text-zinc-600">Decision:</span> <span className={arbApproved ? 'text-emerald-400' : 'text-red-400'}>{String(arb.final_decision ?? '—')}</span></div>
                          <div><span className="text-zinc-600">Risk passed:</span> <span className={arb.risk_check_passed ? 'text-emerald-400' : 'text-red-400'}>{String(arb.risk_check_passed)}</span></div>
                          {Boolean(arb.risk_rejection_reason) && <div><span className="text-zinc-600">Rejection:</span> <span className="text-red-400">{String(arb.risk_rejection_reason)}</span></div>}
                          <div><span className="text-zinc-600">Score threshold:</span> <span className="text-zinc-300">{String(arb.score_threshold_used ?? '—')}</span></div>
                          <div><span className="text-zinc-600">Min R/R:</span> <span className="text-zinc-300">{String(arb.min_rr_used ?? '—')}</span></div>
                          <div><span className="text-zinc-600">Reason:</span> <span className="text-zinc-400">{String(arb.decision_reason ?? '—')}</span></div>
                        </div>
                      )}
                      {/* Telegram delivery detail */}
                      {(tgStatus.sent || tgStatus.failed || tgStatus.skipped || outcomeStatus.sent || outcomeStatus.failed || outcomeStatus.skipped) && (
                        <div className="sm:col-span-2 space-y-1">
                          <div className="text-zinc-500 font-medium mb-1">Telegram Delivery</div>
                          {tgStatus.sent && (
                            <div className="text-emerald-400 flex items-center gap-1"><CheckCircle size={11} /> Initial signal delivered{tgStatus.created_at ? ` at ${new Date(tgStatus.created_at).toLocaleString()}` : ''}</div>
                          )}
                          {tgStatus.skipped && (
                            <div className="text-yellow-400 flex items-center gap-1"><XCircle size={11} /> Initial signal skipped: {tgStatus.reason || 'not sent'}{tgStatus.created_at ? ` at ${new Date(tgStatus.created_at).toLocaleString()}` : ''}</div>
                          )}
                          {tgStatus.failed && (
                            <div className="text-red-400 flex items-center gap-1"><XCircle size={11} /> Initial signal failed: {tgStatus.error}{tgStatus.created_at ? ` at ${new Date(tgStatus.created_at).toLocaleString()}` : ''}</div>
                          )}
                          {outcomeStatus.sent && (
                            <div className="text-emerald-400 flex items-center gap-1"><CheckCircle size={11} /> Outcome update delivered ({outcomeStatus.delivery_type}){outcomeStatus.created_at ? ` at ${new Date(outcomeStatus.created_at).toLocaleString()}` : ''}</div>
                          )}
                          {outcomeStatus.skipped && (
                            <div className="text-yellow-400 flex items-center gap-1"><XCircle size={11} /> Outcome update skipped: {outcomeStatus.reason || 'not sent'}{outcomeStatus.created_at ? ` at ${new Date(outcomeStatus.created_at).toLocaleString()}` : ''}</div>
                          )}
                          {outcomeStatus.failed && (
                            <div className="text-red-400 flex items-center gap-1"><XCircle size={11} /> Outcome update failed: {outcomeStatus.error}{outcomeStatus.created_at ? ` at ${new Date(outcomeStatus.created_at).toLocaleString()}` : ''}</div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
      </section>}
      <details className="rounded-2xl border border-zinc-800 p-4" onToggle={event => setShowDiagnostics(event.currentTarget.open)}>
        <summary className="cursor-pointer text-sm font-semibold">Shared scanner &amp; conditional diagnostics · all markets</summary>
        <p className="mt-3 text-sm leading-6 text-zinc-400">These controls apply to the shared scanner across all enabled markets. The market selection above filters the workspace and does not change this action's scope.</p>
        <div className="mt-4 flex flex-wrap gap-4 text-sm text-blue-300"><Link to="/admin/scanner">Scanner status &amp; controls</Link><Link to="/admin/candidates">Arbitration decisions</Link><Link to="/admin/scanner-config">Scanner settings</Link><button type="button" className="min-h-10 rounded-lg border border-blue-800 px-3 py-2 font-semibold disabled:opacity-40" disabled={scanning || isOwnerPreview() || !session?.access_token} onClick={() => void runManualScan()}>{scanning ? 'Shared scanner running…' : 'Run scanner · all enabled markets'}</button></div>
        {scanStatus && <p role="status" className="mt-4 text-sm text-zinc-300">{scanStatus}</p>}
        {showDiagnostics && <ConditionalSignalsPanel/>}
      </details>
    </main></AdminLayout>
  );
}
