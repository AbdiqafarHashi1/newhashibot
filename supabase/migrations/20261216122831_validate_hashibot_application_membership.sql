begin;
set local lock_timeout='5s';
set local statement_timeout='90s';

-- Apply only after the separately reviewed HashiBot reset. This migration
-- validates the 28 explicit scoped membership constraints without deleting,
-- enrolling, altering shared profiles or inspecting unrelated constraints.
do $validate_membership$
declare item record; target regclass; member_table regclass;
  member_key smallint; source_key smallint; expected_name text; bound record;
begin
  member_table:=to_regclass('public.hashibot_profiles');
  if member_table is null then raise exception 'HASHIBOT_IDENTITY_BOUNDARY_REQUIRED';end if;
  select attnum into strict member_key from pg_attribute
    where attrelid=member_table and attname='id' and not attisdropped;
  for item in select * from (values
    ('user_access','user_id'),
    ('customer_subscriptions','user_id'),
    ('access_requests','user_id'),
    ('customer_bot_setups','user_id'),
    ('phase_h_entitlements','customer_id'),
    ('customer_onboarding_sessions','customer_id'),
    ('customer_onboarding_provisioning','customer_id'),
    ('customer_account_setup_requests','customer_id'),
    ('customer_brain_change_requests','customer_id'),
    ('customer_execution_owner_approvals','customer_id'),
    ('customer_execution_strategy_bindings','customer_id'),
    ('execution_entitlement_bindings','customer_id'),
    ('provider_connections','customer_id'),
    ('account_brain_assignments','customer_id'),
    ('account_live_permissions','customer_id'),
    ('assisted_setup_requests','customer_id'),
    ('additional_account_requests','customer_id'),
    ('founding_slot_reservations','customer_id'),
    ('risk_acknowledgements','customer_id'),
    ('commerce_checkout_sessions','customer_id'),
    ('commerce_subscriptions','customer_id'),
    ('commerce_manual_payments','customer_id'),
    ('commerce_customer_links','user_id'),
    ('telegram_links','user_id'),
    ('telegram_onboarding_tokens','user_id'),
    ('telegram_memberships','customer_id'),
    ('telegram_fulfillment_requests','customer_id'),
    ('release1_manual_vip_grants','customer_id')
  ) as scopes(table_name,column_name) loop
    target:=to_regclass(format('public.%I',item.table_name));
    if target is null then raise exception 'HASHIBOT_MEMBERSHIP_TABLE_MISSING:%',item.table_name;end if;
    select attnum into strict source_key from pg_attribute
      where attrelid=target and attname=item.column_name and not attisdropped;
    expected_name:='hashibot_'||item.table_name||'_member_fk';
    select oid,contype,confrelid,conkey,confkey,convalidated into bound
      from pg_constraint where conrelid=target and conname=expected_name;
    if bound.oid is null or bound.contype<>'f' or bound.confrelid<>member_table
       or bound.conkey is distinct from array[source_key]::smallint[]
       or bound.confkey is distinct from array[member_key]::smallint[] then
      raise exception 'HASHIBOT_MEMBERSHIP_CONSTRAINT_MISMATCH:%',item.table_name;
    end if;
    if not bound.convalidated then
      execute format('alter table public.%I validate constraint %I',item.table_name,expected_name);
    end if;
  end loop;
end $validate_membership$;
commit;
