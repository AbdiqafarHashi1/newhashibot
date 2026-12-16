import { basename } from 'node:path';
import { createHash } from 'node:crypto';
import { hash, lex, statements } from './sql-inventory.mjs';

// This module prepares SQL; it has no network client and applies nothing.
// The caller must bind the actual connector project to its inspected project,
// retain its tool receipt, and capture the new ledger row before repairing its
// generated identity. It does not infer provenance for older ledger entries.
const literal = value => `'${String(value).replaceAll("'", "''")}'`;
const digest = value => typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);
const version = value => typeof value === 'string' && /^\d{14}$/.test(value);
const md5 = value => createHash('md5').update(value).digest('hex');
const sqlTokens = sql => JSON.stringify(lex(sql).map(t => [t.kind, t.text]));
const receiptFingerprint = prepared => hash(JSON.stringify({
  path: prepared.path, sourceVersion: prepared.sourceVersion, sourceName: prepared.sourceName,
  sourceSha256: prepared.sourceSha256, operationName: prepared.operationName,
  history: prepared.history, querySha256: prepared.querySha256, queryTokenSha256: prepared.queryTokenSha256,
}));
const storedFingerprint = value => `md5(array_to_string(${value},E'\\n'))`;
const historyAggregate = `md5(coalesce(jsonb_agg(jsonb_build_object(
  'version',version,'name',name,'statementsFingerprint',${storedFingerprint('statements')}
) order by version)::text,'[]'))`;

/** Read this fingerprint immediately before each source migration. */
export const connectorHistorySnapshotSql = `select count(*)::integer as count,
 ${historyAggregate} as fingerprint
 from supabase_migrations.schema_migrations;`;

// Operational switches only. Roster selections, risk settings, prices,
// entitlements, credentials, health observations and completed work are not
// pause switches. Keep their values intact. Missing tables/columns are expected
// while the chronological chain is being installed; an unexpected type is not.
const runtimePauseControls = {
  scanner_config: {
    is_enabled: false, schedule_enabled: false, auto_send_telegram: false,
    scan_crypto_enabled: false, scan_forex_enabled: false, signal_enable_crypto: false, signal_enable_forex: false,
    allow_demo_telegram_sending: false, cron_job_active: false,
    binance_monitor_cron_active: false, bybit_monitor_cron_active: false,
    trade_supervisor_cron_active: false, binance_supervisor_enabled: false,
    bybit_supervisor_enabled: false, supervisor_enabled: false,
    operator_telegram_enabled: false, operator_news_brain_enabled: false,
    operator_auto_repair_enabled: false, execution_paused: true,
    supervisor_paused: true, auto_repair_paused: true, telegram_operational_paused: true,
  },
  hashibot_scheduler_jobs: { installed_disabled: true, enabled_after_certification: false },
  execution_monitor_schedules: { enabled: false, scheduled: false },
  execution_settings: {
    testnet_enabled: false, live_trading_enabled: false, auto_execute_testnet: false,
    auto_execute_enabled: false, bot_paused: true,
    enable_profit_lock_engine: false, enable_testnet_profit_lock_engine: false,
  },
  execution_provider_global_controls: { parallel_mode_enabled: false, live_trading_enabled: false },
  execution_provider_controls: {
    enabled: false, parallel_enabled: false, entry_enabled: false, monitor_enabled: false,
    recovery_enabled: false, protection_recovery_enabled: false, profit_lock_enabled: false, paused: true,
  },
  connected_execution_accounts: { enabled: false, is_operational: false, execution_enabled: false, monitor_enabled: false },
  mt5_accounts: { execution_enabled: false, operational: false, monitor_enabled: false },
  hashibridge_instances: { execution_enabled: false },
  certified_execution_account_policies: { enabled: false, adoption_enabled: false },
  certified_execution_adoption_policies: { enabled: false },
  telegram_audience_configuration: { enabled: false },
  phase_o_agent_configurations: { enabled: false },
  phase_o_destinations: { enabled: false },
  release1_free_guide_programs: { enabled: false },
  vip_signal_strategy_controls: { publication_enabled: false, shadow_enabled: false },
  signal_editorial_program: { enabled: false },
  subscriber_media_settings: { enabled: false },
  telegram_channel_content_policy: { enabled: false },
  ai_generation_budget_policy: { enabled: false },
  scanner_ai_review_policy: { mode: 'OFF' },
  opportunity_scout_policy: { mode: 'OFF' },
  web_news_research_policy: { enabled: false },
  ai_opportunity_program: { mode: 'OFF' },
  commerce_provider_configuration: { enabled: false },
  commerce_manual_payment_settings: { enabled: false },
};

