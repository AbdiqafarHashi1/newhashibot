import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { accountSchema } from './support/accountSchema.mjs';
import { phase3PropAccountRules } from '../../supabase/functions/_shared/prop-program.ts';
const owner = '11111111-1111-4111-8111-111111111111';
const admin = '22222222-2222-4222-8222-222222222222';

async function fixture(program = 'FUNDEDNEXT_STELLAR_INSTANT', environment = 'demo', legacy = false) {
 const db = new PGlite();
 try {
 await db.exec(accountSchema);
 await db.exec(`
  alter table connected_execution_accounts add column runtime_control text;
  create table account_observed_risk_tracking(execution_account_id uuid,customer_id uuid,currency text,initial_balance numeric,continuity_state text);
  create table mt5_account_snapshots(id bigint generated always as identity primary key,account_id uuid,owner_id uuid,bridge_id text,balance numeric,equity numeric,currency text,terminal_authenticated boolean,terminal_identity jsonb,read_status jsonb,positions jsonb,orders jsonb,captured_at timestamptz);
  create table mt5_account_execution_truth(id uuid,execution_account_id uuid,customer_id uuid,lifecycle_state text);
  alter table crypto_account_execution_truth add column id uuid;
  create table account_policy_evidence(id uuid default gen_random_uuid(),execution_account_id uuid,customer_id uuid,observed_at timestamptz,account_context jsonb,contract_specification jsonb);
  create table account_closed_provider_outcomes(execution_account_id uuid,customer_id uuid,execution_truth_id uuid,closed_at timestamptz,currency text,net_pnl numeric);
  create table mt5_commands(id uuid primary key default gen_random_uuid(),account_id uuid,bridge_id text,operation text,payload jsonb,idempotency_key text,status text,intended_policy jsonb,expires_at timestamptz,error_code text,attempts integer not null default 0,unique(account_id,idempotency_key));
  insert into profiles values('${admin}','admin');
 `);
 for (const name of ['20261113140000_prop_funded_profit_cutoff.sql', '20261113160000_prop_payout_window_profiles.sql', '20261114015908_prop_continuous_profit_behavior.sql']) {
  await db.exec(await readFile(`supabase/migrations/${name}`, 'utf8'));
 }
 // Execute the production validator; the setup/assignment migration is exercised
 // separately by its account-control tests, which need a wider schema fixture.
 const setup = await readFile('supabase/migrations/20261212120000_phase3_prop_account_modes.sql', 'utf8');
 await db.exec(setup.slice(setup.indexOf('create or replace function public.phase3_prop_rules_validated'), setup.indexOf('create or replace function public.assign_customer_account_brain')));
 await db.exec(await readFile('supabase/migrations/20261212121000_phase3_prop_profit_cycles.sql', 'utf8'));
 const risk = await readFile('supabase/migrations/20261118120000_house_money_state.sql', 'utf8');
 await db.exec(risk.slice(0, risk.indexOf('-- Opt in existing account policies')));
 const ledger = await readFile('supabase/migrations/20261212122000_phase3_mt5_evidence.sql', 'utf8');
 await db.exec(ledger.slice(0, ledger.indexOf('create function public.track_phase3_mt5_risk')));
 await db.exec(await readFile('supabase/migrations/20261212122500_phase3_prop_withdrawal_reconciliation.sql', 'utf8'));
 const account = crypto.randomUUID(), terminal = crypto.randomUUID();
 const instant = program.endsWith('INSTANT');
 const mode = instant ? 'PROP_INSTANT' : 'PROP_FUNDED';
 const rules = legacy ? {} : {
  ...phase3PropAccountRules(program, 10000, instant ? 'INSTANT' : 'FUNDED', { automationPermitted: true, eaEntitlementVerified: true }),
  execution_account_id: account, customer_id: owner, policy_version: '1.0.0', approved_by: admin, approved_at: new Date().toISOString(),
 };
 await db.query(`insert into connected_execution_accounts(id,customer_id,provider,account_mode,environment,credential_ref,provider_account_identity,runtime_control,policy_version,policy_overrides)
  values($1,$2,'MT5_PROP',$3,$4,'vault',$5,'START','1.0.0',$6)`, [account, owner, mode, environment, terminal, JSON.stringify({ approved_prop_rules: rules })]);
 await db.query('insert into mt5_accounts values($1,$2,\'bridge\',\'vault\')', [terminal, owner]);
 await db.query("insert into account_observed_risk_tracking values($1,$2,'USD',10000,'OBSERVED')", [account, owner]);
 const snap = async (balance, equity = balance, positions = [], orders = [], overrides = {}) => {
  const proof = { terminalEnvironment: environment, capturedAt: new Date().toISOString(), ...overrides };
  return (await db.query(`insert into mt5_account_snapshots(account_id,owner_id,bridge_id,balance,equity,currency,terminal_authenticated,terminal_identity,read_status,positions,orders,captured_at)
   values($1,$2,'bridge',$3,$4,'USD',true,$5,'{"positions":true,"orders":true}',$6,$7,$8) returning *`,
  [terminal, owner, balance, equity, JSON.stringify({ provider_environment: proof.terminalEnvironment }), JSON.stringify(positions), JSON.stringify(orders), proof.capturedAt])).rows[0];
 };
 const cycle = async () => (await db.query('select * from prop_profit_cycles where execution_account_id=$1 order by cycle_number desc limit 1', [account])).rows[0];
 const record = async (snapshot, patch = {}) => {
  const c = await cycle();
  const review = { schema_version: 'phase3-prop-cycle-review/v1', program_id: program, provider_reward_conditions_met: false,
   provider_reward_confirmed: false, maximum_floor: Number(c.maximum_loss_floor), daily_floor: instant && program.startsWith('FUNDEDNEXT') ? null : 9500, ledger_complete: true, ...patch };
  return (await db.query('select record_phase3_prop_cycle_review($1,$2,$3,$4) as result', [account, c.id, snapshot.id, JSON.stringify(review)])).rows[0].result;
 };
 return { db, account, terminal, rules, snap, cycle, record };
 } catch (error) { await db.close(); throw new Error(`${error.message} [code=${error.code} position=${error.position}] ${String(error.query ?? error.internalQuery).slice(Math.max(0, Number(error.position ?? error.internalPosition) - 120), Number(error.position ?? error.internalPosition) + 120)}`); }
}

