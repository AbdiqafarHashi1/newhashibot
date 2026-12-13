-- Expand the owner-selectable total without changing existing saved values/defaults.
-- Proved fresh Scouts skip only initial jitter; spacing, quotas and send gates remain.
alter table public.signal_editorial_program drop constraint signal_editorial_program_daily_vip_limit_check;
alter table public.signal_editorial_program add constraint signal_editorial_program_daily_vip_limit_check check(daily_vip_limit between 1 and 8);

create or replace function public.save_signal_editorial_program(p_enabled boolean,p_education_enabled boolean,p_free_enabled boolean,p_vip_limit integer,p_free_limit integer)
returns public.signal_editorial_program language plpgsql security definer set search_path=public,pg_temp as $$
declare result public.signal_editorial_program;
begin
 if auth.uid() is null or not public.is_admin() then raise exception 'ADMIN_REQUIRED';end if;
 if p_enabled is null or p_education_enabled is null or p_free_enabled is null or p_vip_limit is null or p_free_limit is null or p_vip_limit not between 1 and 8 or p_free_limit not between 1 and 3 then raise exception 'BOUNDED_EDITORIAL_POLICY_REQUIRED';end if;
 perform pg_advisory_xact_lock(hashtextextended('signal-editorial-program',0));
 if p_enabled and (select count(distinct chat_id) from public.telegram_audience_configuration where audience in('FREE','VIP_CRYPTO','VIP_FOREX_GOLD') and enabled and bot_permission_verified_at is not null)<>3 then raise exception 'THREE_DISTINCT_VERIFIED_CHANNELS_REQUIRED';end if;
 -- Supersede only the old four-hour guide; do not alter unrelated campaigns.
 if p_enabled then
  update public.phase_o_approvals a set revoked_at=now() from public.phase_o_drafts d
   where a.draft_id=d.id and a.revoked_at is null and exists(select 1 from public.release1_free_guide_programs g where d.job_id=any(g.job_ids));
  update public.release1_free_guide_programs set enabled=false;
 end if;
 update public.signal_editorial_program set enabled=p_enabled,education_enabled=p_education_enabled,free_enabled=p_free_enabled,
  daily_vip_limit=p_vip_limit,daily_free_limit=p_free_limit,version=version+1,approved_by=auth.uid(),approved_at=now(),
  valid_until=now()+interval '30 days',updated_at=now() where id=1 returning * into result;
 insert into public.telegram_hub_audit(actor_id,action,audience,details) values(auth.uid(),'SIGNAL_PROGRAM_POLICY','ALL',to_jsonb(result));
 return result;
end$$;
revoke all on function public.save_signal_editorial_program(boolean,boolean,boolean,integer,integer) from public,anon;
grant execute on function public.save_signal_editorial_program(boolean,boolean,boolean,integer,integer) to authenticated;

-- Read-only cost preflight, never a reservation or permission to send. A later
-- concurrent publication, model delay or channel change can still prevent delivery.
create function hashibot_private.check_opportunity_scout_publication_window(p_destinations text[],p_expires_at timestamptz,p_generation_timeout_ms integer)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare program public.signal_editorial_program; now_at timestamptz:=clock_timestamp(); local_clock timestamp;
 day_start timestamptz; deadline timestamptz; due timestamptz; recent timestamptz;
 v_destination text; permission jsonb; reason text; used integer; channels jsonb:='[]'::jsonb;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 if p_destinations is null or cardinality(p_destinations) not between 1 and 2
  or cardinality(p_destinations)<>(select count(distinct d) from unnest(p_destinations)d)
  or exists(select 1 from unnest(p_destinations)d where d is null or d not in('vip_crypto','vip_forex_gold'))
  or p_expires_at is null or not isfinite(p_expires_at) or p_expires_at>now_at+interval '16 minutes'
  or p_generation_timeout_ms is null or p_generation_timeout_ms not between 1000 and 15000 then
  raise exception 'OPPORTUNITY_SCOUT_PUBLICATION_WINDOW_INVALID';end if;
 select * into program from public.signal_editorial_program where id=1;
 local_clock:=now_at at time zone 'Africa/Nairobi';day_start:=local_clock::date::timestamp at time zone 'Africa/Nairobi';
 deadline:=least(p_expires_at,program.valid_until,day_start+interval '22 hours');
 foreach v_destination in array p_destinations loop
  reason:=null;used:=0;
  -- Only a future receipt-proved Scout may bypass initial random jitter. Allow
  -- bounded generation plus dispatch overhead; never change the evidence TTL.
  due:=now_at+interval '60 seconds'+p_generation_timeout_ms*interval '1 millisecond';
  permission:=hashibot_private.check_telegram_content_policy(upper(v_destination),'opportunity_watchlist');
  if program.id is null or not program.enabled or program.approved_at is null or program.approved_by is null
   or program.valid_until is null or program.valid_until<=now_at then reason:='SIGNAL_PROGRAM_PAUSED_OR_EXPIRED';
  elsif permission->>'allowed' is distinct from 'true' then reason:=coalesce(permission->>'reason','TELEGRAM_CONTENT_POLICY_UNAVAILABLE');
  elsif not exists(select 1 from public.telegram_audience_configuration c where c.audience=upper(v_destination)
   and c.enabled and c.chat_id~'^-?[0-9]{1,20}$' and c.bot_permission_verified_at is not null) then reason:='TELEGRAM_CHANNEL_UNVERIFIED';
  elsif local_clock::time<'07:00'::time or local_clock::time>='22:00'::time then reason:='EDITORIAL_QUIET_HOURS';
  else
   select count(*) into used from public.telegram_editorial_slots s where s.destination=v_destination and s.granted_at>=day_start and s.granted_at<day_start+interval '1 day';
   if used>=program.daily_vip_limit then reason:='EDITORIAL_DAILY_ALLOWANCE_REACHED';else
    select max(s.granted_at)+interval '2 hours' into recent from public.telegram_editorial_slots s where s.destination=v_destination;
    due:=greatest(due,coalesce(recent,due));
    select max(w.updated_at)+interval '2 hours' into recent from public.signal_publication_work w where w.destination=v_destination and w.event_type='EDITORIAL' and w.status='sent';
    due:=greatest(due,coalesce(recent,due));
    select max(w.updated_at)+interval '30 minutes' into recent from public.signal_publication_work w where w.destination=v_destination and w.event_type<>'EDITORIAL' and w.status='sent';
    due:=greatest(due,coalesce(recent,due));
    if exists(select 1 from public.signal_publication_work w where w.destination=v_destination and w.event_type<>'EDITORIAL'
     and w.status in('pending','processing','failed') and w.next_attempt_at<=now_at+interval '30 minutes' and w.attempt_count<5) then
     due:=greatest(due,now_at+interval '30 minutes');end if;
    if due>=deadline then reason:='EDITORIAL_EXPIRES_BEFORE_SLOT';end if;
   end if;
  end if;
  channels:=channels||jsonb_build_array(jsonb_build_object('destination',v_destination,'allowed',reason is null,'reason',reason,
   'available_at',due,'remaining',greatest(0,coalesce(program.daily_vip_limit,0)-used),'program_version',program.version));
 end loop;
 return jsonb_build_object('advisory',true,'reserved',false,'observed_at',now_at,'expires_at',p_expires_at,'channels',channels);