// An active entry control is paused without clearing a stronger existing stop.
// This does not request a close, set an emergency flag, or call an execution RPC.
const entryPauseControls = [
  { table: 'connected_execution_accounts', column: 'runtime_control', pause: 'PAUSE_NEW_ENTRIES' },
  { table: 'customer_onboarding_provisioning', column: 'runtime_control', pause: 'PAUSE_NEW_ENTRIES' },
  { table: 'prop_account_configs', column: 'manual_control', pause: 'STOP_NEW_ENTRIES' },
];

/**
 * End-of-transaction pause and verification. The caller must also stop external
 * workers and keep Edge Function environment activation switches disabled.
 * Database switches cannot recall an already dispatched HTTP/provider request.
 * Existing application pause triggers remain enabled; for example, disabling
 * subscriber media may mark its unsent queue SUPPRESSED, without deleting it.
 */
export const connectorRuntimePauseSql = `do $reconcile_runtime_pause$
declare target record; field record; relation_id oid; relation_kind "char";
 column_type oid; assignments text; conditions text; expected_sql text; has_active boolean; guard_pass integer;
begin
 -- Recheck every switch after all updates so cross-table triggers cannot
 -- silently re-enable a control verified earlier in the first pass.
 for guard_pass in 1..2 loop
 for target in select key as table_name,value as controls from jsonb_each(${literal(JSON.stringify(runtimePauseControls))}::jsonb) order by key loop
  relation_id:=to_regclass(format('public.%I',target.table_name));
  if relation_id is null then continue;end if;
  select relkind into relation_kind from pg_class where oid=relation_id;
  if relation_kind not in('r','p') then raise exception 'HASHIBOT_RUNTIME_CONTROL_NOT_A_TABLE: %',target.table_name;end if;
  assignments:='';conditions:='';
  for field in select key as column_name,value as expected from jsonb_each(target.controls) order by key loop
   select atttypid into column_type from pg_attribute where attrelid=relation_id and attname=field.column_name and attnum>0 and not attisdropped;
   if not found then continue;end if;
   if (jsonb_typeof(field.expected)='boolean' and column_type<>'boolean'::regtype)
    or (jsonb_typeof(field.expected)='string' and column_type not in('text'::regtype,'varchar'::regtype))
   then raise exception 'HASHIBOT_RUNTIME_CONTROL_TYPE_CHANGED: %.%',target.table_name,field.column_name;end if;
   expected_sql:=format('%L%s',field.expected#>>'{}',case when jsonb_typeof(field.expected)='boolean' then '::boolean' else '' end);
   assignments:=assignments||case when assignments='' then '' else ',' end||format('%I=%s',field.column_name,expected_sql);
   conditions:=conditions||case when conditions='' then '' else ' or ' end||format('%I is distinct from %s',field.column_name,expected_sql);
  end loop;
  if assignments='' then continue;end if;
  -- One update per table keeps related flags consistent for constraints and
  -- ownership triggers. Already-paused rows are not repeatedly rewritten.
  if guard_pass=1 then execute format('update public.%I set %s where %s',target.table_name,assignments,conditions);end if;
  execute format('select exists(select 1 from public.%I where %s)',target.table_name,conditions) into has_active;
  if has_active then raise exception 'HASHIBOT_RUNTIME_PAUSE_NOT_CONFIRMED: %',target.table_name;end if;
 end loop;
 for target in select * from jsonb_to_recordset(${literal(JSON.stringify(entryPauseControls))}::jsonb) as controls("table" text,"column" text,pause text) loop
  relation_id:=to_regclass(format('public.%I',target."table"));
  if relation_id is null then continue;end if;
  select relkind into relation_kind from pg_class where oid=relation_id;
  if relation_kind not in('r','p') then raise exception 'HASHIBOT_RUNTIME_CONTROL_NOT_A_TABLE: %',target."table";end if;
  select atttypid into column_type from pg_attribute where attrelid=relation_id and attname=target."column" and attnum>0 and not attisdropped;
  if not found then continue;end if;
  if column_type not in('text'::regtype,'varchar'::regtype) then raise exception 'HASHIBOT_RUNTIME_CONTROL_TYPE_CHANGED: %.%',target."table",target."column";end if;
  conditions:=format('%I is null or %I in(''START'',''RESUME'')',target."column",target."column");
  if guard_pass=1 then execute format('update public.%I set %I=%L where %s',target."table",target."column",target.pause,conditions);end if;
  execute format('select exists(select 1 from public.%I where %s)',target."table",conditions) into has_active;
  if has_active then raise exception 'HASHIBOT_RUNTIME_PAUSE_NOT_CONFIRMED: %.%',target."table",target."column";end if;
 end loop;
 end loop;
end $reconcile_runtime_pause$;`;

