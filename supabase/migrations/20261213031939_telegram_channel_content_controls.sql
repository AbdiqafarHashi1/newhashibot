-- Subscriber delivery permissions do not modify scanner decisions or canonical history.
-- A dispatch admitted before a pause is already in flight and cannot be retracted.
create or replace function hashibot_private.telegram_content_keys() returns text[]
language sql immutable set search_path='' as $$ select array[
 'new_signals','conditional_setups','tp1','tp2','stop_loss','break_even','trailing_updates','management_updates',
 'expiry','cancellation','briefs','news','market_analysis','opportunity_watchlist','education','daily_recap',
 'promotions','tp1_images','admin_alerts']::text[] $$;
revoke all on function hashibot_private.telegram_content_keys() from public,anon,authenticated;

create table public.telegram_channel_content_policy(
 audience text primary key check(audience in('FREE','VIP_CRYPTO','VIP_FOREX_GOLD','ADMIN')),
 version bigint not null default 1 check(version>0), enabled boolean not null default true,
 content jsonb not null, tp1_image_daily_cap integer not null default 3 check(tp1_image_daily_cap between 0 and 3),
 updated_at timestamptz not null default now(),updated_by uuid references auth.users(id),
 check(jsonb_typeof(content)='object')
);
insert into public.telegram_channel_content_policy(audience,content)
select audience,(select jsonb_object_agg(k,true) from unnest(hashibot_private.telegram_content_keys()) k)
from unnest(array['FREE','VIP_CRYPTO','VIP_FOREX_GOLD','ADMIN']) audience;
alter table public.telegram_channel_content_policy enable row level security;
revoke all on public.telegram_channel_content_policy from public,anon,authenticated,service_role;
grant select on public.telegram_channel_content_policy to service_role;
create table hashibot_private.telegram_content_discard_before(
 audience text not null references public.telegram_channel_content_policy(audience),category text not null,
 discarded_at timestamptz not null,primary key(audience,category)
);
revoke all on hashibot_private.telegram_content_discard_before from public,anon,authenticated,service_role;
alter table public.canonical_telegram_delivery_parts add column dispatch_authorized_at timestamptz;

-- A logical photo consumes one slot even after an ambiguous network response. A known
-- 429 may retry the same slot on the same day; neither that slot nor the job rolls over.
create table public.telegram_tp1_image_daily_slots(
 media_id uuid primary key references public.subscriber_lifecycle_media(id),
 telegram_chat_id text not null check(telegram_chat_id~'^-?[0-9]{1,20}$'),
 day date not null,reserved_at timestamptz not null default clock_timestamp()
);
create index telegram_tp1_image_daily_slots_room_day on public.telegram_tp1_image_daily_slots(telegram_chat_id,day);
alter table public.telegram_tp1_image_daily_slots enable row level security;
revoke all on public.telegram_tp1_image_daily_slots from public,anon,authenticated,service_role;
grant select on public.telegram_tp1_image_daily_slots to service_role;
insert into public.telegram_tp1_image_daily_slots(media_id,telegram_chat_id,day,reserved_at)
select id,telegram_chat_id,(coalesce(sent_at,updated_at) at time zone 'Africa/Nairobi')::date,coalesce(sent_at,updated_at)
from public.subscriber_lifecycle_media where send_attempt_count>0 or state in('SENDING','SENT','UNCERTAIN');

create function hashibot_private.check_telegram_content_policy(p_audience text,p_category text)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare p public.telegram_channel_content_policy;
begin
 if p_audience is null or p_category is null or not(p_category=any(hashibot_private.telegram_content_keys())) then
  return jsonb_build_object('allowed',false,'reason','TELEGRAM_CONTENT_POLICY_INVALID');end if;
 select * into p from public.telegram_channel_content_policy where audience=p_audience;
 if not found then return jsonb_build_object('allowed',false,'reason','TELEGRAM_CONTENT_POLICY_UNAVAILABLE');end if;
 if not p.enabled then return jsonb_build_object('allowed',false,'reason','TELEGRAM_CHANNEL_PAUSED','version',p.version);end if;
 if (p.content->p_category) is distinct from 'true'::jsonb then return jsonb_build_object('allowed',false,'reason','TELEGRAM_CONTENT_MUTED:'||p_category,'version',p.version);end if;
 return jsonb_build_object('allowed',true,'version',p.version,'discarded_before',
  (select discarded_at from hashibot_private.telegram_content_discard_before where audience=p_audience and category=p_category));
