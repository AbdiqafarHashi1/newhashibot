-- Owner-requested subscriber invitations and weekend service notices.
-- Existing room controls, program approval, immutable delivery and trade priority remain authoritative.
begin;

-- Full-target outcome labels have their own deterministic rendering version.
-- Preserve historical/in-flight evidence; never replay old outcome photos.
alter table public.subscriber_lifecycle_media drop constraint subscriber_lifecycle_media_template_version_check;
alter table public.subscriber_lifecycle_media add constraint subscriber_lifecycle_media_template_version_check
 check(template_version in('lifecycle-png/v1','lifecycle-png/v2','lifecycle-png/v3'));
alter table public.subscriber_lifecycle_media alter column template_version set default 'lifecycle-png/v3';
update public.subscriber_lifecycle_media set state='SUPPRESSED',last_error='MEDIA_TEMPLATE_UPGRADED',
 lease_token=null,lease_expires_at=null,updated_at=clock_timestamp()
 where template_version in('lifecycle-png/v1','lifecycle-png/v2') and state in('PENDING','RETRY','CLAIMED');

create or replace function hashibot_private.telegram_event_content_categories(p_event text,p_payload jsonb)
returns text[] language plpgsql immutable set search_path=pg_catalog,public,pg_temp as $$
begin
 if p_event='EDITORIAL' and p_payload#>>'{editorial,content_type}'='EXECUTION_INVITATION' then return array['promotions'];end if;
 if p_event='AI_OPPORTUNITY' then return case p_payload->>'event_type'
  when 'WATCH' then array['conditional_setups'] when 'ACTIVE' then array['new_signals'] when 'TP1' then array['tp1'] when 'TP2' then array['tp2'] when 'SL' then array['stop_loss'] when 'BREAK_EVEN' then array['break_even'] when 'TIMEOUT' then array['management_updates'] when 'INVALIDATED' then array['cancellation'] when 'EXPIRED' then array['expiry'] else null end;end if;
 return hashibot_private.telegram_event_content_categories_before_ai_opportunities(p_event,p_payload);
end$$;