test('v2 live funded cycle closes at 5 percent with an environment-bound close-only capability', async () => {
 const f = await fixture('FTMO_TWO_STEP', 'live'); const { db, account, terminal, snap, cycle } = f;
 try {
  await snap(10000); assert.equal((await cycle()).target_pct, '5');
  await snap(10000, 10499, [{ ticket: 123 }]); assert.equal((await cycle()).state, 'ACTIVE');
  await snap(10000, 10501, [{ ticket: 123 }], [{ ticket: 456 }]);
  assert.equal((await cycle()).state, 'CLOSING');
  assert.equal((await db.query('select runtime_control from connected_execution_accounts where id=$1', [account])).rows[0].runtime_control, 'PAUSE_NEW_ENTRIES');
  assert.equal((await db.query('select * from mt5_commands')).rows.length, 2);
  await db.exec("update mt5_commands set status='accepted'");
  const cmd = (await db.query("select id from mt5_commands where operation='CLOSE_POSITION'")).rows[0];
  const authority = (await db.query("select authorize_prop_profit_management($1,$2,$3,'bridge') as result", [cmd.id, owner, terminal])).rows[0].result;
  assert.equal(authority.environment, 'live'); assert.equal(authority.operation, 'CLOSE_POSITION');
  await snap(10000, 10400, [{ ticket: 123 }], [], { terminalEnvironment: 'demo' });
  assert.equal((await db.query("select authorize_prop_profit_management($1,$2,$3,'bridge') as result", [cmd.id, owner, terminal])).rows[0].result, null);
 } finally { await db.close(); }
});

