-- Five observed restored tables lacked RLS and inherited anonymous/authenticated
-- ALL grants. Keep their actual server writers and administrator read access.
-- No data, settings, schedules, credentials or payment/trade records are changed.
do $$
declare target text;relation_id oid;column_names text;policy_name text:='restored_operator_admin_read';
begin
 foreach target in array array['free_channel_publications','telegram_campaign_logs',
  'hashibot_cron_consolidation_backup','hashibot_scheduler_jobs','hashibot_scheduler_runs'] loop
  relation_id:=to_regclass('public.'||quote_ident(target));
  if relation_id is null then continue;end if; -- Three scheduler tables are restored-only.
  if not exists(select 1 from pg_class where oid=relation_id and relkind in('r','p')) then
   raise exception 'RESTORED_OPERATOR_TABLE_TYPE_CHANGED: %',target;
  end if;
  -- No policy exists in the captured restored state or pending automatic source.
  -- An unreviewed policy must not silently widen this narrowly scoped repair.
  if exists(select 1 from pg_policy where polrelid=relation_id and polname<>policy_name) then
   raise exception 'RESTORED_OPERATOR_POLICY_REVIEW_REQUIRED: %',target;
  end if;
  execute format('alter table public.%I enable row level security',target);
  execute format('revoke all on table public.%I from public,anon,authenticated,service_role',target);
  select string_agg(quote_ident(attname),',' order by attnum) into column_names
   from pg_attribute where attrelid=relation_id and attnum>0 and not attisdropped;
  -- Table revocation does not remove independently granted column privileges.
  execute format('revoke select(%1$s),insert(%1$s),update(%1$s),references(%1$s) on public.%2$I from public,anon,authenticated,service_role',column_names,target);
  execute format('drop policy if exists %I on public.%I',policy_name,target);
  execute format('create policy %I on public.%I for select to authenticated using((select public.is_admin()))',policy_name,target);
  if target='hashibot_cron_consolidation_backup' then
   -- The command column can contain old authorization headers. No browser caller
   -- needs it. Owner SQL and the trusted maintenance worker retain source proof.
   execute 'grant select(migration_id,backed_up_at,jobid,jobname,schedule,active) on public.hashibot_cron_consolidation_backup to authenticated';
   execute 'grant select on public.hashibot_cron_consolidation_backup to service_role';
  else
   execute format('grant select on public.%I to authenticated,service_role',target);
   if target in('free_channel_publications','telegram_campaign_logs') then
    -- telegram-free-publisher / telegram-incentive-engine append and read receipts.
    execute format('grant insert on public.%I to service_role',target);
   elsif target='hashibot_scheduler_runs' then
    execute 'grant insert,update on public.hashibot_scheduler_runs to service_role';
   end if;
  end if;
 end loop;
end$$;

-- Eight advisor findings were checked against pg_index, pg_constraint and source.
-- Only the non-constraint copies below may be removed. Index names are not used
-- by application queries or ON CONSTRAINT calls. Keepers retain identical lookup
-- or uniqueness semantics; no inference is made from reset usage statistics.
do $$
declare pair record;drop_id oid;keep_id oid;expected_table oid;equivalent boolean;
begin
 for pair in select * from(values
  ('customer_subscriptions','idx_customer_subscriptions_access_status','idx_customer_subscriptions_access'),
  ('customer_subscriptions','idx_customer_subscriptions_payment_status','idx_customer_subscriptions_payment'),
  ('execution_event_logs','execution_event_logs_execution_id_idx','execution_event_logs_execution_created_idx'),
  ('mt5_account_snapshots','mt5_snapshots_account_captured_idx','mt5_snapshots_account_time_idx'),
  ('mt5_accounts','mt5_accounts_owner_identity_uidx','mt5_accounts_user_id_broker_server_account_number_hash_key'),
  ('runtime_event_idempotency','runtime_event_idempotency_key_unique','runtime_event_idempotency_pkey'),
  ('runtime_incidents','runtime_incidents_fingerprint_unique','runtime_incidents_pkey'),
  ('runtime_worker_leases','runtime_worker_leases_lease_name_unique','runtime_worker_leases_pkey')
 ) as approved(table_name,drop_name,keep_name) loop
  drop_id:=to_regclass('public.'||quote_ident(pair.drop_name));
  keep_id:=to_regclass('public.'||quote_ident(pair.keep_name));
  expected_table:=to_regclass('public.'||quote_ident(pair.table_name));
  if drop_id is null or keep_id is null or expected_table is null then continue;end if;
  select a.indrelid=expected_table and b.indrelid=expected_table
   and ac.relkind='i' and bc.relkind='i' and ac.relam=bc.relam
   and a.indisvalid and a.indisready and b.indisvalid and b.indisready
   and not a.indisprimary and not a.indisexclusion and not a.indisreplident and not a.indisclustered
   and a.indisunique=b.indisunique and a.indimmediate=b.indimmediate
   and a.indnkeyatts=b.indnkeyatts and a.indnatts=b.indnatts
   and a.indkey=b.indkey and a.indcollation=b.indcollation and a.indclass=b.indclass and a.indoption=b.indoption
   and a.indnullsnotdistinct=b.indnullsnotdistinct
   and a.indexprs::text is not distinct from b.indexprs::text
   and a.indpred::text is not distinct from b.indpred::text
   and not exists(select 1 from pg_constraint c where c.conindid=a.indexrelid)
  into equivalent from pg_index a join pg_class ac on ac.oid=a.indexrelid
   join pg_index b on b.indexrelid=keep_id join pg_class bc on bc.oid=b.indexrelid
   where a.indexrelid=drop_id;
  if coalesce(equivalent,false) then
   -- No CASCADE: an unexpected dependency aborts rather than losing coverage.
   execute format('drop index public.%I restrict',pair.drop_name);
  end if;
 end loop;
end$$;
