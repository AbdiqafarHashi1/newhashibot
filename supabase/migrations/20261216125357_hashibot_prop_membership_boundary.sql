-- Prop product records are HashiBot customer data. A preserved Beirut/Auth
-- identity must not regain this surface through the former owner-only policies.
-- Existing owner/admin policies, shared Auth/Beirut objects, and native provider
-- positions/protection remain unchanged. The foreign keys also cover service
-- writes, which bypass RLS. Validation fails rather than deleting stale rows.
begin;

do $hashibot_prop_membership$
declare
  table_name text;
  constraint_name text;
begin
  foreach table_name in array array[
    'prop_account_configs','prop_audit_events','prop_simulation_runs'
  ] loop
    execute format('drop policy if exists hashibot_application_member on public.%I',table_name);
    execute format(
      'create policy hashibot_application_member on public.%I as restrictive for all to authenticated using ((select public.is_hashibot_member())) with check ((select public.is_hashibot_member()))',
      table_name
    );
    constraint_name:='hashibot_'||table_name||'_member_fk';
    if not exists(select 1 from pg_constraint
      where conrelid=format('public.%I',table_name)::regclass and conname=constraint_name) then
      execute format(
        'alter table public.%I add constraint %I foreign key(user_id) references public.hashibot_profiles(id) not valid',
        table_name,constraint_name
      );
    end if;
    execute format('alter table public.%I validate constraint %I',table_name,constraint_name);
  end loop;
end
$hashibot_prop_membership$;

commit;