function validateHistory(history) {
  if (!Number.isSafeInteger(history?.count) || history.count < 0 || !digest(history.fingerprint)) {
    throw Error('EXACT_HISTORY_SNAPSHOT_REQUIRED');
  }
}

function historyCheck(history, where = '') {
  validateHistory(history);
  return `select count(*)::integer,${historyAggregate} into ledger_count,ledger_fingerprint
 from supabase_migrations.schema_migrations ${where};
 if ledger_count<>${history.count} or ledger_fingerprint is distinct from ${literal(history.fingerprint)}
 then raise exception 'RECONCILIATION_HISTORY_CHANGED';end if;`;
}

function transactionBody(sql) {
  const sourceStatements = statements(sql);
  if (!sourceStatements.length) throw Error('EMPTY_SOURCE_MIGRATION');
  const boundaries = sourceStatements.filter(s => /^(?:begin|start\s+transaction|commit|end|rollback|abort|savepoint|release|prepare\s+transaction)\b/i.test(s.sql));
  if (!boundaries.length) return { sql, removedBoundaries: [] };
  const first = sourceStatements[0], last = sourceStatements.at(-1);
  if (boundaries.length !== 2 || boundaries[0] !== first || boundaries[1] !== last ||
      !/^begin\s*;$/i.test(first.sql.trim()) || !/^commit\s*;$/i.test(last.sql.trim())) {
    throw Error('UNSUPPORTED_SOURCE_TRANSACTION_BOUNDARIES');
  }
  const ranges = boundaries.map(s => ({ start: s.tokens[0].start, end: s.tokens.at(-1).end, line: s.line, sql: s.sql }));
  let output = sql;
  for (const range of [...ranges].reverse()) {
    output = output.slice(0, range.start) + '-- Transaction boundary supplied by contained connector runner.' + output.slice(range.end);
  }
  return { sql: output, removedBoundaries: ranges.map(({ line, sql }) => ({ line, sql })) };
}

