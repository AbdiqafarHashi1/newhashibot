-- Optional, source-backed lifecycle photos. Text publication is authoritative and independent.
-- Installation does not enable media, send a photo, or backfill old message receipts.
create schema if not exists hashibot_private;
revoke all on schema hashibot_private from public;
grant usage on schema hashibot_private to authenticated,service_role;

create table public.subscriber_media_settings (
 id boolean primary key default true check(id), enabled boolean not null default false,
 updated_at timestamptz not null default now(), updated_by uuid references auth.users(id)
);
insert into public.subscriber_media_settings(id,enabled) values(true,false);
alter table public.subscriber_media_settings enable row level security;
revoke all on public.subscriber_media_settings from public,anon,authenticated;
grant select on public.subscriber_media_settings to authenticated;
grant select,update on public.subscriber_media_settings to service_role;
create policy subscriber_media_settings_admin_read on public.subscriber_media_settings
 for select to authenticated using(public.is_admin());

create function hashibot_private.set_subscriber_media_enabled(p_enabled boolean)
returns public.subscriber_media_settings language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare result public.subscriber_media_settings;
begin
 if auth.uid() is null or not public.is_admin() then raise exception 'ADMIN_REQUIRED';end if;
 if p_enabled is null then raise exception 'MEDIA_SETTING_REQUIRED';end if;
 update public.subscriber_media_settings set enabled=p_enabled,updated_at=clock_timestamp(),updated_by=auth.uid()
  where id returning * into result;
 insert into public.telegram_hub_audit(actor_id,action,audience,details)
  values(auth.uid(),'SUBSCRIBER_MEDIA_SETTING','ALL',jsonb_build_object('enabled',p_enabled));
 return result;
end$$;
create function public.set_subscriber_media_enabled(p_enabled boolean)
returns public.subscriber_media_settings language sql security invoker set search_path='' as $$
 select hashibot_private.set_subscriber_media_enabled(p_enabled)
$$;
revoke all on function hashibot_private.set_subscriber_media_enabled(boolean),public.set_subscriber_media_enabled(boolean) from public,anon;
grant execute on function hashibot_private.set_subscriber_media_enabled(boolean),public.set_subscriber_media_enabled(boolean) to authenticated;

alter table public.canonical_telegram_delivery_parts add column telegram_chat_id text;
alter table public.signal_publication_work add column subscriber_media_error text;
comment on column public.canonical_telegram_delivery_parts.telegram_chat_id is 'Actual numeric Telegram response chat, never inferred from current channel configuration.';

create function hashibot_private.record_canonical_telegram_room(p_delivery_id uuid,p_message_id text,p_chat_id text)
returns void language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 if p_chat_id is null or p_chat_id!~'^-?[0-9]{1,20}$' or p_message_id is null or p_message_id!~'^[0-9]+$' then raise exception 'ACTUAL_TELEGRAM_RECEIPT_REQUIRED';end if;
 update public.canonical_telegram_delivery_parts set telegram_chat_id=p_chat_id
 where id=p_delivery_id and state='DELIVERED' and telegram_message_id=p_message_id
  and (telegram_chat_id is null or telegram_chat_id=p_chat_id);
 if not found then raise exception 'DELIVERED_TEXT_RECEIPT_MISMATCH';end if;
end$$;
create function public.record_canonical_telegram_room(p_delivery_id uuid,p_message_id text,p_chat_id text)
returns void language sql security invoker set search_path='' as $$
 select hashibot_private.record_canonical_telegram_room(p_delivery_id,p_message_id,p_chat_id)
$$;
revoke all on function hashibot_private.record_canonical_telegram_room(uuid,text,text),public.record_canonical_telegram_room(uuid,text,text) from public,anon,authenticated;
grant execute on function hashibot_private.record_canonical_telegram_room(uuid,text,text),public.record_canonical_telegram_room(uuid,text,text) to service_role;

