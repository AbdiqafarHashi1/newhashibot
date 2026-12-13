-- A single optional-content program controls all Free/VIP editorial publishers.
-- Installing it never enables a schedule, spends API credits or sends a message.
create table public.signal_editorial_program (
 id smallint primary key default 1 check(id=1), enabled boolean not null default false,
 education_enabled boolean not null default true, free_enabled boolean not null default true,
 daily_vip_limit integer not null default 4 check(daily_vip_limit between 1 and 4),
 daily_free_limit integer not null default 3 check(daily_free_limit between 1 and 3),
 version bigint not null default 1, approved_by uuid references auth.users(id),
 approved_at timestamptz, valid_until timestamptz, updated_at timestamptz not null default now(),
 check(not enabled or (approved_by is not null and approved_at is not null and valid_until>approved_at))
);
insert into public.signal_editorial_program(id) values(1);
alter table public.signal_editorial_program enable row level security;
revoke all on public.signal_editorial_program from public,anon,authenticated;
grant select on public.signal_editorial_program to authenticated;
grant select,insert,update on public.signal_editorial_program to service_role;
create policy signal_program_admin_read on public.signal_editorial_program for select to authenticated using(public.is_admin());

create function public.save_signal_editorial_program(p_enabled boolean,p_education_enabled boolean,p_free_enabled boolean,p_vip_limit integer,p_free_limit integer)
returns public.signal_editorial_program language plpgsql security definer set search_path=public,pg_temp as $$
declare result public.signal_editorial_program;
begin
 if auth.uid() is null or not public.is_admin() then raise exception 'ADMIN_REQUIRED';end if;
 if p_enabled is null or p_education_enabled is null or p_free_enabled is null or p_vip_limit not between 1 and 4 or p_free_limit not between 1 and 3 then raise exception 'BOUNDED_EDITORIAL_POLICY_REQUIRED';end if;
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

-- The replacement program owns all scheduled subscriber education. Preserve the
-- old pause operation, but retire creation at the database boundary as well as UI.
-- An Edge request admitted before this migration cannot recreate guide approvals.
create or replace function public.configure_release1_free_guide(p_actor uuid,p_destination uuid,p_campaign uuid,p_language text,p_templates jsonb,p_enabled boolean) returns jsonb
language plpgsql security invoker set search_path=public,pg_temp as $$
declare old public.release1_free_guide_programs;
begin
 if auth.role() is distinct from 'service_role' or not exists(select 1 from public.profiles where id=p_actor and role='admin') then raise exception 'ADMIN_REQUIRED';end if;
 if p_enabled is distinct from false then raise exception 'PROFESSIONAL_PROGRAM_REPLACES_FOUR_HOUR_GUIDE';end if;
 perform pg_advisory_xact_lock(hashtextextended('signal-editorial-program',0));
 perform pg_advisory_xact_lock(hashtextextended('free-guide:'||p_destination::text,0));
 select * into old from public.release1_free_guide_programs where destination_id=p_destination for update;
 perform 1 from public.phase_o_agent_jobs where id=any(old.job_ids) for update;
 if exists(select 1 from public.phase_o_agent_jobs where id=any(old.job_ids) and status in('CLAIMED','DELIVERING')) then raise exception 'GUIDE_BUSY_RETRY';end if;
 update public.phase_o_agent_jobs set status='CANCELLED',updated_at=now() where id=any(old.job_ids);
 update public.phase_o_approvals set revoked_at=now() where draft_id in(select id from public.phase_o_drafts where job_id=any(old.job_ids)) and revoked_at is null;
 update public.release1_free_guide_programs set enabled=false,updated_at=now() where destination_id=p_destination;
 return jsonb_build_object('state','PAUSED');
end$$;
revoke all on function public.configure_release1_free_guide(uuid,uuid,uuid,text,jsonb,boolean) from public,anon,authenticated;
grant execute on function public.configure_release1_free_guide(uuid,uuid,uuid,text,jsonb,boolean) to service_role;

alter table public.telegram_editorial_slots add column content_type text, add column includes_invitation boolean not null default false;

create or replace function public.reserve_editorial_channel_slot(p_work uuid,p_lease uuid)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare w public.signal_publication_work; slot public.telegram_editorial_slots; program public.signal_editorial_program;
 due timestamptz; recent timestamptz; now_at timestamptz:=clock_timestamp();day_start timestamptz; local_clock timestamp;
 e jsonb; used integer; allowed_count integer; invitation boolean;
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
  due:=greatest(now_at+interval '2 minutes'+random()*interval '10 minutes',coalesce(due,now_at));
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

-- Exact aggregates, not a browser sample or an invented readership statistic.
create function public.signal_channel_day_review(p_until timestamptz default now())
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare result jsonb;
begin
 if auth.uid() is null or not public.is_admin() then raise exception 'ADMIN_REQUIRED';end if;
 if p_until is null or p_until>now()+interval '1 minute' or p_until<now()-interval '90 days' then raise exception 'BOUNDED_REVIEW_WINDOW_REQUIRED';end if;
 with work as(select * from public.signal_publication_work where created_at>=p_until-interval '24 hours' and created_at<=p_until and destination in('free','vip_crypto','vip_forex_gold')),
 first_receipt as(select p.publication_work_id,min(p.updated_at) as received_at from public.canonical_telegram_delivery_parts p join work w on w.id=p.publication_work_id where p.state='DELIVERED' and p.telegram_message_id is not null and p.updated_at<=p_until group by p.publication_work_id),
 timing as(select w.destination,extract(epoch from(r.received_at-w.created_at)) as seconds from work w join first_receipt r on r.publication_work_id=w.id where w.event_type<>'EDITORIAL' and r.received_at>=w.created_at),
 counts as(select destination,count(*) as total,count(*) filter(where event_type='EDITORIAL') as editorial,count(*) filter(where event_type<>'EDITORIAL') as lifecycle,
 count(*) filter(where status='sent') as sent,count(*) filter(where status='suppressed') as held,count(*) filter(where status in('pending','processing')) as pending,count(*) filter(where status='failed') as failed from work group by destination),
 times as(select destination,count(*) as samples,max(seconds) as max_seconds,case when count(*)>=20 then percentile_cont(0.95) within group(order by seconds) else null end as p95_seconds,count(*) filter(where seconds>300) as over_five_minutes from timing group by destination),
 states as(select w.destination,p.state,count(*) as count from work w join public.canonical_telegram_delivery_parts p on p.publication_work_id=w.id group by w.destination,p.state),
 reasons as(select destination,last_error,count(*) as count from work where last_error is not null group by destination,last_error)
 select jsonb_build_object('since',p_until-interval '24 hours','until',p_until,'timezone','Africa/Nairobi',
 'channels',coalesce((select jsonb_agg(to_jsonb(c)||jsonb_build_object('transport',to_jsonb(t))) from counts c left join times t using(destination)),'[]'::jsonb),
 'part_states',coalesce((select jsonb_agg(to_jsonb(s)) from states s),'[]'::jsonb),
 'hold_reasons',coalesce((select jsonb_agg(to_jsonb(r)) from reasons r),'[]'::jsonb),
 'interpretation','Telegram receipts establish transport acknowledgement, not readership or customer fills. Transport timing excludes editorial spacing; fewer than 20 samples have no p95.') into result;
 return result;
end$$;
revoke all on function public.signal_channel_day_review(timestamptz) from public,anon;
grant execute on function public.signal_channel_day_review(timestamptz) to authenticated;