export function prepareContainedConnectorMigration({ path, sql, expectedSourceSha256, history }) {
  const match = /^(\d{14})_([a-zA-Z0-9_][a-zA-Z0-9_.-]*)\.sql$/.exec(basename(path));
  if (!match) throw Error('CANONICAL_SOURCE_MIGRATION_PATH_REQUIRED');
  if (hash(sql) !== expectedSourceSha256) throw Error('SOURCE_MIGRATION_HASH_CHANGED');
  validateHistory(history);
  const sourceStatements = statements(sql);
  for (const statement of sourceStatements) {
    const words = statement.tokens.filter(t => t.kind !== 'string' && t.kind !== 'body').map(t => t.text).join(' ');
    if (/^(?:vacuum|alter\s+system|(?:create|drop)\s+database)\b/i.test(words) || /\bconcurrently\b/i.test(words)) {
      throw Error('NONTRANSACTIONAL_SOURCE_REQUIRES_SEPARATE_REVIEW');
    }
  }
  // Ledger changes belong only to the separately verified identity-repair step.
  if (/\bsupabase_migrations\b/i.test(sql)) throw Error('SOURCE_MIGRATION_MUST_NOT_EDIT_LEDGER');
  const [ , sourceVersion, sourceName ] = match;
  const operationName = `reconcile_${sourceVersion}_${expectedSourceSha256.slice(0,16)}`;
  const body = transactionBody(sql);
  const query = `begin;
set local lock_timeout='3s';
set local statement_timeout='60s';
lock table supabase_migrations.schema_migrations in share row exclusive mode;
do $reconcile_preflight$
declare ledger_count integer;ledger_fingerprint text;begin
 ${historyCheck(history)}
 if exists(select 1 from supabase_migrations.schema_migrations where version=${literal(sourceVersion)} or name=${literal(operationName)})
 then raise exception 'SOURCE_ALREADY_APPLIED_OR_RECEIPT_NEEDS_RECONCILIATION';end if;
 if exists(select 1 from cron.job where left(jobname,9)='hashibot_' and active)
 then raise exception 'HASHIBOT_JOBS_MUST_ALREADY_BE_PAUSED';end if;
end $reconcile_preflight$;

${body.sql}

${connectorRuntimePauseSql}

do $reconcile_pause$
declare owned_job bigint;begin
 for owned_job in select jobid from cron.job where left(jobname,9)='hashibot_' and active order by jobid loop
  perform cron.alter_job(owned_job,active:=false);
 end loop;
 if exists(select 1 from cron.job where left(jobname,9)='hashibot_' and active)
 then raise exception 'HASHIBOT_JOB_PAUSE_NOT_CONFIRMED';end if;
end $reconcile_pause$;
commit;
`;
  const prepared = {
    path, sourceVersion, sourceName, sourceSha256: expectedSourceSha256,
    operationName, history: { ...history }, removedBoundaries: body.removedBoundaries,
    query, querySha256: hash(query), queryTokenSha256: hash(sqlTokens(query)),
    remoteExecution: 'NOT_APPLIED',
  };
  return { ...prepared, receiptSha256: receiptFingerprint(prepared) };
}

/**
 * Supply the actual fresh API-created row, including its full statements array.
 * A name/hash alone is not proof that the intended source query was applied.
 */
export function prepareConnectorIdentityRepair(prepared, appliedRow) {
  if (receiptFingerprint(prepared) !== prepared.receiptSha256 ||
      hash(prepared.query) !== prepared.querySha256 || hash(sqlTokens(prepared.query)) !== prepared.queryTokenSha256) {
    throw Error('PREPARED_QUERY_CHANGED');
  }
  if (!version(appliedRow?.version) || appliedRow.name !== prepared.operationName ||
      !Array.isArray(appliedRow.statements) || !appliedRow.statements.length ||
      appliedRow.statements.some(s => typeof s !== 'string')) {
    throw Error('FRESH_CONNECTOR_LEDGER_ROW_REQUIRED');
  }
  if (hash(sqlTokens(appliedRow.statements.join('\n'))) !== prepared.queryTokenSha256) {
    throw Error('APPLIED_STATEMENTS_DIFFER_FROM_PREPARED_QUERY');
  }
  if (!digest(appliedRow.statementsFingerprint) || md5(appliedRow.statements.join('\n')) !== appliedRow.statementsFingerprint) {
    throw Error('OBSERVED_STATEMENTS_FINGERPRINT_REQUIRED');
  }
  const old = literal(appliedRow.version);
  return `begin;
lock table supabase_migrations.schema_migrations in share row exclusive mode;
do $reconcile_identity$
declare ledger_count integer;ledger_fingerprint text;changed integer;begin
 ${historyCheck(prepared.history, `where version<>${old}`)}
 if not exists(select 1 from supabase_migrations.schema_migrations
  where version=${old} and name=${literal(prepared.operationName)}
  and ${storedFingerprint('statements')}=${literal(appliedRow.statementsFingerprint)})
 then raise exception 'FRESH_CONNECTOR_LEDGER_ROW_CHANGED';end if;
 if exists(select 1 from supabase_migrations.schema_migrations
  where version=${literal(prepared.sourceVersion)} and version<>${old})
 then raise exception 'CANONICAL_SOURCE_VERSION_ALREADY_EXISTS';end if;
 update supabase_migrations.schema_migrations
 set version=${literal(prepared.sourceVersion)},name=${literal(prepared.sourceName)}
 where version=${old} and name=${literal(prepared.operationName)}
 and ${storedFingerprint('statements')}=${literal(appliedRow.statementsFingerprint)};
 get diagnostics changed=row_count;
 if changed<>1 then raise exception 'EXACTLY_ONE_FRESH_LEDGER_ROW_REQUIRED';end if;
end $reconcile_identity$;
commit;
`;
}
