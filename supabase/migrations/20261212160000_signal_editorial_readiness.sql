-- Policy scheduling is not a Telegram transport attempt. A busy signal channel
-- can defer evergreen approved content repeatedly without exhausting delivery.
create function public.defer_editorial_publication_work(p_work_id uuid,p_lease_token uuid,p_next_attempt_at timestamptz)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 if p_next_attempt_at is null or p_next_attempt_at<=clock_timestamp() or p_next_attempt_at>clock_timestamp()+interval '7 days' then
  raise exception 'BOUNDED_EDITORIAL_DEFERRAL_REQUIRED';
 end if;
 update public.signal_publication_work set status='pending',last_error='EDITORIAL_CHANNEL_COOLDOWN',
  next_attempt_at=p_next_attempt_at,attempt_count=greatest(attempt_count-1,0),
  lease_token=null,lease_owner=null,lease_expires_at=null,updated_at=clock_timestamp()
 where id=p_work_id and lease_token=p_lease_token and status='processing' and lease_expires_at>clock_timestamp()
  and event_type='EDITORIAL' and destination in('free','vip','vip_crypto','vip_forex_gold');
 if not found then raise exception 'ACTIVE_EDITORIAL_LEASE_REQUIRED';end if;
end$$;
revoke all on function public.defer_editorial_publication_work(uuid,uuid,timestamptz) from public,anon,authenticated;
grant execute on function public.defer_editorial_publication_work(uuid,uuid,timestamptz) to service_role;

-- Read-only inspection for the Phase 4 Admin UI. Never return cron commands,
-- request headers or Vault values, and never install or enable a schedule.
create function public.signal_mode_schedule_state()
returns table(name text,expected_schedule text,actual_schedule text,active boolean)
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 return query select expected.name,expected.schedule,j.schedule,j.active
 from (values
  ('hashibot_scheduled_market_scanner_5m','*/5 * * * *'),
  ('hashibot_outcomes_5m','1-59/5 * * * *'),
  ('hashibot_reporting_1m','* * * * *'),
  ('hashibot_conditional_watch_1m','* * * * *'),
  ('hashibot_intelligence_5m','4-59/5 * * * *'),
  ('hashibot_agents_5m','3-59/5 * * * *'),
  ('hashibot_telegram_membership_1m','* * * * *')
 ) expected(name,schedule) left join cron.job j on j.jobname=expected.name;
end$$;
revoke all on function public.signal_mode_schedule_state() from public,anon,authenticated;
grant execute on function public.signal_mode_schedule_state() to service_role;

