-- HashiBot fresh-launch risk listing: preserve all receipts and historical
-- account records; archive only seven paused prelaunch records.
-- The sole newly verified owner BYBIT/DEMO account is never altered.
-- Clean rehearsal databases with zero accounts are supported.

select 1 / case when
  (select count(*) from public.connected_execution_accounts) = 0
  or (
    (select count(*) from public.connected_execution_accounts) = 8
    and (select count(*) from public.connected_execution_accounts a
       join public.hashibot_profiles p on p.id=a.customer_id
       where p.role='admin' and a.provider='bybit' and a.environment='demo'
         and a.created_at >= '2026-12-18T00:00:00Z'::timestamptz
         and a.credentials_verified_at is not null
         and a.execution_enabled=false)=1
    and not exists (
       select 1 from public.connected_execution_accounts a
       where a.id is distinct from (
         select a2.id from public.connected_execution_accounts a2
         join public.hashibot_profiles p on p.id=a2.customer_id
         where p.role='admin' and a2.provider='bybit' and a2.environment='demo'
           and a2.created_at >= '2026-12-18T00:00:00Z'::timestamptz
           and a2.credentials_verified_at is not null limit 1
       ) and (a.execution_enabled or a.enabled or a.monitor_enabled or a.is_operational)
    )
  ) then 1 else 0 end as archive_preflight_passed;

alter table public.connected_execution_accounts
  add column if not exists launch_archived_at timestamptz;

update public.connected_execution_accounts a
set launch_archived_at=clock_timestamp()
where a.launch_archived_at is null
  and a.id is distinct from (
    select a2.id from public.connected_execution_accounts a2
    join public.hashibot_profiles p on p.id=a2.customer_id
    where p.role='admin' and a2.provider='bybit' and a2.environment='demo'
      and a2.created_at >= '2026-12-18T00:00:00Z'::timestamptz
      and a2.credentials_verified_at is not null
    limit 1
  );

select 1 / case when
  (select count(*) from public.connected_execution_accounts) in (0,8)
  and (select count(*) from public.connected_execution_accounts
       where launch_archived_at is not null) =
       case when (select count(*) from public.connected_execution_accounts)=8 then 7 else 0 end
  and (select count(*) from public.connected_execution_accounts
       where launch_archived_at is null) =
       case when (select count(*) from public.connected_execution_accounts)=8 then 1 else 0 end
  then 1 else 0 end as archive_postcheck_passed;

create or replace view public.execution_accounts_safe as
select
 id, customer_id, display_label, account_id, provider_account_identity,
 adapter_identity, provider, environment, ownership_classification,
 enabled, is_operational, monitor_enabled, execution_enabled,
 risk_profile_id, provider_health, last_synchronized_at, credentials_verified_at,
 last_error, account_mode, immutable_identity, policy_profile_id,
 policy_version, policy_preset, policy_overrides, runtime_control,
 created_at, updated_at, phase_h_asset_class, phase_h_readiness,
 phase_h_readiness_reasons, phase_h_certification_status
from public.connected_execution_accounts
where launch_archived_at is null;