end$$;
create function public.check_telegram_content_policy(p_audience text,p_category text)
returns jsonb language plpgsql security invoker set search_path='' as $$begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 return hashibot_private.check_telegram_content_policy(p_audience,p_category);
end$$;

-- Content is classified from the durable event, never a worker-supplied category.
create function hashibot_private.telegram_event_content_categories(p_event text,p_payload jsonb)
returns text[] language plpgsql immutable set search_path=pg_catalog,public,pg_temp as $$
declare kind text:=p_payload->'editorial'->>'content_type'; s text; outcome text;
begin
 if p_event='EDITORIAL' then return case
  when kind in('MORNING_BRIEF','SESSION_BRIEF') then array['briefs']
  when kind='NEWS_DIGEST' then array['news'] when kind='MARKET_WRAP' then array['market_analysis']
  when kind='WATCHLIST_UPDATE' then array['opportunity_watchlist'] when kind='EDUCATION' then array['education']
  when kind in('DAILY_RECAP','WEEKLY_RECAP','VERIFIED_RECAP') then array['daily_recap']
  when kind in('VIP_INVITATION','PRODUCT_UPDATE','FEATURE_ANNOUNCEMENT') then array['promotions']
  when kind in('OPERATIONS_DIGEST','INCIDENT_SUMMARY') then array['admin_alerts'] else null end;end if;
 if p_event in('SIGNAL_QUALIFIED','SIGNAL_ACTIVATED') then return array['new_signals'];end if;
 if p_event in('SIGNAL_EXPIRED') then return array['expiry'];end if;
 if p_event in('SIGNAL_CANCELLED') then return array['cancellation'];end if;
 if p_event='VIP_FREE_SAMPLE' and p_payload->>'kind'='PREVIEW' then return array['new_signals'];end if;
 if p_event='VIP_CONDITIONAL' then
  s:=p_payload->'lifecycle'->>'signal_status';
  if s='CANCELLED' and p_payload->'lifecycle'->>'cancel_reason'='EXPIRED' then return array['expiry'];end if;
  return case s when 'CONDITIONAL' then array['conditional_setups'] when 'CONFIRMED' then array['new_signals']
   when 'EXPIRED' then array['expiry'] when 'CANCELLED' then array['cancellation'] else null end;
 end if;
 if p_event='CONDITIONAL_SETUP' then
  s:=p_payload->'state'->>'status';outcome:=p_payload->'state'->>'result';
  if s in('WAITING','ARMED') then return array['conditional_setups'];end if;
  if s='EXPIRED' then return array['expiry'];end if;
  if s='INVALIDATED' then return array['cancellation'];end if;
  if s='DATA_GAP' then return array['admin_alerts'];end if;
  if outcome='TP1_THEN_BREAKEVEN_CONSERVATIVE' then return array['tp1','break_even'];end if;
  if outcome like 'TP1;%' then return case when coalesce(p_payload->'state'->'management'->>'breakEvenAfterTp1','false')='true' then array['tp1','break_even'] else array['tp1'] end;end if;
  if outcome='TP2' then return array['tp2'];end if;
  if outcome in('STOP','STOP_FIRST_AMBIGUOUS_BAR') then return case when coalesce(p_payload->'state'->>'partial','false')='true' and coalesce(p_payload->'state'->'management'->>'breakEvenAfterTp1','false')='true' then array['break_even'] else array['stop_loss'] end;end if;
  if outcome='TRAIL_OR_INITIAL_STOP' then return array['stop_loss','trailing_updates'];end if;
  if p_payload->'state'->'trailingState' is not null and s='ACTIVE' then return array['trailing_updates'];end if;
  if s='CLOSED' then return array['management_updates'];end if;
  if s='ACTIVE' then return array['new_signals'];end if;
  return null;
 end if;
 outcome:=coalesce(p_payload->>'outcome',p_payload->>'result',p_event);
 if outcome='TP1' then return array['tp1'];end if;
 if outcome='TP2' then return array['tp2'];end if;
 if outcome in('STOP','SL','STOP_LOSS') then return array['stop_loss'];end if;
 if outcome in('RUNNER_STOP','BREAKEVEN','BREAK_EVEN','BE') then return array['break_even'];end if;
 if outcome in('TRAIL_UPDATE','TRAIL_STOP','TRAILING') then return array['trailing_updates'];end if;
 if outcome in('TIME','TIME_EXIT','TIME_STOP','REGIME_EXIT','UNRESOLVED','PROFIT_LOCK','TERMINAL_CLOSURE') then return array['management_updates'];end if;
 if p_event in('CERTIFICATION','OPERATIONAL_INCIDENT','PROTECTION_INCIDENT') then return array['admin_alerts'];end if;
 return null;
