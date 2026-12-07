import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { bootstrapMissionDatabase } from './mission1-database-fixture.ts';

test('reference outcomes commit the audit, paper status and canonical outbox together', async () => {
  const db = new PGlite();
  const crypto = '44444444-4444-4444-8444-444444444444';
  const forex = '55555555-5555-4555-8555-555555555555';
  const conditional = '66666666-6666-4666-8666-666666666666';
  const paper = '77777777-7777-4777-8777-777777777777';
  const at = '2026-11-24T00:00:00.123456Z';
  const apply = async (id: string, before: string, next: string, expected = at) => {
    const result = await db.query<{ result: { applied: boolean; paper_updated?: boolean; publication_id?: string } }>(
      'select commit_reference_signal_outcome($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) result',
      [id, before, expected, next, 110, 'observed', 'outcome observed', 'completed', '', 'fixture'],
    );
    return result.rows[0].result;
  };
  try {
    await bootstrapMissionDatabase(db);
    await db.exec(`
      alter table signals add paper_execution_intent_id uuid;
      alter table signal_updates add previous_status text, add telegram_sent boolean;
      create table paper_execution_intents(id uuid primary key, status text, block_reason text, updated_at timestamptz);
      insert into paper_execution_intents values ('${paper}', 'active', '', '${at}');
      insert into signals(id, market_type, status, mode_slug, updated_at, paper_execution_intent_id) values
        ('${crypto}','crypto','active',null,'${at}','${paper}'),
        ('${forex}','forex','waiting',null,'${at}',null),
        ('${conditional}','crypto','active','conditional_execution','${at}',null);
    `);
    await db.exec(await readFile('supabase/migrations/20261204040000_commit_reference_signal_outcome.sql', 'utf8'));
    await db.exec('set role authenticated');
    await assert.rejects(apply(crypto, 'active', 'tp2_hit'), /permission denied/);
    await db.exec('reset role');

    const before = async () => (await db.query(
      'select s.status, p.status as paper_status from signals s join paper_execution_intents p on p.id=s.paper_execution_intent_id where s.id=$1', [crypto],
    )).rows[0];

    assert.deepEqual(await apply(crypto, 'active', 'tp2_hit', '2026-11-24T00:00:00.123Z'), { applied: false });
    assert.deepEqual(await apply(conditional, 'active', 'tp2_hit'), { applied: false });
    await db.exec("alter table signal_publication_work add constraint fixture_block check (destination <> 'vip')");
    await assert.rejects(apply(crypto, 'active', 'tp2_hit'), /fixture_block/);
    assert.deepEqual(await before(), { status: 'active', paper_status: 'active' });
    assert.equal((await db.query('select * from signal_updates')).rows.length, 0);
    assert.equal((await db.query('select * from canonical_lifecycle_events')).rows.length, 0);
    await db.exec('alter table signal_publication_work drop constraint fixture_block');

    const results = await Promise.all([apply(crypto, 'active', 'tp2_hit'), apply(crypto, 'active', 'tp2_hit')]);
    const applied = results.filter(result => result.applied);
    assert.equal(applied.length, 1);
    assert.equal(applied[0].paper_updated, true);
    assert.ok(applied[0].publication_id);
    assert.deepEqual(await before(), { status: 'tp2_hit', paper_status: 'completed' });
    assert.deepEqual((await db.query('select previous_status,new_status,telegram_sent from signal_updates')).rows,
      [{ previous_status: 'active', new_status: 'tp2_hit', telegram_sent: false }]);
    assert.deepEqual((await db.query('select destination,event_version,status from signal_publication_work')).rows,
      [{ destination: 'vip', event_version: 3, status: 'pending' }]);
    assert.equal((await apply(forex, 'waiting', 'sl_hit')).applied, true);
  } finally {
    await db.close();
  }
});
