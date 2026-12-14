import assert from 'node:assert/strict';
import test from 'node:test';
import type {PGlite} from '@electric-sql/pglite';
import {owner, other} from './authority.database.fixtures.ts';
import {completeProfileSource, configuredProfileAccount, initialProfileNow, prepareProfileInput, profileRow, setupProfileSource} from './standardProfiles.database.fixtures.ts';
import {createOwnerReviewDatabase} from './ownerWeeklyReview.database.fixtures.ts';
import {parseOwnerGuidanceSnapshot} from '../../supabase/functions/_shared/owner-weekly-review.ts';
import {aiOpportunityHash, canonicalAiValue} from '../../supabase/functions/_shared/ai-opportunity-contract.ts';
import {advanceAiOpportunity, initialAiOpportunityState} from '../../supabase/functions/_shared/ai-opportunity-lifecycle.ts';
import {SOURCE_AT, bar, feed} from '../aiPolicy/aiOpportunity.fixtures.ts';

const iso = (t: number) => new Date(t).toISOString();
const start = iso(initialProfileNow - 7 * 86_400_000), end = iso(initialProfileNow - 3_600_000);
const inside = iso(initialProfileNow - 2 * 86_400_000);
const value = async (db: PGlite, sql: string, args: unknown[] = []) => (await profileRow(db, sql, args)).value;
const exportStart = (db: PGlite, actor = owner) => value(db, 'select start_owner_review_export($1,$2,$3) value', [actor, start, end]);
const page = (db: PGlite, id: string, section: string, after = 0, limit = 500) => value(db,
  'select owner_review_export_page($1,$2,$3,$4,$5) value', [owner, id, section, after, limit]);
const overview = (db: PGlite) => value(db, 'select owner_guidance_overview($1) value', [owner]);
const save = (db: PGlite, revision: number, content = 'Prefer observed continuation and keep all current execution risk limits.') => value(db,
  'select save_owner_guidance($1,$2,$3,$4,$5,$6,$7,$8) value', [owner, revision, 'Approved weekly review', content, ['SIGNAL_CRYPTO'], start, end, 'review.md']);
const activate = (db: PGlite, revision: number, id: string | null) => value(db, 'select activate_owner_guidance($1,$2,$3) value', [owner, revision, id]);

