-- Archive prelaunch execution records from active account listings.
-- Deliberately retain all historical rows, provider bindings, audit events,
-- credentials, receipts and policy evidence for review. No DELETE is executed.
-- Only the sole freshly verified owner Bybit Demo account remains current.
do $archive$
declare
  keep_account uuid;
  total_accounts integer;
  archived_count integer;
  existing_view text;
begin
  select count(*) into total_accounts from public.connected_execution_accounts;
  if total_accounts not in (0,8) then
    raise exception 'FRESH_LAUNCH_ACCOUNT_INVENTORY_CHANGED';
  end if;
  if total_accounts=8 then
  select a.id into keep_account
  from public.connected_execution_accounts a
  join public.hashibot_profiles p on p.id=a.customer_id
  where p.role='admin' and lower(a.provider)='bybit' and a.environment='demo'
    and a.created_at >= '2026-12-18T00:00:00Z'::timestamptz
    and a.credentials_verified_at is not null
    and a.execution_enabled=false
  order by a.created_at desc limit 1;
  if keep_account is null or
     (select count(*) from public.connected_execution_accounts a
      join public.hashibot_profiles p on p.id=a.customer_id
      where p.role='admin' and lower(a.provider)='bybit' and a.environment='demo'
        and a.created_at >= '2026-12-18T00:00:00Z'::timestamptz
        and a.credentials_verified_at is not null) <> 1 then
     raise exception 'FRESH_LAUNCH_VERIFIED_ACCOUNT_NOT_UNIQUE';
  end if;
  if exists(select 1 from public.connected_execution_accounts
    where id<>keep_account and (execution_enabled or enabled or monitor_enabled or is_operational)) then
    raise exception 'LEGACY_ACTIVE_ACCOUNT_REQUIRES_MANUAL_REVIEW';
  end if;
  end if;
  alter table public.connected_execution_accounts
    add column if not exists launch_archived_at timestamptz;
  if total_accounts=8 then
    update public.connected_execution_accounts
      set launch_archived_at=clock_timestamp()
      where id<>keep_account and launch_archived_at is null;
    get diagnostics archived_count = row_count;
  else
    archived_count:=0;
  end if;
  if archived_count<>case when total_accounts=8 then 7 else 0 end then
    raise exception 'UNEXPECTED_ARCHIVED_ACCOUNT_COUNT';
  end if;
  select pg_get_viewdef('public.execution_accounts_safe'::regclass,true) into existing_view;
  if existing_view is null or
     existing_view not like '%FROM connected_execution_accounts%' or
     existing_view ilike '% WHERE %' or
     existing_view ilike '%launch_archived_at%' then
    raise exception 'ACTIVE_ACCOUNTS_VIEW_DEFINITION_CHANGED';
  end if;
  execute 'create or replace view public.execution_accounts_safe as '
    || rtrim(existing_view,E' ;\n') || E'\n where launch_archived_at is null';
  if (select count(*) from public.execution_accounts_safe) <> case when total_accounts=8 then 1 else 0 end or
     (total_accounts=8 and not exists(select 1 from public.execution_accounts_safe where id=keep_account)) then
    raise exception 'ACTIVE_ACCOUNT_LISTING_POSTCHECK_FAILED';
  end if;
end; $archive$;
