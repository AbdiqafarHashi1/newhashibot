import { buildBybitMarketBracket } from '../adapters/bybit/provider.js';
import { NativeReconciler, withSixR, type Intent, type Journal, type NativeVenue } from './reconciliation.js';
import { VenueJournal } from './state.js';

type Relay = (event: Journal['alerts'][number], orderId: string) => Promise<void>;

export class NativePropWorker {
  constructor(private venue: NativeVenue, private journal: VenueJournal, private dryRun = true,
              private relay?: Relay) {}

  private async settleAlerts(state: Journal) {
    if (!this.relay) return;
    for (const event of state.alerts) {
      if (event.deliveredAt !== undefined) continue;
      try {
        await this.relay(event,state.intent.clientOrderId);
      } catch {
        return; // Telegram delivery must not prevent an emergency close.
      }
      event.deliveredAt=Date.now();
      await this.journal.save(state);
    }
  }

  async submit(raw: Intent) {
    if (!['E','G'].includes(raw.strategy) || !Number.isFinite(raw.tick) || raw.tick <= 0) {
      throw new Error('Native prop intents require E or G and approved contract rules');
    }
    const intent = raw.strategy === 'G' ? withSixR(raw) : raw;
    const payload = buildBybitMarketBracket(intent);
    if (this.dryRun) return {status:'dry_run' as const,payload};
    return this.journal.exclusive(async () => {
      const existing = await this.journal.load();
      const reconciler = new NativeReconciler(this.venue,s => this.journal.save(s));
      if (existing && (existing.intent.clientOrderId !== intent.clientOrderId || existing.intent.symbol !== intent.symbol)) {
        throw new Error('Journal already belongs to a different order. Reserve a new journal.');
      }
      const state = existing ? await reconciler.resume(existing) : await reconciler.start(intent);
      await this.settleAlerts(state);
      return state;
    });
  }

  async resume() {
    if (this.dryRun) return null;
    return this.journal.exclusive(async () => {
      const existing = await this.journal.load();
      if (!existing) return null;
      const state = await new NativeReconciler(this.venue,s => this.journal.save(s)).resume(existing);
      await this.settleAlerts(state);
      return state;
    });
  }

  async audit() {
    if (this.dryRun) return null;
    return this.journal.exclusive(async () => {
      const existing = await this.journal.load();
      if (!existing) return null;
      const state = await new NativeReconciler(this.venue,s => this.journal.save(s)).audit(existing);
      await this.settleAlerts(state);
      return state;
    });
  }

  async hourly(bar: {closedAt:number; direction:'long'|'short'; supertrend:number}) {
    if (this.dryRun) return null;
    return this.journal.exclusive(async () => {
      const existing = await this.journal.load();
      if (!existing) return null;
      const reconciler = new NativeReconciler(this.venue,s => this.journal.save(s));
      const current = await reconciler.resume(existing);
      // An opposing SuperTrend line never replaces the native stop. The last valid stop remains active.
      const state = current.intent.side === bar.direction ?
        await reconciler.trail(current,bar.closedAt,bar.supertrend) : current;
      await this.settleAlerts(state);
      return state;
    });
  }

  async flatten(reason: string, alert = true) {
    if (this.dryRun) return null;
    return this.journal.exclusive(async () => {
      const current = await this.journal.load();
      if (!current) return null;
      if (!['closed','flat_after_recovery','no_fill'].includes(current.status)) {
        await new NativeReconciler(this.venue,s => this.journal.save(s)).recover(current,alert ? reason : undefined);
      }
      await this.settleAlerts(current);
      return current;
    });
  }
}

export function telegramCriticalRelay(token: string, chatId: string, transport: typeof fetch = fetch): Relay {
  if (!/^\d+:[A-Za-z0-9_-]+$/.test(token) || !/^-?\d+$/.test(chatId)) {
    throw new Error('Invalid Telegram relay configuration');
  }
  return async (event, id) => {
    const result = await transport(`https://api.telegram.org/bot${token}/sendMessage`,{
      method:'POST',headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(4_000),
      body:JSON.stringify({chat_id:chatId,text:`Crypto Prop critical [${id}] ${event.text}`}),
    });
    if (!result.ok || !(await result.json()).ok) throw new Error('Telegram did not accept critical alert');
  };
}