test('owner review actual SQL: authorization, complete immutable evidence, guidance and expiry', async t => {
  const db = await createOwnerReviewDatabase();
  try {
    await t.test('all reporting and guidance endpoints reject non-admin actors and browser roles', async () => {
      await assert.rejects(exportStart(db, other), /ADMIN_AUTHORIZATION_REQUIRED/);
      await assert.rejects(value(db, 'select owner_guidance_overview($1) value', [other]), /ADMIN_AUTHORIZATION_REQUIRED/);
      await db.exec("set request.jwt.claim.role='authenticated'");
      await assert.rejects(overview(db), /ADMIN_AUTHORIZATION_REQUIRED/);
      await assert.rejects(value(db, 'select load_ai_owner_guidance() value'), /SERVICE_ROLE_REQUIRED/);
      await db.exec("set request.jwt.claim.role='service_role'");
      const perms = await profileRow(db, `select
        has_function_privilege('authenticated','public.start_owner_review_export(uuid,timestamptz,timestamptz)','EXECUTE') browser_export,
        has_function_privilege('service_role','public.begin_ai_opportunity_generation_before_owner_guidance(text,text,jsonb,text,integer,text)','EXECUTE') predecessor,
        has_table_privilege('service_role','hashibot_private.owner_review_export_rows','SELECT') direct_rows,
        has_function_privilege('service_role','public.cleanup_hashibot_resource_history(integer)','EXECUTE') direct_cleanup`);
      assert.deepEqual(perms, {browser_export: false, predecessor: false, direct_rows: false, direct_cleanup: false});
    });

    let exportId = '', seededSignal = '', account = '';
    await t.test('exports over 1000 registered accounts, native/legacy source provenance, fees and unresolved results', async () => {
      account = await configuredProfileAccount(db, {running: false});
      await db.query('update connected_execution_accounts set created_at=$1 where id=$2', [inside, account]);
      await db.query(`insert into connected_execution_accounts(id,customer_id,provider,environment,credential_ref,account_id,enabled,execution_enabled,runtime_control,account_mode,created_at)
        select gen_random_uuid(),$1,case when n%2=0 then 'bybit' else 'MT5_PERSONAL' end,case when n%3=0 then 'live' else 'demo' end,
        'SECRET-CREDENTIAL-DO-NOT-EXPORT','zero-'||n,false,false,'PAUSE_NEW_ENTRIES','PERSONAL',$2 from generate_series(1,1004)n`, [owner, inside]);
      seededSignal = crypto.randomUUID();
      const notSent = crypto.randomUUID(), event = crypto.randomUUID(), result = crypto.randomUUID(), freePreview = crypto.randomUUID(), work1 = crypto.randomUUID(), work2 = crypto.randomUUID(), work3 = crypto.randomUUID();
      await db.query("insert into signals(id,symbol,status,source,created_at)values($1,'BTCUSDT','active','scanner',$3),($2,'ETHUSDT','waiting','scanner',$3)", [seededSignal, notSent, inside]);
      await db.query(`insert into canonical_lifecycle_events(id,event_key,event_type,event_version,occurred_at,payload,created_at)
        values($1,'native-parent:CONFIRMED','VIP_CONDITIONAL',1,$3,'{"setup_id":"native-parent","lifecycle":{"symbol":"XAUUSD","signal_status":"CONFIRMED","entry_price":2600}}',$3),
        ($2,'native-parent:RESULT','VIP_NATIVE_REFERENCE_RESULT',1,fixture_ai_now()-interval '30 minutes','{"setup_id":"native-parent","symbol":"XAUUSD","outcome":"STOP","net_r":-1}',fixture_ai_now()-interval '30 minutes')`, [event, result, inside]);
      await db.query(`insert into signal_publication_work(id,entity_type,entity_id,event_key,event_type,event_version,destination,status,created_at,updated_at)
        values($1,'lifecycle_event',$3,'delivery-native-vip','VIP_CONDITIONAL',1,'vip_forex_gold','sent',$4,$4),
        ($2,'lifecycle_event',$3,'delivery-native-free','VIP_CONDITIONAL',1,'free','failed',$4,$4)`, [work1, work2, event, inside]);
      await db.query("select set_config('fixture.ai.now',$1,false)", [inside]);
      await db.query(`insert into canonical_telegram_delivery_parts(publication_work_id,message_identity,message_part,state,telegram_message_id,telegram_chat_id,created_at,updated_at)
        values($1,'native-vip',0,'DELIVERED','101','-100-forex',$3,$3),($2,'native-free',0,'UNCERTAIN',null,'-100-free',$3,$3)`, [work1, work2, inside]);
      await db.query("insert into vip_free_samples(sample_day,channel,setup_id,signal_event_id)values($1::timestamptz::date,'vip_forex_gold','native-parent',$2)", [inside, event]);
      await db.query(`insert into canonical_lifecycle_events(id,event_key,event_type,event_version,occurred_at,created_at,payload)
        values($1,'native-parent:FREE_PREVIEW','VIP_FREE_SAMPLE',1,$2,$2,jsonb_build_object('kind','PREVIEW','symbol','XAUUSD','reference',left($3::text,12)))`, [freePreview, inside, event]);
      await db.query(`insert into signal_publication_work(id,entity_type,entity_id,event_key,event_type,event_version,destination,status,created_at,updated_at)
        values($1,'lifecycle_event',$2,'native-parent:FREE_PREVIEW:free','VIP_FREE_SAMPLE',1,'free','sent',$3,$3)`, [work3, freePreview, inside]);
      await db.query("insert into canonical_telegram_delivery_parts(publication_work_id,message_identity,message_part,state,telegram_message_id,telegram_chat_id,created_at,updated_at)values($1,'free-preview',0,'DELIVERED','102','-100-free',$2,$2)", [work3, inside]);
      await db.query("select set_config('fixture.ai.now',$1,false)", [iso(initialProfileNow)]);
      await db.query(`insert into telegram_deliveries(signal_id,delivery_type,destination_channel,chat_id,status,telegram_message_id,created_at,sent_at,credential_ref,telegram_response)
        values($1,'signal','vip_crypto','-100-crypto','sent','202',$3,$3,'SECRET-CREDENTIAL-DO-NOT-EXPORT','{"token":"SECRET-TOKEN"}'),
        ($2,'signal','vip_crypto','-100-crypto','failed',null,$3,null,null,null)`, [seededSignal, notSent, inside]);
      await db.query("insert into signal_updates(signal_id,new_status,reason,price,created_at)values($1,'closed','stop',95,fixture_ai_now()-interval '30 minutes')", [seededSignal]);
      const truth = crypto.randomUUID(), closedTruth = crypto.randomUUID(), order = crypto.randomUUID(), closedOrder = crypto.randomUUID();
      await db.query(`insert into crypto_account_execution_truth(id,execution_account_id,customer_id,signal_id,lifecycle_state,provider,environment,symbol,created_at,updated_at,last_provider_evidence)
        values($1,$2,$3,$4,'PROTECTION_VERIFIED','BYBIT','DEMO','BTCUSDT',$5,$5,'{"unrealized_pnl":-3,"credential_ref":"SECRET-IN-NESTED-EVIDENCE","entry_evidence":{"filledQuantity":1,"fee":0.7,"apiKey":"SECRET-API-KEY"}}')`, [truth, account, owner, seededSignal, inside]);
      await db.query("update crypto_account_execution_truth set execution_plan_id='open-plan'where id=$1", [truth]);
      await db.query("insert into execution_orders(id,customer_id,account_id,signal_id,status,symbol,created_at,updated_at,credential_ref,raw_exchange_response)values($1,$2,$3,$4,'open','BTCUSDT',$5,$5,'SECRET-ORDER-CREDENTIAL','{\"certified_execution_plan_id\":\"open-plan\",\"apiSecret\":\"SECRET-RESPONSE\"}')", [order, owner, account, seededSignal, inside]);
      await db.query(`insert into crypto_account_execution_truth(id,execution_account_id,customer_id,signal_id,lifecycle_state,execution_plan_id,provider,environment,symbol,created_at,updated_at)
        values($1,$2,$3,$4,'CLOSED','closed-plan','BYBIT','DEMO','BTCUSDT',$5,$5),
        (gen_random_uuid(),$2,$3,$4,'PROTECTION_VERIFIED','after-period','BYBIT','DEMO','BTCUSDT',fixture_ai_now(),fixture_ai_now())`, [closedTruth, account, owner, seededSignal, inside]);
      await db.query(`insert into execution_orders(id,customer_id,account_id,signal_id,status,symbol,created_at,updated_at,raw_exchange_response)
        values($1,$2,$3,$4,'closed','BTCUSDT',$5,$5,'{"certified_execution_plan_id":"closed-plan"}'),
        (gen_random_uuid(),$2,$3,$4,'open','BTCUSDT',fixture_ai_now(),fixture_ai_now(),'{}')`, [closedOrder, owner, account, seededSignal, inside]);
      await db.query(`insert into account_closed_provider_outcomes(customer_id,execution_account_id,execution_truth_id,provider,closed_at,currency,net_pnl,source,source_ids,created_at)
        values($1,$2,$3,'BYBIT',$4,'USDT',-7.8,'BYBIT_CLOSED_PNL',array['closed-fill'],$4)`, [owner, account, closedTruth, inside]);
      const archive = crypto.randomUUID();
      await db.query(`insert into ai_native_ledger_archives(id,scope_key,execution_account_id,customer_id,provider,environment,provider_account_id,provider_account_identity,execution_instance_id,
        credential_ref,baseline_id,baseline_at,baseline_balance,currency,covered_through,reconciled_through,high_water_through,trading_profit,event_count,created_at,updated_at)
        select $1,'review-fixture',id,customer_id,'BYBIT','DEMO',account_id,provider_account_identity,execution_instance_id,credential_ref,'fixture-baseline',$3::timestamptz-interval '1 day',1000,'USDT',$4,$4,$4,-7.8,2,$3,$4
        from connected_execution_accounts where id=$2`, [archive, account, start, end]);
      await db.query(`insert into ai_native_ledger_events(archive_id,kind,native_id,occurred_at,classification,amount,entry,payload,content_hash,recorded_at)
        values($1,'CASH','cash1',$2,'TRADING',-7.8,false,'{"symbol":"BTCUSDT","cashFlow":-7.1,"fee":0.7,"funding":0,"change":-7.8,"apiKey":"SECRET-LEDGER-KEY"}','hash',$2),
        ($1,'EXECUTION','fill1',$2,'EXECUTION',0,false,'{"orderId":"closed-fill","execQty":1,"execPrice":95,"execFee":0.7,"closedSize":1}','hash',$2)`, [archive, inside]);
      await db.query("insert into canonical_monitor_observations(id,execution_account_id,customer_id,observed_at,created_at,evidence)values('monitor1',$1,$2,$3,$3,'{\"entry_evidence\":{\"fee\":0.7,\"filledQuantity\":1,\"token\":\"SECRET-TOKEN\"}}')", [account, owner, inside]);
      await db.query("insert into prop_trade_log(account_id,created_at,symbol,decision,outcome,pnl_usd)values(gen_random_uuid(),$1,'BTCUSDT','approved','win',19)", [inside]);
      const mt5Account = (await profileRow(db, "select id from connected_execution_accounts where provider='MT5_PERSONAL'order by id limit 1")).id;
      await db.query(`insert into phase3_mt5_history_state(execution_account_id,customer_id,currency,baseline_at,baseline_balance,covered_from,covered_to,snapshot_id,updated_at)
        values($1,$2,'USD',$3,1000,$4,$5,1,$5)`, [mt5Account, owner, inside, start, end]);
      const resultExport = await exportStart(db); assert.equal(resultExport.state, 'READY');
      const manifest = resultExport.export; exportId = manifest.id;
      assert.equal(manifest.sections.length, 10); assert.equal(manifest.coverage.registeredAccounts, 1005);
      assert.equal(manifest.expectedTotalRows, manifest.storedTotalRows);
      assert.ok(manifest.sections.every((s: any) => s.count === s.expectedCount && s.count === s.storedCount));
      const all: any[] = []; let cursor: number | null = 0;
      do { const p = await page(db, exportId, 'accounts', cursor!); all.push(...p.rows); cursor = p.nextCursor; } while (cursor !== null);
      assert.equal(all.length, 1005); assert.equal(new Set(all.map(r => r.record_id)).size, 1005);
      assert.ok(all.some(a => a.provider === 'MT5_PERSONAL' && a.environment === 'live'));
      const signals = (await page(db, exportId, 'signals')).rows;
      assert.equal(signals.length, 2); assert.ok(signals.some((s: any) => s.record_id === 'SETUP:native-parent' && s.source_net_r === -1));
      assert.ok(!signals.some((s: any) => s.signal_id === notSent));
      const events = (await page(db, exportId, 'signal_events')).rows;
      assert.ok(events.some((e: any) => e.source_id === result)); // Later outcome still attached to delivered cohort.
      const deliveries = (await page(db, exportId, 'deliveries')).rows;
      assert.ok(deliveries.some((d: any) => d.state === 'UNCERTAIN' && !d.confirmed_sent));
      assert.equal(deliveries.filter((d: any) => d.signal_key === 'SETUP:native-parent' && d.confirmed_sent).length, 2);
      const executionRows = (await page(db, exportId, 'executions')).rows;
      assert.equal(executionRows.length, 2); assert.ok(!executionRows.some((r: any) => r.execution_plan_id === 'after-period'));
      const execution = executionRows.find((r: any) => r.source_id === truth);
      assert.equal(execution.source_signal_key, 'SIGNAL:' + seededSignal); assert.equal(execution.realized_net_pnl, null);
      assert.equal(execution.outcome_status, 'OPEN_OR_UNRESOLVED'); assert.equal(execution.last_provider_evidence.entry_evidence.fee, 0.7);
      const orderRows = (await page(db, exportId, 'execution_orders')).rows;
      assert.equal(orderRows.length, 2); assert.equal(orderRows.find((r: any) => r.source_id === closedOrder).execution_key, 'crypto_account_execution_truth:' + closedTruth);
      const closed = (await page(db, exportId, 'provider_outcomes')).rows[0];
      assert.equal(closed.net_pnl, -7.8); assert.equal(closed.currency, 'USDT'); assert.equal(closed.environment, 'demo');
      assert.equal(closed.execution_key, 'crypto_account_execution_truth:' + closedTruth);
      const providerRows = (await page(db, exportId, 'provider_events')).rows;
      assert.ok(providerRows.some((r: any) => r.kind === 'CASH' && r.amount === -7.8 && r.payload.fee === 0.7));
      assert.ok(providerRows.some((r: any) => r.kind === 'EXECUTION' && r.payload.execFee === 0.7));
      const coverage = (await page(db, exportId, 'account_coverage')).rows;
      assert.ok(coverage.some((r: any) => r.coverage_status === 'UNKNOWN_HISTORY' && r.zero_records_mean_zero_return === false));
      const mt5Coverage = (await profileRow(db, "select record from hashibot_private.owner_review_export_rows where export_id=$1 and section='account_coverage'and record->>'execution_account_id'=$2", [exportId, mt5Account])).record;
      assert.equal(mt5Coverage.coverage_status, 'PARTIAL_HISTORY'); assert.equal(mt5Coverage.fill_history_coverage, 'PARTIAL_OR_UNKNOWN');
      assert.equal((await page(db, exportId, 'legacy_records')).rows[0].provider_fill_not_proven, true);
      const serialized = (await profileRow(db, 'select jsonb_agg(record)::text records from hashibot_private.owner_review_export_rows where export_id=$1', [exportId])).records;
      assert.doesNotMatch(serialized, /SECRET-|credential_ref|telegram_response|apiKey/);
    });

    await t.test('a frozen export cannot gain later rows or outcomes and page boundaries fail honestly', async () => {
      await db.query("insert into signal_updates(signal_id,new_status,reason,price,created_at)values($1,'changed','new post-snapshot state',120,fixture_ai_now())", [seededSignal]);
      const events = (await page(db, exportId, 'signal_events')).rows;
      assert.ok(!events.some((e: any) => e.reason === 'new post-snapshot state'));
      await assert.rejects(page(db, exportId, 'accounts', 1006), /OWNER_REVIEW_PAGE_INVALID/);
      await assert.rejects(page(db, exportId, 'accounts', 0, 501), /OWNER_REVIEW_PAGE_INVALID/);
      await assert.rejects(value(db, 'select owner_review_export_page($1,$2,$3,0,500) value', [other, exportId, 'accounts']), /ADMIN_AUTHORIZATION_REQUIRED/);
      assert.equal((await page(db, exportId, 'provider_outcomes')).total, 1);
    });

    await t.test('drafting leaves runtime advice unchanged; activation needs paused brains, explicit CAS and immutable scopes', async () => {
      const initial = parseOwnerGuidanceSnapshot(await value(db, 'select load_ai_owner_guidance() value'));
      assert.deepEqual(initial, {revision: 1, active: null});
      await db.exec('update scanner_config set is_enabled=true');
      let current = await save(db, 1); const id = current.history[0].id;
      assert.equal(current.revision, 2); assert.equal(current.active, null); assert.equal(current.history[0].status, 'DRAFT');
      assert.deepEqual(await value(db, 'select load_ai_owner_guidance() value'), initial);
      await assert.rejects(activate(db, 2, id), /OWNER_GUIDANCE_ACTIVATION_BLOCKED/);
      await assert.rejects(save(db, 1), /OWNER_GUIDANCE_REVISION_CONFLICT/);
      await db.exec('update scanner_config set is_enabled=false');
      current = await activate(db, 2, id); assert.equal(current.revision, 3); assert.equal(current.active.status, 'ACTIVE');
      const active = parseOwnerGuidanceSnapshot(await value(db, 'select load_ai_owner_guidance() value'));
      assert.equal(active.revision, 2); assert.equal(active.active?.id, id);
      await assert.rejects(db.query("update hashibot_private.owner_guidance_versions set content='hijacked' where id=$1", [id]), /OWNER_GUIDANCE_IMMUTABLE/);
      await assert.rejects(value(db, 'select begin_ai_opportunity_generation($1,$2,$3,$4,$5,$6) value', ['a'.repeat(64), 'b'.repeat(64), JSON.stringify({ownerGuidance: initial}), '{}', 1, '{}']), /OWNER_GUIDANCE_SNAPSHOT_STALE/);
      await assert.rejects(value(db, 'select begin_scanner_ai_review($1,$2,$3,$4,$5) value', ['stale-guidance', crypto.randomUUID(), 'PUBLISH', 1, JSON.stringify({ownerGuidance: initial})]), /OWNER_GUIDANCE_SNAPSHOT_STALE/);
      const next = await save(db, 3, 'Require current evidence before using this historical observation.');
      assert.equal(next.revision, 4); assert.deepEqual(await value(db, 'select load_ai_owner_guidance() value'), active);
      const second = next.history[0].id;
      current = await activate(db, 4, second); current = await activate(db, current.revision, id); // Explicit rollback.
      assert.equal(current.active.id, id); assert.equal(current.history.find((r: any) => r.id === second).status, 'ARCHIVED');
      current = await activate(db, current.revision, null); assert.equal(current.active, null);
      assert.equal((await value(db, 'select load_ai_owner_guidance() value')).revision, 5);
      await assert.rejects(activate(db, current.revision, crypto.randomUUID()), /OWNER_GUIDANCE_VERSION_NOT_FOUND/);
      await assert.rejects(value(db, 'select save_owner_guidance($1,$2,$3,$4,$5,$6,$7,null) value', [owner, current.revision, 'x', 'x', ['UNKNOWN'], start, end]), /OWNER_GUIDANCE_DOCUMENT_INVALID/);
    });

    await t.test('pending source work blocks guidance even when switches are off', async () => {
      let current = await overview(db); const id = current.history[0].id;
      await setupProfileSource(db, 'SHADOW');
      const prepared = await prepareProfileInput(db);
      const input = {...prepared.input, ownerGuidance: await value(db, 'select load_ai_owner_guidance() value')};
      const args = [await aiOpportunityHash(input), await aiOpportunityHash(prepared.source), JSON.stringify(input), canonicalAiValue(input), input.policyVersion, canonicalAiValue(prepared.source)];
      const admitted = await value(db, 'select begin_ai_opportunity_generation($1,$2,$3,$4,$5,$6) value', args);
      assert.equal(admitted.state, 'CLAIMED');
      await db.exec("update ai_opportunity_program set mode='OFF'");
      current = await overview(db); assert.ok(current.edit.blockers.some((b: any) => b.code === 'AI_PROFILE_SOURCE_CLAIMS_PENDING'));
      await assert.rejects(activate(db, current.revision, id), /OWNER_GUIDANCE_ACTIVATION_BLOCKED/);
    });

    await t.test('expiry rejects stale download; bounded cleanup removes only ephemeral copies', async () => {
      const before = await profileRow(db, 'select (select count(*) from signals)::int signals,(select count(*) from crypto_account_execution_truth)::int trades,(select count(*) from hashibot_private.owner_guidance_versions)::int guidance,(select count(*) from ai_generation_requests)::int billing');
      await db.query("select set_config('fixture.ai.now',$1,false)", [iso(initialProfileNow + 25 * 3_600_000)]);
      await assert.rejects(page(db, exportId, 'accounts'), /OWNER_REVIEW_EXPORT_EXPIRED/);
      const cleanup = await value(db, 'select cleanup_hashibot_resource_history(17) value');
      assert.equal(cleanup.priorCleanupPreserved, true); assert.equal(cleanup.ownerReviewRowsRemoved, 17); assert.equal(cleanup.ownerReviewExportsRemoved, 0);
      const after = await profileRow(db, 'select (select count(*) from signals)::int signals,(select count(*) from crypto_account_execution_truth)::int trades,(select count(*) from hashibot_private.owner_guidance_versions)::int guidance,(select count(*) from ai_generation_requests)::int billing');
      assert.deepEqual(after, before);
    });
  } finally { await db.close(); }
});