test('Instant objective and provider eligibility stay separate through confirmation and review', async () => {
 const { db, account, snap, cycle, record } = await fixture();
 try {
  await snap(10000);
  await snap(10000, 10301, [{ ticket: 1 }]);
  assert.equal((await cycle()).state, 'CLOSING'); assert.equal((await cycle()).target_pct, '3');
  const flat = await snap(10301);
  await db.exec("update prop_profit_cycles set first_trade_at=clock_timestamp()-interval '15 days'");
  const current = await snap(10301);
  assert.equal((await cycle()).state, 'PAYOUT_WAIT'); // elapsed time is insufficient proof
  const c = await cycle();
  assert.equal((await record(current)).state, 'PAYOUT_WAIT');
  await assert.rejects(record(current, { provider_reward_conditions_met: true, provider_reward_confirmed: true }), /ACCOUNT_BOUND_PROVIDER_CONFIRMATION_REQUIRED/);
  await assert.rejects(db.query('select record_phase3_prop_reward_confirmation($1,$2,$3,$4,$5,true)',
   [crypto.randomUUID(), account, c.id, current.id, 'provider review 001']), /ACCOUNT_CONTROL_ACCESS_DENIED/);
  await assert.rejects(db.query('select record_phase3_prop_reward_confirmation($1,$2,$3,$4,$5,true)',
   [owner, account, c.id, flat.id, 'provider review 001']), /CURRENT_FRESH_FLAT_ACCOUNT_REQUIRED/);
  await db.query('select record_phase3_prop_reward_confirmation($1,$2,$3,$4,$5,true)', [owner, account, c.id, current.id, 'provider review 001']);
  assert.equal((await record(current, { provider_reward_conditions_met: true, provider_reward_confirmed: true })).state, 'PAYOUT_READY');
  const changed = await snap(10302);
  await assert.rejects(record(changed, { provider_reward_conditions_met: true, provider_reward_confirmed: true }), /ACCOUNT_BOUND_PROVIDER_CONFIRMATION_REQUIRED/);
  await db.query('select record_phase3_prop_reward_confirmation($1,$2,$3,$4,$5,false)', [owner, account, c.id, changed.id, 'provider eligibility withdrawn']);
  assert.equal((await cycle()).state, 'PAYOUT_WAIT');
  await db.exec("set request.jwt.claim.role='authenticated'");
  await assert.rejects(record(changed), /SERVICE_ROLE_REQUIRED/);
 } finally { await db.close(); }
});

test('FundedNext Instant payout reset preserves the floor and immediately trails its smaller gap', async () => {
 const { db, account, snap, cycle } = await fixture();
 try {
  await snap(10000); await snap(10450);
  const first = await cycle(); assert.equal(Number(first.maximum_loss_floor), 9850);
  await snap(10350); // observed withdrawal; it cannot move the floor down
  assert.equal(Number((await cycle()).maximum_loss_floor), 9850);
  await db.exec(`create or replace function public.is_admin() returns boolean language sql stable as $$select auth.uid()='${admin}'::uuid$$;set request.jwt.claim.sub='${admin}'`);
  await db.query('select reset_prop_profit_cycle($1,$2,$3)', [account, first.id, 'reviewed provider withdrawal 100']);
  const second = await cycle();
  assert.equal(second.cycle_number, 2); assert.equal(Number(second.baseline_balance), 10350);
  assert.equal(Number(second.cycle_start_floor), 9850); assert.equal(second.provider_reward_confirmation, null);
  assert.equal((await db.query('select runtime_control from connected_execution_accounts where id=$1', [account])).rows[0].runtime_control, 'PAUSE_NEW_ENTRIES');
  await snap(10351);
  assert.equal(Number((await cycle()).maximum_loss_floor), 9851);
  assert.equal((await cycle()).state, 'ACTIVE');
 } finally { await db.close(); }
});

test('unconfirmed Instant consistency cannot become ready and an exhausted payout buffer cannot reset', async () => {
 const { db, account, snap, cycle, record } = await fixture('FTMO_INSTANT');
 try {
  await snap(10000); const flat = await snap(10300);
  assert.equal((await record(flat, { provider_reward_conditions_met: false, provider_reward_confirmed: false,
   state: 'OBJECTIVE_REVIEW', reviewReasons: ['CONSISTENCY_REQUIREMENT_NOT_MET'] })).state, 'PAYOUT_WAIT');
  await snap(11100); const c = await cycle(); assert.equal(Number(c.maximum_loss_floor), 10100);
  await snap(10000);
  await db.exec(`create or replace function public.is_admin() returns boolean language sql stable as $$select auth.uid()='${admin}'::uuid$$;set request.jwt.claim.sub='${admin}'`);
  await assert.rejects(db.query('select reset_prop_profit_cycle($1,$2,$3)', [account, c.id, 'review full withdrawal']), /PROP_WITHDRAWAL_BUFFER_EXHAUSTED/);
 } finally { await db.close(); }
});

