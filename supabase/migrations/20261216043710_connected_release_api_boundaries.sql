begin;

-- Connected-release verification found inherited anon/authenticated grants that
-- REVOKE FROM PUBLIC alone never removed. These are exact HashiBot objects and
-- current caller contracts; unrelated restaurant objects and all data survive.
-- No runtime activation, schedule change, cleanup or account mutation occurs.

-- The product catalog is readable by signed-in customers. Prices, capacity and
-- active flags feed server payment gates and must not be browser-writable.
do $products$
declare relation_id oid := to_regclass('public.phase_h_products'); columns_sql text;
begin
  if relation_id is null or not exists(select 1 from pg_class where oid=relation_id and relkind in('r','p')) then
    raise exception 'CONNECTED_PRODUCT_TABLE_REQUIRED';
  end if;
  if exists(select 1 from pg_policy where polrelid=relation_id and polname<>'connected_product_catalog_read') then
    raise exception 'CONNECTED_PRODUCT_POLICY_REVIEW_REQUIRED';
  end if;
  alter table public.phase_h_products enable row level security;
  revoke all on public.phase_h_products from public,anon,authenticated,service_role;
  select string_agg(quote_ident(attname),',' order by attnum) into columns_sql
    from pg_attribute where attrelid=relation_id and attnum>0 and not attisdropped;
  execute format('revoke select(%1$s),insert(%1$s),update(%1$s),references(%1$s) on public.phase_h_products from public,anon,authenticated,service_role',columns_sql);
  drop policy if exists connected_product_catalog_read on public.phase_h_products;
  create policy connected_product_catalog_read on public.phase_h_products for select to authenticated using(true);
  grant select on public.phase_h_products to authenticated;
  grant select,insert,update,delete on public.phase_h_products to service_role;
end;
$products$;

-- Preserve each exact projection and its dependencies. MT5 customer reads must
-- evaluate the existing owner/admin policies; the final bridge migration had
-- accidentally recreated this view with its owner's unrestricted authority.
-- Certified raw execution payloads have no browser caller and stay service-only.
do $scoped_views$
declare view_name text; view_oid oid; columns_sql text;
begin
  foreach view_name in array array['mt5_accounts_safe','certified_execution_account_latest','certified_runtime_latest'] loop
    view_oid := to_regclass(format('public.%I',view_name));
    if view_oid is null or not exists(select 1 from pg_class where oid=view_oid and relkind='v') then
      raise exception 'CONNECTED_ACCOUNT_VIEW_REQUIRED: %',view_name;
    end if;
    execute format('alter view public.%I set (security_invoker=true)',view_name);
    select string_agg(quote_ident(attname),',' order by attnum) into columns_sql
      from pg_attribute where attrelid=view_oid and attnum>0 and not attisdropped;
    execute format('revoke all on public.%I from public,anon,authenticated,service_role',view_name);
    execute format('revoke select(%1$s),insert(%1$s),update(%1$s),references(%1$s) on public.%2$I from public,anon,authenticated,service_role',columns_sql,view_name);
    execute format('grant select on public.%I to service_role',view_name);
    if view_name='mt5_accounts_safe' then
      grant select on public.mt5_accounts_safe to authenticated;
    end if;
  end loop;
end;
$scoped_views$;

