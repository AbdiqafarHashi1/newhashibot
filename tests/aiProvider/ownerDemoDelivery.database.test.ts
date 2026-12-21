import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';

const migration = readFileSync('supabase/migrations/20261221053200_owner_demo_delivery.sql','utf8');
const view = 'hashibot_private.owner_demo_delivery_v1';

test('VIP execution coverage keeps both venues, misses and policy failures, and requires scoped fill evidence', async () => {
 const db = new PGlite();
 try {
  await db.exec(`
   create schema hashibot_private;
   create role anon; create role authenticated; create role service_role;
   grant usage on schema hashibot_private to anon,authenticated,service_role;
   create table ai_opportunity_plans(id text,plan jsonb,plan_hash text,mode text);
   create table ai_opportunity_events(id text,opportunity_id text,plan_hash text,event_type text,created_at timestamptz);
   create table canonical_lifecycle_events(id text,event_type text,event_version int,payload jsonb);
   create table signal_publication_work(id text,entity_id text,entity_type text,event_type text,event_version int,destination text,customer_id text);
   create table canonical_telegram_delivery_parts(publication_work_id text,message_part int,first_delivered_at timestamptz,first_delivered_message_id text);
   create table connected_execution_accounts(id text,customer_id text,provider text,environment text,account_mode text,account_id text);
   create table hashibot_profiles(id text,role text);
   create table account_signal_authorization_jobs(id text,execution_account_id text,customer_id text,decision_id text,signal_id text,
     dispatch_state text,last_error text,created_at timestamptz,dispatch_claimed_at timestamptz,dispatch_receipt jsonb);
   create table execution_account_policy_decisions(id text,customer_id text,signal_id text,execution_account_id text,
     decision text,created_at timestamptz,reason_codes text[]);
   create table certified_runtime_events(occurred_at timestamptz,event_type text,normalized_status text,payload jsonb,sequence int,account_id text,execution_plan_id text);
   create table crypto_account_execution_truth(id text,signal_id text,customer_id text,execution_account_id text,decision_id text,
     environment text,provider text,execution_plan_id text,last_provider_evidence jsonb,symbol text,lifecycle_state text,updated_at timestamptz);
   create table execution_orders(id text,customer_id text,account_id text,execution_provider text,environment text,symbol text,
     execution_scope_key text,raw_exchange_response jsonb,entry_order_id text,entry_filled_at timestamptz,protection_verified_at timestamptz);
   grant select on all tables in schema public to service_role;
   insert into ai_opportunity_plans
     select k,jsonb_build_object('market',case when k='fx' then 'forex' else 'crypto' end,'sourceSymbol','BTCUSDT'),
      'hash',case when k='shadow' then 'SHADOW' else 'PUBLISH' end
     from unnest(array['one','two','three','fx','watch','shadow']) k;
   insert into ai_opportunity_events select id,id,plan_hash,case when id='watch' then 'WATCH' else 'ACTIVE' end, '2026-12-20 00:00Z'
     from ai_opportunity_plans;
   insert into canonical_lifecycle_events select id,'AI_OPPORTUNITY',1,jsonb_build_object(
     'event_type',event_type,'event_id',id,'opportunity_id',id,'plan_hash',plan_hash) from ai_opportunity_events;
   insert into signal_publication_work values
     ('w1','one','lifecycle_event','AI_OPPORTUNITY',1,'vip_crypto',null),
     ('w2','one','lifecycle_event','AI_OPPORTUNITY',1,'vip_crypto',null),
     ('w3','two','lifecycle_event','AI_OPPORTUNITY',1,'vip_crypto',null);
   insert into canonical_telegram_delivery_parts values
     ('w1',0,'2026-12-20 00:00:01Z','msg1'),('w2',0,'2026-12-20 00:00:02Z','msg2'),('w3',0,now(),null);
   insert into hashibot_profiles values ('owner','admin'),('other','user');
   insert into connected_execution_accounts values ('a','owner','bybit','demo','PERSONAL','acct'),
     ('b','owner','binance','testnet','PERSONAL','acct2'),('x','other','bybit','demo','PERSONAL','acct3'),
     ('live','owner','binance','live','PERSONAL','acct4');
   insert into account_signal_authorization_jobs values
     ('1','a','owner','yes','one','SENT',null,now(),now(),'{"execution_plan_id":"plan"}'),
     ('2','b','owner','no','one','EXPIRED','EXPIRED',now(),null,null),
     ('3','x','other',null,'two','SENT',null,now(),now(),null),
     ('4','live','owner',null,'two','SENT',null,now(),now(),null);
   insert into execution_account_policy_decisions values ('yes','owner','one','a','ALLOW',now(),null),
     ('no','owner','one','b','BLOCK',now(),array['FUNDING_CEILING']);
   insert into certified_runtime_events values (now(),'ENTRY_ACKNOWLEDGED','acknowledged','{}',1,'a','plan');
   insert into crypto_account_execution_truth values ('proof','one','owner','a','yes','DEMO','BYBIT','plan',
     '{"execution_order_id":"ord","execution_scope_key":"scope","schema_version":"canonical-monitor-observation/v1",
       "entry_verified":true,"entry_evidence":{"status":"FILLED","id":"native","symbol":"BTCUSDT"}}',
     'BTCUSDT','CLOSED',now());
   insert into execution_orders values ('ord','owner','acct','bybit','demo','BTCUSDT','other_scope',
     '{"certified_execution_account_id":"a","certified_execution_plan_id":"plan","ai_management":{"opportunityId":"one"}}',
     'native','2026-12-20 00:00:04Z',null);
   ${migration}
  `);
  for (const role of ['anon','authenticated']) {
   await db.exec('set role '+role);
   await assert.rejects(db.query('select * from '+view), /permission denied/);
   await db.exec('reset role');
  }
  await db.exec('set role service_role');
  const rows = (await db.query<Record<string,unknown>>(`select opportunity_id,venue,vip_delivery,outcome,authorized from ${view} order by 1,2`)).rows;
  assert.deepEqual(rows.map(r=>Object.values(r)),[
   ['one','binance','VIP_DELIVERED','FUNDING_CEILING',false],
   ['one','bybit','VIP_DELIVERED','FILL_UNVERIFIED',true],
   ['three','binance','VIP_JOB_MISSING','JOB_MISSING',false],
   ['three','bybit','VIP_JOB_MISSING','JOB_MISSING',false],
   ['two','binance','VIP_DELIVERY_UNVERIFIED','JOB_MISSING',false],
   ['two','bybit','VIP_DELIVERY_UNVERIFIED','JOB_MISSING',false],
  ]);
  await db.exec("reset role; update execution_orders set execution_scope_key='scope';");
  const check = async () => (await db.query(`select outcome,publish_ms::int,fill_ms::int,protection_ms::int from ${view}
    where opportunity_id='one' and venue='bybit'`)).rows;
  assert.deepEqual(await check(),[{outcome:'FILL_PROTECTION_UNVERIFIED',publish_ms:1000,fill_ms:4000,protection_ms:null}]);
  await db.exec("update execution_orders set protection_verified_at='2026-12-20 00:00:07Z';");
  assert.deepEqual(await check(),[{outcome:'PROTECTED_FILL',publish_ms:1000,fill_ms:4000,protection_ms:3000}]);
 } finally { await db.close(); }
});
