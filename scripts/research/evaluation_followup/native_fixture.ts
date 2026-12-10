import {readFileSync} from 'node:fs';
import {cell47ConfirmedSignals, type Cell47Bar} from '../../../supabase/functions/_shared/cell47-signals.ts';
import {cell47AccountPlan, cell47VenueQuantity, planCell47Entry} from '../../../supabase/functions/_shared/cell47-planner.ts';
import {certifyCell47Mt5Entry} from '../../../supabase/functions/_shared/cell47-mt5.ts';
import type {Cell47Stage} from '../../../supabase/functions/_shared/cell47-profile.ts';

interface Packet {
  market: Record<string, Cell47Bar[]>;
  boundary: number;
  stage: Cell47Stage;
  reference: Record<string, number>;
}

// Exchange trade prices are historical. Terminal mapping, lot grid, user and account are local fixtures.
const packets = JSON.parse(readFileSync(0, 'utf8')) as Packet[];
const rows = packets.map(({market, boundary, stage, reference}) => {
  const now = (boundary + 5) * 1000;
  const facts = {equity: 25_000, balance: 25_000, startingBalance: 25_000, dayOpenBalance: 25_000,
    openSymbols: [] as string[], grossNotional: 0, pendingEntries: 0, fundedReduced: false,
    recentClosed: [], bookedMonthProfit: 0, monthEnd: false, monthLocked: false, now};
  const risk = cell47AccountPlan('CFT_2STEP', stage, facts);
  if (risk.action !== 'ENTER') throw Error(risk.reason);
  const drafts = [];
  for (const signal of cell47ConfirmedSignals(market, boundary).signals) {
    const entry = planCell47Entry('CFT_2STEP', signal, facts, reference[signal.symbol], risk.risk);
    if (!entry) continue;
    facts.openSymbols.push(signal.symbol);
    facts.grossNotional += entry.quantity * entry.fill;
    const step = .001, contractSize = 1;
    const lots = cell47VenueQuantity(entry.quantity, contractSize, step, step, 1e7, entry.runner);
    const venue = signal.symbol.replace(/USDT$/, 'USD');
    const draft = {mt5AccountId: 'fixture-terminal', bridgeId: 'fixture-bridge', canonicalSymbol: venue,
      venueSymbol: venue + '.demo', fillPolicy: 'IOC', approvedLotsPreview: lots, quote: entry.reference,
      stopLoss: entry.stop, takeProfit1: entry.takeProfit, takeProfit2: entry.runner ? 0 : entry.takeProfit,
      runnerSymbol: entry.runner ? entry.symbol : null,
      terminal: {operational: true, execution_enabled: true, provider_health: 'healthy',
        last_heartbeat_at: new Date(now).toISOString()}};
    const command = certifyCell47Mt5Entry({id: 'fixture-account', customer_id: 'fixture-owner',
      environment: 'demo', immutable_identity: 'fixture-identity', account_mode: 'PROP_EVALUATION',
      policy_profile_id: 'fixture-policy', policy_version: 'fixture-version', enabled: true, execution_enabled: true},
    {id: [stage, boundary, entry.engine, entry.symbol].join('-')}, draft, entry, facts.equity, now);
    drafts.push({symbol: entry.symbol, strategy: entry.engine, side: entry.side, quantity: entry.quantity,
      fill: entry.fill, stop: entry.stop, risk: entry.risk, takeProfit: entry.takeProfit,
      quantityLots: lots, authorizedRiskAmount: command.payload.authorized_risk_amount, runner: entry.runner,
      operation: command.operation, dispatched: false});
  }
  return drafts;
});
process.stdout.write(JSON.stringify(rows));