-- These retained reporting views are read by administrator surfaces or other
-- reports. Their private base tables intentionally have different permissions.
-- The existing verified-request guard preserves administrator/service reads
-- without granting customers direct access to every underlying ledger table.
do $operator_views$
declare view_name text; view_oid oid; definition text; columns_sql text;
begin
  foreach view_name in array array[
    'active_trade_management_truth',
    'clean_trade_audit_view',
    'execution_proof_latest_approved',
    'execution_runtime_truth',
    'grade_performance_view',
    'intelligence_event_health',
    'intelligence_feed_health',
    'intelligence_feed_quality',
    'provider_100_trade_readiness_view',
    'provider_execution_performance',
    'provider_research_metrics',
    'provider_truth_contract',
    'scheduler_truth_view',
    'signal_analytics_view',
    'signal_performance_summary_by_market_view',
    'signal_performance_summary_view',
    'strategy_performance_by_market_view',
    'strategy_performance_view',
    'symbol_performance_view',
    'telegram_delivery_health',
    'timeframe_performance_view'
  ] loop
    view_oid := to_regclass(format('public.%I',view_name));
    -- Migration 033 drops these two legacy rollups with signal_analytics_view.
    -- Restored projects can retain them. Harden any surviving view, while
    -- allowing the canonical chain to run where the rollups were dropped.
    if view_oid is null and view_name in (
      'signal_performance_summary_by_market_view',
      'strategy_performance_by_market_view'
    ) then
      continue;
    end if;
    if view_oid is null or not exists(select 1 from pg_class where oid=view_oid and relkind='v') then
      raise exception 'CONNECTED_OPERATOR_VIEW_REQUIRED: %',view_name;
    end if;
    definition := rtrim(pg_get_viewdef(view_oid,true),E' \n\r\t;');
    if position('legacy_runtime_report_authorized()' in definition)=0 then
      execute format('create or replace view public.%I with(security_barrier=true) as select report.* from (%s) report where (select public.legacy_runtime_report_authorized())',view_name,definition);
    else
      execute format('alter view public.%I set (security_barrier=true)',view_name);
    end if;
    select string_agg(quote_ident(attname),',' order by attnum) into columns_sql
      from pg_attribute where attrelid=view_oid and attnum>0 and not attisdropped;
    execute format('revoke all on public.%I from public,anon,authenticated,service_role',view_name);
    execute format('revoke select(%1$s),insert(%1$s),update(%1$s),references(%1$s) on public.%2$I from public,anon,authenticated,service_role',columns_sql,view_name);
    execute format('grant select on public.%I to authenticated,service_role',view_name);
  end loop;
end;
$operator_views$;

-- Server monitors, bridge workers and payment/Telegram authorities are the only
-- callers of these mutators and credential readers. Preserve their signatures
-- and behavior; close inherited browser grants explicitly, including PUBLIC.
do $service_rpcs$
declare signature text; routine oid;
begin
  foreach signature in array array[
    'public.acquire_execution_monitor_lease(text,uuid,text,text,uuid,uuid,integer)',
    'public.cleanup_telegram_content_history(timestamp with time zone,integer)',
    'public.consume_hashibridge_pairing(text,text,text,jsonb)',
    'public.prune_mt5_market_data(uuid)',
    'public.release_expired_founding_reservations()',
    'public.upsert_canonical_trade_truth(uuid,text,text,text,text,text,text,boolean,boolean,boolean,numeric,numeric,numeric,numeric,numeric,numeric,numeric,numeric,text,text,text,text,numeric,text,text,text,text,text,numeric,numeric,numeric,text,text[],text,integer)',
    'public.hashibot_disable_intelligence_test_crons()',
    'public.claim_telegram_fulfillment(integer)',
    'public.consume_vip_telegram_onboarding(text,bigint,text,text)',
    'public.resolve_execution_account_credentials(uuid,text,text,uuid,text)',
    'public.onboard_execution_account(text,uuid,text,text,text,text,text,boolean,boolean,boolean)',
    'public.rollback_onboarded_execution_account(uuid)',
    'public.sync_mt5_account(uuid,jsonb,jsonb,jsonb,jsonb)'
  ] loop
    routine := to_regprocedure(signature);
    if routine is null then raise exception 'CONNECTED_SERVICE_RPC_REQUIRED: %',signature; end if;
    execute format('revoke all on function %s from public,anon,authenticated',routine::regprocedure);
    execute format('grant execute on function %s to service_role',routine::regprocedure);
  end loop;

  -- These three restored-only operator helpers have no current application
  -- caller. Keep owner/service compatibility without exposing activation,
  -- schedule installation or historical cleanup through the browser API.
  foreach signature in array array['public.hashibot_enable_observation_mode()',
    'public.hashibot_install_observation_cron()','public.hashibot_runtime_cleanup(interval)'] loop
    routine := to_regprocedure(signature);
    if routine is null then continue; end if;
    execute format('revoke all on function %s from public,anon,authenticated',routine::regprocedure);
  end loop;

  -- Phase I retired these legacy payment writers. Do not accidentally restore
  -- Whop service execution while removing their leftover browser privileges.
  foreach signature in array array[
    'public.admin_review_mpesa_request(uuid,text,text)',
    'public.admin_mutate_vip_entitlement(uuid,text,integer,text)',
    'public.process_whop_commerce_event(text,text,text,text,text,text,text,text,text,text,text,timestamptz,timestamptz,boolean,timestamptz,jsonb)'
  ] loop
    routine := to_regprocedure(signature);
    if routine is null then raise exception 'CONNECTED_RETIRED_RPC_REQUIRED: %',signature; end if;
    execute format('revoke all on function %s from public,anon,authenticated',routine::regprocedure);
  end loop;
