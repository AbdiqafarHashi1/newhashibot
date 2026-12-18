-- Read-only fail-closed preflight. A false condition causes division by zero.
-- This file intentionally neither modifies database state nor grants permissions.
select
  1 / case when
    (select count(*) from supabase_migrations.schema_migrations
      where version in ('20261218020100','20261218020200',
                        '20261218020300','20261218020400')) = 4
    and (select count(*) from supabase_migrations.schema_migrations) >= 306
    and (select mode = 'OFF' and bybit_first = true
           from public.ai_opportunity_program where id = 1) is true
    and (select is_enabled = false from public.scanner_config where id = 1) is true
    and (select enabled = false from public.ai_generation_budget_policy where id = 1) is true
    and (select count(*) from cron.job
           where jobname like 'hashibot_%' and active) = 0
    and (select count(*) from public.connected_execution_accounts
           where execution_enabled = true) = 0
    and to_regclass('hashibot_private.ai_daily_admissions') is not null
    and to_regclass('hashibot_private.ai_market_rights') is not null
  then 1 else 0 end as paused_release_guard;
