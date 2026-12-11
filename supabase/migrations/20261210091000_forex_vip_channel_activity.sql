-- Preserve the existing CAS, release checks and preselected Free samples. Record primary
-- chart outcomes for every published FX plan, including plans outside the Free sample.
alter function public.commit_vip_engine_batch(integer,jsonb,jsonb,jsonb) rename to commit_vip_engine_batch_core;
revoke execute on function public.commit_vip_engine_batch_core(integer,jsonb,jsonb,jsonb) from service_role;

create function public.commit_vip_engine_batch(p_version integer, p_state jsonb, p_events jsonb, p_results jsonb default '[]'::jsonb)
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare
  previous jsonb;
  result jsonb;
  setup text;
  position jsonb;
  confirmation public.canonical_lifecycle_events%rowtype;
  acknowledged boolean;
  closed_at bigint;
  payload jsonb;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED'; end if;
  select state into strict previous from public.vip_engine_state where id = 1 for update;
  if not public.commit_vip_engine_batch_core(p_version,p_state,p_events,p_results) then return false; end if;
  for result in select value from jsonb_array_elements(p_results) loop
    setup := result->>'setupId';
    select e.* into confirmation from public.canonical_lifecycle_events e
      where e.event_key = setup || ':CONFIRMED' and e.event_version = 1 and e.event_type = 'VIP_CONDITIONAL'
        and e.payload->>'channel' = 'vip_forex_gold';
    if not found then continue; end if;
    position := previous->'active'->setup;
    closed_at := (result->>'closedAt')::bigint;
    if (position->>'published')::boolean is distinct from true or (position->>'primaryDone')::boolean is distinct from false or
      (position->>'lastAt')::bigint is null or closed_at is null or closed_at <= (position->>'lastAt')::bigint or
      closed_at > (p_state->>'at')::bigint or coalesce(result->>'outcome','') not in ('TP1','STOP') or
      (p_state->'active'->setup is not null and
        ((p_state->'active'->setup->>'primaryDone')::boolean is distinct from true or result->>'outcome' <> 'TP1')) then
      raise exception 'VIP_FX_REFERENCE_RESULT_INVALID';
    end if;
    -- Serialize result creation against acknowledgement. Either transaction may arrive first.
    select status = 'sent' into strict acknowledged from public.signal_publication_work
      where entity_type='lifecycle_event' and entity_id=confirmation.id and destination='vip_forex_gold' for update;
    payload := jsonb_build_object('channel','vip_forex_gold','setup_id',setup,'kind','BID_CHART_REFERENCE',
      'symbol',confirmation.payload#>>'{lifecycle,symbol}', 'strategy_id',confirmation.payload#>>'{lifecycle,strategy_id}',
      'direction',confirmation.payload#>>'{lifecycle,direction}', 'outcome',result->>'outcome');
    perform public.enqueue_canonical_lifecycle_event(setup||':PRIMARY_RESULT','VIP_FX_REFERENCE_RESULT',1,
      null,null,null,null,to_timestamp(closed_at::double precision/1000),payload,
      case when acknowledged then array['vip_forex_gold'] else array[]::text[] end);
  end loop;
  return true;
end $$;
revoke all on function public.commit_vip_engine_batch(integer,jsonb,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.commit_vip_engine_batch(integer,jsonb,jsonb,jsonb) to service_role;

create function public.enqueue_acknowledged_fx_result() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare r public.canonical_lifecycle_events%rowtype;
begin
  select result.* into r from public.canonical_lifecycle_events confirmation
    join public.canonical_lifecycle_events result on result.event_key=(confirmation.payload->>'setup_id')||':PRIMARY_RESULT'
      and result.event_type='VIP_FX_REFERENCE_RESULT' and result.event_version=1
    where confirmation.id=new.entity_id and confirmation.event_type='VIP_CONDITIONAL'
      and confirmation.payload->>'channel'='vip_forex_gold' and confirmation.payload#>>'{lifecycle,signal_status}'='CONFIRMED';
  if found then
    perform public.enqueue_canonical_lifecycle_event(r.event_key,r.event_type,r.event_version,
      null,null,null,null,r.occurred_at,r.payload,array['vip_forex_gold']);
  end if;
  return new;
end $$;
revoke all on function public.enqueue_acknowledged_fx_result() from public,anon,authenticated;
create trigger enqueue_acknowledged_fx_result after update of status on public.signal_publication_work
  for each row when (new.status='sent' and old.status is distinct from 'sent' and
    new.entity_type='lifecycle_event' and new.event_type='VIP_CONDITIONAL' and new.destination='vip_forex_gold')
  execute function public.enqueue_acknowledged_fx_result();

-- Read only acknowledged channel facts. Customer identity and entitlement are server-owned.
create function public.my_forex_vip_activity()
returns table(setup_id text, occurred_at timestamptz, detail jsonb)
language sql stable security definer set search_path=public,pg_temp as $$
  select setup_id, occurred_at, detail from (
    select distinct on (e.payload->>'setup_id') e.payload->>'setup_id' as setup_id, e.occurred_at,
      case when e.event_type='VIP_FX_REFERENCE_RESULT' then jsonb_build_object(
        'signal_status',e.payload->>'outcome','symbol',e.payload->>'symbol','direction',e.payload->>'direction',
        'strategy_id',e.payload->>'strategy_id','basis','BID_CHART_REFERENCE')
      else jsonb_strip_nulls(jsonb_build_object('signal_status',e.payload#>>'{lifecycle,signal_status}',
        'symbol',e.payload#>>'{lifecycle,symbol}','direction',e.payload#>>'{lifecycle,direction}',
        'strategy_id',e.payload#>>'{lifecycle,strategy_id}','trigger_condition',e.payload#>>'{lifecycle,trigger_condition}',
        'cancel_reason',e.payload#>>'{lifecycle,cancel_reason}','entry',coalesce(e.payload#>'{lifecycle,entry_price}',e.payload#>'{lifecycle,projected_entry}'),
        'sl',e.payload#>'{lifecycle,sl}','tp1',e.payload#>'{lifecycle,tp1}','tp2',e.payload#>'{lifecycle,tp2}',
        'expiry_candles',e.payload#>'{lifecycle,expiry_candles}','observation',e.payload#>>'{lifecycle,observation}')) end as detail
    from public.canonical_lifecycle_events e
    join public.signal_publication_work w on w.entity_id=e.id and w.entity_type='lifecycle_event'
      and w.event_version=e.event_version and w.event_type=e.event_type and w.destination='vip_forex_gold' and w.status='sent'
    where auth.uid() is not null and public.has_product_entitlement(auth.uid(),'crypto_signal_room',now())
      and e.event_type in ('VIP_CONDITIONAL','VIP_FX_REFERENCE_RESULT') and e.payload->>'channel'='vip_forex_gold'
      and e.customer_id is null and e.account_id is null and e.occurred_at<=now()
    order by e.payload->>'setup_id', e.occurred_at desc,
      case when e.event_type='VIP_FX_REFERENCE_RESULT' then 2 when e.payload#>>'{lifecycle,signal_status}'='CONDITIONAL' then 0 else 1 end desc, e.id
  ) acknowledged order by occurred_at desc,setup_id limit 20;
$$;
revoke all on function public.my_forex_vip_activity() from public,anon;
grant execute on function public.my_forex_vip_activity() to authenticated;

create function public.my_forex_free_sample()
returns table(reference text, symbol text, direction text, confirmed_at timestamptz, outcome text, closed_at timestamptz)
language sql stable security definer set search_path=public,pg_temp as $$
  select preview.payload->>'reference', preview.payload->>'symbol', preview.payload->>'direction', preview.occurred_at,
    closed.outcome, closed.occurred_at
  from public.vip_free_samples s
  join public.canonical_lifecycle_events preview on preview.event_key=s.setup_id||':FREE_PREVIEW'
    and preview.event_type='VIP_FREE_SAMPLE' and preview.payload->>'kind'='PREVIEW'
  join public.signal_publication_work pw on pw.entity_type='lifecycle_event' and pw.entity_id=preview.id
    and pw.event_version=preview.event_version and pw.destination='free' and pw.status='sent'
  left join lateral (
    select r.payload->>'outcome' as outcome,r.occurred_at from public.canonical_lifecycle_events r
    join public.signal_publication_work rw on rw.entity_type='lifecycle_event' and rw.entity_id=r.id
      and rw.event_version=r.event_version and rw.destination='free' and rw.status='sent'
    where r.event_key=s.setup_id||':FREE_RESULT' and r.event_type='VIP_FREE_SAMPLE'
      and r.payload->>'kind'='RESULT' and r.payload->>'reference'=preview.payload->>'reference'
      and r.payload->>'outcome' in ('TP1','STOP') and r.occurred_at<=now()
  ) closed on true
  where s.channel='vip_forex_gold' and preview.occurred_at<=now() and auth.uid() is not null
  order by s.sample_day desc limit 1;
$$;
revoke all on function public.my_forex_free_sample() from public,anon;
grant execute on function public.my_forex_free_sample() to authenticated;