create table public.subscriber_lifecycle_media (
 id uuid primary key default gen_random_uuid(),publication_work_id uuid not null unique references public.signal_publication_work(id),
 event_id uuid not null references public.canonical_lifecycle_events(id),parent_event_id uuid not null references public.canonical_lifecycle_events(id),
 destination text not null check(destination in('free','vip_crypto','vip_forex_gold')),
 telegram_chat_id text not null check(telegram_chat_id~'^-?[0-9]{1,20}$'),
 parent_delivery_id uuid not null references public.canonical_telegram_delivery_parts(id),
 text_delivery_id uuid not null references public.canonical_telegram_delivery_parts(id),
 parent_message_id text not null check(parent_message_id~'^[0-9]+$'),
 text_message_id text not null check(text_message_id~'^[0-9]+$'),
 source_snapshot jsonb not null,source_hash text not null check(source_hash~'^[a-f0-9]{64}$'),
 template_version text not null default 'lifecycle-png/v1' check(template_version='lifecycle-png/v1'),
 state text not null default 'PENDING' check(state in('PENDING','CLAIMED','SENDING','SENT','RETRY','UNCERTAIN','DEAD','SUPPRESSED')),
 attempt_count integer not null default 0,send_attempt_count integer not null default 0,
 next_attempt_at timestamptz not null default now(),expires_at timestamptz not null,
 lease_token uuid,lease_expires_at timestamptz,lease_owner text,
 artifact_bucket text check(artifact_bucket is null or artifact_bucket='phase-o-artifacts'),artifact_path text,
 artifact_sha256 text check(artifact_sha256 is null or artifact_sha256~'^[a-f0-9]{64}$'),
 telegram_message_id text,telegram_file_id text,telegram_file_unique_id text,received_chat_id text,received_parent_message_id text,
 last_error text,created_at timestamptz not null default now(),updated_at timestamptz not null default now(),sent_at timestamptz,
 unique(event_id,destination),
 check(state<>'SENT' or (telegram_message_id is not null and telegram_file_id is not null and telegram_file_unique_id is not null and received_chat_id=telegram_chat_id and received_parent_message_id=parent_message_id and artifact_sha256 is not null and sent_at is not null))
);
create index subscriber_media_pending on public.subscriber_lifecycle_media(next_attempt_at,created_at) where state in('PENDING','RETRY','CLAIMED','SENDING');
alter table public.subscriber_lifecycle_media enable row level security;
revoke all on public.subscriber_lifecycle_media from public,anon,authenticated;
grant select on public.subscriber_lifecycle_media to authenticated;
grant select,insert,update on public.subscriber_lifecycle_media to service_role;
create policy subscriber_media_admin_read on public.subscriber_lifecycle_media for select to authenticated using(public.is_admin());

create function hashibot_private.freeze_subscriber_media_source()
returns trigger language plpgsql set search_path=pg_catalog,public,pg_temp as $$
begin
 if (new.publication_work_id,new.event_id,new.parent_event_id,new.destination,new.telegram_chat_id,new.parent_delivery_id,new.text_delivery_id,new.parent_message_id,new.text_message_id,new.source_snapshot,new.source_hash,new.template_version,new.expires_at)
 is distinct from (old.publication_work_id,old.event_id,old.parent_event_id,old.destination,old.telegram_chat_id,old.parent_delivery_id,old.text_delivery_id,old.parent_message_id,old.text_message_id,old.source_snapshot,old.source_hash,old.template_version,old.expires_at)
 then raise exception 'IMMUTABLE_SUBSCRIBER_MEDIA_SOURCE';end if;
 if old.artifact_sha256 is not null and (new.artifact_sha256,new.artifact_path,new.artifact_bucket) is distinct from (old.artifact_sha256,old.artifact_path,old.artifact_bucket)
 then raise exception 'IMMUTABLE_SUBSCRIBER_MEDIA_ARTIFACT';end if;
 return new;
end$$;
revoke all on function hashibot_private.freeze_subscriber_media_source() from public,anon,authenticated;
create trigger subscriber_media_source_immutable before update on public.subscriber_lifecycle_media
 for each row execute function hashibot_private.freeze_subscriber_media_source();

