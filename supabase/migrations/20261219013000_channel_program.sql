-- Owner-selected invitations and Forex/Gold service editions. Installation alone
-- does not enable the program or publish anything. Existing channel controls apply.
alter table public.signal_editorial_program
 add column channel_program_enabled boolean not null default false,
 add column execution_invitations_enabled boolean not null default false,
 add column weekend_notes_enabled boolean not null default false,
 add column channel_program_launch_at timestamptz;

create function public.configure_signal_channel_program(p_actor uuid,p_expected_version bigint,p_enabled boolean,
 p_execution_invitations boolean,p_weekend_notes boolean,p_launch boolean default false)
returns public.signal_editorial_program language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare result public.signal_editorial_program;
begin
 if auth.role() is distinct from 'service_role' or not exists(select 1 from public.profiles where id=p_actor and role='admin') then raise exception 'ADMIN_REQUIRED';end if;
 if p_enabled is null or p_execution_invitations is null or p_weekend_notes is null or p_launch is null then raise exception 'CHANNEL_PROGRAM_SETTINGS_REQUIRED';end if;
 perform pg_advisory_xact_lock(hashtextextended('signal-editorial-program',0));
 select * into result from public.signal_editorial_program where id=1 for update;
 if result.version is distinct from p_expected_version then raise exception 'SIGNAL_PROGRAM_CHANGED_RELOAD_REQUIRED';end if;
 if p_enabled and (not result.enabled or result.approved_at is null or result.valid_until is null or result.valid_until<=now()) then raise exception 'SIGNAL_PROGRAM_APPROVAL_REQUIRED';end if;
 if p_enabled and (select count(distinct chat_id) from public.telegram_audience_configuration where audience in('FREE','VIP_CRYPTO','VIP_FOREX_GOLD') and enabled and bot_permission_verified_at is not null)<>3 then raise exception 'THREE_DISTINCT_VERIFIED_CHANNELS_REQUIRED';end if;
 update public.signal_editorial_program set channel_program_enabled=p_enabled,execution_invitations_enabled=p_execution_invitations,
  weekend_notes_enabled=p_weekend_notes,channel_program_launch_at=case when p_enabled and p_launch then coalesce(channel_program_launch_at,date_trunc('milliseconds',clock_timestamp())) else channel_program_launch_at end,
  version=version+1,approved_by=p_actor,approved_at=now(),updated_at=now() where id=1 returning * into result;
 insert into public.telegram_hub_audit(actor_id,action,audience,details) values(p_actor,'CHANNEL_PROGRAM_POLICY','ALL',to_jsonb(result));
 return result;
end$$;
revoke all on function public.configure_signal_channel_program(uuid,bigint,boolean,boolean,boolean,boolean) from public,anon,authenticated;
grant execute on function public.configure_signal_channel_program(uuid,bigint,boolean,boolean,boolean,boolean) to service_role;

