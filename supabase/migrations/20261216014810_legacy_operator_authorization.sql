begin;

-- This legacy signature has no account/provider/environment arguments. Global
-- credential evidence cannot authorize closing another customer's ledger rows.
-- Preserve the signature for useful errors from older clients; make it inert.
create or replace function public.mark_stale_testnet_execution_orders(
  p_symbol text default null,
  p_active_statuses text[] default array['pending','entry_submitted','entry_filled','protected','pending_protection','partially_closed','protected_managed','pending_managed_protection','protected_native'],
  p_stale_status text default 'stale_closed',
  p_reason text default 'binance_truth_no_position_no_orders'
)
returns integer language plpgsql security invoker set search_path = public
as $$
begin
  raise exception using
    errcode = '0A000',
    message = 'LEGACY_UNSCOPED_CLEANUP_DISABLED',
    hint = 'Execution recovery requires evidence from the exact customer account and provider.';
end;
$$;
revoke all on function public.mark_stale_testnet_execution_orders(text,text[],text,text) from public,anon,authenticated;
grant execute on function public.mark_stale_testnet_execution_orders(text,text[],text,text) to service_role;

-- View ownership does not establish caller identity. Check the verified request
-- claims and current profile inside the report itself, so owner-security views
-- that depend on it cannot bypass the intended administrator boundary.
create or replace function public.legacy_runtime_report_authorized()
returns boolean language sql stable security definer set search_path = public
as $$
  select coalesce(auth.role() = 'service_role', false)
    or exists(select 1 from public.profiles where id = auth.uid() and role = 'admin');
$$;
revoke all on function public.legacy_runtime_report_authorized() from public,anon,authenticated;
grant execute on function public.legacy_runtime_report_authorized() to authenticated,service_role;

-- runtime_truth is a restored-only view; runtime_proof_view also exists in a
-- clean installation and is read directly by the admin UI. Keep each installed
-- report's exact columns, values and dependencies, while adding caller checks.
-- No legacy-only report or underlying application data is fabricated or dropped.
do $report_access$
declare report_name text; report_oid oid; report_kind "char"; definition text; columns_sql text;
begin
  foreach report_name in array array['runtime_truth','runtime_proof_view'] loop
    report_oid := to_regclass(format('public.%I', report_name));
    if report_oid is null then continue; end if;
    select relkind into report_kind from pg_class where oid = report_oid;
    if report_kind <> 'v' then
      raise exception 'LEGACY_RUNTIME_REPORT_VIEW_REQUIRED: %', report_name;
    end if;
    definition := rtrim(pg_get_viewdef(report_oid, true), E' \n\r\t;');
    if position('legacy_runtime_report_authorized()' in definition) = 0 then
      execute format(
        'create or replace view public.%I with (security_barrier=true) as select report.* from (%s) report where (select public.legacy_runtime_report_authorized())',
        report_name, definition
      );
    else
      execute format('alter view public.%I set (security_barrier=true)', report_name);
    end if;

    -- Table-level REVOKE does not remove pre-existing column grants.
    select string_agg(format('%I', attname), ',' order by attnum) into columns_sql
      from pg_attribute where attrelid = report_oid and attnum > 0 and not attisdropped;
    execute format('revoke all on table public.%I from public,anon,authenticated,service_role', report_name);
    execute format(
      'revoke select (%1$s), insert (%1$s), update (%1$s), references (%1$s) on table public.%2$I from public,anon,authenticated,service_role',
      columns_sql, report_name
    );
    execute format('grant select on table public.%I to authenticated,service_role', report_name);
  end loop;

  -- The compatibility Edge Function verifies the administrator then reads with
  -- its service role. Clients cannot invoke this old SECURITY DEFINER shortcut.
  if to_regprocedure('public.runtime_truth_function()') is not null then
    alter function public.runtime_truth_function() security invoker;
    revoke all on function public.runtime_truth_function() from public,anon,authenticated;
    grant execute on function public.runtime_truth_function() to service_role;
  end if;
end;
$report_access$;

commit;
