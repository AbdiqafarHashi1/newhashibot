import { setTimeout as wait } from 'node:timers/promises';
import type { BybitMarketBracket } from '../adapters/bybit/provider.js';

export type Intent = BybitMarketBracket & {
  strategy:'E'|'G';tick:number;initialStopLoss?:number;maxInitialRisk?:number;
};
export type Position = {side: 'long' | 'short'; quantity: number; mark: number; stop: number; target: number; entry?:number};
export type Evidence = {
  order: null | {terminal: boolean; filled: number};
  position: Position | null;
  stopActive: boolean;
  targetActive: boolean;
  workingConditions: number;
};
export interface NativeVenue {
  assertFlat(symbol: string, signal: AbortSignal): Promise<void>;
  submit(intent: Intent, signal: AbortSignal): Promise<void>;
  inspect(intent: Intent, signal: AbortSignal): Promise<Evidence>;
  protect(intent: Intent, signal: AbortSignal): Promise<void>;
  cancel(intent: Intent, signal: AbortSignal): Promise<void>;
  reduceOnly(intent: Intent, position: Position, signal: AbortSignal): Promise<void>;
}

export type Journal = {
  version: 1;
  intent: Intent;
  status: 'pending' | 'protected' | 'no_fill' | 'recovery_required' | 'flat_after_recovery' | 'closed';
  repairs: number;
  lastConfirmedHour?: number;
  pendingTrail?: {at: number; stop: number};
  alerts: {level: 'critical'; text: string; deliveredAt?: number}[];
};
export type Save = (state: Journal) => Promise<void>;
type Clock = {now: () => number; sleep: (ms: number) => Promise<unknown>};
const realClock: Clock = {now: () => performance.now(), sleep: ms => wait(ms)};
const same = (a: number, b: number) => Number.isFinite(a) && Number.isFinite(b) &&
  Math.abs(a-b) <= 1e-9 * Math.max(1, Math.abs(b));
const matchesPosition = (intent: Intent, p: Position | null) =>
  p !== null && p.side === intent.side && same(p.quantity, intent.quantity);
const ownedPosition = (intent: Intent, seen: Evidence): Position | null => {
  const filled = seen.order?.filled ?? 0;
  if (!seen.position || seen.position.side !== intent.side || filled <= 0) return null;
  return {...seen.position, quantity:Math.min(seen.position.quantity, filled, intent.quantity)};
};

function filledRiskApproved(intent:Intent, position:Position|null) {
  if (intent.maxInitialRisk===undefined || !position) return true;
  const entry=position.entry;
  const stop=intent.initialStopLoss??intent.stopLoss;
  if (entry===undefined || !Number.isFinite(entry) || entry<=0) return false;
  const distance=(intent.side==='long'?1:-1)*(entry-stop);
  const cost=position.quantity*(distance+.0005*(entry+stop)+.001*stop);
  return distance>0 && cost<=intent.maxInitialRisk+1e-7;
}

export const verified = (intent: Intent, seen: Evidence) =>
  seen.order?.terminal === true && same(seen.order.filled, intent.quantity) &&
  matchesPosition(intent, seen.position) && filledRiskApproved(intent,seen.position) && same(seen.position!.stop, intent.stopLoss) &&
  same(seen.position!.target, intent.takeProfit) && seen.stopActive && seen.targetActive;

export function roundTrigger(price: number, tick: number, roundUp: boolean) {
  if (!Number.isFinite(price) || !Number.isFinite(tick) || price <= 0 || tick <= 0) {
    throw new Error('Invalid trigger price or tick size');
  }
  const steps = price / tick;
  const snapped = roundUp ? Math.ceil(steps - 1e-9) : Math.floor(steps + 1e-9);
  return Number((snapped * tick).toPrecision(14));
}

export function withSixR(intent: Omit<Intent, 'takeProfit'>): Intent {
  const stopLoss = roundTrigger(intent.stopLoss, intent.tick, intent.side === 'short');
  const direction = intent.side === 'long' ? 1 : -1;
  const risk = direction * (intent.reference - stopLoss);
  if (intent.strategy !== 'G' || risk <= 0) throw new Error('Invalid G initial stop');
  return {...intent, stopLoss,
    takeProfit: roundTrigger(intent.reference + direction * 6 * risk, intent.tick, direction === -1)};
}

