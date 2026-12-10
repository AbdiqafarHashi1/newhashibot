/** Offline certification of local Evaluation entries against exported native MT5 evidence. */
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {prepareCell47Mt5Draft, certifyCell47Mt5Entry} from '../../supabase/functions/_shared/cell47-mt5.ts';
import {cell47AccountPlan, planCell47Entry} from '../../supabase/functions/_shared/cell47-planner.ts';
import {cell47ConfirmedSignals, type Cell47Bar} from '../../supabase/functions/_shared/cell47-signals.ts';
import type {Cell47Stage} from '../../supabase/functions/_shared/cell47-profile.ts';

type Row = Record<string, unknown>;
type Export = {
  challenge_id: string;
  account: Row & {policy_overrides: {approved_prop_rules: Row}};
  mt5_accounts: Row[];
  mt5_symbol_specs: Row[];
  mt5_market_data_latest: Row[];
};

type EntryDraft = {
  id: string; account_id: string; account_stage: Cell47Stage; firm_profile: string;
  action: string; as_of: number; candle_closed_at: number; dispatch_allowed: boolean;
  reference: number; estimated_fill: number; risk_fraction: number; quantity: number;
  stop_loss: number; strategy: string; symbol: string; venue_symbol: string; side: string;
  exit_policy: {target_r: number};
};

type Packet = {
  evidence: Export; now: number; orders: EntryDraft[]; market: Record<string, Cell47Bar[]>;
  snapshot: {account_id: string; challenge_id: string; environment: string; provider_program: string;
    provider_stage: Cell47Stage; provider_status: string; provider_entries_allowed: boolean;
    as_of: number; day_open_at: number; starting_balance: number; day_open_balance: number;
    equity: number; balance: number; gross_notional: number; positions: {symbol: string}[];
    pending_orders: number; booked_month_profit: number};
};

// The native adapter can only read the supplied export. Every equality predicate is enforced.
function exportedTables(rows: Export) {
  return {from(table: 'mt5_accounts'|'mt5_symbol_specs'|'mt5_market_data_latest') {
    let matches = rows[table];
    if (!Array.isArray(matches)) throw Error('MT5_EXPORT_TABLE_REQUIRED');
    return {
      select() { return this; },
      eq(key: string, value: unknown) {
        matches = matches.filter(row => row[key] === value);
        return this;
      },
      single() { return {data: matches.length === 1 ? matches[0] : null, error: matches.length !== 1}; },
      maybeSingle() { return {data: matches.length === 1 ? matches[0] : null, error: matches.length > 1}; },
    };
  }};
}

export async function certifyEvaluationPreview({evidence, snapshot, orders, market, now}: Packet) {
  const account = evidence.account;
  const rules = account.policy_overrides?.approved_prop_rules;
  const stage = snapshot.provider_stage;
  if (snapshot.environment !== 'DEMO' || String(account.environment).toLowerCase() !== 'demo' ||
      account.provider !== 'MT5_PROP' || account.account_mode !== 'PROP_EVALUATION' ||
      !account.id || !account.customer_id || !account.provider_account_identity || !account.policy_version ||
      account.id !== snapshot.account_id || evidence.challenge_id !== snapshot.challenge_id ||
      rules?.firm_profile !== 'CFT_2STEP' || rules.account_stage !== stage || rules.adapter !== 'MT5_BRIDGE' ||
      rules.execution_account_id !== account.id || rules.customer_id !== account.customer_id ||
      rules.policy_version !== account.policy_version || !rules.profile_revision ||
      snapshot.provider_program !== 'CFT_2STEP' || !['PHASE_1','PHASE_2'].includes(stage) ||
      snapshot.provider_status !== 'ACTIVE' || snapshot.provider_entries_allowed !== true ||
      snapshot.starting_balance !== 25_000 || snapshot.pending_orders !== 0 ||
      snapshot.day_open_at !== Math.floor((snapshot.as_of-300)/86_400)*86_400+300 ||
      !Number.isSafeInteger(now) || !(now >= snapshot.as_of*1000 && now-snapshot.as_of*1000 <= 60_000)) {
    throw Error('MATCHING_FRESH_CFT_DEMO_EVIDENCE_REQUIRED');
  }
  const facts = {equity: snapshot.equity, balance: snapshot.balance, startingBalance: snapshot.starting_balance,
    dayOpenBalance: snapshot.day_open_balance, grossNotional: snapshot.gross_notional,
    openSymbols: snapshot.positions.map(p => p.symbol), pendingEntries: snapshot.pending_orders,
    fundedReduced: false, recentClosed: [], bookedMonthProfit: snapshot.booked_month_profit,
    monthEnd: false, monthLocked: false, now};
  const risk = cell47AccountPlan('CFT_2STEP', stage, facts);
  if (risk.action !== 'ENTER') throw Error(risk.reason);
  const boundary = Math.floor(snapshot.as_of/3600)*3600;
  const {signals} = cell47ConfirmedSignals(market, boundary);
  const db = exportedTables(evidence);
  const certificates = [];
  for (const order of orders) {
    if (order.action !== 'ENTRY' || order.account_id !== account.id || order.account_stage !== stage ||
        order.firm_profile !== 'CFT_2STEP' || order.dispatch_allowed !== false ||
        order.as_of !== snapshot.as_of || order.candle_closed_at !== boundary ||
        !['long','short'].includes(order.side) || order.risk_fraction !== risk.risk) {
      throw Error('NATIVE_EVALUATION_DRAFT_MISMATCH');
    }
    const signal = signals.find(s => s.engine === order.strategy && s.symbol === order.symbol &&
      s.side === (order.side === 'long' ? 1 : -1));
    const entry = signal && planCell47Entry('CFT_2STEP',signal,facts,order.reference,risk.risk);
    const close = (a: number,b: number) => Number.isFinite(a) && Math.abs(a-b) <= 1e-8*Math.max(1,Math.abs(b));
    if (!entry || !close(order.quantity,entry.quantity) || !close(order.estimated_fill,entry.fill) ||
        !close(order.stop_loss,entry.stop) ||
        !close(entry.fill+entry.side*Math.abs(entry.fill-entry.stop)*order.exit_policy.target_r, entry.takeProfit)) {
      throw Error('NATIVE_EVALUATION_SIGNAL_OR_SIZE_MISMATCH');
    }
    const draft = await prepareCell47Mt5Draft(db,account,entry,now);
    if (draft.venueSymbol !== order.venue_symbol) throw Error('NATIVE_EVALUATION_SYMBOL_BINDING_MISMATCH');
    const native = certifyCell47Mt5Entry(account,{id:order.id},draft,entry,facts.equity,now);
    certificates.push({id:order.id, symbol:order.symbol, broker_symbol:draft.venueSymbol, lots:draft.approvedLotsPreview,
      executable_quote:draft.quote, stop_loss:draft.stopLoss, take_profit_1:draft.takeProfit1,
      fill_policy:draft.fillPolicy, risk_ceiling_usd:native.payload.authorized_risk_amount,
      profile_revision:rules.profile_revision, dispatch_allowed:false});
    facts.openSymbols.push(entry.symbol);
    facts.grossNotional += entry.quantity*entry.fill;
  }
  return certificates;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = await certifyEvaluationPreview(JSON.parse(readFileSync(0,'utf8')));
    process.stdout.write(JSON.stringify(result));
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'MT5_EXPORT_REJECTED');
    process.exitCode = 1;
  }
}
