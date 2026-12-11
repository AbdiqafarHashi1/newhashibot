-- Ordinary publication scope, with the existing operator switches and reviewed symbol lists.
-- Installation changes eligibility only. New products start paused. ETH retains its operator settings.
update public.vip_signal_strategy_controls
set release_status='ELIGIBLE',
    publication_symbols=case strategy_id when 'basis_shock' then array['AAVEUSDT']
      when 'spot_breadth' then array['DOGEUSDT'] else array['XAUUSD'] end,
    evidence_ref='docs/research/integrated-signal-mode/FINAL-RELEASE.md',
    publication_enabled=false, updated_at=clock_timestamp()
where version='1.0.0' and strategy_id in ('basis_shock','spot_breadth','FX-GOLD-H1-MOMENTUM');

insert into public.vip_crypto_signal_releases(strategy_id,evidence_ref) values
  ('basis_shock','docs/research/integrated-signal-mode/FINAL-RELEASE.md'),
  ('spot_breadth','docs/research/integrated-signal-mode/FINAL-RELEASE.md')
on conflict(strategy_id) do update set evidence_ref=excluded.evidence_ref;

insert into public.vip_signal_strategy_controls(strategy_id,release_status,reviewed_symbols,enabled_symbols,evidence_ref)
select id,status,symbols,symbols,'docs/research/integrated-signal-mode/FINAL-RELEASE.md'
from (values
 ('CR-EMA-SCALP','PRIVATE',array['SOLUSDT']),
 ('FX-EMA-SCALP','REJECTED',array['GBPUSD','USDJPY']),
 ('FX-H1-TREND-RETEST','REJECTED',array['GBPUSD','USDJPY']),
 ('FX-H1-PULLBACK','PRIVATE',array['GBPUSD','USDJPY'])
) s(id,status,symbols);