export class NativeReconciler {
  constructor(private venue: NativeVenue, private save: Save, private clock = realClock) {}

  async start(intent: Intent): Promise<Journal> {
    await this.venue.assertFlat(intent.symbol, AbortSignal.timeout(4_000));
    const state: Journal = {version: 1, intent, status: 'pending', repairs: 0, alerts: []};
    await this.save(state);
    try {
      await this.venue.submit(intent, AbortSignal.timeout(4_000));
    } catch {
      // A timeout is ambiguous. The persisted client ID is now lookup-only.
    }
    return this.resume(state);
  }

  async resume(state: Journal): Promise<Journal> {
    if (state.status === 'recovery_required') return this.recover(state);
    if (state.status === 'protected' && state.pendingTrail) {
      return this.trail(state, state.pendingTrail.at, state.pendingTrail.stop);
    }
    if (state.status !== 'pending') return state;

    const intent = state.intent;
    const deadline = this.clock.now() + 15_000;
    while (this.clock.now() < deadline) {
      const pollStart = this.clock.now();
      const budget = () => AbortSignal.timeout(Math.max(1, Math.floor(Math.min(1_950, deadline-this.clock.now()))));
      let seen: Evidence | undefined;
      try {
        seen = await this.venue.inspect(intent, budget());
      } catch {
        // No decision is authorized by an unavailable read.
      }
      if (seen) {
        if (verified(intent, seen)) {
          state.status = 'protected';
          await this.save(state);
          return state;
        }
        if (seen.order?.terminal && seen.order.filled === 0 && !seen.position && seen.workingConditions === 0) {
          state.status = 'no_fill';
          await this.save(state);
          return state;
        }
        if (seen.position && seen.order && seen.order.filled > 0) {
          if (seen.position.side !== intent.side || seen.position.quantity > intent.quantity * (1+1e-9) ||
              !filledRiskApproved(intent,seen.position) ||
              (seen.order.terminal && (!same(seen.order.filled, intent.quantity) || !matchesPosition(intent, seen.position)))) {
            return this.recover(state, 'Unexpected fill quantity, position or risk after slippage');
          }
          if (!seen.stopActive || !seen.targetActive || !same(seen.position.stop,intent.stopLoss) ||
              !same(seen.position.target,intent.takeProfit)) {
            if (state.repairs >= 2) return this.recover(state, 'Native SL/TP missing after two repairs');
            state.repairs++;
            await this.save(state);
            try {
              await this.venue.protect(intent, budget());
            } catch {
              // Re-read even after a write error. The venue may have applied it.
            }
          }
        }
      }
      await this.clock.sleep(Math.max(0, Math.min(deadline-this.clock.now(), pollStart+2_000-this.clock.now())));
    }
    return this.recover(state, 'Fill or protection could not be confirmed within 15 seconds');
  }

  async audit(state: Journal): Promise<Journal> {
    await this.resume(state);
    if (state.status !== 'protected') return state;
    let seen: Evidence;
    try {
      seen = await this.venue.inspect(state.intent, AbortSignal.timeout(4_000));
    } catch {
      return this.recover(state, 'Could not verify owned open position on reconciliation');
    }
    if (verified(state.intent,seen)) return state;
    if (seen.order?.terminal && !seen.position && seen.workingConditions === 0) {
      await this.clock.sleep(2_000);
      try {
        const second = await this.venue.inspect(state.intent, AbortSignal.timeout(4_000));
        if (second.order?.terminal && !second.position && second.workingConditions === 0) {
          state.status='closed';
          await this.save(state);
          return state;
        }
        if (verified(state.intent,second)) return state;
      } catch {
        // Remain fail-closed if the position cannot be confirmed.
      }
    }
    return this.recover(state, 'Owned position or native bracket failed reconciliation');
  }