-- Exact edition scope, current approval and schedule are checked again before send.
create function hashibot_private.signal_channel_program_edition_allowed(e jsonb,p_destination text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare program public.signal_editorial_program;proof jsonb:=e->'channel_program';kind text:=proof->>'kind';
 at timestamptz;until_at timestamptz;local_clock timestamp;edition_day date;expected text;now_at timestamptz:=clock_timestamp();
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into program from public.signal_editorial_program where id=1;
 if not coalesce(program.enabled and program.channel_program_enabled,false) or program.approved_at is null or program.approved_by is null or program.valid_until is null or program.valid_until<=now_at then return jsonb_build_object('allowed',false,'reason','CHANNEL_PROGRAM_PAUSED_OR_EXPIRED');end if;
 if proof->>'schema' is distinct from 'channel-program/v1' or proof->>'program_version' is distinct from program.version::text
  or e->>'source_type' is distinct from 'HUMAN_APPROVED' or e->>'author_type' is distinct from 'ADMIN'
  or e->>'requires_approval' is distinct from 'true' or e->>'approval_state' is distinct from 'APPROVED' or e->>'compliance_state' is distinct from 'APPROVED'
  or not coalesce(e->'source_ids' @> jsonb_build_array('channel-program/v1','signal-program:'||program.version),false)
  or e->>'dedupe_key' is distinct from e->>'content_id' then return jsonb_build_object('allowed',false,'reason','CHANNEL_PROGRAM_BINDING_REQUIRED');end if;
 if kind='FREE_INVITATION' then
  if p_destination is distinct from 'free' or not program.free_enabled or e->>'audience' is distinct from 'free' or e->>'content_type' is distinct from 'VIP_INVITATION' or e->>'includes_invitation' is distinct from 'true' then return jsonb_build_object('allowed',false,'reason','CHANNEL_PROGRAM_SCOPE_INVALID');end if;
 elsif kind='EXECUTION_INVITATION' then
  if not coalesce(p_destination in('vip_crypto','vip_forex_gold'),false) or not program.execution_invitations_enabled or e->>'audience' is distinct from 'vip' or e->>'content_type' is distinct from 'EXECUTION_INVITATION' or e->>'includes_invitation' is distinct from 'true' then return jsonb_build_object('allowed',false,'reason','CHANNEL_PROGRAM_SCOPE_INVALID');end if;
 elsif kind in('FOREX_CLOSE','FOREX_WEEKEND') then
  if p_destination is distinct from 'vip_forex_gold' or not program.weekend_notes_enabled or e->>'audience' is distinct from 'vip'
   or e->>'content_type' is distinct from (case when kind='FOREX_CLOSE' then 'SESSION_BRIEF' else 'EDUCATION' end)
   or coalesce(e->>'includes_invitation','false')<>'false' then return jsonb_build_object('allowed',false,'reason','CHANNEL_PROGRAM_SCOPE_INVALID');end if;
 else return jsonb_build_object('allowed',false,'reason','CHANNEL_PROGRAM_SCOPE_INVALID');end if;
 begin at:=(e->>'generated_at')::timestamptz;until_at:=(e->>'expires_at')::timestamptz;
 exception when others then return jsonb_build_object('allowed',false,'reason','CHANNEL_PROGRAM_TIME_INVALID');end;
 if at is null or until_at is null or not isfinite(at) or not isfinite(until_at) or at>now_at or until_at<=now_at then return jsonb_build_object('allowed',false,'reason','CHANNEL_PROGRAM_EDITION_EXPIRED');end if;
 local_clock:=at at time zone 'Africa/Nairobi';edition_day:=local_clock::date;
 if proof->>'edition'='LAUNCH' then
  expected:='channel-program:v1:launch:'||case when kind='FREE_INVITATION' then 'free' else 'vip' end;
  if kind not in('FREE_INVITATION','EXECUTION_INVITATION') or program.channel_program_launch_at is null or at is distinct from program.channel_program_launch_at
   or until_at is distinct from at+interval '6 hours' or e->>'content_id' is distinct from expected then return jsonb_build_object('allowed',false,'reason','CHANNEL_PROGRAM_LAUNCH_INVALID');end if;
 elsif proof->>'edition'='SCHEDULED' and kind in('FREE_INVITATION','EXECUTION_INVITATION') then
  expected:='channel-program:v1:invitation:'||edition_day::text||':'||case when kind='FREE_INVITATION' then 'free' else 'vip' end;
  if extract(dow from local_clock) not in(2,4,6) or local_clock::time<>'16:00'::time or until_at is distinct from at+interval '90 minutes' or e->>'content_id' is distinct from expected then return jsonb_build_object('allowed',false,'reason','CHANNEL_PROGRAM_SCHEDULE_INVALID');end if;
 elsif proof->>'edition'='SCHEDULED' and kind='FOREX_CLOSE' then
  local_clock:=at at time zone 'America/New_York';
  expected:='channel-program:v1:forex-close:'||local_clock::date::text;
  if extract(dow from local_clock)<>5 or local_clock::time<>'16:59'::time or until_at is distinct from at+interval '30 minutes' or e->>'content_id' is distinct from expected then return jsonb_build_object('allowed',false,'reason','CHANNEL_PROGRAM_SCHEDULE_INVALID');end if;
 elsif proof->>'edition'='SCHEDULED' and kind='FOREX_WEEKEND' then
  expected:='channel-program:v1:forex-weekend:'||edition_day::text;
  if extract(dow from local_clock) not in(0,6) or local_clock::time<>'08:00'::time or until_at is distinct from at+interval '90 minutes' or e->>'content_id' is distinct from expected then return jsonb_build_object('allowed',false,'reason','CHANNEL_PROGRAM_SCHEDULE_INVALID');end if;
 else return jsonb_build_object('allowed',false,'reason','CHANNEL_PROGRAM_SCHEDULE_INVALID');end if;
 return jsonb_build_object('allowed',true,'kind',kind,'edition',proof->>'edition');
end$$;
revoke all on function hashibot_private.signal_channel_program_edition_allowed(jsonb,text) from public,anon,authenticated;
grant execute on function hashibot_private.signal_channel_program_edition_allowed(jsonb,text) to service_role;

create or replace function hashibot_private.telegram_event_content_categories(p_event text,p_payload jsonb)
returns text[] language plpgsql immutable set search_path=pg_catalog,public,pg_temp as $$
begin
 if p_event='EDITORIAL' and p_payload->'editorial'->>'content_type'='EXECUTION_INVITATION' then return array['promotions'];end if;
 if p_event='AI_OPPORTUNITY' then return case p_payload->>'event_type'
  when 'WATCH' then array['conditional_setups'] when 'ACTIVE' then array['new_signals'] when 'TP1' then array['tp1'] when 'TP2' then array['tp2'] when 'SL' then array['stop_loss'] when 'BREAK_EVEN' then array['break_even'] when 'TIMEOUT' then array['management_updates'] when 'INVALIDATED' then array['cancellation'] when 'EXPIRED' then array['expiry'] else null end;end if;
 return hashibot_private.telegram_event_content_categories_before_ai_opportunities(p_event,p_payload);
end$$;

alter function hashibot_private.telegram_work_content_policy(public.signal_publication_work,boolean) rename to telegram_work_content_policy_before_channel_program;
create function hashibot_private.telegram_work_content_policy(w public.signal_publication_work,p_prove_source boolean default false)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare result jsonb;e jsonb;proof jsonb;
begin
 result:=hashibot_private.telegram_work_content_policy_before_channel_program(w,p_prove_source);
 if result->>'allowed' is distinct from 'true' or not p_prove_source or w.event_type<>'EDITORIAL' then return result;end if;
 select payload->'editorial' into e from public.canonical_lifecycle_events where id=w.entity_id;
 if e ? 'channel_program' or e->>'content_id' like 'channel-program:%' or e->>'content_type'='EXECUTION_INVITATION' then
  proof:=hashibot_private.signal_channel_program_edition_allowed(e,w.destination);
  if proof->>'allowed' is distinct from 'true' then return proof;end if;
 end if;
 return result;
end$$;
revoke all on function hashibot_private.telegram_work_content_policy(public.signal_publication_work,boolean),hashibot_private.telegram_work_content_policy_before_channel_program(public.signal_publication_work,boolean) from public,anon,authenticated;
grant execute on function hashibot_private.telegram_work_content_policy(public.signal_publication_work,boolean),hashibot_private.telegram_work_content_policy_before_channel_program(public.signal_publication_work,boolean) to service_role;

-- Preserve normal limits and trading priority. Only verified closing notices and the
-- explicitly approved one-time launch may cross quiet hours; promotions remain capped.
create or replace function public.reserve_editorial_channel_slot(p_work uuid,p_lease uuid)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare w public.signal_publication_work; slot public.telegram_editorial_slots; program public.signal_editorial_program;
 due timestamptz; recent timestamptz; now_at timestamptz:=clock_timestamp();day_start timestamptz; local_clock timestamp;
 e jsonb; used integer; allowed_count integer; invitation boolean; scout_verified boolean:=false; source_proof jsonb; channel_proof jsonb; program_edition boolean:=false; close_edition boolean:=false; launch_edition boolean:=false;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into w from public.signal_publication_work where id=p_work and lease_token=p_lease and status='processing' and lease_expires_at>now_at for update;
 if not found or w.event_type<>'EDITORIAL' or w.destination not in('free','vip','vip_crypto','vip_forex_gold') then raise exception 'ACTIVE_EDITORIAL_LEASE_REQUIRED';end if;
 select * into program from public.signal_editorial_program where id=1;
 if program.id is null or not program.enabled or program.valid_until<=now_at then return jsonb_build_object('allowed',false,'terminal',true,'reason','SIGNAL_PROGRAM_PAUSED_OR_EXPIRED');end if;
 if w.destination='vip' then return jsonb_build_object('allowed',false,'terminal',true,'reason','SPLIT_VIP_DESTINATION_REQUIRED');end if;
 if w.destination='free' and not program.free_enabled then return jsonb_build_object('allowed',false,'terminal',true,'reason','FREE_EDITORIAL_PAUSED');end if;
 select payload->'editorial' into e from public.canonical_lifecycle_events where id=w.entity_id;
 if e is null then return jsonb_build_object('allowed',false,'terminal',true,'reason','EDITORIAL_SOURCE_REQUIRED');end if;
 if e->>'content_type'='EDUCATION' and not program.education_enabled then return jsonb_build_object('allowed',false,'terminal',true,'reason','EDUCATION_PAUSED');end if;
 if e->>'content_id' like 'education:%' and not(e->'source_ids' @> jsonb_build_array('signal-program:'||program.version)) then return jsonb_build_object('allowed',false,'terminal',true,'reason','EDUCATION_APPROVAL_SUPERSEDED');end if;
 program_edition:=e ? 'channel_program' or e->>'content_id' like 'channel-program:%' or e->>'content_type'='EXECUTION_INVITATION';
 if program_edition then
  channel_proof:=hashibot_private.signal_channel_program_edition_allowed(e,w.destination);
  if channel_proof->>'allowed' is distinct from 'true' then return channel_proof||jsonb_build_object('terminal',true);end if;
  close_edition:=channel_proof->>'kind'='FOREX_CLOSE';launch_edition:=channel_proof->>'edition'='LAUNCH';
 end if;
 invitation:=coalesce(e->>'includes_invitation','false')='true' or e->>'content_type' in('VIP_INVITATION','EXECUTION_INVITATION','PRODUCT_UPDATE','FEATURE_ANNOUNCEMENT');
 if invitation and w.destination<>'free' and not(program_edition and channel_proof->>'kind'='EXECUTION_INVITATION') then return jsonb_build_object('allowed',false,'terminal',true,'reason','VIP_SALES_CONTENT_BLOCKED');end if;
 -- A caller-provided type label never earns the freshness fast path. The exact
 -- publication must still match a current successful, ledger-bound Scout receipt.
 if e->>'source_type'='OPPORTUNITY_SCOUT' then
  if e->>'content_type' is distinct from 'WATCHLIST_UPDATE' then return jsonb_build_object('allowed',false,'terminal',true,'reason','OPPORTUNITY_SCOUT_PUBLICATION_INVALID');end if;
  source_proof:=public.opportunity_scout_publication_allowed(e,w.destination);
  if source_proof->>'allowed' is distinct from 'true' then return jsonb_build_object('allowed',false,'terminal',true,'reason',coalesce(source_proof->>'reason','OPPORTUNITY_SCOUT_SOURCE_UNAVAILABLE'));end if;
  scout_verified:=true;
 end if;
 perform pg_advisory_xact_lock(hashtextextended('editorial-spacing:'||w.destination,0));
 local_clock:=now_at at time zone 'Africa/Nairobi';day_start:=local_clock::date::timestamp at time zone 'Africa/Nairobi';
 -- Never catch up a stale edition on the following day or publish overnight.
 if not launch_edition and (e->>'generated_at')::timestamptz<day_start and (e->>'content_id' like 'education:%' or e->>'content_type' not in('EDUCATION','VIP_INVITATION','PRODUCT_UPDATE','FEATURE_ANNOUNCEMENT')) then return jsonb_build_object('allowed',false,'terminal',true,'reason','EDITORIAL_DAY_EXPIRED');end if;
 if not(close_edition or launch_edition) and (local_clock::time>='22:00'::time or local_clock::time<'07:00'::time) then return jsonb_build_object('allowed',false,'terminal',true,'reason','EDITORIAL_QUIET_HOURS');end if;
 select * into slot from public.telegram_editorial_slots where work_id=p_work;
 if slot.granted_at is null then
  allowed_count:=case when w.destination='free' then program.daily_free_limit else program.daily_vip_limit end;
  select count(*) into used from public.telegram_editorial_slots where destination=w.destination and granted_at>=day_start and granted_at<day_start+interval '1 day';
  if used>=allowed_count and not close_edition then return jsonb_build_object('allowed',false,'terminal',true,'reason','EDITORIAL_DAILY_ALLOWANCE_REACHED');end if;
  if invitation and exists(select 1 from public.telegram_editorial_slots where destination=w.destination and granted_at>=day_start and granted_at<day_start+interval '1 day' and includes_invitation) then return jsonb_build_object('allowed',false,'terminal',true,'reason','FREE_INVITATION_ALLOWANCE_REACHED');end if;
  if invitation and (select count(*) from public.telegram_editorial_slots where destination=w.destination and granted_at>now_at-interval '7 days' and includes_invitation)>=3 then return jsonb_build_object('allowed',false,'terminal',true,'reason','INVITATION_WEEKLY_ALLOWANCE_REACHED');end if;
 end if;
 if slot.work_id is null then
  select max(granted_at)+interval '2 hours' into due from public.telegram_editorial_slots where destination=w.destination;
  due:=greatest(case when scout_verified or close_edition or launch_edition then now_at else now_at+interval '2 minutes'+random()*interval '10 minutes' end,coalesce(due,now_at));
  insert into public.telegram_editorial_slots(work_id,destination,eligible_at,content_type,includes_invitation) values(p_work,w.destination,due,e->>'content_type',invitation) returning * into slot;
 end if;
 due:=slot.eligible_at;
 if close_edition then update public.telegram_editorial_slots set granted_at=coalesce(granted_at,now_at) where work_id=p_work;return jsonb_build_object('allowed',true,'next_attempt_at',now_at);end if;
 select max(granted_at)+interval '2 hours' into recent from public.telegram_editorial_slots where destination=w.destination and work_id<>p_work;
 due:=greatest(due,coalesce(recent,due));
 select max(updated_at)+interval '2 hours' into recent from public.signal_publication_work where destination=w.destination and event_type='EDITORIAL' and status='sent' and id<>p_work;
 due:=greatest(due,coalesce(recent,due));
 select max(updated_at)+interval '30 minutes' into recent from public.signal_publication_work where destination=w.destination and event_type<>'EDITORIAL' and status='sent';
 due:=greatest(due,coalesce(recent,due));
 if exists(select 1 from public.signal_publication_work where destination=w.destination and event_type<>'EDITORIAL' and status in('pending','processing','failed') and next_attempt_at<=now_at+interval '30 minutes' and attempt_count<5) then due:=greatest(due,now_at+interval '30 minutes');end if;
 if e->>'expires_at' is not null and due>=(e->>'expires_at')::timestamptz then return jsonb_build_object('allowed',false,'terminal',true,'reason','EDITORIAL_EXPIRES_BEFORE_SLOT');end if;
 if due>now_at then update public.telegram_editorial_slots set eligible_at=due where work_id=p_work;return jsonb_build_object('allowed',false,'next_attempt_at',due);end if;
 update public.telegram_editorial_slots set granted_at=coalesce(granted_at,now_at) where work_id=p_work;
 return jsonb_build_object('allowed',true,'next_attempt_at',now_at);
end$$;
revoke all on function public.reserve_editorial_channel_slot(uuid,uuid) from public,anon,authenticated;
grant execute on function public.reserve_editorial_channel_slot(uuid,uuid) to service_role;
