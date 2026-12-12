import { useEffect, useState } from 'react';
import { usePreviewViewer } from '../../contexts/OwnerPreviewContext';
import { supabase } from '../../lib/supabase';

interface Activity {
  setup_id: string; occurred_at: string;
  detail: { track?:string; expected_holding?:string; signal_status: string; symbol: string; direction?: string; strategy_id: string; trigger_condition?: string;
    cancel_reason?: string; observation?: string; price_basis?: string; expiry_candles?: number; exit_price?: number; entry?: number; sl?: number; tp1?: number; tp2?: number;
    entry_window?: { zone_low: number; zone_high: number; entry_deadline_ms: number; exit_ms: number }; entry_low?:number;entry_high?:number;entry_expires_at?:string;exit_by?:string;management?:string };
}
interface Sample { reference: string; symbol: string; direction: string; confirmed_at: string; outcome: string | null; closed_at: string | null }
const time = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Nairobi', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const prices = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 6 });
const labels: Record<string, string> = { CONDITIONAL: 'Conditional watch', CONFIRMED: 'Confirmed entry', CANCELLED: 'Cancelled',
  UNRESOLVED: 'Reference outcome unavailable', TP1: 'Primary target reached on BID chart', TP2: 'TP2 reached on BID chart', RUNNER_STOP: 'Runner stop at entry reached on BID chart', STOP: 'Stop reached on BID chart', TRAIL_STOP:'Trailing stop reached', REGIME_EXIT:'Daily trend exit', TIME_EXIT:'Time limit reached', TIME: 'Scheduled time exit on BID chart' };
const reasons: Record<string, string> = { EXPIRED: 'Setup window expired', FRONT_RUN_TP1: 'Projected target reached before entry',
  CORRELATION_BLOCK: 'Channel exposure or selection limit' };

