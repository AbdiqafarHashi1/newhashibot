-- Owner-requested invitations at 00/04/08/12/16/20 Africa/Nairobi, every day.
-- Only this exact approved campaign gets its own cadence; ordinary editorial,
-- promotions, subscriber controls and weekend entry policy stay intact.
begin;

create table hashibot_private.four_hour_invitation_slots (
 destination text not null check(destination in('free','vip_crypto','vip_forex_gold')),
 slot_at timestamptz not null,
 work_id uuid not null unique references public.signal_publication_work(id),
 expires_at timestamptz not null check(expires_at=slot_at+interval '4 hours'),
 granted_at timestamptz,
 primary key(destination,slot_at)
);
alter table hashibot_private.four_hour_invitation_slots enable row level security;
revoke all on hashibot_private.four_hour_invitation_slots from public,anon,authenticated,service_role;

alter function public.reserve_editorial_channel_slot(uuid,uuid) set schema hashibot_private;
alter function hashibot_private.reserve_editorial_channel_slot(uuid,uuid) rename to reserve_editorial_channel_slot_before_four_hour;
revoke all on function hashibot_private.reserve_editorial_channel_slot_before_four_hour(uuid,uuid) from public,anon,authenticated,service_role;

-- Campaign messages have a separate allowance. They must not consume a normal
-- morning/news/wrap/weekend slot through the legacy two-hour editorial spacing.
do $$
declare definition text;needle text:=$s$and event_type='EDITORIAL' and status='sent' and id<>p_work;$s$;
begin
 definition:=pg_get_functiondef('hashibot_private.reserve_editorial_channel_slot_before_four_hour(uuid,uuid)'::regprocedure);
 if position(needle in definition)=0 then raise exception 'EDITORIAL_SPACING_MIGRATION_SHAPE_CHANGED';end if;
 execute replace(definition,needle,$s$and event_type='EDITORIAL' and status='sent' and id<>p_work
  and not exists(select 1 from hashibot_private.four_hour_invitation_slots i where i.work_id=public.signal_publication_work.id);$s$);
 -- The Scout's read-only cost preflight must see the same separate allowance.
 definition:=pg_get_functiondef('hashibot_private.check_opportunity_scout_publication_window(text[],timestamptz,integer)'::regprocedure);
 needle:=$s$and w.event_type='EDITORIAL' and w.status='sent';$s$;
 if position(needle in definition)=0 then raise exception 'SCOUT_SPACING_MIGRATION_SHAPE_CHANGED';end if;
 execute replace(definition,needle,$s$and w.event_type='EDITORIAL' and w.status='sent'
  and not exists(select 1 from hashibot_private.four_hour_invitation_slots i where i.work_id=w.id);$s$);
end$$;

