-- Subscriber images are restricted to a genuine named TP1 milestone.
-- This changes optional media only. Canonical events, text work, summaries and sent receipts remain intact.
alter table public.subscriber_lifecycle_media add column tp1_qualification jsonb,
 add column tp1_qualification_hash text check(tp1_qualification_hash is null or tp1_qualification_hash~'^[a-f0-9]{64}$');

create function hashibot_private.subscriber_tp1_paid_proof(p_source jsonb,p_destination text)
returns boolean language plpgsql immutable set search_path=pg_catalog,public,pg_temp as $$
declare e jsonb:=p_source->'event';parent jsonb:=p_source->'parent';p jsonb:=e->'payload';plan jsonb:=parent->'payload'->'lifecycle';
 setup text:=p->>'setup_id';kind text:=e->>'event_type';side integer;entry numeric;stop numeric;first_target numeric;second_target numeric;level numeric;
begin
 if coalesce(p_destination,'') not in('vip_crypto','vip_forex_gold') or coalesce(p->>'outcome','')<>'TP1'
  or coalesce(kind,'') not in('VIP_FX_REFERENCE_RESULT','VIP_CRYPTO_REFERENCE_OUTCOME')
  or p->>'channel' is distinct from p_destination or parent->'payload'->>'channel' is distinct from p_destination
  or parent->>'event_type' is distinct from 'VIP_CONDITIONAL' or plan->>'signal_status' is distinct from 'CONFIRMED'
  or coalesce(setup,'')!~'^vip-v1:[A-Za-z0-9_.-]+:[A-Z0-9]+:(LONG|SHORT):[0-9]+$'
  or parent->>'event_key' is distinct from setup||':CONFIRMED' or plan->>'parent_conditional_id' is distinct from setup
  or left(coalesce(e->>'event_key',''),length(setup)+1)<>setup||':'
  or (parent->'payload'->>'setup_id' is not null and parent->'payload'->>'setup_id'<>setup)
  or coalesce(p->>'symbol','')!~'^[A-Z0-9]{3,20}$' or plan->>'symbol' is distinct from p->>'symbol'
  or coalesce(p->>'direction','') not in('LONG','SHORT') or plan->>'direction' is distinct from p->>'direction'
  or position(':'||(p->>'symbol')||':'||(p->>'direction')||':' in setup)=0
  or (p->>'strategy_id' is not null and p->>'strategy_id' is distinct from plan->>'strategy_id')
  or (p->>'strategy_version' is not null and p->>'strategy_version' is distinct from plan->>'strategy_version') then return false;end if;
 if kind='VIP_FX_REFERENCE_RESULT' and (p_destination<>'vip_forex_gold' or p->>'kind' is distinct from 'BID_CHART_REFERENCE')
  or kind='VIP_CRYPTO_REFERENCE_OUTCOME' and p_destination<>'vip_crypto' then return false;end if;
 -- Current NATIVE_REFERENCE / DAILY_SPOT_TRAIL / FULL_TARGET contracts do not publish a named partial TP1.
 -- A second target is optional; a collapsed equal-target plan is a full exit, not a TP1 milestone.
 if plan->>'management' is not null or jsonb_typeof(plan->'entry_price') is distinct from 'number'
  or jsonb_typeof(plan->'sl') is distinct from 'number' or jsonb_typeof(plan->'tp1') is distinct from 'number' then return false;end if;
 entry:=(plan->>'entry_price')::numeric;stop:=(plan->>'sl')::numeric;first_target:=(plan->>'tp1')::numeric;
 side:=case p->>'direction' when 'LONG' then 1 else -1 end;
 if entry<=0 or stop<=0 or first_target<=0 or side*(entry-stop)<=0 or side*(first_target-entry)<=0 then return false;end if;
 if plan->'tp2' is not null and plan->'tp2'<>'null'::jsonb then
  if jsonb_typeof(plan->'tp2')<>'number' then return false;end if;second_target:=(plan->>'tp2')::numeric;
  if second_target<=0 or side*(second_target-first_target)<=0 or abs(second_target-first_target)<=greatest(second_target,first_target)*0.0000000001 then return false;end if;
 end if;
 if kind='VIP_FX_REFERENCE_RESULT' and (p->'level' is null or p->'level'='null'::jsonb) then level:=first_target;
 else if jsonb_typeof(p->'level') is distinct from 'number' then return false;end if;level:=(p->>'level')::numeric;end if;
 if level<=0 or abs(level-first_target)>greatest(level,first_target)*0.0000000001
  or (e->>'event_version')::integer<1 or (e->>'occurred_at')::timestamptz<(parent->>'occurred_at')::timestamptz then return false;end if;
 return true;
