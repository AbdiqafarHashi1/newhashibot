begin;

-- This preparation is inert. Only the owner's explicit Start action enables
-- the one membership job after Telegram confirms its registered callback.
create table hashibot_private.signal_membership_setup(
 id integer primary key default 1 check(id=1),
 connection_revision integer not null,
 webhook_verified boolean not null default false,
 webhook_checked_at timestamptz not null default now()
);
alter table hashibot_private.signal_membership_setup enable row level security;
revoke all on hashibot_private.signal_membership_setup from public,anon,authenticated;

-- Resolve the current verified credential each time, instead of retaining a
-- copied worker token in an older installed cron command.
create function hashibot_private.dispatch_signal_membership() returns bigint
language plpgsql security definer set search_path='' as $$
declare values_json jsonb; request_id bigint;
begin
 select v.decrypted_secret::jsonb into values_json
 from hashibot_private.signal_service_connections c join vault.decrypted_secrets v on v.id=c.secret_id
 where c.service='TELEGRAM' and c.verified_revision=c.revision and c.verified_at is not null;
 if nullif(values_json->>'TELEGRAM_BOT_TOKEN','') is null or nullif(values_json->>'TELEGRAM_WORKER_SECRET','') is null then
  raise exception 'VERIFIED_TELEGRAM_CONNECTION_REQUIRED';end if;
 select net.http_post(
  url:='https://uqiwbzfcntlcyyewawfc.supabase.co/functions/v1/telegram-membership',
  headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||(values_json->>'TELEGRAM_WORKER_SECRET')),
  body:='{}'::jsonb,timeout_milliseconds:=90000) into request_id;
 return request_id;
end$$;
revoke all on function hashibot_private.dispatch_signal_membership() from public,anon,authenticated,service_role;