test('immutable delivery confirmation survives a cross-period worker retry; historical timing stays uncertain', async () => {
  const legacySignal = crypto.randomUUID(), newSignal = crypto.randomUUID();
  async function seedDelivery(db: PGlite, signal: string, delivered: boolean) {
    const event = crypto.randomUUID(), work = crypto.randomUUID(), part = crypto.randomUUID();
    await db.query("insert into signals(id,symbol,status,source,created_at)values($1,'BTCUSDT','active','scanner',$2)", [signal, inside]);
    await db.query("insert into canonical_lifecycle_events(id,event_key,event_type,event_version,signal_id,occurred_at,created_at,payload)values($1,$2,'SIGNAL_QUALIFIED',1,$3,$4,$4,'{}')", [event, 'signal:' + signal, signal, inside]);
    await db.query("insert into signal_publication_work(id,entity_type,entity_id,event_key,event_type,event_version,destination,status,created_at,updated_at)values($1,'lifecycle_event',$2,$3,'SIGNAL_QUALIFIED',1,'vip_crypto','sent',$4,$4)", [work, event, 'work:' + signal, inside]);
    await db.query("insert into canonical_telegram_delivery_parts(id,publication_work_id,message_identity,message_part,state,telegram_message_id,telegram_chat_id,created_at,updated_at)values($1,$2,$3,0,$4,$5,'-100-crypto',$6,$7)",
      [part, work, 'part:' + signal, delivered ? 'DELIVERED' : 'RESERVED', delivered ? 'legacy-message' : null, inside, delivered ? iso(initialProfileNow) : inside]);
    return part;
  }
  const db = await createOwnerReviewDatabase({beforeOwnerMigration: async db => {await seedDelivery(db, legacySignal, true);}});
  try {
    await db.query("select set_config('fixture.ai.now',$1,false)", [inside]);
    const part = await seedDelivery(db, newSignal, false);
    await db.query("update canonical_telegram_delivery_parts set state='DELIVERED',telegram_message_id='new-message',updated_at=fixture_ai_now()where id=$1", [part]);
    const recorded = await profileRow(db, 'select first_delivered_at,first_delivered_message_id from canonical_telegram_delivery_parts where id=$1', [part]);
    assert.equal(new Date(recorded.first_delivered_at).toISOString(), inside); assert.equal(recorded.first_delivered_message_id, 'new-message');
    await db.query("select set_config('fixture.ai.now',$1,false)", [iso(initialProfileNow)]);
    // The reservation retry updates this same row without sending it again.
    await db.query("update canonical_telegram_delivery_parts set updated_at=fixture_ai_now(),first_delivered_at=fixture_ai_now()where id=$1", [part]);
    assert.equal(new Date((await profileRow(db, 'select first_delivered_at from canonical_telegram_delivery_parts where id=$1', [part])).first_delivered_at).toISOString(), inside);
    const oldWeek = (await exportStart(db)).export;
    const signals = (await page(db, oldWeek.id, 'signals')).rows;
    assert.equal(signals.length, 2);
    assert.equal(signals.find((r: any) => r.signal_id === newSignal).period_membership, 'RECORDED_PERIOD_DELIVERY');
    assert.equal(signals.find((r: any) => r.signal_id === legacySignal).period_membership, 'LEGACY_SEND_TIME_UNCERTAIN');
    const receipts = (await page(db, oldWeek.id, 'deliveries')).rows;
    const legacy = receipts.find((r: any) => r.signal_key === 'SIGNAL:' + legacySignal);
    assert.equal(legacy.first_delivered_at, null); assert.equal(legacy.delivery_timing_basis, 'LEGACY_SEND_TIME_UNCERTAIN');
    assert.equal(new Date(legacy.delivery_time_earliest).toISOString(), inside);
    const nextWeek = (await value(db, 'select start_owner_review_export($1,$2,$3) value', [owner, end, iso(initialProfileNow)])).export;
    assert.ok(!(await page(db, nextWeek.id, 'signals')).rows.some((r: any) => r.signal_id === newSignal));
  } finally { await db.close(); }
});