exception when others then return false;
end$$;

create function hashibot_private.subscriber_tp1_media_eligible(p_source jsonb,p_destination text,p_qualification jsonb default null)
returns boolean language plpgsql immutable set search_path=pg_catalog,public,pg_temp as $$
declare e jsonb:=p_source->'event';parent jsonb:=p_source->'parent';p jsonb:=e->'payload';preview jsonb:=parent->'payload';setup text;
begin
 if p_destination<>'free' then return hashibot_private.subscriber_tp1_paid_proof(p_source,p_destination);end if;
 if p->>'outcome' is distinct from 'TP1' or e->>'event_type' is distinct from 'VIP_FREE_SAMPLE' or parent->>'event_type' is distinct from 'VIP_FREE_SAMPLE'
  or p->>'kind' is distinct from 'RESULT' or preview->>'kind' is distinct from 'PREVIEW' or coalesce(e->>'event_key','') not like '%:FREE_RESULT'
  or coalesce(p->>'symbol','')!~'^[A-Z0-9]{3,20}$' or p->>'symbol' is distinct from preview->>'symbol'
  or coalesce(p->>'reference','')!~'^[a-f0-9-]{12}$' or p->>'reference' is distinct from preview->>'reference'
  or (e->>'occurred_at')::timestamptz<(parent->>'occurred_at')::timestamptz then return false;end if;
 setup:=left(e->>'event_key',-length(':FREE_RESULT'));
 if parent->>'event_key' is distinct from setup||':FREE_PREVIEW' or p_qualification is null
  or not hashibot_private.subscriber_tp1_paid_proof(p_qualification,p_qualification->'event'->'payload'->>'channel')
  or p_qualification->'event'->'payload'->>'setup_id' is distinct from setup
  or p_qualification->'event'->'payload'->>'symbol' is distinct from p->>'symbol'
  or (p_qualification->'event'->>'occurred_at')::timestamptz is distinct from (e->>'occurred_at')::timestamptz
  or left(p_qualification->'parent'->>'id',12) is distinct from p->>'reference'
  or (p_qualification->'parent'->>'occurred_at')::timestamptz is distinct from (parent->>'occurred_at')::timestamptz then return false;end if;
 return true;
exception when others then return false;
end$$;

create function hashibot_private.subscriber_tp1_signal_key(p_source jsonb,p_destination text)
returns text language sql immutable set search_path='' as $$
 select case when p_destination='free' and p_source->'event'->>'event_key' like '%:FREE_RESULT'
  then left(p_source->'event'->>'event_key',-length(':FREE_RESULT')) else p_source->'event'->'payload'->>'setup_id' end
$$;

create function hashibot_private.subscriber_media_event_snapshot(e public.canonical_lifecycle_events)
returns jsonb language sql immutable set search_path='' as $$
 select jsonb_build_object('id',e.id,'event_key',e.event_key,'event_type',e.event_type,'event_version',e.event_version,'occurred_at',e.occurred_at,'payload',e.payload)
$$;

-- Free's result status alone cannot distinguish TP1 from native legacy full-exit aliases.
-- Look up the actual canonical target proof; none of its private prices enters the Free renderer.
create function hashibot_private.load_subscriber_free_tp1_qualification(p_event uuid)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare e public.canonical_lifecycle_events;parent public.canonical_lifecycle_events;hit public.canonical_lifecycle_events;setup text;proof jsonb;
begin
 select * into e from public.canonical_lifecycle_events where id=p_event and event_type='VIP_FREE_SAMPLE' and customer_id is null
  and payload->>'kind'='RESULT' and payload->>'outcome'='TP1' and event_key like '%:FREE_RESULT';
 if not found then return null;end if;setup:=left(e.event_key,-length(':FREE_RESULT'));
 select * into parent from public.canonical_lifecycle_events where event_key=setup||':CONFIRMED' and event_type='VIP_CONDITIONAL' and customer_id is null
  and left(id::text,12)=e.payload->>'reference' order by event_version desc limit 1;
 if not found then return null;end if;
 select * into hit from public.canonical_lifecycle_events where payload->>'setup_id'=setup and event_type in('VIP_FX_REFERENCE_RESULT','VIP_CRYPTO_REFERENCE_OUTCOME')
  and payload->>'outcome'='TP1' and payload->>'symbol'=e.payload->>'symbol' and occurred_at=e.occurred_at and customer_id is null order by event_version desc limit 1;
 if not found then return null;end if;
 proof:=jsonb_build_object('event',hashibot_private.subscriber_media_event_snapshot(hit),'parent',hashibot_private.subscriber_media_event_snapshot(parent));
 if hashibot_private.subscriber_tp1_paid_proof(proof,hit.payload->>'channel') then return proof;end if;return null;