-- Only successful essential text can enqueue a photo. Free has its own public-reference relation.
create function hashibot_private.enqueue_subscriber_lifecycle_media()
returns trigger language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare e public.canonical_lifecycle_events; parent public.canonical_lifecycle_events;
 text_part public.canonical_telegram_delivery_parts; parent_part public.canonical_telegram_delivery_parts; snapshot jsonb;
begin
 if new.status<>'sent' or old.status='sent' or new.entity_type<>'lifecycle_event' or new.customer_id is not null
  or new.destination not in('free','vip_crypto','vip_forex_gold') or new.event_type not in('VIP_FREE_SAMPLE','VIP_NATIVE_REFERENCE_RESULT','VIP_FX_REFERENCE_RESULT','VIP_CRYPTO_REFERENCE_OUTCOME','VIP_SPOT_MANAGEMENT')
  or not coalesce((select enabled from public.subscriber_media_settings where id),false) then return new;end if;
 select * into e from public.canonical_lifecycle_events where id=new.entity_id and event_type=new.event_type and event_version=new.event_version and customer_id is null;
 if not found or e.payload->>'outcome' is null or e.occurred_at<clock_timestamp()-interval '2 hours' or e.occurred_at>clock_timestamp()+interval '1 minute' then return new;end if;
 if new.destination='free' then
  if e.event_type<>'VIP_FREE_SAMPLE' or e.payload->>'kind' is distinct from 'RESULT' or e.event_key not like '%:FREE_RESULT'
   or coalesce(e.payload->>'reference','')!~'^[a-f0-9-]{12}$' or e.payload->>'outcome' not in('TP1','STOP','TIME','TIME_EXIT','TRAIL_STOP','REGIME_EXIT','UNRESOLVED') then return new;end if;
  select * into parent from public.canonical_lifecycle_events where event_key=left(e.event_key,-length(':FREE_RESULT'))||':FREE_PREVIEW'
   and event_type='VIP_FREE_SAMPLE' and payload->>'kind'='PREVIEW' and payload->>'symbol'=e.payload->>'symbol'
   and payload->>'reference'=e.payload->>'reference' and customer_id is null order by event_version desc limit 1;
 else
  if e.payload->>'channel' is distinct from new.destination or e.event_type='VIP_FREE_SAMPLE' or e.payload->>'outcome' not in('TP1','TP2','STOP','RUNNER_STOP','TRAIL_STOP','TRAIL_UPDATE','TIME_EXIT','TIME','REGIME_EXIT') then return new;end if;
  select * into parent from public.canonical_lifecycle_events where event_key=(e.payload->>'setup_id')||':CONFIRMED' and event_type='VIP_CONDITIONAL'
   and payload->>'channel'=new.destination and payload->'lifecycle'->>'parent_conditional_id'=e.payload->>'setup_id'
   and payload->'lifecycle'->>'signal_status'='CONFIRMED' and customer_id is null order by event_version desc limit 1;
 end if;
 if not found then return new;end if;
 select * into text_part from public.canonical_telegram_delivery_parts where publication_work_id=new.id and message_part=0 and state='DELIVERED'
  and telegram_chat_id~'^-?[0-9]{1,20}$' and telegram_message_id~'^[0-9]+$';
 if not found then return new;end if;
 select d.* into parent_part from public.canonical_telegram_delivery_parts d join public.signal_publication_work w on w.id=d.publication_work_id
  where w.entity_type='lifecycle_event' and w.entity_id=parent.id and w.event_version=parent.event_version and w.destination=new.destination and w.status='sent'
  and d.message_part=0 and d.state='DELIVERED' and d.telegram_chat_id=text_part.telegram_chat_id and d.telegram_message_id~'^[0-9]+$'
  order by d.created_at limit 1;
 if not found then return new;end if;
 snapshot:=jsonb_build_object('event',jsonb_build_object('id',e.id,'event_key',e.event_key,'event_type',e.event_type,'event_version',e.event_version,'occurred_at',e.occurred_at,'payload',e.payload),
  'parent',jsonb_build_object('id',parent.id,'event_key',parent.event_key,'event_type',parent.event_type,'event_version',parent.event_version,'occurred_at',parent.occurred_at,'payload',parent.payload));
 insert into public.subscriber_lifecycle_media(publication_work_id,event_id,parent_event_id,destination,telegram_chat_id,parent_delivery_id,text_delivery_id,parent_message_id,text_message_id,source_snapshot,source_hash,expires_at)
 values(new.id,e.id,parent.id,new.destination,text_part.telegram_chat_id,parent_part.id,text_part.id,parent_part.telegram_message_id,text_part.telegram_message_id,snapshot,encode(sha256(convert_to(snapshot::text,'UTF8')),'hex'),e.occurred_at+interval '2 hours')
 on conflict do nothing;
 return new;
