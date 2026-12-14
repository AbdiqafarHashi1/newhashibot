import {readFile} from 'node:fs/promises';
import {createStandardProfileDatabase} from './standardProfiles.database.fixtures.ts';

export const ownerReviewMigration = '20261214082450_owner_weekly_exports_and_guidance.sql';
/** Current real source, execution, billing and paused-profile SQL. The broader
 * reporting tables have their production column shapes but no hosted data. */
export async function createOwnerReviewDatabase(options: {installHourly?: boolean; beforeOwnerMigration?: (db: Awaited<ReturnType<typeof createStandardProfileDatabase>>) => Promise<void>} = {}) {
  const db = await createStandardProfileDatabase();
  try {
    await db.exec(`
      alter table connected_execution_accounts add column if not exists created_at timestamptz default fixture_ai_now();
      alter table signal_publication_work add column if not exists signal_id uuid;
      alter table execution_orders add column if not exists id uuid default gen_random_uuid(),
        add column if not exists signal_id uuid,add column if not exists execution_instance_id uuid,
        add column if not exists execution_provider text,add column if not exists environment text,
        add column if not exists created_at timestamptz default fixture_ai_now(),add column if not exists updated_at timestamptz default fixture_ai_now(),
        add column if not exists raw_exchange_response jsonb,add column if not exists credential_ref text;
      alter table crypto_account_execution_truth add column if not exists updated_at timestamptz default fixture_ai_now(),
        add column if not exists signal_id uuid,add column if not exists provider text,add column if not exists environment text,
        add column if not exists symbol text,add column if not exists last_provider_evidence jsonb;
      create table telegram_deliveries(id uuid primary key default gen_random_uuid(),signal_id uuid,delivery_type text,chat_id text,status text,
        telegram_message_id text,created_at timestamptz default fixture_ai_now(),sent_at timestamptz,delivery_status text,
        destination_channel text,destination_chat_id text,customer_id uuid,credential_ref text,telegram_response jsonb);
      create table trade_management_truth(id uuid primary key default gen_random_uuid(),execution_order_id uuid,provider text,environment text,symbol text,
        status text,unrealized_pnl numeric,created_at timestamptz default fixture_ai_now(),updated_at timestamptz default fixture_ai_now());
      create table canonical_monitor_observations(id text primary key,customer_id uuid,execution_account_id uuid,execution_plan_id text,
        observed_at timestamptz,evidence jsonb,created_at timestamptz default fixture_ai_now());
      create table prop_trade_log(id uuid primary key default gen_random_uuid(),account_id uuid,created_at timestamptz default fixture_ai_now(),symbol text,
        decision text,outcome text,pnl_usd numeric);
      create function public.cleanup_hashibot_resource_history(p_batch integer default 1000)returns jsonb language sql as $$select '{"priorCleanupPreserved":true}'::jsonb$$;
    `);
    if (options.installHourly) for (const file of ['20261214082338_hourly_ai_budget_and_retention.sql', '20261214082340_hourly_multi_timeframe_ai_discovery.sql'])
      await db.exec((await readFile('supabase/migrations/' + file, 'utf8')).replace(/\b(?:clock_timestamp|now)\(\)/g, 'public.fixture_ai_now()'));
    await options.beforeOwnerMigration?.(db);
    await db.exec((await readFile('supabase/migrations/' + ownerReviewMigration, 'utf8')).replace(/\b(?:clock_timestamp|now)\(\)/g, 'public.fixture_ai_now()'));
    return db;
  } catch (error) { await db.close(); throw error; }
}
