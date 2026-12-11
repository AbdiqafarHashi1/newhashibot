-- Only independently released Signal Mode strategies can enter the customer outbox.
-- This migration grants no releases. The scanner role can read the registry.
create table public.vip_crypto_signal_releases (
  strategy_id text primary key,
  evidence_ref text not null check (length(trim(evidence_ref)) > 0)
);
alter table public.vip_crypto_signal_releases enable row level security;
revoke all on public.vip_crypto_signal_releases from public, anon, authenticated, service_role;
grant select on public.vip_crypto_signal_releases to service_role;

-- Recheck at send time, including the redacted Free preview waiting in the outbox.
create function public.vip_crypto_entry_released(p_setup text,p_status text) returns boolean
language sql stable security definer set search_path=public,pg_temp as $$
  select exists(
    select 1 from canonical_lifecycle_events e join vip_crypto_signal_releases s
      on s.strategy_id=e.payload->'lifecycle'->>'strategy_id'
    where p_status in ('CONDITIONAL','CONFIRMED') and e.event_key=p_setup||':'||p_status
      and e.event_type='VIP_CONDITIONAL' and e.event_version=1 and e.payload->>'channel'='vip_crypto'
      and e.payload->'lifecycle'->>'grade'='A++' and e.payload->'lifecycle'->>'management'='FULL_TARGET'
  );
$$;
revoke all on function public.vip_crypto_entry_released(text,text) from public,anon,authenticated;
grant execute on function public.vip_crypto_entry_released(text,text) to service_role;

alter function public.commit_vip_engine_batch(integer,jsonb,jsonb,jsonb) rename to commit_vip_engine_batch_v2;
revoke all on function public.commit_vip_engine_batch_v2(integer,jsonb,jsonb,jsonb) from public,anon,authenticated,service_role;
create function public.commit_vip_engine_batch(p_version integer,p_state jsonb,p_events jsonb,p_results jsonb default '[]')
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare prior jsonb; r jsonb; e jsonb; pos jsonb; plan jsonb; sample_id uuid;
  setup text; finished bigint; deadline bigint; level numeric; side integer; legacy_results jsonb;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED'; end if;
  select state into prior from vip_engine_state where id=1 and version=p_version for update;
  if not found then return false; end if;
  if jsonb_typeof(p_results) is distinct from 'array' then raise exception 'VIP_BATCH_INVALID'; end if;
  for e in select value from jsonb_array_elements(p_events) loop
    if e->>'signal_status' in ('CONDITIONAL','CONFIRMED') and e->>'channel'='vip_crypto' then
      if e->>'grade' is distinct from 'A++' or e->>'management' is distinct from 'FULL_TARGET' or
         not exists(select 1 from vip_crypto_signal_releases where strategy_id=e->>'strategy_id') then
        raise exception 'VIP_SIGNAL_MODE_RELEASE_REQUIRED';
      end if;
      side := case e->>'direction' when 'LONG' then 1 when 'SHORT' then -1 end;
      if side is null or not (e ?& array['entry_low','entry_high','sl','tp1','tp2','exit_by']) or
         not coalesce((e->>'entry_low')::numeric > 0 and (e->>'entry_low')::numeric <= (e->>'entry_high')::numeric and
           (e->>'sl')::numeric > 0 and (e->>'tp1')::numeric > 0 and (e->>'tp1')::numeric = (e->>'tp2')::numeric and
           side*((e->>'entry_low')::numeric-(e->>'sl')::numeric)>0 and side*((e->>'entry_high')::numeric-(e->>'sl')::numeric)>0 and
           side*((e->>'tp1')::numeric-(e->>'entry_low')::numeric)>0 and side*((e->>'tp1')::numeric-(e->>'entry_high')::numeric)>0 and
           (e->>'exit_by')::timestamptz > (e->>'timestamp_utc')::timestamptz,false) then
        raise exception 'VIP_SIGNAL_TERMS_INVALID';
      end if;
      if e->>'signal_status'='CONFIRMED' and not coalesce(
        (e->>'entry_price')::numeric between (e->>'entry_low')::numeric and (e->>'entry_high')::numeric and
        (e->>'exit_by')::timestamptz=(e->>'timestamp_utc')::timestamptz+interval '24 hours',false) then
        raise exception 'VIP_SIGNAL_CONFIRMATION_INVALID';
      end if;
    end if;
  end loop;
  select coalesce(jsonb_agg(value),'[]'::jsonb) into legacy_results from jsonb_array_elements(p_results)
    where not coalesce((prior->'active'->(value->>'setupId')) ? 'expiresAt',false);
  if not commit_vip_engine_batch_v2(p_version,p_state,p_events,legacy_results) then return false; end if;
  for r in select value from jsonb_array_elements(p_results)
      where (prior->'active'->(value->>'setupId')) ? 'expiresAt' loop
    setup:=r->>'setupId';
    pos:=prior->'active'->setup;
    select payload->'lifecycle' into strict plan from canonical_lifecycle_events
      where event_key=setup||':CONFIRMED' and event_type='VIP_CONDITIONAL' and event_version=1;
    finished:=(r->>'closedAt')::bigint;
    deadline:=(pos->>'expiresAt')::bigint;
    level:=(r->>'exitPrice')::numeric;
    side:=case plan->>'direction' when 'LONG' then 1 else -1 end;
    if plan->>'management' is distinct from 'FULL_TARGET' or plan->>'channel' is distinct from 'vip_crypto' or
       (pos->>'published')::boolean is distinct from true or (pos->>'primaryDone')::boolean is distinct from false or
       p_state->'active'->setup is not null or finished is null or mod(finished,900000)<>0 or
       finished <= (pos->>'lastAt')::bigint or finished > (p_state->>'at')::bigint or
       deadline is distinct from (extract(epoch from (plan->>'exit_by')::timestamptz)*1000)::bigint or finished > deadline or
       level is null or level <= 0 or r->>'outcome' is null or r->>'outcome' not in ('TP1','STOP','TIME_EXIT') or
       (r->>'outcome'='TP1' and level<>(plan->>'tp1')::numeric) or
       (r->>'outcome'='STOP' and side*(level-(plan->>'sl')::numeric)>0) or
       (r->>'outcome'='TIME_EXIT' and (finished<>deadline or side*(level-(plan->>'sl')::numeric)<=0
         or side*((plan->>'tp1')::numeric-level)<=0)) then
      raise exception 'VIP_SIGNAL_REFERENCE_OUTCOME_INVALID';
    end if;
    perform record_vip_crypto_followup(setup||':CONFIRMED:vip_crypto',setup||':PRIMARY_RESULT',
      'VIP_CRYPTO_REFERENCE_OUTCOME',to_timestamp(finished/1000.0),jsonb_build_object(
        'channel','vip_crypto','setup_id',setup,'symbol',plan->>'symbol','direction',plan->>'direction',
        'outcome',r->>'outcome','level',level));
    select signal_event_id into sample_id from vip_free_samples where setup_id=setup and channel='vip_crypto';
    if found then
      perform enqueue_vip_free_sample(setup||':FREE_RESULT',to_timestamp(finished/1000.0),jsonb_build_object(
        'kind','RESULT','symbol',plan->>'symbol','outcome',r->>'outcome','reference',left(sample_id::text,12)));
    end if;
  end loop;
  return true;