exception when others then
 -- Optional work must not roll back text receipts or cause a duplicate text send.
 update public.signal_publication_work set subscriber_media_error='MEDIA_ENQUEUE_FAILED:'||sqlstate where id=new.id;
 return new;
end$$;
revoke all on function hashibot_private.enqueue_subscriber_lifecycle_media() from public,anon,authenticated;
create trigger enqueue_subscriber_lifecycle_media after update of status on public.signal_publication_work
 for each row when(new.status='sent' and old.status is distinct from new.status) execute function hashibot_private.enqueue_subscriber_lifecycle_media();

create function hashibot_private.claim_subscriber_lifecycle_media(p_worker text,p_limit integer default 1)
returns setof public.subscriber_lifecycle_media language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 if nullif(trim(p_worker),'') is null or p_limit is null or p_limit not between 1 and 3 then raise exception 'BOUNDED_MEDIA_CLAIM_REQUIRED';end if;
 -- A sender that crashed after dispatch might already have posted. Never reclaim it.
 update public.subscriber_lifecycle_media set state='UNCERTAIN',last_error='SEND_LEASE_EXPIRED_RECONCILIATION_REQUIRED',lease_token=null,lease_expires_at=null,updated_at=clock_timestamp()
 where state='SENDING' and lease_expires_at<=clock_timestamp();
 update public.subscriber_lifecycle_media set state='SUPPRESSED',last_error='MEDIA_EXPIRED',lease_token=null,lease_expires_at=null,updated_at=clock_timestamp()
 where state in('PENDING','RETRY','CLAIMED') and expires_at<=clock_timestamp();
 update public.subscriber_lifecycle_media set state='DEAD',last_error='MEDIA_ATTEMPTS_EXHAUSTED',lease_token=null,lease_expires_at=null,updated_at=clock_timestamp()
 where state in('PENDING','RETRY','CLAIMED') and attempt_count>=5 and (lease_expires_at is null or lease_expires_at<=clock_timestamp());
 if not coalesce((select enabled from public.subscriber_media_settings where id),false) then return;end if;
 return query with selected as (
  select id from public.subscriber_lifecycle_media where
   (state in('PENDING','RETRY') and next_attempt_at<=clock_timestamp() or state='CLAIMED' and lease_expires_at<=clock_timestamp())
   and expires_at>clock_timestamp() and attempt_count<5 order by created_at for update skip locked limit p_limit
 ) update public.subscriber_lifecycle_media m set state='CLAIMED',lease_token=gen_random_uuid(),lease_owner=left(p_worker,120),
  lease_expires_at=clock_timestamp()+interval '60 seconds',attempt_count=attempt_count+1,updated_at=clock_timestamp()
 from selected s where m.id=s.id returning m.*;
end$$;
create function public.claim_subscriber_lifecycle_media(p_worker text,p_limit integer default 1)
returns setof public.subscriber_lifecycle_media language sql security invoker set search_path='' as $$
 select * from hashibot_private.claim_subscriber_lifecycle_media(p_worker,p_limit)
$$;