export function ForexChannelActivity({ free = false, crypto = false }: { free?: boolean; crypto?:boolean }) {
  const {subject}=usePreviewViewer();
  return subject?.id ? <ActivityFeed key={subject.id+String(free)+String(crypto)} free={free} crypto={crypto}/> : null;
}
function ActivityFeed({free,crypto}:{free:boolean;crypto:boolean}) {
  const [rows, setRows] = useState<Activity[]>([]);
  const [context, setContext] = useState('');
  const [sample, setSample] = useState<Sample | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  useEffect(() => {
    let active = true;
    let request = 0;
    const load = async () => {
      const id = ++request;
      try {
        const [result,editorial] = await Promise.all([
          supabase.rpc(free ? crypto?'my_crypto_free_sample':'my_forex_free_sample' : 'my_forex_vip_activity'),
          free ? null : Promise.resolve(supabase.rpc('my_vip_market_context',{p_market:'forex'})).catch(()=>null),
        ]);
        if (!active || id !== request) return;
        setContext(editorial && !editorial.error ? editorial.data?.[0]?.body ?? '' : '');
        if (result.error) throw result.error;
        if (free) setSample(result.data?.[0] ?? null);
        else setRows(result.data ?? []);
        setStatus('ready');
      } catch {
        if (active && id === request) setStatus('error');
      }
    };
    setStatus('loading');
    void load();
    const refresh = () => { if (!document.hidden) void load(); };
    const timer = window.setInterval(refresh, 30000);
    window.addEventListener('focus', refresh);
    return () => { active = false; window.clearInterval(timer); window.removeEventListener('focus', refresh); };
  }, [free,crypto]);
  const title = free ? crypto?'Free Crypto sample':'Free Forex & metals sample' : 'Forex & metals channel updates';
  const levels=context && !free ? <section aria-label="Currency and gold levels" className="rounded-xl border border-zinc-800 p-4">
    <h3 className="font-semibold">Currency and gold levels</h3><p className="mt-2 whitespace-pre-line text-sm">{context}</p>
  </section> : null;
  if (status === 'ready' && (free ? !sample : !rows.length)) return levels;
  return <>{levels}<section aria-label={title} className="rounded-xl border border-zinc-800 p-4">
    <h3 className="font-semibold">{title}</h3>
    {status === 'error' ? <p role="alert" className="mt-2 text-sm text-amber-200">Channel updates could not be loaded.</p>
      : status === 'loading' ? <p role="status" className="mt-2 text-sm text-zinc-400">Loading channel updates…</p>
      : free && sample ? <div className="mt-2 text-sm">
        <strong>{sample.symbol} · {sample.direction}</strong>
        <p>{sample.outcome ? crypto && sample.outcome==='TP1'?'Primary target reached':crypto && sample.outcome==='STOP'?'Stop reached':labels[sample.outcome] : 'Confirmed · entry and exit levels locked'}</p>
        <p className="text-zinc-400">{time.format(new Date(sample.closed_at ?? sample.confirmed_at))} EAT · Ref {sample.reference}</p>
      </div> : <ul className="mt-2 divide-y divide-zinc-800">{rows.map(({ setup_id, occurred_at, detail: d }) =>
        <li key={setup_id} className="space-y-1 py-3 text-sm">
          <div className="flex flex-wrap justify-between gap-2"><strong>{d.symbol}{d.direction && ' · ' + d.direction}</strong>
            <time className="text-zinc-400" dateTime={occurred_at}>{time.format(new Date(occurred_at))} EAT</time></div>
          <p>{labels[d.signal_status] ?? d.signal_status} · {d.strategy_id}{d.track&&' · '+d.track}{d.expected_holding&&' · '+d.expected_holding}</p>
          {['TIME','TIME_EXIT','TP1','TP2','RUNNER_STOP','STOP','TRAIL_STOP','REGIME_EXIT'].includes(d.signal_status) && typeof d.exit_price === 'number' && <p>Observed price {prices.format(d.exit_price)}</p>}
          {d.price_basis && <p className="text-zinc-400">Price basis: {d.price_basis}</p>}
          {d.trigger_condition && <p className="text-zinc-300">{d.trigger_condition}</p>}
          {d.management==='NATIVE_REFERENCE' && d.entry_low!=null && d.entry_high!=null && <p>Entry zone {prices.format(d.entry_low)}–{prices.format(d.entry_high)}{d.entry_expires_at&&' until '+time.format(new Date(d.entry_expires_at))+' EAT'}{d.exit_by&&' · Time exit '+time.format(new Date(d.exit_by))+' EAT'}.</p>}
          {d.entry_window && <p>Entry zone {prices.format(d.entry_window.zone_low)}–{prices.format(d.entry_window.zone_high)}
            {' until '}{time.format(d.entry_window.entry_deadline_ms)} EAT. Time exit {time.format(d.entry_window.exit_ms)} EAT.</p>}
          {d.signal_status === 'CONDITIONAL' && d.expiry_candles && <p>Valid for {d.expiry_candles} strategy candle{d.expiry_candles === 1 ? '' : 's'}.</p>}
          {d.cancel_reason && <p className="text-zinc-300">{d.observation === 'ASK_UNAVAILABLE' ?
            'Bid reached the projected target. An executable ask was unavailable.' : reasons[d.cancel_reason] ?? d.cancel_reason}</p>}
          {typeof d.entry === 'number' && <dl className="flex flex-wrap gap-x-4 gap-y-1 text-zinc-300">
            {([[d.signal_status === 'CONDITIONAL' ? 'Projected entry' : 'Entry reference', d.entry],
               ['SL', d.sl], ['TP1', d.tp1], ['TP2', d.tp2 === d.tp1 ? undefined : d.tp2]] as const).map(([label, value]) =>
              typeof value === 'number' && <div key={label} className="flex gap-1"><dt>{label}</dt><dd>{prices.format(value)}</dd></div>)}
          </dl>}
        </li>)}</ul>}
  </section></>;
}