end$$;

create function hashibot_private.telegram_work_content_policy(w public.signal_publication_work,p_prove_source boolean default false)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare body jsonb; categories text[]; content_key text; decision jsonb; proof jsonb; e public.canonical_lifecycle_events;original_job_at timestamptz;
begin
 if w.destination in('customer','owner') then return jsonb_build_object('allowed',true);end if;
 if w.destination not in('free','vip_crypto','vip_forex_gold','admin') then return jsonb_build_object('allowed',false,'reason','TELEGRAM_SPLIT_DESTINATION_REQUIRED');end if;
 if w.entity_type='signal' then
  if w.event_type not in('SIGNAL_QUALIFIED','SIGNAL_ACTIVATED') then return jsonb_build_object('allowed',false,'reason','TELEGRAM_CONTENT_SOURCE_UNCLASSIFIED');end if;
  body:='{}';
 else
  select * into e from public.canonical_lifecycle_events where event_type=w.event_type and event_version=w.event_version
   and (id=w.entity_id or signal_id=w.entity_id or execution_id=w.entity_id)
   and (w.event_key=e.event_key||':'||w.destination or id=w.entity_id) order by created_at desc limit 1;
  if e.id is null then return jsonb_build_object('allowed',false,'reason','TELEGRAM_CONTENT_SOURCE_MISSING');end if;
  body:=e.payload;
 end if;
 categories:=case when w.destination='admin' then array['admin_alerts'] else hashibot_private.telegram_event_content_categories(w.event_type,body) end;
 if categories is null or cardinality(categories)=0 then return jsonb_build_object('allowed',false,'reason','TELEGRAM_CONTENT_SOURCE_UNCLASSIFIED');end if;
 if w.event_type='EDITORIAL' and body->'editorial'->>'includes_invitation'='true' then categories:=array_append(categories,'promotions');end if;
 if p_prove_source and w.event_type='EDITORIAL' and body->'editorial'->>'source_type'='HUMAN_APPROVED' and body->'editorial'->>'content_id' like 'phase-o:%' then
  if coalesce(body->'editorial'->'source_ids'->>0,'')!~*'^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' then return jsonb_build_object('allowed',false,'reason','TELEGRAM_EDITORIAL_JOB_SOURCE_REQUIRED');end if;
  select j.created_at into original_job_at from public.phase_o_drafts d join public.phase_o_agent_jobs j on j.id=d.job_id where d.id=(body->'editorial'->'source_ids'->>0)::uuid;
  if original_job_at is null then return jsonb_build_object('allowed',false,'reason','TELEGRAM_EDITORIAL_JOB_SOURCE_REQUIRED');end if;
 end if;
 foreach content_key in array categories loop
  decision:=hashibot_private.check_telegram_content_policy(upper(w.destination),content_key);
  if decision->>'allowed' is distinct from 'true' then return decision;end if;
  if exists(select 1 from hashibot_private.telegram_content_discard_before d where d.audience=upper(w.destination) and d.category=content_key
    and (w.created_at<=d.discarded_at or original_job_at<=d.discarded_at)) then
   return jsonb_build_object('allowed',false,'reason','TELEGRAM_CONTENT_DISCARDED_DURING_PAUSE:'||content_key);end if;
 end loop;
 if p_prove_source and w.event_type='EDITORIAL' and body->'editorial'->>'source_type'='OPPORTUNITY_SCOUT' then
  if to_regprocedure('public.opportunity_scout_publication_allowed(jsonb,text)') is null then return jsonb_build_object('allowed',false,'reason','SCOUT_PUBLICATION_PROOF_UNAVAILABLE');end if;
  execute 'select public.opportunity_scout_publication_allowed($1,$2)' into proof using body->'editorial',w.destination;
  if proof->>'allowed' is distinct from 'true' then return jsonb_build_object('allowed',false,'reason',coalesce(proof->>'reason','SCOUT_PUBLICATION_PROOF_UNAVAILABLE'));end if;
 end if;
 return decision||jsonb_build_object('categories',categories);
end$$;