test('legacy continuous cycles remain informational and Cell47 remains excluded', async () => {
 const { db, account, snap, cycle } = await fixture('FTMO_TWO_STEP', 'demo', true);
 try {
  await snap(10000); await snap(10600, 10600, [{ ticket: 1 }]);
  assert.equal((await cycle()).profit_behavior, 'CONTINUE_TRADING');
  assert.equal((await cycle()).state, 'ACTIVE');
  assert.equal((await db.query('select * from mt5_commands')).rows.length, 0);
  await db.query('delete from prop_profit_cycles where execution_account_id=$1', [account]);
  await db.query(`update connected_execution_accounts set policy_overrides='{"approved_prop_rules":{"bundle":"CELL47_CRYPTO_PROP"}}' where id=$1`, [account]);
  await snap(10000);
  assert.equal(await cycle(), undefined);
 } finally { await db.close(); }
});

test('reviewed negative withdrawals reconcile the monthly baseline while loss history and halts survive', async () => {
 const { db, account, snap, cycle } = await fixture('FTMO_TWO_STEP');
 try {
  const now = Date.now(), time = (seconds) => new Date(now + seconds * 1000).toISOString();
  const initial = await snap(10000, 10000, [], [], { capturedAt: time(-50) });
  const earned = await snap(10550, 10550, [], [], { capturedAt: time(-20) });
  const outcome = (amount, at) => db.query("insert into account_closed_provider_outcomes values($1,$2,$3,$4,'USD',$5)", [account, owner, crypto.randomUUID(), at, amount]);
  await outcome(650, time(-40)); await outcome(-100, time(-30));
  const evidence = async (snapshot) => {
   const context = { balance: Number(snapshot.balance), equity: Number(snapshot.equity), daily_drawdown: { starting_balance: 10000 },
    total_drawdown: { initial_balance: 10000, high_water_mark: 11000 }, exposure: { active_position_count: 0 } };
   await db.query("insert into account_policy_evidence(execution_account_id,customer_id,observed_at,account_context,contract_specification) values($1,$2,$3,$4,'{\"account_currency\":\"USD\"}')", [account, owner, snapshot.captured_at, JSON.stringify(context)]);
  };
  const observe = (snapshot) => db.query('select observe_house_money_account($1,$2,$3) as facts', [owner, account, snapshot.captured_at]);
  await evidence(earned); await observe(earned);
  await db.query("update account_risk_state set block_reason='FUNDED_DAILY_HALT',equity_phase='HALTED' where execution_account_id=$1", [account]);
  const withdrawal = await snap(10450, 10450, [], [], { capturedAt: time(-5) });
  await evidence(withdrawal);
  await assert.rejects(observe(withdrawal), /CAPITAL_FLOW_BASELINE_RECONCILIATION_REQUIRED/);
  const current = await cycle();
  await db.exec(`create or replace function public.is_admin() returns boolean language sql stable as $$select auth.uid()='${admin}'::uuid$$;set request.jwt.claim.sub='${admin}'`);
  const reset = () => db.query('select reset_prop_profit_cycle($1,$2,$3)', [account, current.id, 'reviewed provider withdrawal 100']);
  await assert.rejects(reset(), /PROP_WITHDRAWAL_LEDGER_REQUIRED/);
  await db.query('insert into phase3_mt5_history_state(execution_account_id,customer_id,currency,baseline_at,baseline_balance,covered_from,covered_to,snapshot_id) values($1,$2,\'USD\',$3,10000,$3,$4,$5)', [account, owner, initial.captured_at, withdrawal.captured_at, withdrawal.id]);
  const deal = async (ticket, type, profit, at) => db.query('insert into phase3_mt5_deals values($1,$2,$3,$4,$5,$6)', [account, owner, ticket, at, at.slice(0, 10), JSON.stringify({ type, profit, commission: 0, swap: 0, fee: 0 })]);
  await deal('1', 0, 650, time(-40)); await deal('2', 1, -100, time(-30));
  await assert.rejects(reset(), /PROP_WITHDRAWAL_BALANCE_RECONCILIATION_REQUIRED/);
  await deal('3', 2, -100, time(-10));
  await reset();
  const risk = (await db.query('select * from account_risk_state where execution_account_id=$1', [account])).rows[0];
  assert.equal(Number(risk.month_open_balance), 9900); assert.equal(Number(risk.peak_equity), 11000);
  assert.equal(risk.block_reason, 'FUNDED_DAILY_HALT'); assert.equal(risk.equity_phase, 'HALTED');
  assert.equal((await db.query('select count(*) from account_closed_provider_outcomes')).rows[0].count, 2);
  const after = (await observe(withdrawal)).rows[0].facts;
  assert.equal(after.consecutiveLosses, 1); assert.equal(after.latchedReason, 'FUNDED_DAILY_HALT');
  assert(Math.abs(after.monthlyPnlPct - 550 / 9900 * 100) < 1e-9);
  assert.equal(Number((await cycle()).baseline_balance), 10450);
  assert.equal((await db.query("select count(*) from phase_h_audit_events where event_type='PROP_WITHDRAWAL_BASELINE_RECONCILED'")).rows[0].count, 1);
 } finally { await db.close(); }
});