create or replace function public.vip_crypto_bracket_released(p_setup text,p_status text) returns boolean
language sql stable security definer set search_path=public,pg_temp as $$
  select exists(select 1 from canonical_lifecycle_events e join vip_crypto_signal_releases s
    on s.strategy_id=e.payload#>>'{lifecycle,strategy_id}'
    where p_status in ('CONDITIONAL','CONFIRMED') and e.event_key=p_setup||':'||p_status
      and e.event_type='VIP_CONDITIONAL' and e.event_version=1 and e.payload->>'channel'='vip_crypto'
      and e.payload#>>'{lifecycle,management}'='FULL_TARGET'
      and e.payload#>>'{lifecycle,grade}' is null
      and vip_signal_can_publish(s.strategy_id,e.payload#>>'{lifecycle,strategy_version}',e.payload#>>'{lifecycle,symbol}'));
$$;

-- A redacted preview carries no version. Resolve its exact immutable confirmed parent at send time.
create function public.vip_forex_preview_released(p_setup text,p_symbol text) returns boolean
language sql stable security definer set search_path=public,pg_temp as $$
  select exists(select 1 from canonical_lifecycle_events e where e.event_key=p_setup||':CONFIRMED'
    and e.event_type='VIP_CONDITIONAL' and e.event_version=1 and e.payload->>'channel'='vip_forex_gold'
    and e.payload#>>'{lifecycle,symbol}'=p_symbol
    and vip_signal_can_publish(e.payload#>>'{lifecycle,strategy_id}',e.payload#>>'{lifecycle,strategy_version}',p_symbol));
$$;
revoke all on function public.vip_forex_preview_released(text,text) from public,anon,authenticated;
grant execute on function public.vip_forex_preview_released(text,text) to service_role;

create or replace function public.commit_vip_engine_batch_core(p_version integer,p_state jsonb,p_events jsonb,p_results jsonb default '[]')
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
      if e ? 'grade' or e->>'management' is distinct from 'FULL_TARGET' or
         not vip_signal_can_publish(e->>'strategy_id',e->>'strategy_version',e->>'symbol') or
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
        'outcome',r->>'outcome','level',level,'strategy_version',plan->>'strategy_version',
        'net_r',(side*(level-(plan->>'entry_price')::numeric)-.0008*(level+(plan->>'entry_price')::numeric))/
          nullif(abs((plan->>'entry_price')::numeric-(plan->>'sl')::numeric),0)));
    select signal_event_id into sample_id from vip_free_samples where setup_id=setup and channel='vip_crypto';
    if found then
      perform enqueue_vip_free_sample(setup||':FREE_RESULT',to_timestamp(finished/1000.0),jsonb_build_object(
        'kind','RESULT','symbol',plan->>'symbol','outcome',r->>'outcome','reference',left(sample_id::text,12)));
    end if;
  end loop;
  return true;
end $$;
-- Canonical transport acknowledges part zero before it marks the work sent.
create function public.vip_first_part_received(p_work uuid) returns boolean
language sql stable set search_path=public,pg_temp as $$
  select exists(select 1 from canonical_telegram_delivery_parts d where d.publication_work_id=p_work
    and d.message_part=0 and d.state='DELIVERED' and nullif(d.telegram_message_id,'') is not null);
$$;
revoke all on function public.vip_first_part_received(uuid) from public,anon,authenticated;
grant execute on function public.vip_first_part_received(uuid) to service_role;

-- Time-limited Forex plans use the committed confirmation deadline and a closed BID reference.
create or replace function public.commit_vip_bracket_batch(p_version integer, p_state jsonb, p_events jsonb, p_results jsonb default '[]'::jsonb)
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
  price_results jsonb;
  event jsonb;
  entry_zone jsonb;
  low_price numeric;
  high_price numeric;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED'; end if;
  select state into strict previous from public.vip_engine_state where id = 1 for update;
  if jsonb_typeof(p_results) is distinct from 'array' then raise exception 'VIP_BATCH_INVALID'; end if;
  select coalesce(jsonb_agg(value),'[]'::jsonb) into price_results from jsonb_array_elements(p_results)
    where value->>'outcome' is distinct from 'TIME';
  if not public.commit_vip_engine_batch_core(p_version,p_state,p_events,price_results) then return false; end if;
  for event in select value from jsonb_array_elements(p_events) where value ? 'entry_window' loop
    entry_zone := event->'entry_window';
    setup := event->>'parent_conditional_id';
    if event->>'channel' is distinct from 'vip_forex_gold' or event->>'signal_status' is distinct from 'CONFIRMED'
      or coalesce(event->>'direction','') not in ('LONG','SHORT') or jsonb_typeof(entry_zone) is distinct from 'object'
      or p_state#>array['active',setup,'entryWindow'] is distinct from entry_zone
      or exists(select 1 from jsonb_array_elements(jsonb_build_array(event->'entry_price',event->'sl',event->'tp1',
        event->'tp2',entry_zone->'zone_low',entry_zone->'zone_high',entry_zone->'entry_deadline_ms',entry_zone->'exit_ms'))
        where jsonb_typeof(value) is distinct from 'number') then
      raise exception 'VIP_FX_ENTRY_WINDOW_INVALID';
    end if;
    low_price := (entry_zone->>'zone_low')::numeric;
    high_price := (entry_zone->>'zone_high')::numeric;
    if low_price <= 0 or low_price > (event->>'entry_price')::numeric or high_price < (event->>'entry_price')::numeric
      or low_price >= high_price or (event->>'sl')::numeric <= 0 or (event->>'tp1')::numeric <= 0
      or event->'tp1' <> event->'tp2'
      or (event->>'direction'='LONG' and ((event->>'sl')::numeric >= low_price or (event->>'tp1')::numeric <= high_price))
      or (event->>'direction'='SHORT' and ((event->>'sl')::numeric <= high_price or (event->>'tp1')::numeric >= low_price))
      or (entry_zone->>'entry_deadline_ms')::bigint <= (p_state->>'at')::bigint
      or (entry_zone->>'exit_ms')::bigint <= (entry_zone->>'entry_deadline_ms')::bigint
      or mod((entry_zone->>'exit_ms')::bigint,900000) <> 0 then
      raise exception 'VIP_FX_ENTRY_WINDOW_INVALID';
    end if;
  end loop;
  for result in select value from jsonb_array_elements(p_results) loop
    setup := result->>'setupId';
    select e.* into confirmation from public.canonical_lifecycle_events e
      where e.event_key = setup || ':CONFIRMED' and e.event_version = 1 and e.event_type = 'VIP_CONDITIONAL'
        and e.payload->>'channel' = 'vip_forex_gold';
    if not found then
      if result->>'outcome' = 'TIME' then raise exception 'VIP_FX_TIME_EXIT_UNCONFIRMED'; end if;
      continue;
    end if;
    position := previous->'active'->setup;
    closed_at := (result->>'closedAt')::bigint;
    if (position->>'published')::boolean is distinct from true or (position->>'primaryDone')::boolean is distinct from false or
      (position->>'lastAt')::bigint is null or closed_at is null or closed_at <= (position->>'lastAt')::bigint or
      closed_at > (p_state->>'at')::bigint or coalesce(result->>'outcome','') not in ('TP1','STOP','TIME') or
      (p_state->'active'->setup is not null and
        ((p_state->'active'->setup->>'primaryDone')::boolean is distinct from true or result->>'outcome' <> 'TP1')) then
      raise exception 'VIP_FX_REFERENCE_RESULT_INVALID';
    end if;
    if result->>'outcome' = 'TIME' then
      if (position#>>'{entryWindow,exit_ms}')::bigint is distinct from closed_at or
         (confirmation.payload#>>'{lifecycle,entry_window,exit_ms}')::bigint is distinct from closed_at or
         jsonb_typeof(result->'exitPrice') is distinct from 'number' or (result->>'exitPrice')::numeric <= 0 or
         not ((result->>'exitPrice')::numeric > least((confirmation.payload#>>'{lifecycle,sl}')::numeric,(confirmation.payload#>>'{lifecycle,tp1}')::numeric)
          and (result->>'exitPrice')::numeric < greatest((confirmation.payload#>>'{lifecycle,sl}')::numeric,(confirmation.payload#>>'{lifecycle,tp1}')::numeric)) or
         (select count(*) from jsonb_array_elements(p_results) where value->>'setupId'=setup) <> 1 then
        raise exception 'VIP_FX_TIME_EXIT_INVALID';
      end if;
      if exists(select 1 from public.vip_free_samples where setup_id=setup and signal_event_id=confirmation.id) then
        perform public.enqueue_vip_free_sample(setup||':FREE_RESULT',to_timestamp(closed_at::double precision/1000),
          jsonb_build_object('kind','RESULT','symbol',confirmation.payload#>>'{lifecycle,symbol}',
            'outcome','TIME','reference',left(confirmation.id::text,12)));
      end if;
    end if;
    -- Serialize result creation against acknowledgement. Either transaction may arrive first.
    select status='sent' and vip_first_part_received(id) into strict acknowledged from public.signal_publication_work
      where entity_type='lifecycle_event' and entity_id=confirmation.id and destination='vip_forex_gold' for update;
    payload := jsonb_build_object('channel','vip_forex_gold','setup_id',setup,'kind','BID_CHART_REFERENCE',
      'symbol',confirmation.payload#>>'{lifecycle,symbol}', 'strategy_id',confirmation.payload#>>'{lifecycle,strategy_id}',
      'direction',confirmation.payload#>>'{lifecycle,direction}', 'outcome',result->>'outcome',
      'track',confirmation.payload#>>'{lifecycle,track}', 'expected_holding',confirmation.payload#>>'{lifecycle,expected_holding}')
      || case when jsonb_typeof(result->'netR')='number' and result->>'version'=confirmation.payload#>>'{lifecycle,strategy_version}'
        and result->>'symbol'=confirmation.payload#>>'{lifecycle,symbol}' and result->>'strategy'=confirmation.payload#>>'{lifecycle,strategy_id}'
        then jsonb_build_object('net_r',result->'netR','cost_model','fx-chart-cost-v1') else '{}'::jsonb end
      || case when result->>'outcome'='TIME' then jsonb_build_object('exit_price',result->'exitPrice') else '{}'::jsonb end;
    perform public.enqueue_canonical_lifecycle_event(setup||':PRIMARY_RESULT','VIP_FX_REFERENCE_RESULT',1,
      null,null,null,null,to_timestamp(closed_at::double precision/1000),payload,
      case when acknowledged then array['vip_forex_gold'] else array[]::text[] end);
  end loop;
  return true;
end $$;


-- Return the current, acknowledged editorial section separately from lifecycle signals.
create function public.my_vip_market_context(p_market text)
returns table(occurred_at timestamptz,body text)
language sql stable security definer set search_path=public,pg_temp as $$
  select e.occurred_at,section->>'body'
  from canonical_lifecycle_events e
  cross join lateral jsonb_array_elements(e.payload#>'{editorial,sections}') section
  where p_market in ('crypto','forex') and auth.uid() is not null and has_product_entitlement(auth.uid(),'crypto_signal_room',now())
    and e.event_type='EDITORIAL' and e.event_version=1 and e.occurred_at<=now()
    and e.occurred_at>=(date_trunc('day',now() at time zone 'UTC') at time zone 'UTC')
    and (p_market='crypto' or e.occurred_at>=now()-interval '1 hour')
    and e.payload#>>'{editorial,content_type}'='WATCHLIST_UPDATE'
    and e.payload#>>'{editorial,audience}'='vip' and e.payload#>'{editorial,market_scope}'=jsonb_build_array(p_market)
    and section->>'heading'=case p_market when 'crypto' then 'Spot market context' else 'Currency and gold levels' end and section->>'body'<>''
    and exists(select 1 from signal_publication_work w join canonical_telegram_delivery_parts d on d.publication_work_id=w.id
      where w.entity_id=e.id and w.entity_type='lifecycle_event' and w.event_type=e.event_type and w.event_version=e.event_version
        and w.destination=case p_market when 'crypto' then 'vip_crypto' else 'vip_forex_gold' end and w.status='sent' and d.message_part=0 and d.state='DELIVERED' and nullif(d.telegram_message_id,'') is not null)
  order by e.occurred_at desc,e.id limit 1;
$$;
revoke all on function public.my_vip_market_context(text) from public,anon,service_role;
grant execute on function public.my_vip_market_context(text) to authenticated;

create or replace function public.enqueue_acknowledged_fx_result() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare r public.canonical_lifecycle_events%rowtype;
begin
  if not vip_first_part_received(new.id) then return new; end if;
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

create or replace function public.enqueue_acknowledged_forex_free_result() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not vip_first_part_received(new.id) then return new; end if;
  insert into public.signal_publication_work(entity_type,entity_id,event_type,event_version,destination,event_key,status)
    select 'lifecycle_event',r.id,r.event_type,r.event_version,'free',r.event_key||':free','pending'
    from public.vip_free_samples s
    join public.canonical_lifecycle_events preview on preview.event_key=s.setup_id||':FREE_PREVIEW' and preview.id=new.entity_id
    join public.canonical_lifecycle_events r on r.event_key=s.setup_id||':FREE_RESULT' and r.event_type='VIP_FREE_SAMPLE'
      and r.payload->>'reference'=preview.payload->>'reference'
    where s.channel='vip_forex_gold' on conflict(event_key) do nothing;
  return new;
end $$;

create or replace function public.enqueue_vip_free_sample_fx(p_event_key text, p_time timestamptz, p_payload jsonb)
returns void language plpgsql set search_path=public,pg_temp as $$
declare event_id uuid;
  ready boolean := true;
begin
  if p_payload->>'kind'='RESULT' and exists(select 1 from public.vip_free_samples
      where channel='vip_forex_gold' and setup_id||':FREE_RESULT'=p_event_key) then
    select w.status='sent' and vip_first_part_received(w.id) into strict ready from public.signal_publication_work w
      where w.event_key=left(p_event_key,-length(':FREE_RESULT'))||':FREE_PREVIEW:free' for update;
  end if;
  insert into public.canonical_lifecycle_events(event_key,event_type,event_version,occurred_at,payload,content_hash)
    values(p_event_key,'VIP_FREE_SAMPLE',1,p_time,p_payload,md5(p_payload::text))
    on conflict(event_key,event_version) do nothing returning id into event_id;
  if ready and event_id is not null then
    insert into public.signal_publication_work(entity_type,entity_id,event_type,event_version,destination,event_key,status)
      values('lifecycle_event',event_id,'VIP_FREE_SAMPLE',1,'free',p_event_key||':free','pending');
  end if;
end $$;

create or replace function public.my_forex_vip_activity()
returns table(setup_id text, occurred_at timestamptz, detail jsonb)
language sql stable security definer set search_path=public,pg_temp as $$
  select setup_id, occurred_at, detail from (
    select distinct on (e.payload->>'setup_id') e.payload->>'setup_id' as setup_id, e.occurred_at,
      case when e.event_type='VIP_FX_REFERENCE_RESULT' then jsonb_build_object(
        'signal_status',e.payload->>'outcome','symbol',e.payload->>'symbol','direction',e.payload->>'direction',
        'strategy_id',e.payload->>'strategy_id','track',e.payload->>'track','expected_holding',e.payload->>'expected_holding','basis','BID_CHART_REFERENCE')
        || case when e.payload->>'outcome'='TIME' then jsonb_build_object('exit_price',e.payload->'exit_price') else '{}'::jsonb end
      else jsonb_strip_nulls(jsonb_build_object('signal_status',e.payload#>>'{lifecycle,signal_status}',
        'symbol',e.payload#>>'{lifecycle,symbol}','direction',e.payload#>>'{lifecycle,direction}',
        'strategy_id',e.payload#>>'{lifecycle,strategy_id}','trigger_condition',e.payload#>>'{lifecycle,trigger_condition}',
        'cancel_reason',e.payload#>>'{lifecycle,cancel_reason}','entry',coalesce(e.payload#>'{lifecycle,entry_price}',e.payload#>'{lifecycle,projected_entry}'),
        'track',e.payload#>>'{lifecycle,track}','expected_holding',e.payload#>>'{lifecycle,expected_holding}',
        'entry_window',e.payload#>'{lifecycle,entry_window}', 'sl',e.payload#>'{lifecycle,sl}','tp1',e.payload#>'{lifecycle,tp1}','tp2',e.payload#>'{lifecycle,tp2}',
        'expiry_candles',e.payload#>'{lifecycle,expiry_candles}','observation',e.payload#>>'{lifecycle,observation}')) end as detail
    from public.canonical_lifecycle_events e
    join public.signal_publication_work w on w.entity_id=e.id and w.entity_type='lifecycle_event'
      and w.event_version=e.event_version and w.event_type=e.event_type and w.destination='vip_forex_gold' and w.status='sent' and vip_first_part_received(w.id)
    where auth.uid() is not null and public.has_product_entitlement(auth.uid(),'crypto_signal_room',now())
      and e.event_type in ('VIP_CONDITIONAL','VIP_FX_REFERENCE_RESULT') and e.payload->>'channel'='vip_forex_gold'
      and e.customer_id is null and e.account_id is null and e.occurred_at<=now()
    order by e.payload->>'setup_id', e.occurred_at desc,
      case when e.event_type='VIP_FX_REFERENCE_RESULT' then 2 when e.payload#>>'{lifecycle,signal_status}'='CONDITIONAL' then 0 else 1 end desc, e.id
  ) acknowledged order by occurred_at desc,setup_id limit 20;
$$;

create or replace function public.my_forex_free_sample()
returns table(reference text, symbol text, direction text, confirmed_at timestamptz, outcome text, closed_at timestamptz)
language sql stable security definer set search_path=public,pg_temp as $$
  select preview.payload->>'reference', preview.payload->>'symbol', preview.payload->>'direction', preview.occurred_at,
    closed.outcome, closed.occurred_at
  from public.vip_free_samples s
  join public.canonical_lifecycle_events preview on preview.event_key=s.setup_id||':FREE_PREVIEW'
    and preview.event_type='VIP_FREE_SAMPLE' and preview.payload->>'kind'='PREVIEW'
  join public.signal_publication_work pw on pw.entity_type='lifecycle_event' and pw.entity_id=preview.id
    and pw.event_version=preview.event_version and pw.destination='free' and pw.status='sent' and vip_first_part_received(pw.id)
  left join lateral (
    select r.payload->>'outcome' as outcome,r.occurred_at from public.canonical_lifecycle_events r
    join public.signal_publication_work rw on rw.entity_type='lifecycle_event' and rw.entity_id=r.id
      and rw.event_version=r.event_version and rw.destination='free' and rw.status='sent' and vip_first_part_received(rw.id)
    where r.event_key=s.setup_id||':FREE_RESULT' and r.event_type='VIP_FREE_SAMPLE'
      and r.payload->>'kind'='RESULT' and r.payload->>'reference'=preview.payload->>'reference'
      and r.payload->>'outcome' in ('TP1','STOP','TIME') and r.occurred_at<=now()
  ) closed on true
  where s.channel='vip_forex_gold' and preview.occurred_at<=now() and auth.uid() is not null
  order by s.sample_day desc limit 1;
$$;