-- Muted work is terminal at admission and claim, including old work. Canonical events
-- remain immutable and complete. A later unmute never replays suppressed work.
create function hashibot_private.enforce_telegram_work_content_policy() returns trigger
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare decision jsonb;
begin
 if new.destination not in('free','vip','vip_crypto','vip_forex_gold','admin') then return new;end if;
 if new.status not in('pending','processing','failed') then return new;end if;
 if tg_op='UPDATE' and old.status='suppressed' and old.last_error like 'TELEGRAM_%' then
  new.status:='suppressed';new.last_error:=old.last_error;new.lease_token:=null;new.lease_expires_at:=null;return new;end if;
 decision:=hashibot_private.telegram_work_content_policy(new);
 if decision->>'allowed' is distinct from 'true' then
  new.status:='suppressed';new.last_error:=coalesce(decision->>'reason','TELEGRAM_CONTENT_POLICY_UNAVAILABLE');
  new.lease_token:=null;new.lease_expires_at:=null;new.updated_at:=clock_timestamp();
 end if;
 return new;
exception when others then
 new.status:='suppressed';new.last_error:='TELEGRAM_CONTENT_POLICY_UNAVAILABLE';new.lease_token:=null;new.lease_expires_at:=null;return new;
end$$;
create trigger telegram_content_work_gate before insert or update of status on public.signal_publication_work
 for each row execute function hashibot_private.enforce_telegram_work_content_policy();

alter function public.reserve_canonical_delivery_part(uuid,uuid,integer,text) rename to reserve_canonical_delivery_part_before_channel_controls;
alter function public.reserve_canonical_delivery_part_before_channel_controls(uuid,uuid,integer,text) set schema hashibot_private;
revoke all on function hashibot_private.reserve_canonical_delivery_part_before_channel_controls(uuid,uuid,integer,text) from public,anon,authenticated,service_role;
create function hashibot_private.reserve_canonical_delivery_part(p_work_id uuid,p_lease_token uuid,p_part integer,p_identity text)
returns public.canonical_telegram_delivery_parts language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare w public.signal_publication_work;decision jsonb;result public.canonical_telegram_delivery_parts;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 perform pg_advisory_xact_lock(hashtextextended('telegram-content-policy',0));
 select * into w from public.signal_publication_work where id=p_work_id;
 if w.status='suppressed' and w.last_error like 'TELEGRAM_%' then result.state:='DEAD';result.last_error:=w.last_error;return result;end if;
 if w.id is null or w.status<>'processing' or w.lease_token is distinct from p_lease_token or w.lease_expires_at<=clock_timestamp() then raise exception 'PUBLICATION_LEASE_LOST';end if;
 decision:=hashibot_private.telegram_work_content_policy(w,true);
 if decision->>'allowed' is distinct from 'true' then result.state:='DEAD';result.last_error:=coalesce(decision->>'reason','TELEGRAM_CONTENT_POLICY_UNAVAILABLE');return result;end if;
 return hashibot_private.reserve_canonical_delivery_part_before_channel_controls(p_work_id,p_lease_token,p_part,p_identity);
end$$;
create function public.reserve_canonical_delivery_part(p_work_id uuid,p_lease_token uuid,p_part integer,p_identity text)
returns public.canonical_telegram_delivery_parts language sql security invoker set search_path='' as $$select hashibot_private.reserve_canonical_delivery_part(p_work_id,p_lease_token,p_part,p_identity)$$;

create or replace function public.finish_signal_publication_work(p_work_id uuid,p_lease_token uuid,p_status text,p_reason text default null,p_next_attempt_at timestamptz default null)
returns void language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 if p_status not in('sent','failed','suppressed') then raise exception 'INVALID_PUBLICATION_STATE';end if;
 update public.signal_publication_work set status=p_status,last_error=p_reason,
  next_attempt_at=coalesce(p_next_attempt_at,case when p_status='failed' then now()+interval '100 years' else next_attempt_at end),
  lease_token=null,lease_owner=null,lease_expires_at=null,updated_at=now() where id=p_work_id and lease_token=p_lease_token;
 if not found and not exists(select 1 from public.signal_publication_work where id=p_work_id and status='suppressed' and last_error like 'TELEGRAM_%') then raise exception 'PUBLICATION_LEASE_LOST';end if;
end$$;

