import { SIGNAL_VERSION } from './release-catalog.ts';
import { vipCandidate } from './unified-arbitration.ts';
import { signalProfileTermsFit } from '../signal-consumer-profile.ts';
import { cryptoFixedOffers, type FixedOffer } from './practical-strategies.ts';
import type { EngineInput, EngineState } from './state_manager.ts';
import { confirmSignalWatch, RELEASED_SIGNAL_FAMILIES, selectSignalEntries, SIGNAL_FAMILIES, SIGNAL_FRAMES,
  signalWatches, type SignalFamily, type SignalWatch } from './signal_mode.ts';
import { confirmFlow, flowFeatures, flowWatches, FLOW_FAMILIES, type FlowFamily, type FlowWatch } from './signal_mode_flow.ts';
import { WIDTH, type LifecycleEvent, type Timeframe } from './types.ts';

type Family = FlowFamily | SignalFamily;
type Plan = FlowWatch | SignalWatch;
type DirectPlan = FixedOffer & {id:string; low:number; high:number; atr:number};
type ConfirmedPlan = Plan | DirectPlan;
export type TrackedSignalWatch = { plan: Plan; observedAt: number };
export type SignalMode = { mode: 'SHADOW' | 'PUBLISH'; researchFamilies?: readonly Family[]; releasedFamilies?: readonly string[]; allows?: (family:string,symbol:string)=>boolean };
const quarter = WIDTH['15m'];
const flowPlan = (p: Plan): p is FlowWatch => (FLOW_FAMILIES as readonly string[]).includes(p.family);
const watchWidth = (p: Plan) => flowPlan(p) ? WIDTH['1h'] : quarter;

/** The persisted research queue is reachable only under the existing isolated SHADOW commit. */
export function scanFamilies(policy: SignalMode): readonly Family[] {
  if (policy.mode === 'SHADOW') return policy.researchFamilies ?? FLOW_FAMILIES;
  const released = new Set(policy.releasedFamilies ?? RELEASED_SIGNAL_FAMILIES);
  return [...FLOW_FAMILIES, ...SIGNAL_FAMILIES].filter(f => released.has(f));
}

function terms(p: ConfirmedPlan, confirmedAt: number) {
  const frame:Timeframe='frame' in p ? p.frame : flowPlan(p) ? '1h' : SIGNAL_FRAMES[p.family];
  return { channel: 'vip_crypto' as const, symbol: p.symbol, direction: p.direction, strategy_id: p.family,
    entry_low: p.low, entry_high: p.high, sl: p.stop, tp1: p.target, tp2: p.target, management: 'FULL_TARGET' as const,
    setup_frame: frame,
    exit_by: new Date(confirmedAt + ('holdMinutes' in p ? p.holdMinutes*60000 : WIDTH['1d'])).toISOString() };
}

function instruction(p: Plan) {
  if (flowPlan(p)) return 'Wait for the next hourly close to move in the setup direction and finish in the outer 45% of its range. The confirmation sets the final zone, stop and target.';
  const side = p.direction === 'LONG' ? 'at or above' : 'at or below';
  const retest = p.retest !== undefined ? ' after retesting ' + Number(p.retest.toPrecision(9)) : '';
  return 'Next 15m candle must close in the setup direction ' + side + ' ' + Number(p.entry.toPrecision(9)) +
    retest + ', inside the entry zone with both brackets intact.';
}