create function public.reserve_editorial_channel_slot(p_work uuid,p_lease uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,hashibot_private,pg_temp as $$
declare w public.signal_publication_work;e jsonb;source_key text;program public.signal_editorial_program;
 now_at timestamptz:=clock_timestamp();local_clock timestamp;expected_slot_at timestamptz;slot_end timestamptz;day_start timestamptz;
 expected_id text;audience text;kind text;prior hashibot_private.four_hour_invitation_slots;due timestamptz;recent timestamptz;
 used integer;policy jsonb;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into w from public.signal_publication_work
  where id=p_work and lease_token=p_lease and status='processing' and lease_expires_at>now_at for update;
 if not found or w.event_type<>'EDITORIAL' then raise exception 'ACTIVE_EDITORIAL_LEASE_REQUIRED';end if;
 select payload->'editorial',event_key into e,source_key from public.canonical_lifecycle_events where id=w.entity_id;
 if coalesce(e->>'content_id','') like 'channel-program:v1:invitation:%' then
  return jsonb_build_object('allowed',false,'terminal',true,'reason','INVITATION_PROGRAM_RETIRED');end if;
 if coalesce(e->>'content_id','') not like 'channel-program:v2:invitation:%' then
  return hashibot_private.reserve_editorial_channel_slot_before_four_hour(p_work,p_lease);end if;

 select * into program from public.signal_editorial_program where id=1;
 if program.id is null or program.enabled is distinct from true or program.approved_by is null or program.approved_at is null or program.approved_at>now_at or program.valid_until is null or program.valid_until<=now_at then
  return jsonb_build_object('allowed',false,'terminal',true,'reason','SIGNAL_PROGRAM_PAUSED_OR_EXPIRED');end if;
 if w.destination='free' and program.free_enabled is distinct from true then
  return jsonb_build_object('allowed',false,'terminal',true,'reason','FREE_EDITORIAL_PAUSED');end if;
 if w.destination not in('free','vip_crypto','vip_forex_gold') or w.customer_id is not null then
  return jsonb_build_object('allowed',false,'terminal',true,'reason','FOUR_HOUR_INVITATION_SCOPE_INVALID');end if;
 audience:=case when w.destination='free' then 'free' else 'vip' end;
 kind:=case when w.destination='free' then 'VIP_INVITATION' else 'EXECUTION_INVITATION' end;
 local_clock:=now_at at time zone 'Africa/Nairobi';
 expected_slot_at:=(date_trunc('day',local_clock)+make_interval(hours=>(extract(hour from local_clock)::integer/4)*4)) at time zone 'Africa/Nairobi';
 slot_end:=expected_slot_at+interval '4 hours';day_start:=date_trunc('day',local_clock) at time zone 'Africa/Nairobi';
 expected_id:='channel-program:v2:invitation:'||to_char(expected_slot_at at time zone 'Africa/Nairobi','YYYY-MM-DD:HH24')||':'||audience;
 if source_key is distinct from expected_id or e->>'content_id' is distinct from expected_id or e->>'dedupe_key' is distinct from expected_id
  or e->>'content_type' is distinct from kind or e->>'audience' is distinct from audience
  or e->>'source_type' is distinct from 'HUMAN_APPROVED' or e->>'author_type' is distinct from 'ADMIN'
  or e->>'requires_approval' is distinct from 'true' or e->>'approval_state' is distinct from 'APPROVED'
  or e->>'compliance_state' is distinct from 'APPROVED' or e->>'includes_invitation' is distinct from 'true'
  or e->'source_ids' is distinct from jsonb_build_array('channel-program:v2:invitation','signal-program:'||program.version)
  or e->'market_scope' is distinct from '["all"]'::jsonb
  or (e->>'generated_at')::timestamptz is distinct from expected_slot_at or (e->>'expires_at')::timestamptz is distinct from slot_end then
  return jsonb_build_object('allowed',false,'terminal',true,'reason','FOUR_HOUR_INVITATION_INVALID_OR_EXPIRED');end if;
 policy:=hashibot_private.check_telegram_content_policy(upper(w.destination),'promotions');
 if policy->>'allowed' is distinct from 'true' then
  return jsonb_build_object('allowed',false,'terminal',true,'reason',coalesce(policy->>'reason','TELEGRAM_CONTENT_MUTED'));end if;

 perform pg_advisory_xact_lock(hashtextextended('editorial-spacing:'||w.destination,0));
 select * into prior from hashibot_private.four_hour_invitation_slots i where i.destination=w.destination and i.slot_at=expected_slot_at for update;
 if prior.work_id is not null and prior.work_id<>p_work then
  return jsonb_build_object('allowed',false,'terminal',true,'reason','FOUR_HOUR_INVITATION_ALREADY_RESERVED');end if;
 if prior.granted_at is not null then return jsonb_build_object('allowed',true,'next_attempt_at',now_at);end if;
 -- Retain the last actual grant of the superseded campaign during rollout,
 -- without applying its former one/day or three/week policy to new editions.
 with campaign_grants as (
  select i.granted_at from hashibot_private.four_hour_invitation_slots i where i.destination=w.destination and i.work_id<>p_work
  union all
  select s.granted_at from public.telegram_editorial_slots s
   join public.signal_publication_work old_work on old_work.id=s.work_id
   join public.canonical_lifecycle_events old_event on old_event.id=old_work.entity_id
   where s.destination=w.destination and s.includes_invitation
    and old_event.payload#>>'{editorial,content_id}' like 'channel-program:v1:invitation:%'
 ) select count(*) filter(where granted_at>=day_start and granted_at<day_start+interval '1 day'),
   max(granted_at)+interval '4 hours' into used,recent from campaign_grants;
 if used>=6 then return jsonb_build_object('allowed',false,'terminal',true,'reason','FOUR_HOUR_INVITATION_DAILY_ALLOWANCE_REACHED');end if;
 due:=greatest(now_at,coalesce(recent,now_at));
 -- Give imminent trade work priority for two minutes in this campaign. A
 -- thirty-minute quiet period would starve invitations in active signal rooms.
 -- The delegated ordinary-editorial policy retains its thirty-minute buffer.
 -- A delayed grant defers the current edition inside its own window only.
 select max(updated_at)+interval '2 minutes' into recent from public.signal_publication_work
  where destination=w.destination and event_type<>'EDITORIAL' and status='sent';
 due:=greatest(due,coalesce(recent,due));
 if exists(select 1 from public.signal_publication_work where destination=w.destination and event_type<>'EDITORIAL'
  and status in('pending','processing','failed') and next_attempt_at<=now_at+interval '2 minutes' and attempt_count<5) then due:=greatest(due,now_at+interval '2 minutes');end if;
 if due>=slot_end then return jsonb_build_object('allowed',false,'terminal',true,'reason','FOUR_HOUR_INVITATION_EXPIRES_BEFORE_SLOT');end if;
 if prior.work_id is null then
  insert into hashibot_private.four_hour_invitation_slots(destination,slot_at,work_id,expires_at) values(w.destination,expected_slot_at,p_work,slot_end);
 end if;
 if due>now_at then return jsonb_build_object('allowed',false,'next_attempt_at',due,'reason','FOUR_HOUR_INVITATION_DEFERRED');end if;
 update hashibot_private.four_hour_invitation_slots set granted_at=now_at where work_id=p_work;
 return jsonb_build_object('allowed',true,'next_attempt_at',now_at);
end$$;
revoke all on function public.reserve_editorial_channel_slot(uuid,uuid) from public,anon,authenticated;
grant execute on function public.reserve_editorial_channel_slot(uuid,uuid) to service_role;

commit;