create or replace function public.reserve_editorial_channel_slot(p_work uuid,p_lease uuid)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare w public.signal_publication_work; slot public.telegram_editorial_slots; program public.signal_editorial_program;
 due timestamptz; recent timestamptz; invitation_due timestamptz; now_at timestamptz:=clock_timestamp();day_start timestamptz; local_clock timestamp;
 e jsonb; used integer; allowed_count integer; invitation boolean; scout_verified boolean:=false; source_proof jsonb;
 program_edition boolean:=false;weekend_notice boolean:=false;close_notice boolean:=false;invitation_edition boolean:=false;
 ny_clock timestamp;friday date;expected_close timestamptz;expected_review timestamptz;expected_reopen timestamptz;expected_id text;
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
 program_edition:=coalesce(e->>'content_id','') like 'channel-program:v1:%';
 invitation_edition:=coalesce(e->>'content_id','') like 'channel-program:v1:invitation:%';
 weekend_notice:=coalesce(e->>'content_id','') like 'channel-program:v1:weekend:%';
 if program_edition and (e->>'source_type' is distinct from 'HUMAN_APPROVED' or e->>'requires_approval' is distinct from 'true'
   or e->>'approval_state' is distinct from 'APPROVED' or e->>'compliance_state' is distinct from 'APPROVED'
   or not coalesce(e->'source_ids' @> jsonb_build_array('signal-program:'||program.version),false)) then
  return jsonb_build_object('allowed',false,'terminal',true,'reason','CHANNEL_PROGRAM_APPROVAL_SUPERSEDED');end if;
 if invitation_edition and (not coalesce(e->'source_ids' @> '["channel-program:v1:invitation"]'::jsonb,false)
   or e->>'includes_invitation' is distinct from 'true' or e->>'content_type' not in('VIP_INVITATION','EXECUTION_INVITATION')) then
  return jsonb_build_object('allowed',false,'terminal',true,'reason','CHANNEL_PROGRAM_INVITATION_INVALID');end if;
 if e->>'content_type'='EXECUTION_INVITATION' and (not invitation_edition or w.destination not in('vip_crypto','vip_forex_gold') or e->>'audience' is distinct from 'vip') then
  return jsonb_build_object('allowed',false,'terminal',true,'reason','EXECUTION_INVITATION_PROGRAM_REQUIRED');end if;
 if weekend_notice then
  ny_clock:=now_at at time zone 'America/New_York';
  friday:=ny_clock::date-((extract(isodow from ny_clock)::integer+2)%7);
  expected_close:=(friday+time '16:59') at time zone 'America/New_York';
  -- New York's Friday close is Friday 23:59 Nairobi in summer and Saturday
  -- 00:59 in winter. The review always belongs to the following Saturday.
  expected_review:=(friday+1+time '10:00') at time zone 'Africa/Nairobi';
  expected_reopen:=(friday+2+time '17:05') at time zone 'America/New_York';
  close_notice:=e->>'content_id' like '%:FRIDAY_CLOSE';
  expected_id:='channel-program:v1:weekend:forex-weekend:'||friday::text||case when close_notice then ':FRIDAY_CLOSE' else ':WEEKEND_REVIEW' end;
  if e->>'content_id' is distinct from expected_id or e->>'content_type' is distinct from 'SESSION_BRIEF'
    or w.destination<>'vip_forex_gold' or e->>'audience' is distinct from 'vip' or e->'market_scope' is distinct from '["forex","gold"]'::jsonb
    or not coalesce(e->'source_ids' @> '["channel-program:v1:weekend"]'::jsonb,false)
    or (e->>'generated_at')::timestamptz is distinct from (case when close_notice then expected_close else expected_review end)
    or (e->>'expires_at')::timestamptz is distinct from (case when close_notice then expected_review else expected_reopen end)
    or now_at<(case when close_notice then expected_close else expected_review end)
    or now_at>=(case when close_notice then expected_review else expected_reopen end) then
   return jsonb_build_object('allowed',false,'terminal',true,'reason','FOREX_WEEKEND_NOTICE_INVALID');end if;
 end if;
 invitation:=coalesce(e->>'includes_invitation','false')='true' or e->>'content_type' in('VIP_INVITATION','EXECUTION_INVITATION','PRODUCT_UPDATE','FEATURE_ANNOUNCEMENT');
 if invitation and w.destination<>'free' and e->>'content_type'<>'EXECUTION_INVITATION' then return jsonb_build_object('allowed',false,'terminal',true,'reason','VIP_SALES_CONTENT_BLOCKED');end if;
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
 if not weekend_notice and (e->>'generated_at')::timestamptz<day_start and (e->>'content_id' like 'education:%' or e->>'content_type' not in('EDUCATION','VIP_INVITATION','PRODUCT_UPDATE','FEATURE_ANNOUNCEMENT')) then return jsonb_build_object('allowed',false,'terminal',true,'reason','EDITORIAL_DAY_EXPIRED');end if;
 if not close_notice and (local_clock::time>='22:00'::time or local_clock::time<'07:00'::time) then return jsonb_build_object('allowed',false,'terminal',true,'reason','EDITORIAL_QUIET_HOURS');end if;
 select * into slot from public.telegram_editorial_slots where work_id=p_work;
 if slot.granted_at is null then
  allowed_count:=case when w.destination='free' then program.daily_free_limit else program.daily_vip_limit end;
  select count(*) into used from public.telegram_editorial_slots where destination=w.destination and granted_at>=day_start and granted_at<day_start+interval '1 day';
  if used>=allowed_count then return jsonb_build_object('allowed',false,'terminal',true,'reason','EDITORIAL_DAILY_ALLOWANCE_REACHED');end if;
  if invitation and exists(select 1 from public.telegram_editorial_slots where destination=w.destination and granted_at>=now_at-interval '24 hours' and includes_invitation) then
   select max(granted_at)+interval '24 hours' into invitation_due from public.telegram_editorial_slots
    where destination=w.destination and includes_invitation;
   -- A fixed program edition may wait for its rolling allowance, never bypass
   -- it or survive past expiry. Other invitation policies remain unchanged.
   if not invitation_edition or e->>'expires_at' is null or invitation_due>=(e->>'expires_at')::timestamptz then
    return jsonb_build_object('allowed',false,'terminal',true,'reason','INVITATION_DAILY_ALLOWANCE_REACHED');end if;
  end if;
  if invitation and (select count(*) from public.telegram_editorial_slots where destination=w.destination and granted_at>=now_at-interval '7 days' and includes_invitation)>=3 then
   return jsonb_build_object('allowed',false,'terminal',true,'reason','INVITATION_WEEKLY_ALLOWANCE_REACHED');end if;
 end if;
 if slot.work_id is null then
  select max(granted_at)+interval '2 hours' into due from public.telegram_editorial_slots where destination=w.destination;
  due:=greatest(case when scout_verified or close_notice then now_at else now_at+interval '2 minutes'+random()*interval '10 minutes' end,coalesce(due,now_at));
  insert into public.telegram_editorial_slots(work_id,destination,eligible_at,content_type,includes_invitation) values(p_work,w.destination,due,e->>'content_type',invitation) returning * into slot;
 end if;
 due:=greatest(slot.eligible_at,coalesce(invitation_due,slot.eligible_at));
 select max(granted_at)+interval '2 hours' into recent from public.telegram_editorial_slots where destination=w.destination and work_id<>p_work;
 due:=greatest(due,coalesce(recent,due));
 select max(updated_at)+interval '2 hours' into recent from public.signal_publication_work where destination=w.destination and event_type='EDITORIAL' and status='sent' and id<>p_work;
 due:=greatest(due,coalesce(recent,due));
 select max(updated_at)+interval '30 minutes' into recent from public.signal_publication_work where destination=w.destination and event_type<>'EDITORIAL' and status='sent';
 due:=greatest(due,coalesce(recent,due));
 if exists(select 1 from public.signal_publication_work where destination=w.destination and event_type<>'EDITORIAL' and status in('pending','processing','failed') and next_attempt_at<=now_at+interval '30 minutes' and attempt_count<5) then due:=greatest(due,now_at+interval '30 minutes');end if;
 if e->>'expires_at' is not null and due>=(e->>'expires_at')::timestamptz then return jsonb_build_object('allowed',false,'terminal',true,'reason','EDITORIAL_EXPIRES_BEFORE_SLOT');end if;
 if due>now_at then
  update public.telegram_editorial_slots set eligible_at=due where work_id=p_work;
  if invitation_due>now_at then return jsonb_build_object('allowed',false,'next_attempt_at',due,'reason','INVITATION_DAILY_ALLOWANCE_WAIT');end if;
  return jsonb_build_object('allowed',false,'next_attempt_at',due);
 end if;
 update public.telegram_editorial_slots set granted_at=coalesce(granted_at,now_at) where work_id=p_work;
 return jsonb_build_object('allowed',true,'next_attempt_at',now_at);
end$$;
revoke all on function public.reserve_editorial_channel_slot(uuid,uuid) from public,anon,authenticated;
grant execute on function public.reserve_editorial_channel_slot(uuid,uuid) to service_role;

commit;