test('a real private AI projection retains its original source plan even when no channel ever received it', async () => {
  const db = await createOwnerReviewDatabase();
  try {
    const account = await configuredProfileAccount(db);
    await setupProfileSource(db);
    const source = await prepareProfileInput(db, {profileIds: ['PERSONAL_CRYPTO', 'SIGNAL_CRYPTO']}), claim = await source.begin();
    const done = await completeProfileSource(db, source.input, claim), plan = done.plans[0];
    assert.equal(done.result.state, 'COMPLETE');
    const activeNow = SOURCE_AT + 310000;
    await db.query("select set_config('fixture.ai.now',$1,false)", [iso(activeNow)]);
    const advanced = advanceAiOpportunity(plan, initialAiOpportunityState(plan), feed(plan, activeNow, [bar(SOURCE_AT + 300000)], 101), activeNow);
    await db.query('select advance_ai_opportunity($1,$2,1,$3,$4)', [plan.id, plan.provenance.planHash, JSON.stringify(advanced.state), JSON.stringify(advanced.events)]);
    await db.query('select project_ai_opportunity_for_execution($1,$2)', [plan.id, plan.provenance.planHash]);
    const projected = await profileRow(db, 'select p.signal_id,s.id,s.opportunity_id from ai_opportunity_plans p join ai_execution_signals s on s.opportunity_id=p.id where p.id=$1', [plan.id]);
    assert.equal(projected.signal_id, null); assert.equal(projected.id, plan.id);
    const truth = crypto.randomUUID();
    await db.query("insert into crypto_account_execution_truth(id,execution_account_id,customer_id,signal_id,lifecycle_state,execution_plan_id,provider,environment,symbol,created_at,updated_at)values($1,$2,$3,$4,'PROTECTION_VERIFIED','private-execution','BYBIT','DEMO','BTCUSDT',$5,$5)", [truth, account, owner, plan.id, iso(activeNow)]);
    await db.query("insert into execution_orders(customer_id,account_id,signal_id,status,symbol,created_at,updated_at,raw_exchange_response)values($1,$2,$3,'open','BTCUSDT',$4,$4,'{\"certified_execution_plan_id\":\"private-execution\"}')", [owner, account, plan.id, iso(activeNow)]);
    await db.query("select set_config('fixture.ai.now',$1,false)", [iso(activeNow + 86400000)]);
    const exported = (await value(db, 'select start_owner_review_export($1,$2,$3) value', [owner, iso(SOURCE_AT - 3600000), iso(activeNow + 1)])).export;
    assert.equal((await page(db, exported.id, 'signals')).total, 0);
    const execution = (await page(db, exported.id, 'executions')).rows[0], order = (await page(db, exported.id, 'execution_orders')).rows[0];
    for (const row of [execution, order]) {
      assert.equal(row.source_signal_key, 'AI:' + plan.id); assert.equal(row.source_plan.id, plan.id);
      assert.equal(row.source_plan.stop, plan.stop); assert.equal(row.source_plan.tp1, plan.tp1); assert.equal(row.source_plan.maxHoldBars, plan.maxHoldBars);
      assert.deepEqual(row.source_plan.consumerProfile, plan.consumerProfile);
    }
    assert.equal(execution.private_execution_signal.entry_low, 101); assert.equal(order.execution_key, execution.execution_key);
  } finally { await db.close(); }
});