test('cycle review cannot disguise added capital as a withdrawal baseline reset', async () => {
 const { db, account, snap, cycle } = await fixture('FTMO_TWO_STEP');
 try {
  const now = Date.now(), time = (seconds) => new Date(now + seconds * 1000).toISOString();
  const initial = await snap(10000, 10000, [], [], { capturedAt: time(-30) });
  await db.query(`insert into account_risk_state(execution_account_id,customer_id,observed_at,month_key,day_key,month_open_balance,peak_equity,monthly_pnl_pct,daily_pnl_pct,peak_drawdown_pct,total_drawdown_pct,block_reason)
   values($1,$2,$3,to_char($3::timestamptz at time zone 'UTC','YYYY-MM'),to_char($3::timestamptz at time zone 'UTC','YYYY-MM-DD'),10000,11000,0,0,0,0,'FUNDED_DAILY_HALT')`, [account, owner, initial.captured_at]);
  const added = await snap(11050, 11050, [], [], { capturedAt: time(-5) });
  await db.query("insert into account_closed_provider_outcomes values($1,$2,$3,$4,'USD',550)", [account, owner, crypto.randomUUID(), time(-20)]);
  await db.query("insert into phase3_mt5_history_state(execution_account_id,customer_id,currency,baseline_at,baseline_balance,covered_from,covered_to,snapshot_id) values($1,$2,'USD',$3,10000,$3,$4,$5)", [account, owner, initial.captured_at, added.captured_at, added.id]);
  for (const [ticket, type, profit, at] of [['1', 0, 550, time(-20)], ['2', 2, 500, time(-10)]]) {
   await db.query('insert into phase3_mt5_deals values($1,$2,$3,$4,$5,$6)', [account, owner, ticket, at, at.slice(0, 10), JSON.stringify({ type, profit, commission: 0, swap: 0, fee: 0 })]);
  }
  await db.exec(`create or replace function public.is_admin() returns boolean language sql stable as $$select auth.uid()='${admin}'::uuid$$;set request.jwt.claim.sub='${admin}'`);
  const current = await cycle();
  await assert.rejects(db.query('select reset_prop_profit_cycle($1,$2,$3)', [account, current.id, 'cannot treat deposit as payout']), /PROP_WITHDRAWAL_ONLY_RECONCILIATION_REQUIRED/);
  assert.equal((await cycle()).cycle_number, 1);
  const risk = (await db.query('select * from account_risk_state where execution_account_id=$1', [account])).rows[0];
  assert.equal(Number(risk.month_open_balance), 10000); assert.equal(risk.block_reason, 'FUNDED_DAILY_HALT');
 } finally { await db.close(); }
});
