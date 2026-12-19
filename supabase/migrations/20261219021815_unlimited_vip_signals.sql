begin;

-- VIP publication has no daily count ceiling. Keep the same immutable entry
-- receipts and per-room lock; account receipts retain their existing 3 + 1
-- policy. No account, brain, source approval, budget or schedule is changed.
alter table hashibot_private.ai_daily_admissions
 alter column slot type bigint using slot::bigint;
alter table hashibot_private.ai_daily_admissions
 drop constraint ai_daily_admissions_check,
 add constraint ai_daily_admissions_check check(
  slot >= 1 and (consumer in ('vip_crypto','vip_forex_gold') or slot <= 4));

create or replace function hashibot_private.ai_take_signal_slot(k text,opp uuid,event_id text)
returns boolean language plpgsql security invoker set search_path='' as $$
declare d date;entry_at timestamptz;existing hashibot_private.ai_daily_admissions;available bigint;
begin
 if k is null or k not in('vip_crypto','vip_forex_gold') or opp is null or event_id is null then return false;end if;
 select e.occurred_at into entry_at from public.ai_opportunity_events e
 join public.ai_opportunity_plans p on p.id=e.opportunity_id and p.plan_hash=e.plan_hash
 where e.id=event_id and e.opportunity_id=opp and e.event_type='ACTIVE'
 and p.mode='PUBLISH' and k=case p.plan->>'market' when 'crypto' then 'vip_crypto' when 'forex' then 'vip_forex_gold' end;
 if not found or entry_at>clock_timestamp() then return false;end if;
 d:=(entry_at at time zone 'Africa/Nairobi')::date;
 perform pg_advisory_xact_lock(hashtextextended('ai-slot:'||k,0));
 select * into existing from hashibot_private.ai_daily_admissions where consumer=k and opportunity=opp;
 if found then
  if existing.decision_id is not null then return false;end if;
  if existing.state<>'VOID' and existing.day=d then
   update hashibot_private.ai_daily_admissions set state='CONFIRMED' where consumer=k and opportunity=opp and state<>'CONFIRMED';
   return true;
  end if;
  if existing.state='CONFIRMED' then return false;end if;
 end if;
 -- This is a receipt sequence, not a configurable publication allowance.
 select coalesce(max(a.slot),0)+1 into available from hashibot_private.ai_daily_admissions a
  where a.consumer=k and a.day=d and a.state<>'VOID';
 insert into hashibot_private.ai_daily_admissions(consumer,opportunity,day,slot,state,decision_id)
 values(k,opp,d,available,'CONFIRMED',null)
 on conflict(consumer,opportunity) do update set day=excluded.day,slot=excluded.slot,state='CONFIRMED'
 where hashibot_private.ai_daily_admissions.decision_id is null and hashibot_private.ai_daily_admissions.state in('RESERVED','VOID');
 return found;
end$$;
revoke all on function hashibot_private.ai_take_signal_slot(text,uuid,text) from public,anon,authenticated,service_role;

-- Any older internal caller must use the same ACTIVE-event receipt, rather
-- than restoring a hidden five-slot limit or reserving an unconfirmed WATCH.
-- The account branch below keeps the existing normal/conditional-bonus rules.
create or replace function hashibot_private.ai_take_slot(k text,opp uuid,decision text,bonus_allowed boolean)
returns boolean language plpgsql set search_path=pg_catalog,hashibot_private as $$
declare d date;existing ai_daily_admissions;lim integer;available integer;active_event text;
begin
 if k in('vip_crypto','vip_forex_gold') then
  if decision is not null then return false;end if;
  select e.id into active_event from public.ai_opportunity_events e
   where e.opportunity_id=opp and e.event_type='ACTIVE' order by e.occurred_at,e.id limit 1;
  return ai_take_signal_slot(k,opp,active_event);
 end if;
 perform pg_advisory_xact_lock(hashtextextended('ai-slot:'||k,0));d:=ai_day();
 select * into existing from ai_daily_admissions where consumer=k and opportunity=opp;
 if found then return existing.state<>'VOID' and existing.decision_id is not distinct from decision and existing.day=d;end if;
 lim:=case when decision is not null then 3 else 0 end;
 select min(n) into available from generate_series(1,lim)n where not exists(
  select 1 from ai_daily_admissions where consumer=k and day=d and slot=n and state<>'VOID');
 if available is null and lim=3 and bonus_allowed and
   (select count(*) from ai_daily_admissions where consumer=k and day=d and slot<=3 and state='CONFIRMED')=3
   and ai_slots(k,d)=3 then available:=4;end if;
 if available is null then return false;end if;
 insert into ai_daily_admissions values(k,opp,d,available,'RESERVED',decision);
 return true;
end$$;
revoke all on function hashibot_private.ai_take_slot(text,uuid,text,boolean) from public,anon,authenticated,service_role;

-- Change only the room-count predicate in the current commercial-demand
-- implementation. Account demand, private demo identity and paid request
-- budgets remain exactly as approved. Assert each predecessor before editing.
do $unlimited_signal_policy$
declare definition text;
 needle text:=' and hashibot_private.ai_slots(lower(d.audience),hashibot_private.ai_day())<5';
begin
 definition:=pg_get_functiondef('public.ai_consumer_profile_demand_before_private_source(boolean)'::regprocedure);
 if position(needle in definition)=0 then raise exception 'AI_SIGNAL_DEMAND_PREDECESSOR_UNEXPECTED';end if;
 execute replace(definition,needle,'');

 definition:=pg_get_functiondef('public.ai_opportunity_publication_truth_before_private_source(text,text)'::regprocedure);
 if position('AI_VIP_DAILY_LIMIT' in definition)=0 or position('hashibot_private.ai_take_signal_slot' in definition)=0
 then raise exception 'AI_SIGNAL_RECEIPT_PREDECESSOR_UNEXPECTED';end if;
 execute replace(definition,'AI_VIP_DAILY_LIMIT','AI_SIGNAL_ADMISSION_INVALID');

 definition:=pg_get_functiondef('public.admin_original_status_before_private_source()'::regprocedure);
 if position($needle$'day',d,'crypto'$needle$ in definition)=0
  or position($needle$a.policy_overrides?'ai_objective_stop' as locked$needle$ in definition)=0
 then raise exception 'AI_SIGNAL_STATUS_PREDECESSOR_UNEXPECTED';end if;
 definition:=replace(definition,$needle$'day',d,'crypto'$needle$,
  $replacement$'signalLimitMode','UNLIMITED','signalDailyLimit',null,'day',d,'crypto'$replacement$);
 definition:=replace(definition,$needle$a.policy_overrides?'ai_objective_stop' as locked$needle$,
  $replacement$hashibot_private.ai_demo_signal_mirror_scope(a) is not null as "demoSignalMirror",
      a.policy_overrides?'ai_objective_stop' as locked$replacement$);
 execute definition;
end $unlimited_signal_policy$;

commit;
