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
