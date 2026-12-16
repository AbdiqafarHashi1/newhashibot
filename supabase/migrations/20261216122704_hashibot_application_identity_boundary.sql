begin;

-- The Auth project and public.profiles are shared with Beirut. Those records,
-- handle_new_user(), restaurant helpers/policies, storage and orders stay intact.
-- HashiBot has a separate enrollment boundary. No legacy customer is imported.
create schema if not exists hashibot_private;
create table if not exists hashibot_private.application_identity_policy(
  singleton boolean primary key default true check(singleton),
  launch_started_at timestamptz not null default clock_timestamp(),
  signup_marker text not null default 'fresh-launch-v1' check(signup_marker='fresh-launch-v1')
);
insert into hashibot_private.application_identity_policy(singleton) values(true)
on conflict(singleton) do nothing;
alter table hashibot_private.application_identity_policy enable row level security;
revoke all on hashibot_private.application_identity_policy from public,anon,authenticated,service_role;
grant select on hashibot_private.application_identity_policy to service_role;

create table if not exists public.hashibot_profiles(
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  full_name text not null default '',
  role text not null default 'user' check(role in('user','admin')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists hashibot_profiles_one_admin
  on public.hashibot_profiles(role) where role='admin';
alter table public.hashibot_profiles enable row level security;
revoke all on public.hashibot_profiles from public,anon,authenticated,service_role;
grant select on public.hashibot_profiles to authenticated;
grant update(full_name) on public.hashibot_profiles to authenticated;
grant select,insert,update,delete on public.hashibot_profiles to service_role;

create or replace function public.is_hashibot_admin()
returns boolean language sql stable security definer set search_path=pg_catalog,public,pg_temp as $fn$
  select exists(select 1 from public.hashibot_profiles where id=auth.uid() and role='admin')
$fn$;
create or replace function public.is_hashibot_member()
returns boolean language sql stable security definer set search_path=pg_catalog,public,pg_temp as $fn$
  select exists(select 1 from public.hashibot_profiles where id=auth.uid())
$fn$;
revoke all on function public.is_hashibot_admin(),public.is_hashibot_member() from public,anon,authenticated;
-- Some HashiBot public catalog policies include an administrator OR arm. These
-- helpers return only false for an anonymous caller; allowing the call preserves
-- public catalog/preview reads without exposing profiles or membership details.
grant execute on function public.is_hashibot_admin(),public.is_hashibot_member() to anon,authenticated,service_role;

drop policy if exists hashibot_profile_read on public.hashibot_profiles;
create policy hashibot_profile_read on public.hashibot_profiles for select to authenticated
  using(id=(select auth.uid()) or (select public.is_hashibot_admin()));
drop policy if exists hashibot_profile_name_update on public.hashibot_profiles;
create policy hashibot_profile_name_update on public.hashibot_profiles for update to authenticated
  using(id=(select auth.uid())) with check(id=(select auth.uid()));
-- There is deliberately no browser INSERT policy or role/email UPDATE grant.

insert into public.hashibot_profiles(id,email,full_name,role,created_at,updated_at)
select a.id,a.email,coalesce(p.full_name,''),'admin',coalesce(p.created_at,a.created_at),now()
-- Beirut adds auth_user_id to the shared table. The original HashiBot-only
-- schema uses id; row-to-JSON permits either existing shape without altering it.
from auth.users a left join public.profiles p on coalesce((to_jsonb(p)->>'auth_user_id')::uuid,p.id)=a.id
where lower(a.email)='cabdiqafaar111@gmail.com' and a.email_confirmed_at is not null
on conflict(id) do update set email=excluded.email,role='admin',updated_at=excluded.updated_at;
do $owner_required$
begin
  -- Empty-schema migration rehearsals have no account to import. A populated
  -- project must have the existing confirmed owner before this boundary opens.
  if exists(select 1 from auth.users) and (
     (select count(*) from public.hashibot_profiles where role='admin')<>1
     or not exists(select 1 from public.hashibot_profiles p join auth.users a on a.id=p.id
       where p.role='admin' and lower(a.email)='cabdiqafaar111@gmail.com' and a.email_confirmed_at is not null)) then
    raise exception 'CONFIRMED_HASHIBOT_OWNER_REQUIRED';
  end if;
end $owner_required$;

-- A signup marker expresses opt-in only. It never supplies a role or product
-- entitlement. The INSERT-only Auth trigger plus immutable Auth creation time
-- prevents a pre-reset shared login from re-enrolling by changing metadata.
create or replace function hashibot_private.enroll_new_auth_identity()
returns trigger language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $fn$
declare policy hashibot_private.application_identity_policy;
begin
  select * into policy from hashibot_private.application_identity_policy where singleton;
  if new.created_at>=policy.launch_started_at
     and new.raw_user_meta_data->>'hashibot_application'=policy.signup_marker
     and not coalesce(new.is_anonymous,false)
     and new.email is not null then
    insert into public.hashibot_profiles(id,email,full_name,role,created_at,updated_at)
    values(new.id,new.email,coalesce(new.raw_user_meta_data->>'full_name',''),'user',new.created_at,now())
    on conflict(id) do nothing;
  end if;
  return new;
end $fn$;
revoke all on function hashibot_private.enroll_new_auth_identity() from public,anon,authenticated,service_role;
-- PostgreSQL runs same-event triggers by name: keep this after the existing
-- on_auth_user_created trigger so shared profile foreign keys are satisfied.
drop trigger if exists on_auth_user_created_hashibot on auth.users;
create trigger on_auth_user_created_hashibot after insert on auth.users for each row
execute function hashibot_private.enroll_new_auth_identity();

-- This is a HashiBot attribution trigger, not Beirut's profile trigger. Move it
-- to enrolled HashiBot profiles so restaurant registrations are not customers.
do $attribution$
begin
  if to_regprocedure('public.phase_o_attribute_signup()') is not null then
    drop trigger if exists trg_phase_o_attr_signup on public.profiles;
    drop trigger if exists trg_phase_o_attr_signup on public.hashibot_profiles;
    create trigger trg_phase_o_attr_signup after insert on public.hashibot_profiles
      for each row execute function public.phase_o_attribute_signup();
  end if;
end $attribution$;

-- Explicit, audited HashiBot routines only. Do not rewrite arbitrary application
-- functions or the shared is_admin()/handle_new_user() helpers. Context-aware
-- replacement leaves JSON "profiles" keys and unrelated names unchanged.
do $routines$
declare item record; definition text; next_definition text;
begin
  for item in
    select p.oid,p.proname,n.nspname from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where (n.nspname='public' and p.proname=any(array[
    'activate_growth_product_engines',
    'activate_owner_guidance',
    'activate_sixteen_cost_positive',
    'admin_apply_crypto_aggressive_demo',
    'admin_assign_customer_account_brain',
    'admin_assign_mt5_bridge_account',
    'admin_confirm_ai_execution_baseline',
    'admin_create_vip_telegram_onboarding',
    'admin_mutate_vip_entitlement',
    'admin_reset_trading_history_batch',
    'admin_review_mpesa_request',
    'admin_set_account_controls',
    'admin_set_account_strategies',
    'admin_set_ai_exchange_prop_program',
    'admin_set_ai_execution_controls',
    'admin_set_cell47_account_controls',
    'admin_set_owner_approved_strategies',
    'ai_consumer_profile_catalog',
    'ai_consumer_profile_demand',
    'ai_consumer_profile_edit_state',
    'ai_generation_usage_overview',
    'ai_generation_usage_overview_before_hourly_allocation',
    'ai_opportunity_overview',
    'approve_phase_o_draft_and_queue',
    'authorize_customer_live_account',
    'authorize_customer_live_account_with_evidence',
    'authorize_owner_crypto_personal_live',
    'begin_scanner_ai_review_before_owner_guidance',
    'bind_ai_crypto_prop_program',
    'can_read_release1_signal',
    'claim_phase_p_job',
    'conditional_service_overview',
    'configure_execution_kes_price',
    'configure_hyro_instant_program',
    'configure_owner_crypto_personal_trial',
    'configure_owner_forex_phase3_trial',
    'configure_paypal_price',
    'configure_release1_free_guide',
    'configure_vip_signal_strategy',
    'confirm_hyro_instant_reward',
    'control_commerce_provider_configuration',
    'control_hashibot_release_schedule',
    'control_phase_p_worker',
    'create_release1_telegram_recovery',
    'enqueue_mt5_command',
    'enqueue_phase_p_job',
    'fence_phase_p_job',
    'freeze_strategy_release_candidate',
    'get_customer_access_state',
    'get_customer_entitlements',
    'grant_owner_demo_access',
    'grant_release1_manual_vip',
    'has_product_entitlement',
    'hashibot_cleanup_noncritical',
    'hashibot_execution_summary',
    'hashibot_performance_summary',
    'hashibot_retention_report',
    'hashibot_telegram_status',
    'install_canonical_demo_strategy_bundle',
    'install_hashibot_release_schedules',
    'legacy_runtime_report_authorized',
    'load_ai_execution_authorization_input',
    'manage_growth_pipeline',
    'no_admin_exists',
    'onboard_execution_account',
    'opportunity_scout_overview',
    'owner_crypto_personal_permitted',
    'owner_forex_phase3_trial_permitted',
    'owner_guidance_overview',
    'process_whop_commerce_event',
    'promote_measured_strategy_release',
    'reconcile_phase3_prop_withdrawal',
    'record_hyro_instant_day_equity',
    'record_phase3_prop_reward_confirmation',
    'request_mt5_bridge_control',
    'require_trading_configuration_admin',
    'reset_hyro_instant_after_withdrawal',
    'reset_prop_profit_cycle',
    'review_native_vip_strategy',
    'revoke_owner_forex_phase3_trial',
    'save_ai_consumer_profile',
    'save_ai_generation_budget',
    'save_ai_generation_budget_before_hourly_ceiling',
    'save_ai_opportunity_program',
    'save_commerce_provider_configuration',
    'save_opportunity_scout_policy',
    'save_owner_guidance',
    'save_release1_telegram_channel',
    'save_scanner_ai_review_policy',
    'save_signal_editorial_program',
    'save_web_news_research_policy',
    'scanner_ai_review_overview',
    'set_customer_account_runtime',
    'signal_channel_day_review',
    'telegram_operations_status',
    'unassign_mt5_bridge_account',
    'upsert_prop_daily_session',
    'verify_release1_telegram_channel',
    'vip_signal_forward_performance',
    'watched_strategy_coverage',
    'web_news_research_overview'
    ])) or (n.nspname='hashibot_private' and p.proname=any(array[
    'admin_manual_customer',
    'complete_assisted_customer_invite',
    'owner_review_assert_admin',
    'require_manual_payment_confirmed_customer',
    'reserve_assisted_customer_invite',
    'review_manual_mpesa_payment',
    'save_telegram_content_policy',
    'set_manual_mpesa_enabled',
    'set_subscriber_media_enabled',
    'submit_manual_mpesa_payment',
    'telegram_content_policy_overview'
    ]))
  loop
    definition:=pg_get_functiondef(item.oid);
    next_definition:=regexp_replace(definition,'\mpublic\.profiles\M','public.hashibot_profiles','g');
    next_definition:=regexp_replace(next_definition,'\m(from|join|update|into|table)([[:space:]]+)profiles\M','\1\2hashibot_profiles','gi');
    next_definition:=regexp_replace(next_definition,'\mprofiles\.','hashibot_profiles.','g');
    next_definition:=regexp_replace(next_definition,'\m(public\.)?is_admin\(','public.is_hashibot_admin(','g');
    if item.nspname='hashibot_private' and item.proname='admin_manual_customer' then
      next_definition:=replace(next_definition,'if target.id is null then',
        'if target.id is null or not exists(select 1 from public.hashibot_profiles where id=target.id and role=''user'') then');
    end if;
    if item.nspname='hashibot_private' and item.proname='reserve_assisted_customer_invite'
       and next_definition not like '%LEGACY_IDENTITY_NOT_ENROLLED%' then
      next_definition:=replace(next_definition,'if target.id is not null then return',
        'if target.id is not null and not exists(select 1 from public.hashibot_profiles where id=target.id) then return jsonb_build_object(''state'',''LEGACY_IDENTITY_NOT_ENROLLED'');end if; if target.id is not null then return');
    end if;
    if next_definition<>definition then execute next_definition;end if;
  end loop;
end $routines$;

-- Preserve the configured owner's existing server bootstrap contract, without
-- writing HashiBot audit events into Beirut's shared audit_logs table.
create or replace function public.bootstrap_configured_owner(p_user_id uuid)
returns jsonb language plpgsql set search_path=pg_catalog,public,pg_temp as $fn$
declare owner record;
begin
  if current_user<>'service_role' then raise exception 'SERVICE_REQUIRED';end if;
  select id,email,raw_user_meta_data into owner from auth.users where id=p_user_id
    and lower(email)='cabdiqafaar111@gmail.com' and email_confirmed_at is not null;
  if owner.id is null then raise exception 'VERIFIED_OWNER_REQUIRED';end if;
  if exists(select 1 from public.hashibot_profiles where id=p_user_id and role='admin') then
    return jsonb_build_object('state','ALREADY_ADMIN');
  end if;
  if exists(select 1 from public.hashibot_profiles where role='admin') then raise exception 'OWNER_BOOTSTRAP_CLOSED';end if;
  insert into public.hashibot_profiles(id,email,full_name,role)
  values(owner.id,owner.email,coalesce(owner.raw_user_meta_data->>'full_name',''),'admin')
  on conflict(id) do update set role='admin',updated_at=now();
  return jsonb_build_object('state','OWNER_ACTIVATED');
end $fn$;
revoke all on function public.bootstrap_configured_owner(uuid) from public,anon,authenticated;
grant execute on function public.bootstrap_configured_owner(uuid) to service_role;

-- Replace only HashiBot policy expressions; the original policy command, role
-- list, permissiveness and ownership predicates are preserved.
do $policies$
declare item record; old_using text; old_check text; new_using text; new_check text; statement text;
begin
  for item in select p.*,c.relname from pg_policy p join pg_class c on c.oid=p.polrelid
    join pg_namespace n on n.oid=c.relnamespace where n.nspname='public'
    and c.relname=any(array[
    'access_requests',
    'account_asset_allocations',
    'account_authorization_requests',
    'account_brain_assignments',
    'account_closed_provider_outcomes',
    'account_live_permissions',
    'account_observed_risk_tracking',
    'account_risk_state',
    'additional_account_requests',
    'ai_account_objective_reviews',
    'ai_generation_budget_policy',
    'ai_generation_model_prices',
    'ai_generation_requests',
    'ai_opportunity_events',
    'ai_opportunity_plans',
    'ai_opportunity_program',
    'ai_opportunity_roster',
    'ai_opportunity_runs',
    'assisted_customer_invitations',
    'assisted_setup_requests',
    'backtest_datasets',
    'backtest_runs',
    'bybit_prop_accounts',
    'campaign_attributions',
    'candles',
    'canonical_monitor_observations',
    'certified_runtime_artifacts',
    'commerce_audit_events',
    'commerce_checkout_sessions',
    'commerce_customer_links',
    'commerce_manual_payments',
    'commerce_payment_attempts',
    'commerce_provider_events',
    'commerce_subscriptions',
    'conditional_asset_watch',
    'conditional_execution_links',
    'conditional_free_samples',
    'conditional_setup_history',
    'conditional_signal_setups',
    'connected_execution_accounts',
    'crypto_account_execution_truth',
    'crypto_certification_audits',
    'customer_account_setup_requests',
    'customer_bot_setups',
    'customer_brain_change_requests',
    'customer_execution_strategy_bindings',
    'customer_onboarding_audit',
    'customer_onboarding_provisioning',
    'customer_onboarding_sessions',
    'customer_subscriptions',
    'customer_system_certification_checks',
    'customer_system_certification_events',
    'customer_system_certification_runs',
    'execution_account_policy_decisions',
    'execution_entitlement_bindings',
    'execution_event_logs',
    'execution_monitor_heartbeats',
    'execution_monitor_schedules',
    'execution_orders',
    'execution_policies',
    'execution_provider_controls',
    'execution_provider_global_controls',
    'execution_readiness_projections',
    'execution_recovery_jobs',
    'execution_settings',
    'founding_slot_reservations',
    'free_channel_publications',
    'hashibot_command_queue',
    'hashibot_cron_consolidation_backup',
    'hashibot_execution_lifecycle_events',
    'hashibot_protection_events',
    'hashibot_retention_archive',
    'hashibot_retention_policies',
    'hashibot_scheduler_jobs',
    'hashibot_scheduler_runs',
    'hashibot_symbol_universes',
    'hashibridge_instances',
    'historical_replay_events',
    'historical_replay_states',
    'historical_replay_ticks',
    'indicator_snapshots',
    'intelligence_events',
    'intelligence_feed_results',
    'licenses',
    'mode_configs',
    'mt5_account_execution_truth',
    'mt5_account_profiles',
    'mt5_account_snapshots',
    'mt5_accounts',
    'mt5_bridge_registry',
    'mt5_certification_results',
    'mt5_commands',
    'mt5_commands_queue',
    'mt5_market_candles',
    'mt5_market_data_latest',
    'mt5_protection_truth',
    'mt5_scanner_feeds',
    'mt5_symbol_specs',
    'operator_runtime_events',
    'opportunity_scout_policy',
    'opportunity_scout_reviews',
    'order_reservations',
    'packages',
    'paper_execution_intents',
    'phase_h_audit_events',
    'phase_h_configuration',
    'phase_h_entitlements',
    'phase_n_customer_configuration',
    'phase_n_operations_commands',
    'phase_n_owner_test_authorizations',
    'phase_o_agent_configurations',
    'phase_o_agent_jobs',
    'phase_o_approval_uses',
    'phase_o_approvals',
    'phase_o_artifacts',
    'phase_o_attribution_events',
    'phase_o_audit',
    'phase_o_campaigns',
    'phase_o_delivery_parts',
    'phase_o_destinations',
    'phase_o_drafts',
    'phase_o_usage',
    'problem_symbol_quarantine',
    'prop_account_configs',
    'prop_audit_events',
    'prop_daily_sessions',
    'prop_profit_cycles',
    'prop_simulation_runs',
    'prop_trade_log',
    'provider_connections',
    'provider_parity_audit',
    'provider_status',
    'release1_free_guide_programs',
    'release1_manual_vip_grants',
    'replay_datasets',
    'replay_runs',
    'replay_signals',
    'replay_trades',
    'risk_acknowledgements',
    'risk_profiles',
    'scanner_ai_review_policy',
    'scanner_ai_reviews',
    'scanner_config',
    'scanner_runs',
    'signal_editorial_program',
    'signal_updates',
    'signals',
    'strategy_candidates',
    'strategy_configs',
    'strategy_release_candidates',
    'subscriber_lifecycle_media',
    'subscriber_media_settings',
    'subscriber_tp1_media_reservations',
    'symbols',
    'telegram_campaign_logs',
    'telegram_channel_health',
    'telegram_content_history',
    'telegram_content_items',
    'telegram_deliveries',
    'telegram_fulfillment_requests',
    'telegram_hub_audit',
    'telegram_links',
    'telegram_memberships',
    'trade_management_truth',
    'trading_accounts',
    'user_access',
    'user_access_duplicate_archive',
    'validation_cycles',
    'validation_dataset_candles',
    'validation_datasets',
    'validation_evidence_periods',
    'validation_outcomes',
    'validation_research_models',
    'validation_runs',
    'validation_simulation_evidence',
    'validation_simulation_runs',
    'vip_native_release_reviews',
    'vip_signal_strategy_controls',
    'watched_strategy_observations',
    'web_news_research_policy',
    'web_news_research_results'
    ])
  loop
    old_using:=pg_get_expr(item.polqual,item.polrelid);
    old_check:=pg_get_expr(item.polwithcheck,item.polrelid);
    new_using:=regexp_replace(old_using,'\mpublic\.profiles\M','public.hashibot_profiles','g');
    new_check:=regexp_replace(old_check,'\mpublic\.profiles\M','public.hashibot_profiles','g');
    new_using:=regexp_replace(new_using,'\m(from|join)([[:space:]]+)profiles\M','\1\2hashibot_profiles','gi');
    new_check:=regexp_replace(new_check,'\m(from|join)([[:space:]]+)profiles\M','\1\2hashibot_profiles','gi');
    new_using:=regexp_replace(new_using,'\mprofiles\.','hashibot_profiles.','g');
    new_check:=regexp_replace(new_check,'\mprofiles\.','hashibot_profiles.','g');
    new_using:=regexp_replace(new_using,'\m(public\.)?is_admin\(','public.is_hashibot_admin(','g');
    new_check:=regexp_replace(new_check,'\m(public\.)?is_admin\(','public.is_hashibot_admin(','g');
    if new_using is distinct from old_using or new_check is distinct from old_check then
      statement:=format('alter policy %I on public.%I',item.polname,item.relname);
      if new_using is not null then statement:=statement||format(' using (%s)',new_using);end if;
      if new_check is not null then statement:=statement||format(' with check (%s)',new_check);end if;
      execute statement;
    end if;
  end loop;
end $policies$;

-- Existing permissive owner policies must not let an unrelated/shared Auth
-- identity create HashiBot onboarding data or read a legacy grant.
do $member_policies$
declare table_name text;
begin
  foreach table_name in array array[
    'access_requests',
    'user_access',
    'user_access_duplicate_archive',
    'customer_subscriptions',
    'customer_bot_setups',
    'customer_account_setup_requests',
    'customer_brain_change_requests',
    'customer_execution_owner_approvals',
    'customer_execution_strategy_bindings',
    'customer_onboarding_sessions',
    'customer_onboarding_provisioning',
    'customer_onboarding_audit',
    'customer_system_certification_runs',
    'customer_system_certification_events',
    'customer_system_certification_checks',
    'phase_h_entitlements',
    'phase_h_audit_events',
    'phase_n_customer_configuration',
    'phase_n_operations_commands',
    'phase_n_owner_test_authorizations',
    'provider_connections',
    'account_brain_assignments',
    'account_live_permissions',
    'account_observed_risk_tracking',
    'account_asset_allocations',
    'account_closed_provider_outcomes',
    'account_risk_state',
    'account_authorization_requests',
    'execution_entitlement_bindings',
    'execution_account_policy_decisions',
    'execution_readiness_projections',
    'connected_execution_accounts',
    'assisted_customer_invitations',
    'assisted_setup_requests',
    'additional_account_requests',
    'founding_slot_reservations',
    'risk_acknowledgements',
    'commerce_checkout_sessions',
    'commerce_payment_attempts',
    'commerce_customer_links',
    'commerce_subscriptions',
    'commerce_manual_payments',
    'commerce_audit_events',
    'telegram_links',
    'telegram_memberships',
    'telegram_fulfillment_requests',
    'release1_manual_vip_grants',
    'licenses',
    'execution_policies',
    'mt5_accounts',
    'mt5_account_profiles',
    'mt5_bridge_registry',
    'trading_accounts'
  ] loop
    if to_regclass(format('public.%I',table_name)) is null then continue;end if;
    execute format('drop policy if exists hashibot_application_member on public.%I',table_name);
    execute format('create policy hashibot_application_member on public.%I as restrictive for all to authenticated using ((select public.is_hashibot_member())) with check ((select public.is_hashibot_member()))',table_name);
  end loop;
end $member_policies$;

-- Access-bearing writes by trusted services also require an enrolled identity.
-- NOT VALID preserves legacy rows until the separately reviewed reset removes
-- them; all new references are checked immediately. Protection/position/history
-- tables deliberately keep their existing ownership while reset is reviewed.
do $member_foreign_keys$
declare item record; relation_id oid; constraint_name text;
begin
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
    relation_id:=to_regclass(format('public.%I',item.table_name));
    if relation_id is null then continue;end if;
    constraint_name:='hashibot_'||item.table_name||'_member_fk';
    if not exists(select 1 from pg_constraint where conrelid=relation_id and conname=constraint_name) then
      execute format('alter table public.%I add constraint %I foreign key(%I) references public.hashibot_profiles(id) not valid',item.table_name,constraint_name,item.column_name);
    end if;
  end loop;
end $member_foreign_keys$;

-- These entrypoints otherwise bypass RLS as SECURITY DEFINER. Inject a member
-- check at the outer block before they inspect old payment/access records.
do $member_rpcs$
declare item record; routine oid; definition text; body text; guarded text;
begin
  for item in select * from (values
    ('public.get_customer_access_state(uuid)','p_user_id','raise'),
    ('public.get_customer_entitlements(uuid)','case when auth.role()=''service_role'' or public.is_hashibot_admin() then coalesce(p_user_id,auth.uid()) else auth.uid() end','raise'),
    ('public.has_product_entitlement(uuid,text,timestamptz)','p_user_id','false'),
    ('public.enroll_free_signals(uuid)','p_customer','raise'),
    ('public.create_telegram_link_token(boolean)','auth.uid()','raise'),
    ('public.create_vip_telegram_onboarding()','auth.uid()','raise'),
    ('public.create_release1_telegram_recovery(uuid,uuid)','p_customer','raise'),
    ('public.my_vip_commerce_status()','auth.uid()','not_found'),
    ('public.my_vip_telegram_status()','auth.uid()','inactive'),
    ('hashibot_private.my_release1_customer_subscription()','auth.uid()','null')
  ) as guards(signature,customer_expression,behavior) loop
    routine:=to_regprocedure(item.signature);
    if routine is null then continue;end if;
    select prosrc into body from pg_proc where oid=routine;
    if body like '%HASHIBOT_APPLICATION_MEMBERSHIP_REQUIRED%' then continue;end if;
    definition:=pg_get_functiondef(routine);
    if definition not ilike '%LANGUAGE plpgsql%' then raise exception 'HASHIBOT_MEMBER_GATE_LANGUAGE_REVIEW: %',item.signature;end if;
    guarded:=format(E'begin\n /* HASHIBOT_APPLICATION_MEMBERSHIP_REQUIRED */\n if not exists(select 1 from public.hashibot_profiles where id=(%s)) then %s end if;\n',
      item.customer_expression,
      case item.behavior when 'false' then 'return false;'
        when 'null' then 'return null;'
        when 'not_found' then 'return jsonb_build_object(''state'',''NOT_FOUND'');'
        when 'inactive' then 'return jsonb_build_object(''state'',''INACTIVE'');'
        else 'raise exception ''HASHIBOT_ACCOUNT_REQUIRED'' using errcode=''42501'';' end);
    guarded:=regexp_replace(body,'\mbegin\M',guarded,'i');
    if guarded=body then raise exception 'HASHIBOT_MEMBER_GATE_BLOCK_REVIEW: %',item.signature;end if;
    execute replace(definition,body,guarded);
  end loop;
end $member_rpcs$;

notify pgrst,'reload schema';
commit;