end$$;

create function hashibot_private.subscriber_media_snapshot_current(p_source jsonb)
returns boolean language sql stable security definer set search_path=pg_catalog,public,pg_temp as $$
 select coalesce((select count(*)=2 from jsonb_array_elements(jsonb_build_array(p_source->'event',p_source->'parent')) saved
  where exists(select 1 from public.canonical_lifecycle_events e where e.id::text=saved->>'id' and e.customer_id is null
   and hashibot_private.subscriber_media_event_snapshot(e)=saved)
  and not exists(select 1 from public.canonical_lifecycle_events newer where newer.event_key=saved->>'event_key' and newer.event_version>(saved->>'event_version')::integer)),false)
$$;

create table public.subscriber_tp1_media_reservations (
 signal_key text not null,destination text not null check(destination in('free','vip_crypto','vip_forex_gold')),
 media_id uuid not null unique references public.subscriber_lifecycle_media(id),created_at timestamptz not null default now(),
 primary key(signal_key,destination),check(signal_key~'^vip-v1:[A-Za-z0-9_.-]+:[A-Z0-9]+:(LONG|SHORT):[0-9]+$')
);
alter table public.subscriber_tp1_media_reservations enable row level security;
revoke all on public.subscriber_tp1_media_reservations from public,anon,authenticated;
grant select on public.subscriber_tp1_media_reservations to authenticated;
grant select,insert on public.subscriber_tp1_media_reservations to service_role;
create policy subscriber_tp1_reservations_admin_read on public.subscriber_tp1_media_reservations for select to authenticated using(public.is_admin());

-- Preserve previous SENT/UNCERTAIN receipts, including any historical duplicates. One durable key
-- prevents any later version or different event key from posting another TP1 for that signal/audience.
insert into public.subscriber_tp1_media_reservations(signal_key,destination,media_id)
 select distinct on(signal_key,destination) signal_key,destination,id from (
  select m.*,hashibot_private.subscriber_tp1_signal_key(source_snapshot,destination) signal_key
  from public.subscriber_lifecycle_media m where source_snapshot->'event'->'payload'->>'outcome'='TP1'
 ) prior where signal_key~'^vip-v1:[A-Za-z0-9_.-]+:[A-Z0-9]+:(LONG|SHORT):[0-9]+$'
 order by signal_key,destination,case state when 'SENT' then 0 when 'UNCERTAIN' then 1 when 'SENDING' then 1 else 2 end,created_at,id
 on conflict do nothing;

update public.subscriber_lifecycle_media m set tp1_qualification=q.proof,tp1_qualification_hash=encode(sha256(convert_to(q.proof::text,'UTF8')),'hex')
 from (select id,hashibot_private.load_subscriber_free_tp1_qualification(event_id) proof from public.subscriber_lifecycle_media
  where destination='free' and state in('PENDING','RETRY','CLAIMED') and source_snapshot->'event'->'payload'->>'outcome'='TP1') q
 where m.id=q.id and q.proof is not null;

update public.subscriber_lifecycle_media m set state='SUPPRESSED',last_error='TP1_ONLY_MEDIA_POLICY',lease_token=null,lease_expires_at=null,updated_at=clock_timestamp()
 where state in('PENDING','RETRY','CLAIMED') and (
  not hashibot_private.subscriber_tp1_media_eligible(source_snapshot,destination,tp1_qualification)
  or not exists(select 1 from public.subscriber_tp1_media_reservations r where r.media_id=m.id));
