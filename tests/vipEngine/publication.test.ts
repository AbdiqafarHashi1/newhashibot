import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { renderCanonicalTruth } from '../../supabase/functions/_shared/canonical-publication-runtime.ts';
import { audienceAllows, type PublicationClaim } from '../../supabase/functions/_shared/canonical-publication-worker.ts';
import type { LifecycleEvent } from '../../supabase/functions/_shared/vip-engine/types.ts';

test('the actual VIP CAS and outbox preserve exact JSON, channel scope, cancellation and rollback', async () => {
  const db = new PGlite();
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role bypassrls; create schema auth;
      create function auth.role() returns text language sql as $$select 'service_role'::text$$;
      create function auth.uid() returns uuid language sql as $$select '00000000-0000-4000-8000-000000000001'::uuid$$;
      create function has_product_entitlement(uuid,text,timestamptz) returns boolean language sql as
        $$select $2='crypto_signal_room' and current_setting('fixture.entitled',true)='yes'$$;
      create table conditional_free_samples (setup_id text, market text);
      create table conditional_signal_setups (id text, market text, state jsonb, version int);
      create table mt5_market_candles (account_id uuid, open_time timestamptz, timeframe text);
      create table canonical_lifecycle_events(id uuid primary key default gen_random_uuid(), event_key text, event_type text,
        event_version int, signal_id uuid, execution_id uuid, customer_id uuid, account_id uuid, occurred_at timestamptz,
        payload jsonb, content_hash text, unique(event_key,event_version));
      create table signal_publication_work(id uuid primary key default gen_random_uuid(), signal_id uuid, entity_type text, entity_id uuid,
        event_type text, event_version int, destination text, customer_id uuid, event_key text unique, status text);
      create table canonical_telegram_delivery_parts(publication_work_id uuid references signal_publication_work(id),
        message_part int,state text,telegram_message_id text);`);
    const prior = readFileSync('supabase/migrations/20261104224012_mission1_entry_lifecycle.sql', 'utf-8');
    await db.exec(prior.slice(prior.indexOf('CREATE OR REPLACE FUNCTION public.enqueue_canonical_lifecycle_event'),
      prior.indexOf('-- A worker crash after send')));
    await db.exec(readFileSync('supabase/migrations/20261205090000_vip_signal_arbitration.sql', 'utf-8'));
    await db.exec(readFileSync('supabase/migrations/20261210010000_crypto_vip_shadow_and_results.sql', 'utf-8'));

    const at = Math.floor(Date.now() / 900_000) * 900_000;
    const id = `vip-v1:CR-1:BTCUSDT:LONG:${at}`;
    const arms: LifecycleEvent = { signal_status: 'CONDITIONAL', conditional_id: id, channel: 'vip_crypto',
      strategy_id: 'CR-1', symbol: 'BTCUSDT', direction: 'LONG', trigger_condition: '15m close above 100',
      projected_entry: 100, sl: 90, tp1: 108.5, tp2: 116, quality_score: 82, expiry_candles: 12,
      timestamp_utc: new Date(at).toISOString(), expires_at: new Date(at + 12 * 900_000).toISOString() };
    const cancel: LifecycleEvent = { signal_status: 'CANCELLED', parent_conditional_id: id,
      symbol: 'BTCUSDT', strategy_id: 'CR-1', cancel_reason: 'FRONT_RUN_TP1', timestamp_utc: new Date(at + 15_000).toISOString() };
    const commit = async (v: number, cursor: number, events: LifecycleEvent[]) =>
      (await db.query<{ ok: boolean }>('select commit_vip_engine_batch($1,$2::jsonb,$3::jsonb) as ok',
        [v, JSON.stringify({ at: cursor }), JSON.stringify(events)])).rows[0].ok;
    assert.equal(await commit(0, at, [arms]), true);
    assert.equal(await commit(0, at, [arms]), false);

    await db.exec(`create function reject_publication() returns trigger language plpgsql as
      $$begin raise exception 'OUTBOX_FAILURE';end$$;
      create trigger reject_publication before insert on signal_publication_work
      for each row execute function reject_publication();`);
    await assert.rejects(commit(1, at, [cancel]), /OUTBOX_FAILURE/);
    assert.equal((await db.query<{ version: number }>('select version from vip_engine_state')).rows[0].version, 1);
    await db.exec('drop trigger reject_publication on signal_publication_work');
    assert.equal(await commit(1, at, [cancel]), true);

    const events = await db.query<{ id: string; payload: Record<string, unknown>; destination: string }>(`
      select e.id,e.payload,w.destination from canonical_lifecycle_events e join signal_publication_work w on w.entity_id=e.id
      order by occurred_at
    `);
    assert.deepEqual(events.rows.map(row => row.payload.lifecycle), [arms, cancel]);
    assert.deepEqual(events.rows.map(row => row.destination), ['vip_crypto', 'vip_crypto']);
    const claim: PublicationClaim = { id: 'fixture', entityType: 'lifecycle_event', entityId: events.rows[0].id,
      eventType: 'VIP_CONDITIONAL', eventVersion: 1, customerId: null, attemptCount: 1, leaseToken: 'fixture', destination: 'vip_crypto' };
    const truth = { entityType: 'lifecycle_event', entityId: claim.entityId, eventType: claim.eventType,
      eventVersion: 1, occurredAt: arms.timestamp_utc, payload: events.rows[0].payload };
    assert.equal(audienceAllows(claim, truth), true);
    assert.equal(audienceAllows({ ...claim, destination: 'vip_forex_gold' }, truth), false);
    assert.match(renderCanonicalTruth(truth, 'vip_crypto')[0].text, /Projected entry 100/);
    assert.match(renderCanonicalTruth(truth, 'vip_crypto')[0].text, /Expires \d{4}-\d{2}-\d{2} .* UTC/);
    assert.throws(() => renderCanonicalTruth(truth, 'vip_forex_gold'), /SCOPE/);
    const next = at + 900_000;
    const nextTime = new Date(next).toISOString();
    const sample = (symbol: string) => {
      const key = `vip-v1:CR-1:${symbol}:LONG:${next}`;
      return [{ ...arms, symbol, timestamp_utc: nextTime, conditional_id: key },
        { signal_status: 'CONFIRMED', symbol, strategy_id: 'CR-1', channel: 'vip_crypto', direction: 'LONG',
          parent_conditional_id: key, entry_price: 100, sl: 90, tp1: 108.5, tp2: 116, atr: 1,
          regime_tag: 'TEST', quality_score: 82, ranking_reason: 'Top ranked', timestamp_utc: nextTime }] as LifecycleEvent[];
    };
    const btc = sample('BTCUSDT'), sol = sample('SOLUSDT');
    const btcArm = btc[0];
    if (btcArm.signal_status !== 'CONDITIONAL') throw Error('Expected arm fixture');
    const setupId = btcArm.conditional_id;
    const solId = (sol[0] as typeof btcArm).conditional_id;
    const position = { published: true, primaryDone: false, lastAt: next };
    const active = { [setupId]: position, [solId]: position };
    await db.query('select commit_vip_engine_batch($1,$2::jsonb,$3::jsonb)', [
      2, JSON.stringify({ at: next, active }), JSON.stringify([...btc, ...sol]),
    ]);
    const samples = () => db.query<{ payload: Record<string, unknown>; occurred_at: string }>(
      "select payload,occurred_at from canonical_lifecycle_events where event_type='VIP_FREE_SAMPLE' order by occurred_at",
    );
    const preview = (await samples()).rows;
    assert.equal(preview.length, 1);
    assert.deepEqual(Object.keys(preview[0].payload).sort(), ['direction','kind','reference','symbol']);
    assert.equal(preview[0].payload.symbol, 'BTCUSDT');
    const sent = async (eventKey: string) => {
      await db.query(`insert into canonical_telegram_delivery_parts
        select id,0,'DELIVERED','fixture-message-7' from signal_publication_work where event_key=$1`, [eventKey]);
      await db.query("update signal_publication_work set status='sent' where event_key=$1", [eventKey]);
    };
    await sent(solId+':CONFIRMED:vip_crypto');
    const closedAt = next + 900_000;
    await db.query('select commit_vip_engine_batch($1,$2::jsonb,$3::jsonb,$4::jsonb)', [
      3, JSON.stringify({ at: closedAt, active: {} }), '[]', JSON.stringify([{ setupId, outcome: 'STOP', closedAt },
        {setupId:solId,outcome:'TP1',closedAt}]),
    ]);
    const queued = async (key: string) => (await db.query('select id from signal_publication_work where event_key=$1',[key])).rows.length;
    assert.equal(await queued(solId+':PRIMARY_RESULT:vip_crypto'),1);
    assert.equal(await queued(setupId+':PRIMARY_RESULT:vip_crypto'),0);
    assert.equal(await queued(setupId+':FREE_RESULT:free'),0);
    await sent(setupId+':CONFIRMED:vip_crypto');
    assert.equal(await queued(setupId+':PRIMARY_RESULT:vip_crypto'),1);
    assert.equal(await queued(setupId+':FREE_RESULT:free'),0);
    await sent(setupId+':FREE_PREVIEW:free');
    assert.equal(await queued(setupId+':FREE_RESULT:free'),1);
    await sent(setupId+':PRIMARY_RESULT:vip_crypto');
    assert.equal((await db.query('select * from my_crypto_vip_channel()')).rows.length,0);
    await db.exec("set fixture.entitled='yes'");
    const desk = await db.query<{status:string;symbol:string;entry:number;stop_loss:number}>('select * from my_crypto_vip_channel()');
    assert.deepEqual(desk.rows.map(r=>[r.symbol,r.status,Number(r.entry),Number(r.stop_loss)]),
      [['BTCUSDT','STOP',100,90],['SOLUSDT','CONFIRMED',100,90]]);
    const fact = (await db.query<{payload:Record<string,unknown>}>('select payload from canonical_lifecycle_events where event_key=$1',
      [setupId+':PRIMARY_RESULT'])).rows[0];
    const outcomeTruth = {...truth,eventType:'VIP_CRYPTO_REFERENCE_OUTCOME',payload:fact.payload};
    assert.match(renderCanonicalTruth(outcomeTruth,'vip_crypto')[0].text,/Stop reached · 90/);
    assert.throws(()=>renderCanonicalTruth(outcomeTruth,'free'),/INVALID/);
    assert.equal(audienceAllows({...claim,eventType:outcomeTruth.eventType,destination:'free'},outcomeTruth),false);
    const before = await db.query('select count(*) from signal_publication_work');
    const privateCommit=()=>db.query<{ok:boolean}>('select commit_vip_shadow_batch(0,$1::jsonb,$2::jsonb,$3::jsonb) as ok',
      [JSON.stringify({at:closedAt}),JSON.stringify(btc),JSON.stringify([{setupId,outcome:'STOP',closedAt}])]);
    assert.equal((await privateCommit()).rows[0].ok,true);
    assert.equal((await privateCommit()).rows[0].ok,false);
    assert.deepEqual((await db.query('select count(*) from signal_publication_work')).rows,before.rows);
    assert.equal((await db.query('select * from vip_engine_shadow_batches')).rows.length,1);
    await db.exec('set role authenticated');
    await assert.rejects(db.query('select * from vip_engine_shadow_batches'),/permission denied/);
    await assert.rejects(privateCommit(),/permission denied/);
    await db.exec('reset role');
    const result = (await samples()).rows;
    assert.equal(result.length, 2);
    assert.deepEqual(result[1].payload, { kind: 'RESULT', symbol: 'BTCUSDT', outcome: 'STOP', reference: preview[0].payload.reference });
    const resultTruth = { ...truth, eventType: 'VIP_FREE_SAMPLE', payload: result[1].payload };
    assert.match(renderCanonicalTruth(resultTruth, 'free')[0].text, /Stopped out/);
    assert.throws(() => renderCanonicalTruth(resultTruth, 'vip_crypto'), /SCOPE/);

    const freeLegacy = { ...truth, eventType: 'CONDITIONAL_SETUP', payload: {
      market_type: 'crypto', policy: 'conditional-signals/v1', free_sample: true,
      message: 'Entry 100 · SL 90 · TP1 108.5', state: { symbol: 'BTCUSDT', side: 'buy', status: 'WAITING' },
    }};
    const free = renderCanonicalTruth(freeLegacy, 'free')[0].text;
    assert.match(free, /locked/);
    assert.doesNotMatch(free, /100|90|108.5/);
  } finally {
    await db.close();
  }
});