-- Recheck the original bound approval and current editorial policy after the
-- canonical channel cooldown. Queue acceptance must not outlive an Admin pause.
create function public.phase_o_canonical_publication_policy(p_draft uuid,p_approved_at timestamptz,p_destination text)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare d public.phase_o_drafts;j public.phase_o_agent_jobs;a public.phase_o_approvals;
 cfg public.phase_o_agent_configurations;dest public.phase_o_destinations;
 expected text;local_clock timestamp;due timestamptz;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 expected:=case p_destination when 'free' then 'FREE' when 'vip_crypto' then 'VIP_CRYPTO' when 'vip_forex_gold' then 'VIP_FOREX_GOLD' end;
 select * into d from phase_o_drafts where id=p_draft;
 select * into j from phase_o_agent_jobs where id=d.job_id;
 select * into cfg from phase_o_agent_configurations where role=j.role;
 select * into dest from phase_o_destinations where id=d.destination_id;
 select * into a from phase_o_approvals where draft_id=d.id and revoked_at is null order by approved_at desc limit 1;
 if d.id is null or j.id is null or a.id is null or a.approved_at is distinct from p_approved_at
  or a.expires_at is null or a.expires_at<=now() or a.draft_version<>d.version
  or a.binding_hash is distinct from phase_o_binding_hash(d.content_hash,d.version,d.artifact_id,d.destination_id,d.offer_code) then
  return jsonb_build_object('allowed',false,'reason','CURRENT_BOUND_APPROVAL_REQUIRED');
 end if;
 if cfg.role is null or not cfg.enabled or cfg.paused_at is not null or not(j.task=any(cfg.permitted_tasks))
  or j.status in('PAUSED','CANCELLED') then return jsonb_build_object('allowed',false,'reason','EDITORIAL_ROLE_OR_JOB_PAUSED');end if;
 if expected is null or dest.id is null or dest.audience<>expected or dest.platform<>'TELEGRAM'
  or not dest.enabled or dest.configuration_state<>'READY' or dest.permission_verified_at is null
  or not(j.role=any(dest.permitted_roles)) or not(j.language=any(dest.languages)) or not(j.content_type=any(dest.allowed_content_types)) then
  return jsonb_build_object('allowed',false,'reason','DESTINATION_NOT_CURRENTLY_ELIGIBLE');
 end if;
 if dest.external_identity_ref is not null and not exists(select 1 from telegram_audience_configuration c
  where c.audience=expected and c.chat_id=dest.external_identity_ref and c.enabled and c.bot_permission_verified_at is not null) then
  return jsonb_build_object('allowed',false,'reason','CHANNEL_DESTINATION_MISMATCH');
 end if;
 if expected<>'FREE' and j.task in('UPGRADE_POST','SOCIAL_EXPORT') then return jsonb_build_object('allowed',false,'reason','VIP_SALES_CONTENT_BLOCKED');end if;
 if j.campaign_id is not null and not exists(select 1 from phase_o_campaigns c where c.id=j.campaign_id and c.status='ACTIVE') then
  return jsonb_build_object('allowed',false,'reason','EDITORIAL_CAMPAIGN_PAUSED');
 end if;
 local_clock:=now() at time zone dest.quiet_timezone;
 if dest.quiet_start is not null and dest.quiet_end is not null and
  (case when dest.quiet_start<dest.quiet_end then local_clock::time>=dest.quiet_start and local_clock::time<dest.quiet_end
   else local_clock::time>=dest.quiet_start or local_clock::time<dest.quiet_end end) then
  due:=(local_clock::date+dest.quiet_end+case when dest.quiet_start>=dest.quiet_end and local_clock::time>=dest.quiet_start then interval '1 day' else interval '0 days' end) at time zone dest.quiet_timezone;
  return jsonb_build_object('allowed',false,'reason','DESTINATION_QUIET_HOURS','next_attempt_at',due);
 end if;
 return jsonb_build_object('allowed',true);
end$$;
revoke all on function public.phase_o_canonical_publication_policy(uuid,timestamptz,text) from public,anon,authenticated;
grant execute on function public.phase_o_canonical_publication_policy(uuid,timestamptz,text) to service_role;

create function public.signal_mode_free_guide_state()
returns table(destination_id uuid,campaign_id uuid,enabled boolean,valid_until timestamptz,prepared_templates bigint)
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 return query select g.destination_id,g.campaign_id,g.enabled,g.valid_until,
  (select count(distinct j.id) from phase_o_agent_jobs j join phase_o_drafts d on d.id::text=j.checkpoint->>'draft_id'
   join lateral(select * from phase_o_approvals p where p.draft_id=d.id and p.revoked_at is null order by p.approved_at desc limit 1) a on true
   cross join lateral(select phase_o_canonical_publication_policy(d.id,a.approved_at,'free') as policy) r
   where j.id=any(g.job_ids) and j.task='UPGRADE_POST' and j.destination_id=g.destination_id and j.campaign_id=g.campaign_id
    and a.used_count<a.max_uses and ((r.policy->>'allowed')::boolean or r.policy->>'reason'='DESTINATION_QUIET_HOURS'))
 from release1_free_guide_programs g;
end$$;
revoke all on function public.signal_mode_free_guide_state() from public,anon,authenticated;
grant execute on function public.signal_mode_free_guide_state() to service_role;