-- An already dispatched photo may have been accepted. Preserve uncertainty instead of asserting it was not sent.
update public.subscriber_lifecycle_media m set state='UNCERTAIN',last_error='TP1_POLICY_CHANGED_DURING_SEND_RECONCILIATION_REQUIRED',lease_token=null,lease_expires_at=null,updated_at=clock_timestamp()
 where state='SENDING' and (not hashibot_private.subscriber_tp1_media_eligible(source_snapshot,destination,tp1_qualification)
  or not exists(select 1 from public.subscriber_tp1_media_reservations r where r.media_id=m.id));

create function hashibot_private.enforce_subscriber_tp1_media()
returns trigger language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
begin
 if tg_op='UPDATE' and (new.tp1_qualification,new.tp1_qualification_hash) is distinct from (old.tp1_qualification,old.tp1_qualification_hash)
  then raise exception 'IMMUTABLE_TP1_QUALIFICATION';end if;
 if new.state in('PENDING','RETRY','CLAIMED','SENDING') and (not hashibot_private.subscriber_tp1_media_eligible(new.source_snapshot,new.destination,new.tp1_qualification)
  or (new.destination='free' and new.tp1_qualification_hash is distinct from encode(sha256(convert_to(new.tp1_qualification::text,'UTF8')),'hex')))
 then new.state:='SUPPRESSED';new.last_error:='TP1_ONLY_MEDIA_POLICY';new.lease_token:=null;new.lease_expires_at:=null;end if;
 return new;
end$$;
create trigger enforce_subscriber_tp1_media before insert or update on public.subscriber_lifecycle_media
 for each row execute function hashibot_private.enforce_subscriber_tp1_media();

revoke all on function hashibot_private.subscriber_tp1_paid_proof(jsonb,text),hashibot_private.subscriber_tp1_media_eligible(jsonb,text,jsonb),
 hashibot_private.subscriber_tp1_signal_key(jsonb,text),hashibot_private.subscriber_media_event_snapshot(public.canonical_lifecycle_events),
 hashibot_private.load_subscriber_free_tp1_qualification(uuid),hashibot_private.subscriber_media_snapshot_current(jsonb),hashibot_private.enforce_subscriber_tp1_media() from public,anon,authenticated;

create or replace function hashibot_private.enqueue_subscriber_lifecycle_media()
returns trigger language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare e public.canonical_lifecycle_events; parent public.canonical_lifecycle_events;
 text_part public.canonical_telegram_delivery_parts; parent_part public.canonical_telegram_delivery_parts; snapshot jsonb;qualification jsonb;selected_signal_key text;selected_media_id uuid;
begin
 if new.status<>'sent' or old.status='sent' or new.entity_type<>'lifecycle_event' or new.customer_id is not null
  or new.destination not in('free','vip_crypto','vip_forex_gold') or new.event_type not in('VIP_FREE_SAMPLE','VIP_FX_REFERENCE_RESULT','VIP_CRYPTO_REFERENCE_OUTCOME')
  or not coalesce((select enabled from public.subscriber_media_settings where id),false) then return new;end if;
 select * into e from public.canonical_lifecycle_events where id=new.entity_id and event_type=new.event_type and event_version=new.event_version and customer_id is null;
 if not found or e.payload->>'outcome' is distinct from 'TP1' or e.occurred_at<clock_timestamp()-interval '2 hours' or e.occurred_at>clock_timestamp()+interval '1 minute' then return new;end if;
 if new.destination='free' then
  if e.event_type<>'VIP_FREE_SAMPLE' or e.payload->>'kind' is distinct from 'RESULT' or e.event_key not like '%:FREE_RESULT'
   or coalesce(e.payload->>'reference','')!~'^[a-f0-9-]{12}$' or e.payload->>'outcome' is distinct from 'TP1' then return new;end if;
  select * into parent from public.canonical_lifecycle_events where event_key=left(e.event_key,-length(':FREE_RESULT'))||':FREE_PREVIEW'
   and event_type='VIP_FREE_SAMPLE' and payload->>'kind'='PREVIEW' and payload->>'symbol'=e.payload->>'symbol'
   and payload->>'reference'=e.payload->>'reference' and customer_id is null order by event_version desc limit 1;
 else
  if e.payload->>'channel' is distinct from new.destination or e.event_type='VIP_FREE_SAMPLE' or e.payload->>'outcome' is distinct from 'TP1' then return new;end if;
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
 if new.destination='free' then qualification:=hashibot_private.load_subscriber_free_tp1_qualification(e.id);end if;
 if not hashibot_private.subscriber_tp1_media_eligible(snapshot,new.destination,qualification) then return new;end if;
 selected_signal_key:=hashibot_private.subscriber_tp1_signal_key(snapshot,new.destination);
 perform pg_advisory_xact_lock(hashtextextended('subscriber-tp1:'||selected_signal_key||':'||new.destination,0));
 if exists(select 1 from public.subscriber_tp1_media_reservations r where r.signal_key=selected_signal_key and r.destination=new.destination) then return new;end if;
 insert into public.subscriber_lifecycle_media(publication_work_id,event_id,parent_event_id,destination,telegram_chat_id,parent_delivery_id,text_delivery_id,parent_message_id,text_message_id,source_snapshot,source_hash,expires_at,tp1_qualification,tp1_qualification_hash)
 values(new.id,e.id,parent.id,new.destination,text_part.telegram_chat_id,parent_part.id,text_part.id,parent_part.telegram_message_id,text_part.telegram_message_id,snapshot,encode(sha256(convert_to(snapshot::text,'UTF8')),'hex'),e.occurred_at+interval '2 hours',qualification,case when qualification is not null then encode(sha256(convert_to(qualification::text,'UTF8')),'hex') end)
 on conflict do nothing returning id into selected_media_id;
 if selected_media_id is not null then insert into public.subscriber_tp1_media_reservations(signal_key,destination,media_id) values(selected_signal_key,new.destination,selected_media_id);end if;
 return new;