export function advanceSignalChannel(state: EngineState, input: EngineInput, policy: SignalMode, events: LifecycleEvent[]) {
  if (input.at % quarter) return;
  const { at } = input, timestamp = new Date(at).toISOString();
  const families = scanFamilies(policy);
  const allowed = new Set<Family>(families);
  const eligible = input.publication && (!input.publishChannels || input.publishChannels.has('vip_crypto'));
  const markets = input.markets.filter(m => m.symbol.endsWith('USDT') && (!input.universe || input.universe.has(m.symbol)));
  const activeFlow = FLOW_FAMILIES.filter(f => allowed.has(f));
  const activePrice = SIGNAL_FAMILIES.filter(f => allowed.has(f));
  const panel = activeFlow.length ? flowFeatures(markets, at) : new Map();
  const pending = state.signalPending ?? {};
  const candidates: { id: string; symbol: string; direction: Plan['direction']; plan: ConfirmedPlan; close: number }[] = [];
  const cancel = (p: Plan, reason: 'EXPIRED' | 'FRONT_RUN_TP1' | 'CORRELATION_BLOCK') => {
    if (input.publication) events.push({ signal_status: 'CANCELLED', parent_conditional_id: p.id, symbol: p.symbol,
      strategy_id: p.family, cancel_reason: reason, timestamp_utc: timestamp });
  };
  for (const [id, tracked] of Object.entries(pending)) {
    const p = tracked.plan, due = p.at + watchWidth(p);
    const m = markets.find(m => m.symbol === p.symbol);
    const bars = (m?.bars['15m'] ?? []).filter(b => b.at > tracked.observedAt && b.at <= at);
    const continuous = bars.length > 0 && bars.at(-1)!.at === at &&
      bars.every((b, i) => b.at === tracked.observedAt + (i + 1) * quarter && b.volume > 0 &&
        Number.isFinite(b.close) && b.low > 0 && b.low <= Math.min(b.open, b.close) && b.high >= Math.max(b.open, b.close));
    if (allowed.has(p.family) && (policy.allows?.(p.family,p.symbol) ?? true) && at < due && continuous) {
      tracked.observedAt = at;
      continue;
    }
    delete pending[id];
    if (!eligible || !allowed.has(p.family) || policy.allows?.(p.family,p.symbol) === false || !continuous || at !== due) { cancel(p, 'EXPIRED'); continue; }
    const b = bars.at(-1)!;
    if (flowPlan(p)) {
      const plan = confirmFlow(p, panel, at);
      if (plan && plan.entry === b.close) candidates.push({ ...p, plan, close: plan.entry });
      else cancel(p, 'EXPIRED');
    } else {
      const result = confirmSignalWatch(p, b, at);
      if (result === 'CONFIRMED') candidates.push({ ...p, plan: p, close: b.close });
      else cancel(p, result);
    }
  }
  if (eligible && policy.allows) for (const market of markets) {
    for (const offer of cryptoFixedOffers(market, at, policy.allows)) {
      const risk=Math.abs(offer.entry-offer.stop);
      const plan:DirectPlan={...offer,id:['vip-v1',offer.family,offer.symbol,offer.direction,at].join(':'),
        low:offer.entry-.35*risk,high:offer.entry+.35*risk,atr:risk};
      candidates.push({id:plan.id,symbol:plan.symbol,direction:plan.direction,plan,close:plan.entry});
    }
  }
  const occupied = new Set(Object.values(state.active).filter(p => p.published && !p.primaryDone).map(p => p.symbol));
  const selected = selectSignalEntries(input.candidateGate?candidates.filter(c=>{
    const frozen=terms(c.plan,at),frame=frozen.setup_frame;
    return !occupied.has(c.symbol)&&input.candidateGate!(vipCandidate(c.id,c.symbol,'vip_crypto',c.direction,'legacy',c.close,c.plan.stop,c.plan.target,markets.find(m=>m.symbol===c.symbol)?.bars[frame]??[],
      {strategyId:c.plan.family,frame,source:'BINANCE_USDM_KLINES',regime:'Qualified '+c.plan.family+' family',
       entryExpiresAt:at+16*60000,management:frozen.management,maximumHoldingSeconds:(Date.parse(frozen.exit_by)-at)/1000},input.consumerCatalog));
  }):candidates, occupied);
  const selectedIds = new Set(selected.map(c => c.id));
  for (const c of candidates) if (!selectedIds.has(c.id) && !('holdMinutes' in c.plan)) cancel(c.plan, 'CORRELATION_BLOCK');
  for (const { plan: p, close } of selected) {
    if ('holdMinutes' in p) events.push({...terms(p,at),signal_status:'CONDITIONAL',
      conditional_id:p.id,projected_entry:p.entry,trigger_condition:p.reason,expiry_candles:1,expires_at:timestamp,timestamp_utc:timestamp});
    events.push({ ...terms(p, at), signal_status: 'CONFIRMED', parent_conditional_id: p.id,
      entry_price: close, atr: p.atr, regime_tag: p.family, ranking_reason: 'One confirmed reference per coin',
      timestamp_utc: timestamp });
    state.active[p.id] = { channel: 'vip_crypto', symbol: p.symbol, direction: p.direction, strategy: p.family,
      entry: close, targets: { sl: p.stop, tp1: p.target, tp2: p.target }, openedAt: at, lastAt: at,
      version:SIGNAL_VERSION, expiresAt: at + ('holdMinutes' in p ? p.holdMinutes*60000 : WIDTH['1d']), published: true, primaryDone: false };
  }
  if (eligible) {
    const watches: Plan[] = [...flowWatches(panel, at, activeFlow)];
    if (activePrice.length) for (const market of markets) {
      watches.push(...signalWatches(market, at, activePrice).filter(w => w.aligned));
    }
    for (const p of watches) {
      if (policy.allows?.(p.family,p.symbol)===false) continue;
      const due = at + watchWidth(p);
      const frame=flowPlan(p)?'1h':SIGNAL_FRAMES[p.family];
      const frozen=terms(p,due),maximumHoldingSeconds=(Date.parse(frozen.exit_by)-due)/1000;
      const profileFits=signalProfileTermsFit('vip_crypto',{strategyId:p.family,frame,management:frozen.management,maximumHoldingSeconds},input.consumerCatalog);
      if(input.candidateGate&&(input.reviewConditionals||!profileFits)&&!input.candidateGate(vipCandidate(p.id,p.symbol,'vip_crypto',p.direction,'legacy',p.entry,p.stop,p.target,markets.find(m=>m.symbol===p.symbol)?.bars[frame]??[],
        {strategyId:p.family,frame,source:'BINANCE_USDM_KLINES',regime:p.family,entryExpiresAt:due,management:frozen.management,maximumHoldingSeconds},input.consumerCatalog)))continue;
      if(input.candidateGate&&!profileFits)continue;
      pending[p.id] = { plan: p, observedAt: at };
      events.push({ ...terms(p, due), signal_status: 'CONDITIONAL', conditional_id: p.id,
        projected_entry: p.entry, trigger_condition: instruction(p), expiry_candles: 1,
        expires_at: new Date(due).toISOString(), timestamp_utc: timestamp });
    }
  }
  if (Object.keys(pending).length || state.signalPending) state.signalPending = pending;
}