create function public.hashibot_signal_membership_status(p_actor uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c hashibot_private.signal_service_connections;s hashibot_private.signal_membership_setup;
 values_json jsonb; j record; job_count integer; rooms jsonb;
begin
 perform hashibot_private.assert_signal_admin(p_actor);
 select * into c from hashibot_private.signal_service_connections where service='TELEGRAM';
 if c.secret_id is not null then select decrypted_secret::jsonb into values_json from vault.decrypted_secrets where id=c.secret_id;end if;
 select * into s from hashibot_private.signal_membership_setup where id=1;
 select count(*) into job_count from cron.job where jobname='hashibot_telegram_membership_1m';
 select jobid,active,schedule,command into j from cron.job where jobname='hashibot_telegram_membership_1m' order by jobid limit 1;
 select coalesce(jsonb_agg(jsonb_build_object('audience',audience,'configured',nullif(chat_id,'') is not null,
  'ready',enabled and nullif(chat_id,'') is not null and bot_permission_verified_at is not null) order by audience),'[]'::jsonb)
 into rooms from public.telegram_audience_configuration where audience in('FREE','VIP_CRYPTO','VIP_FOREX_GOLD');
 return jsonb_build_object('state','OK','observed_at',clock_timestamp(),'connection_revision',coalesce(c.revision,0),
  'connection_verified',coalesce(c.verified_revision=c.revision and c.verified_at is not null,false),
  'worker_configured',nullif(values_json->>'TELEGRAM_WORKER_SECRET','') is not null,
  'webhook_configured',nullif(values_json->>'TELEGRAM_WEBHOOK_SECRET','') is not null,
  'webhook_verified',coalesce(s.connection_revision=c.revision and s.webhook_verified,false),
  'webhook_checked_at',case when s.connection_revision=c.revision then s.webhook_checked_at else null end,
  'job',jsonb_build_object('installed',job_count=1,'duplicate',job_count>1,'active',coalesce(j.active,false),
   'cadence',j.schedule,'authorization_current',coalesce(job_count=1 and j.command='select hashibot_private.dispatch_signal_membership();'
    and c.verified_revision=c.revision and c.verified_at is not null,false)),
  'audiences',rooms);
end$$;

create function public.prepare_hashibot_signal_membership(p_actor uuid,p_expected_revision integer) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c hashibot_private.signal_service_connections; values_json jsonb; job_id bigint; job_count integer;
begin
 perform hashibot_private.assert_signal_admin(p_actor);
 perform pg_advisory_xact_lock(hashtext('HASHIBOT_SIGNAL_CONNECTION:TELEGRAM'));
 perform pg_advisory_xact_lock(hashtext('HASHIBOT_SIGNAL_MEMBERSHIP_SCHEDULE'));
 select * into c from hashibot_private.signal_service_connections where service='TELEGRAM' for update;
 if c.revision is distinct from p_expected_revision then raise exception 'SIGNAL_CONNECTION_CHANGED_RELOAD_REQUIRED';end if;
 if c.service is null or c.verified_revision is distinct from c.revision or c.verified_at is null then raise exception 'VERIFIED_TELEGRAM_CONNECTION_REQUIRED';end if;
 select decrypted_secret::jsonb into values_json from vault.decrypted_secrets where id=c.secret_id;
 if nullif(values_json->>'TELEGRAM_WORKER_SECRET','') is null or nullif(values_json->>'TELEGRAM_WEBHOOK_SECRET','') is null then raise exception 'SIGNAL_MEMBERSHIP_SECRETS_REQUIRED';end if;
 select count(*) into job_count from cron.job where jobname='hashibot_telegram_membership_1m';
 if job_count>1 then raise exception 'ONE_MEMBERSHIP_JOB_REQUIRED';end if;
 select jobid into job_id from cron.job where jobname='hashibot_telegram_membership_1m';
 if job_id is null then select cron.schedule('hashibot_telegram_membership_1m','* * * * *','select hashibot_private.dispatch_signal_membership();') into job_id;
 else perform cron.alter_job(job_id,schedule:='* * * * *',command:='select hashibot_private.dispatch_signal_membership();',active:=false);end if;
 perform cron.alter_job(job_id,active:=false);
 insert into public.telegram_hub_audit(actor_id,action,audience,details) values(p_actor,'MEMBERSHIP_PREPARED_PAUSED','ADMIN',jsonb_build_object('connection_revision',c.revision));
 return public.hashibot_signal_membership_status(p_actor);
end$$;

create function public.record_hashibot_membership_webhook(p_actor uuid,p_expected_revision integer,p_verified boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c hashibot_private.signal_service_connections;
begin
 perform hashibot_private.assert_signal_admin(p_actor);
 perform pg_advisory_xact_lock(hashtext('HASHIBOT_SIGNAL_CONNECTION:TELEGRAM'));
 select * into c from hashibot_private.signal_service_connections where service='TELEGRAM' for update;
 if c.revision is distinct from p_expected_revision or c.service is null then raise exception 'SIGNAL_CONNECTION_CHANGED_RELOAD_REQUIRED';end if;
 if c.verified_revision is distinct from c.revision or p_verified is null then raise exception 'VERIFIED_TELEGRAM_CONNECTION_REQUIRED';end if;
 insert into hashibot_private.signal_membership_setup(id,connection_revision,webhook_verified,webhook_checked_at)
 values(1,c.revision,p_verified,clock_timestamp()) on conflict(id) do update set connection_revision=excluded.connection_revision,
  webhook_verified=excluded.webhook_verified,webhook_checked_at=excluded.webhook_checked_at;
 return public.hashibot_signal_membership_status(p_actor);
end$$;

create function public.control_hashibot_signal_membership(p_actor uuid,p_expected_revision integer,p_enabled boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c hashibot_private.signal_service_connections;j record;
begin
 perform hashibot_private.assert_signal_admin(p_actor);
 perform pg_advisory_xact_lock(hashtext('HASHIBOT_SIGNAL_CONNECTION:TELEGRAM'));
 perform pg_advisory_xact_lock(hashtext('HASHIBOT_SIGNAL_MEMBERSHIP_SCHEDULE'));
 select * into c from hashibot_private.signal_service_connections where service='TELEGRAM' for update;
 if coalesce(c.revision,0) is distinct from p_expected_revision or p_enabled is null then raise exception 'SIGNAL_CONNECTION_CHANGED_RELOAD_REQUIRED';end if;
 if (select count(*) from cron.job where jobname='hashibot_telegram_membership_1m')<>1 then raise exception 'ONE_MEMBERSHIP_JOB_REQUIRED';end if;
 select jobid,command,schedule into j from cron.job where jobname='hashibot_telegram_membership_1m';
 if p_enabled then
  if c.service is null or c.verified_revision is distinct from c.revision or c.verified_at is null then raise exception 'VERIFIED_TELEGRAM_CONNECTION_REQUIRED';end if;
  if j.command<>'select hashibot_private.dispatch_signal_membership();' or j.schedule<>'* * * * *' then raise exception 'PREPARE_MEMBERSHIP_SERVICE_FIRST';end if;
  if not exists(select 1 from hashibot_private.signal_membership_setup where id=1 and connection_revision=c.revision and webhook_verified
   and webhook_checked_at>clock_timestamp()-interval '2 minutes') then raise exception 'CURRENT_MEMBERSHIP_WEBHOOK_PROOF_REQUIRED';end if;
  if not exists(select 1 from public.telegram_audience_configuration where audience in('FREE','VIP_CRYPTO','VIP_FOREX_GOLD')
   and enabled and nullif(chat_id,'') is not null and bot_permission_verified_at is not null) then raise exception 'VERIFIED_ENABLED_CUSTOMER_CHANNEL_REQUIRED';end if;
 end if;
 perform cron.alter_job(j.jobid,active:=p_enabled);
 insert into public.telegram_hub_audit(actor_id,action,audience,details) values(p_actor,case when p_enabled then 'MEMBERSHIP_STARTED' else 'MEMBERSHIP_PAUSED' end,'ADMIN',jsonb_build_object('connection_revision',coalesce(c.revision,0)));
 return public.hashibot_signal_membership_status(p_actor);
end$$;

revoke all on function public.hashibot_signal_membership_status(uuid),public.prepare_hashibot_signal_membership(uuid,integer),
 public.record_hashibot_membership_webhook(uuid,integer,boolean),public.control_hashibot_signal_membership(uuid,integer,boolean) from public,anon,authenticated;
grant execute on function public.hashibot_signal_membership_status(uuid),public.prepare_hashibot_signal_membership(uuid,integer),
 public.record_hashibot_membership_webhook(uuid,integer,boolean),public.control_hashibot_signal_membership(uuid,integer,boolean) to service_role;

-- A linked Free customer must be able to recover a ten-minute invitation.
-- The ordinary VIP sweep does not cover Free and ACTION_REQUIRED is not claimed.
create function public.request_hashibot_telegram_invitations() returns jsonb
language plpgsql security definer set search_path='' as $$
declare customer uuid:=auth.uid(); e record; queued integer:=0; waiting integer:=0; changed integer; eligible integer:=0; t timestamptz:=clock_timestamp();
begin
 if auth.role() is distinct from 'authenticated' or customer is null or not exists(
  select 1 from public.hashibot_profiles p join auth.users u on u.id=p.id where p.id=customer
   and u.email_confirmed_at is not null and u.deleted_at is null and (u.banned_until is null or u.banned_until<=t)) then raise exception 'HASHIBOT_ACCOUNT_REQUIRED';end if;
 perform pg_advisory_xact_lock(hashtextextended('hashibot-invitation-request:'||customer::text,0));
 if not exists(select 1 from public.telegram_links where user_id=customer and telegram_user_id is not null) then raise exception 'TELEGRAM_IDENTITY_NOT_LINKED';end if;
 for e in select distinct on(c.audience) ent.id,ent.product_code,ent.updated_at,c.audience
  from public.phase_h_entitlements ent join public.telegram_audience_configuration c on c.product_code=ent.product_code
  where ent.customer_id=customer and ent.product_code in('FREE_SIGNALS','VIP_SIGNALS') and ent.state in('ACTIVE','TRIAL','GRACE')
   and ent.revoked_at is null and (ent.valid_from is null or ent.valid_from<=t) and (ent.valid_until>t or ent.product_code='FREE_SIGNALS' and ent.valid_until is null)
   and c.enabled and nullif(c.chat_id,'') is not null and c.bot_permission_verified_at is not null
   and (ent.product_code='FREE_SIGNALS' and c.audience='FREE' or ent.product_code='VIP_SIGNALS' and c.audience in('VIP_CRYPTO','VIP_FOREX_GOLD')
     and public.has_product_entitlement(customer,'crypto_signal_room',t))
  order by c.audience,ent.valid_from desc,ent.id
 loop
  eligible:=eligible+1;
  if exists(select 1 from public.telegram_fulfillment_requests where customer_id=customer and audience=e.audience
   and action in('ADD','RESTORE') and (status in('PENDING','CLAIMED','FAILED','READY_FOR_CONFIGURATION') or created_at>t-interval '10 minutes')) then waiting:=waiting+1;continue;end if;
  insert into public.telegram_fulfillment_requests(customer_id,entitlement_id,access_type,audience,action,idempotency_key,entitlement_version)
  values(customer,e.id,e.product_code,e.audience,'RESTORE','hashibot:invite-retry:'||e.id||':'||e.audience||':'||floor(extract(epoch from t)/600)::text,e.updated_at)
  on conflict(idempotency_key) do nothing;
  get diagnostics changed=row_count;queued:=queued+changed;
 end loop;
 insert into public.commerce_audit_events(customer_id,event_type,safe_metadata) values(customer,'TELEGRAM_INVITATIONS_REQUESTED',jsonb_build_object('queued',queued,'waiting',waiting));
 return jsonb_build_object('state',case when queued>0 then 'QUEUED' when waiting>0 then 'ALREADY_PENDING' else 'NO_ELIGIBLE_CHANNEL' end,'queued',queued,'waiting',waiting,'eligible',eligible);
end$$;
revoke all on function public.request_hashibot_telegram_invitations() from public,anon,service_role;
grant execute on function public.request_hashibot_telegram_invitations() to authenticated;

commit;