exception when others then
 -- Optional work must not roll back text receipts or cause a duplicate text send.
 update public.signal_publication_work set subscriber_media_error='MEDIA_ENQUEUE_FAILED:'||sqlstate where id=new.id;
 return new;
end$$;

create or replace function hashibot_private.claim_subscriber_lifecycle_media(p_worker text,p_limit integer default 1)
returns setof public.subscriber_lifecycle_media language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 if nullif(trim(p_worker),'') is null or p_limit is null or p_limit not between 1 and 3 then raise exception 'BOUNDED_MEDIA_CLAIM_REQUIRED';end if;
 update public.subscriber_lifecycle_media m set state='SUPPRESSED',last_error='TP1_ONLY_MEDIA_POLICY',lease_token=null,lease_expires_at=null,updated_at=clock_timestamp()
 where state in('PENDING','RETRY','CLAIMED') and (not hashibot_private.subscriber_tp1_media_eligible(source_snapshot,destination,tp1_qualification)
  or not exists(select 1 from public.subscriber_tp1_media_reservations r where r.media_id=m.id));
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

create or replace function hashibot_private.begin_subscriber_media_send(p_id uuid,p_lease uuid,p_bucket text,p_path text,p_sha256 text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare m public.subscriber_lifecycle_media;reason text;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into m from public.subscriber_lifecycle_media where id=p_id for update;
 if not found or m.state<>'CLAIMED' or m.lease_token is distinct from p_lease or m.lease_expires_at<=clock_timestamp() then raise exception 'MEDIA_LEASE_LOST';end if;
 if not hashibot_private.subscriber_tp1_media_eligible(m.source_snapshot,m.destination,m.tp1_qualification)
  or not exists(select 1 from public.subscriber_tp1_media_reservations r where r.media_id=m.id and r.destination=m.destination and r.signal_key=hashibot_private.subscriber_tp1_signal_key(m.source_snapshot,m.destination)) then reason:='TP1_ONLY_MEDIA_POLICY';
 elsif m.destination='free' and not hashibot_private.subscriber_media_snapshot_current(m.tp1_qualification) then reason:='FREE_TP1_QUALIFICATION_SUPERSEDED';
 elsif not coalesce((select enabled from public.subscriber_media_settings where id),false) then reason:='MEDIA_DISABLED';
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

create or replace function hashibot_private.finish_subscriber_media(p_id uuid,p_lease uuid,p_state text,p_receipt jsonb default null,p_reason text default null,p_retry_at timestamptz default null)
returns void language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare m public.subscriber_lifecycle_media; new_state text;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into m from public.subscriber_lifecycle_media where id=p_id for update;
 if not found or m.lease_token is distinct from p_lease or m.state not in('CLAIMED','SENDING') then raise exception 'MEDIA_LEASE_LOST';end if;
 if p_state is null or p_state not in('SENT','RETRY','DEAD','UNCERTAIN','SUPPRESSED') then raise exception 'INVALID_MEDIA_FINISH_STATE';end if;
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