end;
$service_rpcs$;

-- Keep the legacy customer-access response shape and calculations, but require
-- the target customer's verified session, a current admin, or the service role.
CREATE OR REPLACE FUNCTION public.get_customer_access_state(p_user_id uuid)
RETURNS TABLE (
  user_id uuid,
  package_id uuid,
  package_slug text,
  package_name text,
  access_status text,
  payment_status text,
  approval_status text,
  signal_access_enabled boolean,
  execution_access_enabled boolean,
  telegram_link_status text,
  start_date timestamptz,
  expiry_date timestamptz,
  disabled_reason text
) LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_sub record;
  v_req record;
  v_tg_status text;
  v_pkg_slug text;
  v_pkg_name text;
  v_pkg_id uuid;
  v_is_past_expiry boolean := false;
  v_access_status text := 'no_package';
  v_payment_status text := 'unpaid';
  v_approval_status text := 'none';
  v_signal_enabled boolean := false;
  v_exec_enabled boolean := false;
  v_disabled_reason text := '';
BEGIN
  IF NOT coalesce(auth.role()='service_role',false)
     AND NOT coalesce(auth.uid() IS NOT NULL AND (p_user_id=auth.uid() OR public.is_admin()),false) THEN
    RAISE EXCEPTION 'CUSTOMER_ACCESS_SCOPE_REQUIRED' USING ERRCODE='42501';
  END IF;

  -- Fetch subscription
  SELECT * INTO v_sub FROM public.customer_subscriptions WHERE customer_subscriptions.user_id = p_user_id LIMIT 1;
  
  -- Fetch latest request
  SELECT * INTO v_req FROM public.access_requests WHERE access_requests.user_id = p_user_id ORDER BY created_at DESC LIMIT 1;
  
  -- Fetch telegram link status
  SELECT status INTO v_tg_status FROM public.telegram_links WHERE telegram_links.user_id = p_user_id LIMIT 1;
  IF v_tg_status IS NULL THEN
    v_tg_status := 'not linked';
  ELSIF v_tg_status = 'connected' THEN
    v_tg_status := 'joined';
  ELSIF v_tg_status = 'pending' THEN
    v_tg_status := 'pending';
  ELSE
    v_tg_status := 'not linked';
  END IF;

  -- Expiry calculation
  IF v_sub.expires_at IS NOT NULL AND v_sub.expires_at < now() THEN
    v_is_past_expiry := true;
  END IF;

  -- Populate package details
  IF v_sub.id IS NOT NULL THEN
    v_pkg_id := v_sub.package_id;
    v_pkg_name := v_sub.package_name;
    -- lookup slug
    SELECT slug INTO v_pkg_slug FROM public.packages WHERE id = v_sub.package_id;
    IF v_pkg_slug IS NULL THEN
      -- try to match by name
      SELECT slug INTO v_pkg_slug FROM public.packages WHERE LOWER(name) = LOWER(v_sub.package_name);
    END IF;
  ELSIF v_req.id IS NOT NULL THEN
    v_pkg_slug := v_req.product_slug;
    SELECT id, name INTO v_pkg_id, v_pkg_name FROM public.packages WHERE slug = v_req.product_slug;
    IF v_pkg_name IS NULL THEN
      v_pkg_name := v_req.product_slug;
    END IF;
  END IF;

  -- Access status resolution
  IF v_sub.id IS NOT NULL THEN
    v_payment_status := v_sub.payment_status;
    v_approval_status := 'approved';
    
    IF v_sub.access_status = 'suspended' THEN
      v_access_status := 'suspended';
      v_disabled_reason := 'Access has been suspended by administration';
    ELSIF v_sub.access_status = 'expired' OR v_sub.payment_status = 'expired' OR v_is_past_expiry THEN
      v_access_status := 'expired';
      v_disabled_reason := 'Subscription has expired';
    ELSIF v_sub.access_status = 'active' OR v_sub.payment_status = 'paid' THEN
      v_access_status := 'active';
      v_payment_status := 'paid';
    ELSE
      v_access_status := 'pending_admin_approval';
    END IF;
  ELSIF v_req.id IS NOT NULL THEN
    v_approval_status := v_req.status;
    IF v_req.status = 'rejected' THEN
      v_access_status := 'rejected';
      v_disabled_reason := COALESCE(v_req.admin_note, 'Request rejected by admin');
    ELSIF v_req.status = 'pending_payment' THEN
      v_access_status := 'pending_payment';
    ELSIF v_req.status IN ('pending', 'pending_admin_approval') THEN
      v_access_status := 'pending_admin_approval';
    ELSIF v_req.status IN ('approved', 'converted_to_access') THEN
      v_access_status := 'active';
      v_payment_status := 'paid';
    END IF;
  ELSE
    v_access_status := 'no_package';
  END IF;

  -- Signal and execution flags
  IF v_access_status = 'active' THEN
    IF v_pkg_slug IN ('crypto_signal_room', 'crypto_personal_bot', 'forex_mt5_personal_bot', 'forex_mt5_prop_bot') THEN
      v_signal_enabled := true;
    END IF;
    -- No live execution unless explicitly configured
    v_exec_enabled := false; 
  END IF;

  RETURN QUERY SELECT
    p_user_id,
    v_pkg_id,
    COALESCE(v_pkg_slug, ''),
    COALESCE(v_pkg_name, ''),
    v_access_status,
    v_payment_status,
    v_approval_status,
    v_signal_enabled,
    v_exec_enabled,
    v_tg_status,
    v_sub.starts_at,
    v_sub.expires_at,
    v_disabled_reason;
