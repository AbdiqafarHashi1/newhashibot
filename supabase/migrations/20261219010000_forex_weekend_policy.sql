-- Owner-selected no-new-entry weekend for Forex and Gold, including native
-- Bybit TradFi perpetuals. Existing ACTIVE positions retain all management.
-- Boundaries follow New York DST: Friday16:59 until Sunday17:05.
create function public.forex_market_entry_allowed(p_market text,p_at timestamptz default now())
returns boolean language sql stable parallel safe set search_path='' as $$
 select coalesce(p_market='crypto' or (p_market='forex' and p_at is not null
  and not (extract(isodow from ny)=6
   or extract(isodow from ny)=7 and ny::time<time '17:05'
   or extract(isodow from ny)=5 and ny::time>=time '16:59')),false)
 from (select p_at at time zone 'America/New_York' ny) local_time
$$;
create function public.forex_market_holding_allowed(p_at timestamptz,p_holding_seconds numeric)
returns boolean language sql stable parallel safe set search_path='' as $$
 select coalesce(public.forex_market_entry_allowed('forex',p_at)
  and p_holding_seconds>=0
  and p_at+p_holding_seconds*interval '1 second'<next_close,false)
 from (select (close_local+(case when p_at at time zone 'America/New_York'>=close_local
  then interval '7 days' else interval '0 days' end)) at time zone 'America/New_York' next_close
  from (select date_trunc('week',p_at at time zone 'America/New_York')
   +interval '4 days 16 hours 59 minutes' close_local) local_close) closure
$$;
revoke all on function public.forex_market_entry_allowed(text,timestamptz),public.forex_market_holding_allowed(timestamptz,numeric) from public,anon,authenticated;
grant execute on function public.forex_market_entry_allowed(text,timestamptz),public.forex_market_holding_allowed(timestamptz,numeric) to service_role;

-- New writes cannot create a weekend watch/entry even if a worker was running
-- across the Friday boundary. Updating or closing an already ACTIVE plan works.
create function hashibot_private.ai_forex_market_session_guard() returns trigger
language plpgsql security definer set search_path='' as $$begin
 if new.plan->>'market'<>'forex' or new.status not in('WATCH','ARMED','ACTIVE') then return new;end if;
 if tg_op='UPDATE' and old.status='ACTIVE' and old.plan->>'market'='forex' then return new;end if;
 if not public.forex_market_entry_allowed('forex',clock_timestamp()) then raise exception 'FOREX_WEEKEND_MARKET_CLOSED';end if;
 return new;
end$$;
revoke all on function hashibot_private.ai_forex_market_session_guard() from public,anon,authenticated,service_role;
create trigger ai_forex_market_session_guard before insert or update on public.ai_opportunity_plans
 for each row execute function hashibot_private.ai_forex_market_session_guard();

-- Replace the older fixed Friday20:00UTC swing rule. It closed too early in
-- winter and hourly sampling could miss a boundary inside the holding window.
do $$declare
 definition text:=pg_get_functiondef('public.admit_strategy_gpt_opportunity(text,jsonb,text,jsonb,jsonb)'::regprocedure);
 needle text:=$needle$if p_plan->>'track'='SWING' and p_plan->>'market'='forex' and exists(select 1 from generate_series(t,t+(p_plan->>'maxHoldBars')::integer*interval '1 hour',interval '1 hour') at_time
  where extract(isodow from at_time at time zone 'UTC') in(6,7) or (extract(isodow from at_time at time zone 'UTC')=5 and extract(hour from at_time at time zone 'UTC')>=20))$needle$;
 replacement text:=$replacement$if p_plan->>'track'='SWING' and p_plan->>'market'='forex'
  and not public.forex_market_holding_allowed(t,(p_plan->>'maxHoldBars')::numeric*3600)$replacement$;
begin
 if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then raise exception 'FOREX_WEEKEND_SWING_PATCH_MISMATCH';end if;
 execute replace(definition,needle,replacement);
end$$;

alter function public.admit_strategy_gpt_opportunity(text,jsonb,text,jsonb,jsonb) rename to admit_strategy_gpt_opportunity_before_weekend;
revoke all on function public.admit_strategy_gpt_opportunity_before_weekend(text,jsonb,text,jsonb,jsonb) from public,anon,authenticated,service_role;
create function public.admit_strategy_gpt_opportunity(p_candidate_key text,p_plan jsonb,p_plan_canonical text,p_state jsonb,p_event jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 if p_plan->>'market'='forex' and not public.forex_market_entry_allowed('forex',clock_timestamp())
 then return jsonb_build_object('allowed',false,'reason','FOREX_WEEKEND_MARKET_CLOSED');end if;
 return public.admit_strategy_gpt_opportunity_before_weekend(p_candidate_key,p_plan,p_plan_canonical,p_state,p_event);
end$$;

alter function public.ai_opportunity_publication_truth(text,text) rename to ai_opportunity_publication_truth_before_weekend;
revoke all on function public.ai_opportunity_publication_truth_before_weekend(text,text) from public,anon,authenticated,service_role;
create function public.ai_opportunity_publication_truth(p_event_id text,p_destination text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare e public.ai_opportunity_events;a public.ai_opportunity_plans;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into e from public.ai_opportunity_events where id=p_event_id;
 select * into a from public.ai_opportunity_plans where id=e.opportunity_id;
 if e.event_type in('WATCH','ACTIVE') and a.plan->>'market'='forex'
  and not public.forex_market_entry_allowed('forex',clock_timestamp())
 then return jsonb_build_object('allowed',false,'reason','FOREX_WEEKEND_MARKET_CLOSED');end if;
 return public.ai_opportunity_publication_truth_before_weekend(p_event_id,p_destination);
end$$;
revoke all on function public.admit_strategy_gpt_opportunity(text,jsonb,text,jsonb,jsonb),public.ai_opportunity_publication_truth(text,text) from public,anon,authenticated;
grant execute on function public.admit_strategy_gpt_opportunity(text,jsonb,text,jsonb,jsonb),public.ai_opportunity_publication_truth(text,text) to service_role;