end$$;
create function public.check_opportunity_scout_publication_window(p_destinations text[],p_expires_at timestamptz,p_generation_timeout_ms integer)
returns jsonb language plpgsql security invoker set search_path='' as $$begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 return hashibot_private.check_opportunity_scout_publication_window(p_destinations,p_expires_at,p_generation_timeout_ms);
end$$;
revoke all on function hashibot_private.check_opportunity_scout_publication_window(text[],timestamptz,integer),public.check_opportunity_scout_publication_window(text[],timestamptz,integer) from public,anon,authenticated;
grant execute on function hashibot_private.check_opportunity_scout_publication_window(text[],timestamptz,integer),public.check_opportunity_scout_publication_window(text[],timestamptz,integer) to service_role;

-- Preserve the existing final atomic reservation. Only receipt-proved Scouts
-- avoid artificial first-slot delay; ordinary editorials keep their jitter.
create or replace function public.reserve_editorial_channel_slot(p_work uuid,p_lease uuid)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare w public.signal_publication_work; slot public.telegram_editorial_slots; program public.signal_editorial_program;
 due timestamptz; recent timestamptz; now_at timestamptz:=clock_timestamp();day_start timestamptz; local_clock timestamp;
 e jsonb; used integer; allowed_count integer; invitation boolean; scout_verified boolean:=false; source_proof jsonb;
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
 invitation:=coalesce(e->>'includes_invitation','false')='true' or e->>'content_type' in('VIP_INVITATION','PRODUCT_UPDATE','FEATURE_ANNOUNCEMENT');
 if invitation and w.destination<>'free' then return jsonb_build_object('allowed',false,'terminal',true,'reason','VIP_SALES_CONTENT_BLOCKED');end if;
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
 if (e->>'generated_at')::timestamptz<day_start and (e->>'content_id' like 'education:%' or e->>'content_type' not in('EDUCATION','VIP_INVITATION','PRODUCT_UPDATE','FEATURE_ANNOUNCEMENT')) then return jsonb_build_object('allowed',false,'terminal',true,'reason','EDITORIAL_DAY_EXPIRED');end if;
 if local_clock::time>='22:00'::time or local_clock::time<'07:00'::time then return jsonb_build_object('allowed',false,'terminal',true,'reason','EDITORIAL_QUIET_HOURS');end if;
 select * into slot from public.telegram_editorial_slots where work_id=p_work;
 if slot.granted_at is null then
  allowed_count:=case when w.destination='free' then program.daily_free_limit else program.daily_vip_limit end;
  select count(*) into used from public.telegram_editorial_slots where destination=w.destination and granted_at>=day_start and granted_at<day_start+interval '1 day';
  if used>=allowed_count then return jsonb_build_object('allowed',false,'terminal',true,'reason','EDITORIAL_DAILY_ALLOWANCE_REACHED');end if;
  if invitation and exists(select 1 from public.telegram_editorial_slots where destination=w.destination and granted_at>=day_start and granted_at<day_start+interval '1 day' and includes_invitation) then return jsonb_build_object('allowed',false,'terminal',true,'reason','FREE_INVITATION_ALLOWANCE_REACHED');end if;
 end if;
 if slot.work_id is null then
  select max(granted_at)+interval '2 hours' into due from public.telegram_editorial_slots where destination=w.destination;
  due:=greatest(case when scout_verified then now_at else now_at+interval '2 minutes'+random()*interval '10 minutes' end,coalesce(due,now_at));
  insert into public.telegram_editorial_slots(work_id,destination,eligible_at,content_type,includes_invitation) values(p_work,w.destination,due,e->>'content_type',invitation) returning * into slot;
 end if;
 due:=slot.eligible_at;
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