END;
$$;
revoke all on function public.get_customer_access_state(uuid) from public,anon,authenticated;
grant execute on function public.get_customer_access_state(uuid) to authenticated,service_role;

-- The admin Performance screen retains its existing bounded reset contract.
-- A missing auth.uid() previously skipped the admin guard and allowed anonymous
-- deletion. Change only authorization; never execute this maintenance here.
CREATE OR REPLACE FUNCTION public.admin_reset_trading_history_batch(
  p_batch_size integer DEFAULT 25,
  p_until_empty boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  batch_size integer := greatest(1, least(coalesce(p_batch_size, 25), 25));
  deleted integer := 0;
  step_name text := 'complete';
  status_text text := 'complete';

  has_eel_signal_id boolean := false;
  has_eel_execution_order_id boolean := false;
  has_eel_execution_id boolean := false;
  linked_log_predicate text := 'false';

  rem_signals integer := 0;
  rem_telegram_deliveries_linked integer := 0;
  rem_execution_orders_linked integer := 0;
  rem_signal_updates integer := 0;
  rem_signal_outcomes integer := 0;
  rem_strategy_candidates integer := 0;
  rem_rejected_setups integer := 0;
  rem_execution_event_logs_linked integer := 0;
  total_remaining integer := 0;
BEGIN
  IF NOT coalesce(public.legacy_runtime_report_authorized(),false) THEN
    RAISE EXCEPTION 'admin_reset_trading_history_batch is admin-only'
      USING ERRCODE = '42501';
  END IF;

  PERFORM set_config('lock_timeout', '5s', true);

  IF to_regclass('public.execution_event_logs') IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM pg_attribute
      WHERE attrelid = 'public.execution_event_logs'::regclass AND attname = 'signal_id' AND NOT attisdropped
    ) INTO has_eel_signal_id;
    SELECT EXISTS (
      SELECT 1 FROM pg_attribute
      WHERE attrelid = 'public.execution_event_logs'::regclass AND attname = 'execution_order_id' AND NOT attisdropped
    ) INTO has_eel_execution_order_id;
    SELECT EXISTS (
      SELECT 1 FROM pg_attribute
      WHERE attrelid = 'public.execution_event_logs'::regclass AND attname = 'execution_id' AND NOT attisdropped
    ) INTO has_eel_execution_id;

    linked_log_predicate := concat_ws(' OR ',
      CASE WHEN has_eel_signal_id AND to_regclass('public.signals') IS NOT NULL
        THEN 'EXISTS (SELECT 1 FROM public.signals s WHERE s.id = eel.signal_id)' END,
      CASE WHEN has_eel_execution_order_id AND to_regclass('public.execution_orders') IS NOT NULL
        THEN 'EXISTS (SELECT 1 FROM public.execution_orders eo WHERE eo.id = eel.execution_order_id AND eo.signal_id IS NOT NULL)' END,
      CASE WHEN has_eel_execution_id AND to_regclass('public.execution_orders') IS NOT NULL
        THEN 'EXISTS (SELECT 1 FROM public.execution_orders eo WHERE eo.id = eel.execution_id AND eo.signal_id IS NOT NULL)' END,
      'false'
    );
  END IF;

  -- Delete at most one dependency group per call, in strict child-first order.
  IF to_regclass('public.telegram_deliveries') IS NOT NULL AND to_regclass('public.signals') IS NOT NULL THEN
    WITH doomed AS (
      SELECT td.ctid
      FROM public.telegram_deliveries td
      WHERE td.signal_id IS NOT NULL
        AND EXISTS (SELECT 1 FROM public.signals s WHERE s.id = td.signal_id)
      LIMIT batch_size
    )
    DELETE FROM public.telegram_deliveries target
    WHERE target.ctid IN (SELECT ctid FROM doomed);
    GET DIAGNOSTICS deleted = ROW_COUNT;
    IF deleted > 0 THEN
      step_name := 'telegram_deliveries';
      status_text := 'deleted';
    END IF;
  END IF;

  IF deleted = 0 AND to_regclass('public.execution_event_logs') IS NOT NULL THEN
    EXECUTE format(
      'WITH doomed AS (
         SELECT eel.ctid
         FROM public.execution_event_logs eel
         WHERE %s
         LIMIT %s
       )
       DELETE FROM public.execution_event_logs target
       WHERE target.ctid IN (SELECT ctid FROM doomed)',
      linked_log_predicate,
      batch_size
    );
    GET DIAGNOSTICS deleted = ROW_COUNT;
    IF deleted > 0 THEN
      step_name := 'execution_event_logs';
      status_text := 'deleted';
    END IF;
  END IF;

  IF deleted = 0 AND to_regclass('public.execution_orders') IS NOT NULL THEN
    WITH doomed AS (
      SELECT ctid FROM public.execution_orders
      WHERE signal_id IS NOT NULL
      LIMIT batch_size
    )
    DELETE FROM public.execution_orders target
    WHERE target.ctid IN (SELECT ctid FROM doomed);
    GET DIAGNOSTICS deleted = ROW_COUNT;
    IF deleted > 0 THEN
      step_name := 'execution_orders';
      status_text := 'deleted';
    END IF;
  END IF;

  IF deleted = 0 AND to_regclass('public.signal_updates') IS NOT NULL THEN
    WITH doomed AS (SELECT ctid FROM public.signal_updates LIMIT batch_size)
    DELETE FROM public.signal_updates target
    WHERE target.ctid IN (SELECT ctid FROM doomed);
    GET DIAGNOSTICS deleted = ROW_COUNT;
    IF deleted > 0 THEN
      step_name := 'signal_updates';
      status_text := 'deleted';
    END IF;
  END IF;

  IF deleted = 0 AND to_regclass('public.signal_outcomes') IS NOT NULL THEN
    WITH doomed AS (SELECT ctid FROM public.signal_outcomes LIMIT batch_size)
    DELETE FROM public.signal_outcomes target
    WHERE target.ctid IN (SELECT ctid FROM doomed);
    GET DIAGNOSTICS deleted = ROW_COUNT;
    IF deleted > 0 THEN
      step_name := 'signal_outcomes';
      status_text := 'deleted';
    END IF;
  END IF;

  IF deleted = 0 AND to_regclass('public.signals') IS NOT NULL THEN
    WITH doomed AS (SELECT ctid FROM public.signals LIMIT batch_size)
    DELETE FROM public.signals target
    WHERE target.ctid IN (SELECT ctid FROM doomed);
    GET DIAGNOSTICS deleted = ROW_COUNT;
    IF deleted > 0 THEN
      step_name := 'signals';
      status_text := 'deleted';
    END IF;
  END IF;

  IF deleted = 0 AND to_regclass('public.strategy_candidates') IS NOT NULL THEN
    WITH doomed AS (SELECT ctid FROM public.strategy_candidates LIMIT batch_size)
    DELETE FROM public.strategy_candidates target
    WHERE target.ctid IN (SELECT ctid FROM doomed);
    GET DIAGNOSTICS deleted = ROW_COUNT;
    IF deleted > 0 THEN
      step_name := 'strategy_candidates';
      status_text := 'deleted';
    END IF;
  END IF;

  IF deleted = 0 AND to_regclass('public.rejected_setups') IS NOT NULL THEN
    WITH doomed AS (SELECT ctid FROM public.rejected_setups LIMIT batch_size)
    DELETE FROM public.rejected_setups target
    WHERE target.ctid IN (SELECT ctid FROM doomed);
    GET DIAGNOSTICS deleted = ROW_COUNT;
    IF deleted > 0 THEN
      step_name := 'rejected_setups';
      status_text := 'deleted';
    END IF;
  END IF;

  -- Bounded remaining probes: each count stops after batch_size + 1 rows, enough
  -- to prove zero/success without global COUNT(*) scans on large history tables.
  IF to_regclass('public.signals') IS NOT NULL THEN
    SELECT count(*)::integer INTO rem_signals
    FROM (SELECT 1 FROM public.signals LIMIT batch_size + 1) remaining;
  END IF;

  IF to_regclass('public.telegram_deliveries') IS NOT NULL AND to_regclass('public.signals') IS NOT NULL THEN
    SELECT count(*)::integer INTO rem_telegram_deliveries_linked
    FROM (
      SELECT 1
      FROM public.telegram_deliveries td
      WHERE td.signal_id IS NOT NULL
        AND EXISTS (SELECT 1 FROM public.signals s WHERE s.id = td.signal_id)
      LIMIT batch_size + 1
    ) remaining;
  END IF;

  IF to_regclass('public.execution_orders') IS NOT NULL THEN
    SELECT count(*)::integer INTO rem_execution_orders_linked
    FROM (SELECT 1 FROM public.execution_orders WHERE signal_id IS NOT NULL LIMIT batch_size + 1) remaining;
  END IF;

  IF to_regclass('public.signal_updates') IS NOT NULL THEN
    SELECT count(*)::integer INTO rem_signal_updates
    FROM (SELECT 1 FROM public.signal_updates LIMIT batch_size + 1) remaining;
  END IF;

  IF to_regclass('public.signal_outcomes') IS NOT NULL THEN
    SELECT count(*)::integer INTO rem_signal_outcomes
    FROM (SELECT 1 FROM public.signal_outcomes LIMIT batch_size + 1) remaining;
  END IF;

  IF to_regclass('public.strategy_candidates') IS NOT NULL THEN
    SELECT count(*)::integer INTO rem_strategy_candidates
    FROM (SELECT 1 FROM public.strategy_candidates LIMIT batch_size + 1) remaining;
  END IF;

  IF to_regclass('public.rejected_setups') IS NOT NULL THEN
    SELECT count(*)::integer INTO rem_rejected_setups
    FROM (SELECT 1 FROM public.rejected_setups LIMIT batch_size + 1) remaining;
  END IF;

  IF to_regclass('public.execution_event_logs') IS NOT NULL THEN
    EXECUTE format(
      'SELECT count(*)::integer
       FROM (
         SELECT 1 FROM public.execution_event_logs eel WHERE %s LIMIT %s
       ) remaining',
      linked_log_predicate,
      batch_size + 1
    ) INTO rem_execution_event_logs_linked;
  END IF;

  total_remaining := rem_signals + rem_telegram_deliveries_linked + rem_execution_orders_linked +
    rem_signal_updates + rem_signal_outcomes + rem_strategy_candidates + rem_rejected_setups +
    rem_execution_event_logs_linked;

  RETURN jsonb_build_object(
    'success', total_remaining = 0,
    'has_more', total_remaining > 0,
    'step', step_name,
    'deleted_count', deleted,
    'batch_size', batch_size,
    'until_empty_requested', p_until_empty,
    'remaining_counts_are_bounded', true,
    'remaining_count_cap', batch_size + 1,
    'deleted_counts', jsonb_build_object(
      step_name,
      jsonb_build_object('deleted_count', deleted, 'status', status_text)
    ),
    'remaining_counts', jsonb_build_object(
      'signals', rem_signals,
      'telegram_deliveries_linked_to_signals', rem_telegram_deliveries_linked,
      'execution_event_logs_linked', rem_execution_event_logs_linked,
      'execution_orders', rem_execution_orders_linked,
      'signal_updates', rem_signal_updates,
      'signal_outcomes', rem_signal_outcomes,
      'strategy_candidates', rem_strategy_candidates,
      'rejected_setups', rem_rejected_setups
    ),
    'reset_scope', 'performance_history_only',
    'preserved_tables', ARRAY[
      'scanner_runs','scanner_config','strategy_configs','execution_settings','candles','symbols',
      'telegram config','binance credentials','binance positions','binance orders',
      'profiles','customers','packages','subscriptions'
    ],
    'completed_at', now()
  );
END;
$$;
revoke all on function public.admin_reset_trading_history_batch(integer,boolean) from public,anon,authenticated;
grant execute on function public.admin_reset_trading_history_batch(integer,boolean) to authenticated,service_role;

commit;