  async trail(state: Journal, closedAt: number, line: number): Promise<Journal> {
    if (state.status !== 'protected' || state.intent.strategy !== 'G') return state;
    if (!Number.isSafeInteger(closedAt) || closedAt <= 0 || closedAt % 3_600_000 !== 0) {
      throw new Error('Trail requires a completed 1H bar timestamp');
    }
    if (closedAt <= (state.lastConfirmedHour ?? 0)) return state;
    if (state.pendingTrail && closedAt !== state.pendingTrail.at) {
      throw new Error('Reconcile the pending trailing update first');
    }
    const nextStop = state.pendingTrail?.stop ?? roundTrigger(line, state.intent.tick, state.intent.side === 'short');
    const direction = state.intent.side === 'long' ? 1 : -1;
    if (direction * (nextStop - state.intent.stopLoss) <= 0) return state;
    const next = {...state.intent, stopLoss: nextStop};
    let current: Evidence;
    try {
      current = await this.venue.inspect(state.intent, AbortSignal.timeout(3_000));
    } catch {
      return this.recover(state, 'Position could not be read before trailing update');
    }
    if (current.order?.terminal && !current.position && current.workingConditions === 0) {
      await this.clock.sleep(2_000);
      try {
        const confirmation = await this.venue.inspect(state.intent, AbortSignal.timeout(3_000));
        if (confirmation.order?.terminal && !confirmation.position && confirmation.workingConditions === 0) {
          state.status = 'closed';
          delete state.pendingTrail;
          await this.save(state);
          return state;
        }
      } catch {
        // Ambiguous position state enters recovery.
      }
      return this.recover(state, 'Flat position could not be confirmed after G exit');
    }
    if (!state.pendingTrail && !verified(state.intent, current)) {
      return this.recover(state, 'Position or existing bracket changed before trailing update');
    }
    if (!current.position || direction * (current.position.mark - nextStop) <= 0) {
      return this.recover(state, 'Market crossed the requested trailing stop');
    }
    state.pendingTrail = {at: closedAt, stop: nextStop};
    await this.save(state);
    for (let i = 0; i < 2; i++) {
      try {
        const seen = await this.venue.inspect(next, AbortSignal.timeout(3_000));
        if (verified(next, seen)) return this.completeTrail(state, next, closedAt);
        if (!matchesPosition(next, seen.position)) break;
        await this.venue.protect(next, AbortSignal.timeout(3_000));
      } catch {
        // Preserve the existing bracket until its state can be checked.
      }
      await this.clock.sleep(2_000);
    }
    try {
      if (verified(next, await this.venue.inspect(next, AbortSignal.timeout(3_000)))) {
        return this.completeTrail(state, next, closedAt);
      }
    } catch {
      // Recovery below is fail-closed.
    }
    return this.recover(state, 'Trailing stop update or unchanged TP could not be verified');
  }

  private async completeTrail(state: Journal, next: Intent, at: number) {
    state.intent = next;
    state.lastConfirmedHour = at;
    delete state.pendingTrail;
    await this.save(state);
    return state;
  }

  async recover(state: Journal, reason?: string): Promise<Journal> {
    state.status = 'recovery_required';
    if (reason) state.alerts.push({level: 'critical', text: reason});
    await this.save(state);
    const intent = state.intent;
    let seen: Evidence;
    try {
      seen = await this.venue.inspect(intent, AbortSignal.timeout(3_000));
    } catch {
      // Cancellation targets this order ID even if position authority is unavailable.
      try { await this.venue.cancel(intent, AbortSignal.timeout(3_000)); } catch {}
      return state;
    }
    if (!seen.order?.terminal) {
      try {
        await this.venue.cancel(intent, AbortSignal.timeout(3_000));
      } catch {
        // Cancellation acknowledgement may have been lost.
      }
    }
    const opened = ownedPosition(intent,seen);
    if (opened) {
      try {
        await this.venue.reduceOnly(intent, opened, AbortSignal.timeout(3_000));
      } catch {
        // Stable reduce-only ID prevents a second independent market close.
      }
    }
    let flatReads = 0;
    for (let i = 0; i < 7; i++) {
      if (i > 0) await this.clock.sleep(2_000);
      try {
        seen = await this.venue.inspect(intent, AbortSignal.timeout(1_900));
        flatReads = seen.order?.terminal && !seen.position && seen.workingConditions === 0 ? flatReads + 1 : 0;
        if (flatReads >= 2) {
          state.status = 'flat_after_recovery';
          delete state.pendingTrail;
          await this.save(state);
          break;
        }
        // A late fill can arrive after cancel. Use the same reduce-only recovery path.
        const remaining = ownedPosition(intent,seen);
        if (remaining) {
          await this.venue.reduceOnly(intent, remaining, AbortSignal.timeout(1_900));
        }
      } catch {
        flatReads = 0;
        // Leave persisted recovery_required if flat cannot be verified.
      }
    }
    return state;
  }
}
