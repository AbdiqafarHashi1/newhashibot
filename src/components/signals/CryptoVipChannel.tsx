import { useEffect, useState } from 'react';
import { usePreviewViewer } from '../../contexts/OwnerPreviewContext';
import { supabase } from '../../lib/supabase';

type Status = 'CONDITIONAL' | 'CONFIRMED' | 'CANCELLED' | 'STOP' | 'TP1' | 'TIME_EXIT';
type ChannelRow = {
  setup_id: string; occurred_at: string; status: Status; symbol: string; direction: string;
  entry: number; stop_loss: number; target1: number; target2: number; detail: string | null; expires_at?: string | null;
  entry_low?: number | null; entry_high?: number | null; exit_by?: string | null; outcome_price?: number | null;
};
const labels: Record<Status, string> = {
  CONDITIONAL: 'Watching', CONFIRMED: 'Confirmed', CANCELLED: 'Cancelled', STOP: 'Stop reached', TP1: 'Primary target reached',
  TIME_EXIT: 'Time limit reached',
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
  const [feed, setFeed] = useState<{ owner: string; rows: ChannelRow[]; error: boolean }>();
  useEffect(() => {
    if (!owner) return;
    let active = true;
    let loading = false;
    async function refresh() {
      if (loading || !owner) return;
      loading = true;
      try {
        const { data, error } = await supabase.rpc('my_crypto_vip_channel');
        if (active) setFeed({ owner, rows: error ? [] : data ?? [], error: Boolean(error) });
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
  return <section aria-label="Crypto VIP channel" className="my-4 rounded-xl border border-zinc-800 p-4">
    <h3 className="font-semibold">Crypto VIP channel</h3>
    {!current ? <p className="mt-2 text-sm text-zinc-400">Loading channel updates…</p> :
      current.error ? <p role="alert" className="mt-2 text-sm text-amber-200">Channel updates are unavailable.</p> :
      current.rows.length === 0 ? <p className="mt-2 text-sm text-zinc-400">No published updates yet.</p> :
      <ul className="divide-y divide-zinc-800">{current.rows.map(row => <li key={row.setup_id} className="py-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <strong>{row.symbol} · {row.direction}</strong><span className="text-sm">{labels[row.status]}</span>
        </div>
        <time className="text-xs text-zinc-400" dateTime={row.occurred_at}>{localTime.format(new Date(row.occurred_at))} EAT</time>
        {row.status === 'CANCELLED' ? <p className="mt-1 text-sm">{cancelReasons[row.detail ?? ''] ?? 'Closed without entry.'}</p> :
          row.entry_low != null && row.entry_high != null ? <p className="mt-1 text-sm">
            {row.status === 'CONDITIONAL' ? 'Projected entry zone ' : 'Entry zone '}{price.format(row.entry_low)}–{price.format(row.entry_high)}
            {' · Stop '}{price.format(row.stop_loss)}{' · Full target '}{price.format(row.target1)}
            {row.exit_by && <> · Exit by {localTime.format(new Date(row.exit_by))} EAT</>}
          </p> : <p className="mt-1 text-sm">{row.status === 'CONDITIONAL' ? 'Projected entry' : 'Reference entry'} {price.format(row.entry)}
            {' · Stop '}{price.format(row.stop_loss)}{' · TP1 '}{price.format(row.target1)}{' · Optional TP2 '}{price.format(row.target2)}</p>}
        {row.status === 'CONDITIONAL' && <p className="mt-1 text-sm text-zinc-400">{row.detail}
          {row.expires_at && <> · Expires <time dateTime={row.expires_at}>{localTime.format(new Date(row.expires_at))} EAT</time></>}
        </p>}
        {['STOP','TP1','TIME_EXIT'].includes(row.status) && <p className="mt-1 text-xs text-zinc-400">
          Reference outcome from closed market candles{row.outcome_price != null && <> · {price.format(row.outcome_price)}</>}.
        </p>}
      </li>)}</ul>}
  </section>;
}
