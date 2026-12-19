begin;

-- Owner-requested policy applies to the economic market, even if a native
-- perpetual is quoted 24/7. It never blocks management of an existing position.
create function hashibot_private.forex_weekend_entry_allowed(p_market text,p_at timestamptz,p_symbol text)
returns boolean language sql stable security invoker set search_path='' as $$
 select case
  when p_at is null or not isfinite(p_at) then false
  when p_market='crypto' then true
  when p_market is distinct from 'forex' then false
  else not (
   extract(isodow from p_at at time zone 'America/New_York')=6
   or (extract(isodow from p_at at time zone 'America/New_York')=5 and (p_at at time zone 'America/New_York')::time>=time '16:59')
   or (extract(isodow from p_at at time zone 'America/New_York')=7 and (p_at at time zone 'America/New_York')::time<
    case when upper(coalesce(p_symbol,''))~'^(XAU|XAG|GOLD|SILVER)' then time '18:05' else time '17:05' end)
  ) end;
$$;
revoke all on function hashibot_private.forex_weekend_entry_allowed(text,timestamptz,text) from public,anon,authenticated,service_role;

create function hashibot_private.forex_weekend_horizon_allowed(p_market text,p_start timestamptz,p_end timestamptz,p_symbol text)
returns boolean language plpgsql stable security invoker set search_path='' as $$
declare local_start timestamp;friday date;closes_at timestamptz;reopens_at timestamptz;
begin
 if not hashibot_private.forex_weekend_entry_allowed(p_market,p_start,p_symbol) or p_end is null or not isfinite(p_end) or p_end<p_start then return false;end if;
 if p_market='crypto' then return true;end if;
 local_start:=p_start at time zone 'America/New_York';
 friday:=(date_trunc('week',local_start)+interval '4 days')::date;
 closes_at:=(friday+time '16:59') at time zone 'America/New_York';
 reopens_at:=((friday+2)+case when upper(coalesce(p_symbol,''))~'^(XAU|XAG|GOLD|SILVER)' then time '18:05' else time '17:05' end) at time zone 'America/New_York';
 if p_start>=reopens_at then closes_at:=((friday+7)+time '16:59') at time zone 'America/New_York';end if;
 return p_end<closes_at;
end$$;
revoke all on function hashibot_private.forex_weekend_horizon_allowed(text,timestamptz,timestamptz,text) from public,anon,authenticated,service_role;

create function hashibot_private.enforce_forex_weekend_entry() returns trigger
language plpgsql security invoker set search_path='' as $$
declare new_entry boolean:=false;
begin
 if tg_op='INSERT' then new_entry:=new.status in('WATCH','ARMED','ACTIVE');
 elsif new.status='ACTIVE' and old.status is distinct from 'ACTIVE' then new_entry:=true;
 end if;
 if new_entry and not hashibot_private.forex_weekend_entry_allowed(new.plan->>'market',clock_timestamp(),new.plan->>'symbol')
 then raise exception 'AI_FOREX_WEEKEND_CLOSED';end if;
 return new;
end$$;
revoke all on function hashibot_private.enforce_forex_weekend_entry() from public,anon,authenticated,service_role;
create trigger ai_forex_weekend_entry before insert or update of status on public.ai_opportunity_plans
 for each row execute function hashibot_private.enforce_forex_weekend_entry();

-- A queue may cross the close after the original admission. Only new-entry
-- messages are held; TP, SL and other existing lifecycle updates still pass.
alter function public.ai_opportunity_publication_truth(text,text) rename to ai_opportunity_publication_truth_before_weekend;
revoke all on function public.ai_opportunity_publication_truth_before_weekend(text,text) from public,anon,authenticated,service_role;
create function public.ai_opportunity_publication_truth(p_event_id text,p_destination text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare a public.ai_opportunity_plans;e public.ai_opportunity_events;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into e from public.ai_opportunity_events where id=p_event_id;
 select * into a from public.ai_opportunity_plans where id=e.opportunity_id;
 if e.event_type in('WATCH','ARMED','ACTIVE') and not hashibot_private.forex_weekend_entry_allowed(a.plan->>'market',clock_timestamp(),a.plan->>'symbol')
 then return jsonb_build_object('allowed',false,'reason','AI_FOREX_WEEKEND_CLOSED');end if;
 return public.ai_opportunity_publication_truth_before_weekend(p_event_id,p_destination);
end$$;
revoke all on function public.ai_opportunity_publication_truth(text,text) from public,anon,authenticated;
grant execute on function public.ai_opportunity_publication_truth(text,text) to service_role;

-- Replace the old Friday-20:00-UTC Swing horizon convention in the existing
-- authority, preserving all source, cost, context and publication checks.
do $patch$
declare definition text;before_text text:=$old$if p_plan->>'track'='SWING' and p_plan->>'market'='forex' and exists(select 1 from generate_series(t,t+(p_plan->>'maxHoldBars')::integer*interval '1 hour',interval '1 hour') at_time
  where extract(isodow from at_time at time zone 'UTC') in(6,7) or (extract(isodow from at_time at time zone 'UTC')=5 and extract(hour from at_time at time zone 'UTC')>=20))$old$;
 after_text text:=$new$if p_plan->>'track'='SWING' and p_plan->>'market'='forex' and not hashibot_private.forex_weekend_horizon_allowed('forex',t,t+(p_plan->>'maxHoldBars')::integer*interval '1 hour',p_plan->>'symbol')$new$;
begin
 definition:=pg_get_functiondef('public.admit_strategy_gpt_opportunity(text,jsonb,text,jsonb,jsonb)'::regprocedure);
 if position(before_text in definition)=0 then raise exception 'FOREX_WEEKEND_ADMISSION_PATCH_TARGET_CHANGED';end if;
 execute replace(definition,before_text,after_text);
end$patch$;

-- Read-only, bounded history in the existing admin refresh. The legacy event
-- type remains immutable; callers classify its reason and current plan state.
create index ai_opportunity_recent_diagnostics on public.ai_opportunity_events(occurred_at desc)
 where event_type='DATA_GAP';
alter function public.ai_opportunity_overview() rename to ai_opportunity_overview_before_diagnostics;
revoke all on function public.ai_opportunity_overview_before_diagnostics() from public,anon,authenticated,service_role;
create function public.ai_opportunity_overview() returns jsonb
language plpgsql security definer set search_path='' as $$
declare overview jsonb;diagnostics jsonb;
begin
 -- The existing authority authenticates the same administrator before any read.
 overview:=public.ai_opportunity_overview_before_diagnostics();
 select coalesce(jsonb_agg(to_jsonb(d) order by d.occurred_at desc),'[]'::jsonb) into diagnostics from (
  select e.id,e.opportunity_id,p.plan->>'symbol' symbol,e.event->>'reason' reason,e.occurred_at,
   p.status current_status,p.state->>'holdReason' current_hold_reason
  from public.ai_opportunity_events e join public.ai_opportunity_plans p on p.id=e.opportunity_id
  where e.event_type='DATA_GAP' and e.occurred_at>=clock_timestamp()-interval '24 hours'
  order by e.occurred_at desc limit 50
 ) d;
 return overview||jsonb_build_object('recent_diagnostics',diagnostics,'diagnostics_since',clock_timestamp()-interval '24 hours');
end$$;
revoke all on function public.ai_opportunity_overview() from public,anon;
grant execute on function public.ai_opportunity_overview() to authenticated,service_role;

commit;