end $$;
revoke all on function public.commit_vip_engine_batch(integer,jsonb,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.commit_vip_engine_batch(integer,jsonb,jsonb,jsonb) to service_role;

drop function public.my_crypto_vip_channel();
create function public.my_crypto_vip_channel()
returns table(setup_id text,occurred_at timestamptz,status text,symbol text,direction text,
  entry numeric,stop_loss numeric,target1 numeric,target2 numeric,detail text,expires_at timestamptz,
  entry_low numeric,entry_high numeric,exit_by timestamptz,outcome_price numeric)
language sql stable security definer set search_path=public,pg_temp as $$
  with delivered as (
    select e.occurred_at,e.payload,e.payload->>'setup_id' as parent,
      coalesce(e.payload->'lifecycle'->>'signal_status',e.payload->>'outcome') as status
    from canonical_lifecycle_events e join signal_publication_work w on w.entity_id=e.id
    where auth.uid() is not null and has_product_entitlement(auth.uid(),'crypto_signal_room',now())
      and e.event_type in ('VIP_CONDITIONAL','VIP_CRYPTO_REFERENCE_OUTCOME') and e.payload->>'channel'='vip_crypto'
      and w.entity_type='lifecycle_event' and w.destination='vip_crypto' and w.status='sent'
      and exists(select 1 from canonical_telegram_delivery_parts d where d.publication_work_id=w.id
        and d.message_part=0 and d.state='DELIVERED' and nullif(d.telegram_message_id,'') is not null)
  ), latest as (
    select distinct on (parent) * from delivered order by parent,occurred_at desc,
      case status when 'CONDITIONAL' then 0 when 'CONFIRMED' then 1 else 2 end desc
  )
  select d.parent,d.occurred_at,d.status,plan->>'symbol',plan->>'direction',
    coalesce(plan->>'entry_price',plan->>'projected_entry')::numeric,(plan->>'sl')::numeric,
    (plan->>'tp1')::numeric,(plan->>'tp2')::numeric,coalesce(d.payload->'lifecycle'->>'cancel_reason',plan->>'trigger_condition'),
    (plan->>'expires_at')::timestamptz,(plan->>'entry_low')::numeric,(plan->>'entry_high')::numeric,
    (plan->>'exit_by')::timestamptz,(d.payload->>'level')::numeric
  from latest d cross join lateral (
    select e.payload->'lifecycle' as plan from canonical_lifecycle_events e
    where e.event_key=d.parent||case when d.status in ('CONDITIONAL','CANCELLED') then ':CONDITIONAL' else ':CONFIRMED' end
      and e.event_type='VIP_CONDITIONAL' and e.event_version=1
  ) source order by d.occurred_at desc,d.parent limit 12;
$$;
revoke all on function public.my_crypto_vip_channel() from public,anon;
grant execute on function public.my_crypto_vip_channel() to authenticated;