create function hashibot_private.begin_subscriber_media_send(p_id uuid,p_lease uuid,p_bucket text,p_path text,p_sha256 text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare m public.subscriber_lifecycle_media;reason text;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into m from public.subscriber_lifecycle_media where id=p_id for update;
 if not found or m.state<>'CLAIMED' or m.lease_token is distinct from p_lease or m.lease_expires_at<=clock_timestamp() then raise exception 'MEDIA_LEASE_LOST';end if;
 if not coalesce((select enabled from public.subscriber_media_settings where id),false) then reason:='MEDIA_DISABLED';
 elsif m.expires_at<=clock_timestamp() then reason:='MEDIA_EXPIRED';
 elsif not exists(select 1 from public.telegram_audience_configuration where audience=upper(m.destination) and enabled and bot_permission_verified_at is not null and chat_id=m.telegram_chat_id) then reason:='MEDIA_ROOM_CHANGED_OR_UNVERIFIED';
 elsif not exists(select 1 from public.canonical_telegram_delivery_parts where id=m.parent_delivery_id and state='DELIVERED' and telegram_chat_id=m.telegram_chat_id and telegram_message_id=m.parent_message_id)
  or not exists(select 1 from public.canonical_telegram_delivery_parts where id=m.text_delivery_id and state='DELIVERED' and telegram_chat_id=m.telegram_chat_id and telegram_message_id=m.text_message_id)
 then reason:='MEDIA_TEXT_RECEIPT_CHANGED';
 elsif not exists(select 1 from public.canonical_lifecycle_events where id=m.event_id and payload=m.source_snapshot->'event'->'payload' and event_version=(m.source_snapshot->'event'->>'event_version')::integer
   and event_key=m.source_snapshot->'event'->>'event_key' and event_type=m.source_snapshot->'event'->>'event_type' and occurred_at=(m.source_snapshot->'event'->>'occurred_at')::timestamptz)
  or not exists(select 1 from public.canonical_lifecycle_events where id=m.parent_event_id and payload=m.source_snapshot->'parent'->'payload' and event_version=(m.source_snapshot->'parent'->>'event_version')::integer
   and event_key=m.source_snapshot->'parent'->>'event_key' and event_type=m.source_snapshot->'parent'->>'event_type' and occurred_at=(m.source_snapshot->'parent'->>'occurred_at')::timestamptz)
  or exists(select 1 from public.canonical_lifecycle_events where event_key=m.source_snapshot->'event'->>'event_key' and event_version>(m.source_snapshot->'event'->>'event_version')::integer)
  or exists(select 1 from public.canonical_lifecycle_events where event_key=m.source_snapshot->'parent'->>'event_key' and event_version>(m.source_snapshot->'parent'->>'event_version')::integer)
 then reason:='MEDIA_SOURCE_SUPERSEDED';end if;
 if reason is not null then update public.subscriber_lifecycle_media set state='SUPPRESSED',last_error=reason,lease_token=null,lease_expires_at=null,updated_at=clock_timestamp() where id=m.id;return jsonb_build_object('allowed',false,'reason',reason);end if;
 if p_bucket is distinct from 'phase-o-artifacts' or p_sha256 is null or p_sha256!~'^[a-f0-9]{64}$'
  or p_path is distinct from 'subscriber-media/'||m.id||'/'||p_sha256||'.png' then raise exception 'IMMUTABLE_PNG_ARTIFACT_REQUIRED';end if;
 update public.subscriber_lifecycle_media set state='SENDING',send_attempt_count=send_attempt_count+1,artifact_bucket=p_bucket,artifact_path=p_path,artifact_sha256=p_sha256,updated_at=clock_timestamp() where id=m.id;
 return jsonb_build_object('allowed',true,'chat_id',m.telegram_chat_id,'parent_message_id',m.parent_message_id);
end$$;
create function public.begin_subscriber_media_send(p_id uuid,p_lease uuid,p_bucket text,p_path text,p_sha256 text)
returns jsonb language sql security invoker set search_path='' as $$
 select hashibot_private.begin_subscriber_media_send(p_id,p_lease,p_bucket,p_path,p_sha256)
$$;

create function hashibot_private.finish_subscriber_media(p_id uuid,p_lease uuid,p_state text,p_receipt jsonb default null,p_reason text default null,p_retry_at timestamptz default null)
returns void language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare m public.subscriber_lifecycle_media; new_state text;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into m from public.subscriber_lifecycle_media where id=p_id for update;
 if not found or m.lease_token is distinct from p_lease or m.state not in('CLAIMED','SENDING') then raise exception 'MEDIA_LEASE_LOST';end if;
 if p_state is null or p_state not in('SENT','RETRY','DEAD','UNCERTAIN') then raise exception 'INVALID_MEDIA_FINISH_STATE';end if;
 if p_state='SENT' and (m.state<>'SENDING' or coalesce(p_receipt->>'chat_id','')<>m.telegram_chat_id or coalesce(p_receipt->>'reply_to_message_id','')<>m.parent_message_id or coalesce(p_receipt->>'message_id','')!~'^[0-9]+$' or nullif(p_receipt->>'file_id','') is null or nullif(p_receipt->>'file_unique_id','') is null) then raise exception 'ACTUAL_PHOTO_RECEIPT_REQUIRED';end if;
 if p_state='UNCERTAIN' and m.state<>'SENDING' then raise exception 'MEDIA_NOT_DISPATCHED';end if;
 new_state:=case when p_state='RETRY' and m.attempt_count>=5 then 'DEAD' else p_state end;
 update public.subscriber_lifecycle_media set state=new_state,
  telegram_message_id=case when new_state='SENT' then p_receipt->>'message_id' else null end,
  telegram_file_id=case when new_state='SENT' then p_receipt->>'file_id' else null end,
  telegram_file_unique_id=case when new_state='SENT' then p_receipt->>'file_unique_id' else null end,
  received_chat_id=case when new_state='SENT' then p_receipt->>'chat_id' else null end,
  received_parent_message_id=case when new_state='SENT' then p_receipt->>'reply_to_message_id' else null end,
  sent_at=case when new_state='SENT' then clock_timestamp() else null end,last_error=left(p_reason,300),
  next_attempt_at=case when new_state='RETRY' then greatest(clock_timestamp()+interval '1 second',least(coalesce(p_retry_at,clock_timestamp()+interval '1 minute'),clock_timestamp()+interval '1 hour')) else next_attempt_at end,
  lease_token=null,lease_expires_at=null,updated_at=clock_timestamp() where id=m.id;
end$$;
create function public.finish_subscriber_media(p_id uuid,p_lease uuid,p_state text,p_receipt jsonb default null,p_reason text default null,p_retry_at timestamptz default null)
returns void language sql security invoker set search_path='' as $$
 select hashibot_private.finish_subscriber_media(p_id,p_lease,p_state,p_receipt,p_reason,p_retry_at)
$$;

revoke all on function hashibot_private.claim_subscriber_lifecycle_media(text,integer),public.claim_subscriber_lifecycle_media(text,integer),
 hashibot_private.begin_subscriber_media_send(uuid,uuid,text,text,text),public.begin_subscriber_media_send(uuid,uuid,text,text,text),
 hashibot_private.finish_subscriber_media(uuid,uuid,text,jsonb,text,timestamptz),public.finish_subscriber_media(uuid,uuid,text,jsonb,text,timestamptz) from public,anon,authenticated;
grant execute on function hashibot_private.claim_subscriber_lifecycle_media(text,integer),public.claim_subscriber_lifecycle_media(text,integer),
 hashibot_private.begin_subscriber_media_send(uuid,uuid,text,text,text),public.begin_subscriber_media_send(uuid,uuid,text,text,text),
 hashibot_private.finish_subscriber_media(uuid,uuid,text,jsonb,text,timestamptz),public.finish_subscriber_media(uuid,uuid,text,jsonb,text,timestamptz) to service_role;
