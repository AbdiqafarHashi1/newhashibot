import { useEffect, useState } from 'react';
import { usePreviewViewer } from '../../contexts/OwnerPreviewContext';
import { supabase } from '../../lib/supabase';

type Status = 'CONDITIONAL' | 'CONFIRMED' | 'CANCELLED' | 'STOP' | 'TP1' | 'TP2' | 'RUNNER_STOP' | 'TIME_EXIT' | 'TRAIL_UPDATE' | 'TRAIL_STOP' | 'REGIME_EXIT' | 'UNRESOLVED';
type ChannelRow = {
  setup_id: string; occurred_at: string; status: Status; symbol: string; direction: string;
  entry: number; stop_loss: number; target1: number | null; target2: number | null; track?: string; expected_holding?: string; management?: string; entry_expires_at?: string; detail: string | null; expires_at?: string | null;
  entry_low?: number | null; entry_high?: number | null; exit_by?: string | null; outcome_price?: number | null;
};
const labels: Record<Status, string> = {
  CONDITIONAL: 'Watching', CONFIRMED: 'Confirmed', CANCELLED: 'Cancelled', STOP: 'Stop reached', TP1: 'Primary target reached', TP2: 'TP2 reached', RUNNER_STOP: 'Runner stop at entry reached',
  UNRESOLVED: 'Reference outcome unavailable', TIME_EXIT: 'Time limit reached', TRAIL_UPDATE:'Protective stop raised', TRAIL_STOP:'Trailing stop reached', REGIME_EXIT:'Daily trend exit',
};
const cancelReasons: Record<string, string> = {
  FRONT_RUN_TP1: 'Price reached the projected target before entry.',
  CORRELATION_BLOCK: 'The setup exceeded the channel selection or exposure limit.',
  EXPIRED: 'The confirmation window or trade thesis expired.',
};
const price = new Intl.NumberFormat('en', { maximumSignificantDigits: 9, useGrouping: false });
const localTime = new Intl.DateTimeFormat('en-KE', {
  timeZone: 'Africa/Nairobi', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false,
});

export function CryptoVipChannel() {
  const { subject } = usePreviewViewer();
  const owner = subject?.id;
  const [feed, setFeed] = useState<{ owner: string; rows: ChannelRow[]; error: boolean; context?: string }>();
  useEffect(() => {
    if (!owner) return;
    let active = true;
    let loading = false;
    async function refresh() {
      if (loading || !owner) return;
      loading = true;
      try {
        const [signals, context] = await Promise.allSettled([supabase.rpc('my_crypto_vip_channel'),supabase.rpc('my_vip_market_context',{p_market:'crypto'})]);
        const result=signals.status==='fulfilled' ? signals.value : undefined;
        const section=context.status==='fulfilled' && !context.value.error ? context.value.data?.[0]?.body : undefined;
        if (active) setFeed({ owner, rows:result?.data ?? [], error:!result || Boolean(result.error),context:section });
      } catch {
        if (active) setFeed({ owner, rows: [], error: true });
      } finally {
        loading = false;
      }
    }
    void refresh();
    const timer = window.setInterval(() => { if (!document.hidden) void refresh(); }, 30_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [owner]);

  const current = feed?.owner === owner ? feed : undefined;
  return <>{current?.context && <section aria-label="Spot market context" className="my-4 rounded-xl border border-zinc-800 p-4">
    <h3 className="font-semibold">Spot market context</h3><p className="mt-2 whitespace-pre-line text-sm">{current.context}</p>
  </section>}<section aria-label="Crypto VIP channel" className="my-4 rounded-xl border border-zinc-800 p-4">
    <h3 className="font-semibold">Crypto VIP channel</h3>
    {!current ? <p className="mt-2 text-sm text-zinc-400">Loading channel updates…</p> :
      current.error ? <p role="alert" className="mt-2 text-sm text-amber-200">Channel updates are unavailable.</p> :
      current.rows.length === 0 ? <p className="mt-2 text-sm text-zinc-400">No published updates yet.</p> :
      <ul className="divide-y divide-zinc-800">{current.rows.map(row => <li key={row.setup_id} className="py-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <strong>{row.symbol} · {row.direction}{row.track && " · "+row.track}</strong><span className="text-sm">{row.management==='NATIVE_REFERENCE'&&row.status==='REGIME_EXIT'?'Strategy exit':labels[row.status]}</span>
        </div>
        <time className="text-xs text-zinc-400" dateTime={row.occurred_at}>{localTime.format(new Date(row.occurred_at))} EAT</time>
        {row.status === 'CANCELLED' ? <p className="mt-1 text-sm">{cancelReasons[row.detail ?? ''] ?? 'Closed without entry.'}</p> :
          row.entry_low != null && row.entry_high != null ? <p className="mt-1 text-sm">
            {row.status === 'CONDITIONAL' ? 'Projected entry zone ' : 'Entry zone '}{price.format(row.entry_low)}–{price.format(row.entry_high)}
            {row.management==='DAILY_SPOT_TRAIL'?' · Initial stop ':' · Stop '}{price.format(row.stop_loss)}{row.target1!=null&&' · Full target '+price.format(row.target1)}
            {row.exit_by && <> · Exit by {localTime.format(new Date(row.exit_by))} EAT</>}
          </p> : <p className="mt-1 text-sm">{row.status === 'CONDITIONAL' ? 'Projected entry' : 'Reference entry'} {price.format(row.entry)}
            {' · Stop '}{price.format(row.stop_loss)}{row.target1!=null&&' · TP1 '+price.format(row.target1)}{row.target2!=null&&' · Optional TP2 '+price.format(row.target2)}</p>}
        {row.expected_holding && <p className="text-sm text-zinc-400">{row.expected_holding}{row.management==='DAILY_SPOT_TRAIL' && ' · Binance Spot · Daily protective trail, 3 ATR below the close, raised only'}</p>}
        {row.entry_expires_at && <p className="text-sm">{Date.parse(row.entry_expires_at)<=Date.now()?'Entry window closed':'Entry expires'} {localTime.format(new Date(row.entry_expires_at))} EAT.</p>}
        {row.status==='TRAIL_UPDATE' && row.outcome_price!=null && <p>Current protective stop {price.format(row.outcome_price)}</p>}
        {row.status === 'CONDITIONAL' && <p className="mt-1 text-sm text-zinc-400">{row.detail}
          {row.expires_at && <> · Expires <time dateTime={row.expires_at}>{localTime.format(new Date(row.expires_at))} EAT</time></>}
        </p>}
        {['STOP','TP1','TP2','RUNNER_STOP','TIME_EXIT','TRAIL_STOP','REGIME_EXIT'].includes(row.status) && <p className="mt-1 text-xs text-zinc-400">
          Observed price milestone from closed market candles{row.outcome_price != null && <> · {price.format(row.outcome_price)}</>}.
        </p>}
      </li>)}</ul>}
  </section></>;
}