-- Final HTTP admission is bound to an actual reserved part, current lease, current
-- mapping and the durable source. The caller cannot relabel muted content.
create function hashibot_private.authorize_canonical_telegram_dispatch(p_identity text,p_destination text,p_chat_id text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare w public.signal_publication_work;part public.canonical_telegram_delivery_parts;decision jsonb;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 perform pg_advisory_xact_lock(hashtextextended('telegram-content-policy',0));
 select * into part from public.canonical_telegram_delivery_parts where message_identity=p_identity;
 select * into w from public.signal_publication_work where id=part.publication_work_id;
 if part.id is null or part.state not in('RESERVED','RETRY') or w.status<>'processing' or w.lease_expires_at<=clock_timestamp()
  or w.destination is distinct from p_destination then return jsonb_build_object('allowed',false,'reason','TELEGRAM_ACTIVE_DELIVERY_REQUIRED');end if;
 decision:=hashibot_private.telegram_work_content_policy(w,true);
 if decision->>'allowed' is distinct from 'true' then return decision;end if;
 if w.destination in('free','vip_crypto','vip_forex_gold','admin') and not exists(select 1 from public.telegram_audience_configuration
   where audience=upper(w.destination) and enabled and bot_permission_verified_at is not null and chat_id=p_chat_id)
 then return jsonb_build_object('allowed',false,'reason','TELEGRAM_ROOM_CHANGED_OR_UNVERIFIED');end if;
 update public.canonical_telegram_delivery_parts set dispatch_authorized_at=clock_timestamp() where id=part.id;
 return decision;
end$$;
create function public.authorize_canonical_telegram_dispatch(p_identity text,p_destination text,p_chat_id text)
returns jsonb language sql security invoker set search_path='' as $$select hashibot_private.authorize_canonical_telegram_dispatch(p_identity,p_destination,p_chat_id)$$;

-- Retired route aliases may not directly send arbitrary text into subscriber rooms.
-- Verified customer DMs and explicitly mapped Admin operational notices are separate.
create function hashibot_private.check_telegram_direct_dispatch(p_chat_id text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare c public.telegram_audience_configuration;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into c from public.telegram_audience_configuration where chat_id=p_chat_id and audience in('FREE','VIP_CRYPTO','VIP_FOREX_GOLD','ADMIN') order by audience limit 1;
 if c.audience in('FREE','VIP_CRYPTO','VIP_FOREX_GOLD') then return jsonb_build_object('allowed',false,'reason','TELEGRAM_CANONICAL_PUBLICATION_REQUIRED');end if;
 if c.audience='ADMIN' then
  if not c.enabled or c.bot_permission_verified_at is null then return jsonb_build_object('allowed',false,'reason','TELEGRAM_ROOM_CHANGED_OR_UNVERIFIED');end if;
  return hashibot_private.check_telegram_content_policy('ADMIN','admin_alerts');
 end if;
 if p_chat_id~'^[1-9][0-9]{0,19}$' then return jsonb_build_object('allowed',true);end if;
 return jsonb_build_object('allowed',false,'reason','TELEGRAM_UNREGISTERED_CHANNEL_BLOCKED');
end$$;
create function public.check_telegram_direct_dispatch(p_chat_id text)
returns jsonb language sql security invoker set search_path='' as $$select hashibot_private.check_telegram_direct_dispatch(p_chat_id)$$;

-- Pre-render media admission and same-day terminal suppression also cover old queues.
create function hashibot_private.enforce_telegram_media_content_policy() returns trigger
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare decision jsonb; reason text; day_now date:=(clock_timestamp() at time zone 'Africa/Nairobi')::date;
begin
 if new.state not in('PENDING','RETRY','CLAIMED') then return new;end if;
 decision:=hashibot_private.check_telegram_content_policy(upper(new.destination),'tp1_images');
 if tg_op='UPDATE' and old.state='SUPPRESSED' then reason:='TELEGRAM_MEDIA_ALREADY_SUPPRESSED';
 elsif decision->>'allowed' is distinct from 'true' then reason:=decision->>'reason';
 elsif not coalesce((select enabled from public.subscriber_media_settings where id),false) then reason:='TELEGRAM_MEDIA_DISABLED';
 elsif (new.source_snapshot->'event'->>'occurred_at')::timestamptz at time zone 'Africa/Nairobi' < day_now::timestamp then reason:='TELEGRAM_MEDIA_DAY_EXPIRED';
 elsif coalesce((select tp1_image_daily_cap from public.telegram_channel_content_policy where audience=upper(new.destination)),0)=0 then reason:='TELEGRAM_TP1_IMAGE_DAILY_CAP';
 elsif exists(select 1 from hashibot_private.telegram_content_discard_before d where d.audience=upper(new.destination) and d.category='tp1_images'
  and new.created_at<=d.discarded_at) then reason:='TELEGRAM_MEDIA_DISCARDED_DURING_PAUSE';
 end if;
 if reason is not null then new.state:='SUPPRESSED';new.last_error:=reason;new.lease_token:=null;new.lease_expires_at:=null;new.updated_at:=clock_timestamp();end if;
 return new;
exception when others then
 new.state:='SUPPRESSED';new.last_error:='TELEGRAM_CONTENT_POLICY_UNAVAILABLE';new.lease_token:=null;new.lease_expires_at:=null;return new;
end$$;
create trigger telegram_content_media_gate before insert or update of state on public.subscriber_lifecycle_media
 for each row execute function hashibot_private.enforce_telegram_media_content_policy();

alter function hashibot_private.begin_subscriber_media_send(uuid,uuid,text,text,text) rename to begin_subscriber_media_send_before_channel_controls;
revoke all on function hashibot_private.begin_subscriber_media_send_before_channel_controls(uuid,uuid,text,text,text) from public,anon,authenticated,service_role;
create function hashibot_private.begin_subscriber_media_send(p_id uuid,p_lease uuid,p_bucket text,p_path text,p_sha256 text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare m public.subscriber_lifecycle_media;decision jsonb;reason text;cap integer;used integer;
 day_now date;slot public.telegram_tp1_image_daily_slots;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 perform pg_advisory_xact_lock(hashtextextended('telegram-content-policy',0));
 day_now:=(clock_timestamp() at time zone 'Africa/Nairobi')::date;
 select * into m from public.subscriber_lifecycle_media where id=p_id for update;
 if m.state='SUPPRESSED' then return jsonb_build_object('allowed',false,'reason',m.last_error);end if;
 if m.id is null or m.state<>'CLAIMED' or m.lease_token is distinct from p_lease or m.lease_expires_at<=clock_timestamp() then raise exception 'MEDIA_LEASE_LOST';end if;
 decision:=hashibot_private.check_telegram_content_policy(upper(m.destination),'tp1_images');
 if decision->>'allowed' is distinct from 'true' then reason:=decision->>'reason';end if;
 if (m.source_snapshot->'event'->>'occurred_at')::timestamptz at time zone 'Africa/Nairobi' < day_now::timestamp then reason:='TELEGRAM_MEDIA_DAY_EXPIRED';end if;
 if exists(select 1 from hashibot_private.telegram_content_discard_before d where d.audience=upper(m.destination) and d.category='tp1_images'
  and m.created_at<=d.discarded_at) then reason:='TELEGRAM_MEDIA_DISCARDED_DURING_PAUSE';end if;
 -- Share a cap across aliases for one physical room. Lock before counting/inserting.
 perform pg_advisory_xact_lock(hashtextextended('telegram-tp1-images:'||m.telegram_chat_id||':'||day_now,0));
 select least(3,min(p.tp1_image_daily_cap)) into cap from public.telegram_channel_content_policy p join public.telegram_audience_configuration c using(audience) where c.chat_id=m.telegram_chat_id;
 select * into slot from public.telegram_tp1_image_daily_slots where media_id=m.id;
 if slot.media_id is not null and (slot.day<>day_now or slot.telegram_chat_id<>m.telegram_chat_id) then reason:='TELEGRAM_MEDIA_DAY_EXPIRED';end if;
 select count(*) into used from public.telegram_tp1_image_daily_slots where telegram_chat_id=m.telegram_chat_id and day=day_now;
 if cap is null or cap=0 or (slot.media_id is null and used>=cap) then reason:='TELEGRAM_TP1_IMAGE_DAILY_CAP';end if;
 if reason is not null then update public.subscriber_lifecycle_media set state='SUPPRESSED',last_error=reason,lease_token=null,lease_expires_at=null,updated_at=clock_timestamp() where id=m.id;return jsonb_build_object('allowed',false,'reason',reason);end if;
 decision:=hashibot_private.begin_subscriber_media_send_before_channel_controls(p_id,p_lease,p_bucket,p_path,p_sha256);
 if decision->>'allowed'='true' then insert into public.telegram_tp1_image_daily_slots(media_id,telegram_chat_id,day) values(m.id,m.telegram_chat_id,day_now) on conflict(media_id) do nothing;end if;
 return decision;
end$$;
create or replace function public.begin_subscriber_media_send(p_id uuid,p_lease uuid,p_bucket text,p_path text,p_sha256 text)
returns jsonb language sql security invoker set search_path='' as $$select hashibot_private.begin_subscriber_media_send(p_id,p_lease,p_bucket,p_path,p_sha256)$$;

create function hashibot_private.discard_paused_subscriber_media() returns trigger
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$begin
 if not new.enabled or not old.enabled then
  insert into hashibot_private.telegram_content_discard_before(audience,category,discarded_at)
  select audience,'tp1_images',clock_timestamp() from public.telegram_channel_content_policy
  on conflict(audience,category) do update set discarded_at=excluded.discarded_at;
  update public.subscriber_lifecycle_media set state='SUPPRESSED',last_error='TELEGRAM_MEDIA_DISABLED',lease_token=null,lease_expires_at=null,updated_at=clock_timestamp()
   where state in('PENDING','RETRY','CLAIMED');
 end if;return new;
end$$;
create trigger telegram_media_pause_discards_queue after update of enabled on public.subscriber_media_settings
 for each row execute function hashibot_private.discard_paused_subscriber_media();

create function hashibot_private.save_telegram_content_policy(p_actor uuid,p_audience text,p_expected_version bigint,p_enabled boolean,p_content jsonb,p_tp1_image_daily_cap integer)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare prior public.telegram_channel_content_policy;result public.telegram_channel_content_policy;k text;
begin
 if auth.role() is distinct from 'service_role' or not exists(select 1 from public.profiles where id=p_actor and role='admin') then raise exception 'ADMIN_AUTHORIZATION_REQUIRED';end if;
 if p_audience is null or p_audience not in('FREE','VIP_CRYPTO','VIP_FOREX_GOLD','ADMIN') or p_expected_version is null or p_expected_version<1 or p_enabled is null
  or p_tp1_image_daily_cap is null or p_tp1_image_daily_cap not between 0 and 3 or jsonb_typeof(p_content) is distinct from 'object'
  then raise exception 'TELEGRAM_CONTENT_POLICY_INVALID';end if;
 if (select count(*) from jsonb_object_keys(p_content))<>cardinality(hashibot_private.telegram_content_keys()) then raise exception 'TELEGRAM_CONTENT_POLICY_INVALID';end if;
 foreach k in array hashibot_private.telegram_content_keys() loop if jsonb_typeof(p_content->k) is distinct from 'boolean' then raise exception 'TELEGRAM_CONTENT_POLICY_INVALID';end if;end loop;
 perform pg_advisory_xact_lock(hashtextextended('telegram-content-policy',0));
 select * into prior from public.telegram_channel_content_policy where audience=p_audience for update;
 if prior.version is distinct from p_expected_version then raise exception 'TELEGRAM_CONTENT_POLICY_CHANGED_RELOAD_REQUIRED';end if;
 update public.telegram_channel_content_policy set enabled=p_enabled,content=p_content,tp1_image_daily_cap=p_tp1_image_daily_cap,
  version=version+1,updated_at=clock_timestamp(),updated_by=p_actor where audience=p_audience returning * into result;
 foreach k in array hashibot_private.telegram_content_keys() loop
  if not p_enabled or not prior.enabled or p_content->k='false'::jsonb or prior.content->k='false'::jsonb
   or (k='tp1_images' and (p_tp1_image_daily_cap=0 or prior.tp1_image_daily_cap=0)) then
   insert into hashibot_private.telegram_content_discard_before(audience,category,discarded_at) values(p_audience,k,result.updated_at)
   on conflict(audience,category) do update set discarded_at=excluded.discarded_at;
  end if;
 end loop;
 -- Do not touch SENDING photos or delivered parts: their HTTP request may be in flight.
 update public.signal_publication_work w set status=status where destination=lower(p_audience) and status in('pending','failed','processing')
  and not exists(select 1 from public.canonical_telegram_delivery_parts p where p.publication_work_id=w.id and p.state='RESERVED' and p.dispatch_authorized_at is not null);
 update public.subscriber_lifecycle_media set state=state where destination=lower(p_audience) and state in('PENDING','RETRY','CLAIMED');
 insert into public.telegram_hub_audit(actor_id,action,audience,details) values(p_actor,'CONTENT_POLICY_SAVED',p_audience,
  jsonb_build_object('before',to_jsonb(prior),'after',to_jsonb(result),'in_flight_notice','Requests already admitted may complete after this save.'));
 return jsonb_build_object('state','SAVED','policy',to_jsonb(result));
end$$;
create function public.save_telegram_content_policy(p_actor uuid,p_audience text,p_expected_version bigint,p_enabled boolean,p_content jsonb,p_tp1_image_daily_cap integer)
returns jsonb language sql security invoker set search_path='' as $$select hashibot_private.save_telegram_content_policy(p_actor,p_audience,p_expected_version,p_enabled,p_content,p_tp1_image_daily_cap)$$;

create function hashibot_private.telegram_content_policy_overview(p_actor uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare observed timestamptz:=clock_timestamp();day_now date:=(observed at time zone 'Africa/Nairobi')::date;result jsonb;
begin
 if auth.role() is distinct from 'service_role' or not exists(select 1 from public.profiles where id=p_actor and role='admin') then raise exception 'ADMIN_AUTHORIZATION_REQUIRED';end if;
 with usage as(select p.audience,day_now as day,coalesce(s.used,0) as used,coalesce(caps.cap,p.tp1_image_daily_cap) as cap,
  greatest(0,coalesce(caps.cap,p.tp1_image_daily_cap)-coalesce(s.used,0)) as remaining
  from public.telegram_channel_content_policy p left join public.telegram_audience_configuration c using(audience)
  left join lateral(select min(other.tp1_image_daily_cap) as cap from public.telegram_channel_content_policy other join public.telegram_audience_configuration mapping using(audience) where mapping.chat_id=c.chat_id) caps on true
  left join lateral(select count(*)::integer as used from public.telegram_tp1_image_daily_slots where telegram_chat_id=c.chat_id and day=day_now) s on true),
 prereq as(select p.audience,coalesce(c.enabled,false) as channel_enabled,
  coalesce(c.enabled and c.bot_permission_verified_at is not null and c.chat_id is not null,false) as channel_ready,
  c.bot_permission_verified_at as permission_verified_at,coalesce(g.enabled and g.valid_until>observed,false) as editorial_enabled,
  g.valid_until as editorial_valid_until,coalesce(m.enabled,false) as media_enabled
  from public.telegram_channel_content_policy p left join public.telegram_audience_configuration c using(audience)
  left join public.signal_editorial_program g on g.id=1 left join public.subscriber_media_settings m on m.id)
 select jsonb_build_object('state','OK','policies',(select jsonb_agg(to_jsonb(p) order by audience) from public.telegram_channel_content_policy p),
  'media_usage',(select jsonb_agg(to_jsonb(u) order by audience) from usage u),'prerequisites',(select jsonb_agg(to_jsonb(q) order by audience) from prereq q),
  'timezone','Africa/Nairobi','observed_at',observed) into result;return result;
end$$;
create function public.telegram_content_policy_overview(p_actor uuid)
returns jsonb language sql security invoker set search_path='' as $$select hashibot_private.telegram_content_policy_overview(p_actor)$$;

-- Functions are executable only through the authorized service worker/API boundary.
revoke all on function hashibot_private.check_telegram_content_policy(text,text),public.check_telegram_content_policy(text,text),
 hashibot_private.telegram_event_content_categories(text,jsonb),hashibot_private.telegram_work_content_policy(public.signal_publication_work,boolean),
 hashibot_private.enforce_telegram_work_content_policy(),hashibot_private.enforce_telegram_media_content_policy(),
 hashibot_private.discard_paused_subscriber_media(),hashibot_private.reserve_canonical_delivery_part(uuid,uuid,integer,text),public.reserve_canonical_delivery_part(uuid,uuid,integer,text),
 hashibot_private.authorize_canonical_telegram_dispatch(text,text,text),public.authorize_canonical_telegram_dispatch(text,text,text),
 hashibot_private.check_telegram_direct_dispatch(text),public.check_telegram_direct_dispatch(text),
 hashibot_private.begin_subscriber_media_send(uuid,uuid,text,text,text),public.begin_subscriber_media_send(uuid,uuid,text,text,text),
 hashibot_private.save_telegram_content_policy(uuid,text,bigint,boolean,jsonb,integer),public.save_telegram_content_policy(uuid,text,bigint,boolean,jsonb,integer),
 hashibot_private.telegram_content_policy_overview(uuid),public.telegram_content_policy_overview(uuid)
 from public,anon,authenticated;
grant execute on function hashibot_private.check_telegram_content_policy(text,text),public.check_telegram_content_policy(text,text),
 hashibot_private.reserve_canonical_delivery_part(uuid,uuid,integer,text),public.reserve_canonical_delivery_part(uuid,uuid,integer,text),
 hashibot_private.authorize_canonical_telegram_dispatch(text,text,text),public.authorize_canonical_telegram_dispatch(text,text,text),
 hashibot_private.check_telegram_direct_dispatch(text),public.check_telegram_direct_dispatch(text),
 hashibot_private.begin_subscriber_media_send(uuid,uuid,text,text,text),public.begin_subscriber_media_send(uuid,uuid,text,text,text),
 hashibot_private.save_telegram_content_policy(uuid,text,bigint,boolean,jsonb,integer),public.save_telegram_content_policy(uuid,text,bigint,boolean,jsonb,integer),
 hashibot_private.telegram_content_policy_overview(uuid),public.telegram_content_policy_overview(uuid) to service_role;

-- Apply default classification to legacy queues without rewriting any source event.
update public.signal_publication_work set status=status where destination in('free','vip','vip_crypto','vip_forex_gold','admin') and status in('pending','failed');
