begin;

-- A WATCH is preparation, not an actionable signal. Only VIP reservations
-- without immutable ACTIVE evidence are refunded. Account limits and receipts
-- for actual entries are deliberately unchanged; no historical row is deleted.
update hashibot_private.ai_daily_admissions a
 set state='VOID'
 where a.consumer in('vip_crypto','vip_forex_gold')
 and a.decision_id is null and a.state='RESERVED'
 and not exists(select 1 from public.ai_opportunity_events e
  where e.opportunity_id=a.opportunity and e.event_type='ACTIVE');

-- Internal only. Canonical publication truth still checks the paid response,
-- immutable plan, current source permission, destination and entry freshness
-- before this helper is reached. The event's Nairobi date owns the slot so a
-- retry across midnight cannot spend another day's allowance.
create function hashibot_private.ai_take_signal_slot(k text,opp uuid,event_id text)
returns boolean language plpgsql security invoker set search_path='' as $$
declare d date;entry_at timestamptz;existing hashibot_private.ai_daily_admissions;available integer;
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
   update hashibot_private.ai_daily_admissions set state='CONFIRMED' where consumer=k and opportunity=opp;
   return true;
  end if;
  if existing.state='CONFIRMED' then return false;end if;
 end if;
 select min(n) into available from generate_series(1,5)n where not exists(
  select 1 from hashibot_private.ai_daily_admissions a where a.consumer=k and a.day=d and a.slot=n and a.state<>'VOID');
 if available is null then return false;end if;
 insert into hashibot_private.ai_daily_admissions(consumer,opportunity,day,slot,state,decision_id)
 values(k,opp,d,available,'CONFIRMED',null)
 on conflict(consumer,opportunity) do update set day=excluded.day,slot=excluded.slot,state='CONFIRMED'
 where hashibot_private.ai_daily_admissions.decision_id is null and hashibot_private.ai_daily_admissions.state in('RESERVED','VOID');
 return found;
end$$;
revoke all on function hashibot_private.ai_take_signal_slot(text,uuid,text) from public,anon,authenticated,service_role;

-- The daily wrapper was renamed by the private-source boundary. Patch that
-- exact implementation, retaining the outer private-source and Admin-stop
-- proofs and the commercial-permission check already inside this function.
do $actionable_slots$
declare definition text;
 eligibility text:=$needle$if r->>'allowed' is distinct from 'true' or p_destination='free' or r#>>'{event,type}' not in('WATCH','ACTIVE') then return r;end if;$needle$;
 parent_exemption text:=$needle$ if r#>>'{event,type}'='ACTIVE' and exists(
  select 1 from ai_opportunity_events e join canonical_lifecycle_events c on c.event_key='ai-opportunity:'||e.id
  join signal_publication_work w on w.entity_id=c.id and w.destination=p_destination
  join canonical_telegram_delivery_parts d on d.publication_work_id=w.id
  join telegram_audience_configuration room on room.audience=upper(w.destination) and room.chat_id=d.telegram_chat_id
  where e.opportunity_id=opp and e.event_type='WATCH' and d.state='DELIVERED' and d.telegram_message_id is not null)
 then return r;end if;$needle$;
 old_take text:=$needle$ai_take_slot(p_destination,opp,null,false)$needle$;
begin
 definition:=pg_get_functiondef('public.ai_opportunity_publication_truth_before_private_source(text,text)'::regprocedure);
 if position(eligibility in definition)=0 or position(parent_exemption in definition)=0 or position(old_take in definition)=0
 then raise exception 'AI_ACTIONABLE_SLOT_WRAPPER_UNEXPECTED';end if;
 definition:=replace(definition,eligibility,
  $replacement$if r->>'allowed' is distinct from 'true' or p_destination='free' or r#>>'{event,type}'<>'ACTIVE' then return r;end if;$replacement$);
 definition:=replace(definition,parent_exemption,'');
 definition:=replace(definition,old_take,'hashibot_private.ai_take_signal_slot(p_destination,opp,p_event_id)');
 execute definition;
end $actionable_slots$;

commit;
