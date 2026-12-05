-- One durable arbitrator for both VIP channels. State and outbox enqueue commit together.
create table public.vip_engine_state (
  id integer primary key check (id = 1),
  version integer not null default 0,
  state jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.vip_engine_state enable row level security;
revoke all on public.vip_engine_state from public, anon, authenticated;
grant select on public.vip_engine_state to service_role;
insert into public.vip_engine_state(id) values (1);

create function public.commit_vip_engine_batch(p_version integer, p_state jsonb, p_events jsonb)
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare
  prior public.vip_engine_state%rowtype;
  e jsonb;
  channel text;
  event_status text;
  parent text;
  event_time timestamptz;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED'; end if;
  select * into strict prior from public.vip_engine_state where id=1 for update;
  if prior.version <> p_version then return false; end if;
  if (p_state->>'at')::bigint is null or
     (p_state->>'at')::bigint < coalesce((prior.state->>'at')::bigint, 0) or
     mod((p_state->>'at')::bigint, 900000) <> 0 or jsonb_typeof(p_events) is distinct from 'array' then
    raise exception 'VIP_BATCH_INVALID';
  end if;
  for e in select value from jsonb_array_elements(p_events) loop
    event_status := e->>'signal_status';
    parent := coalesce(e->>'conditional_id', e->>'parent_conditional_id');
    event_time := (e->>'timestamp_utc')::timestamptz;
    channel := case when e->>'symbol' ~ '^[A-Z0-9]+USDT$' then 'vip_crypto' else 'vip_forex_gold' end;
    if event_status is null or event_status not in ('CONDITIONAL','CONFIRMED','CANCELLED') or
       parent is null or parent not like 'vip-v1:%' or event_time is null or
       (event_status <> 'CANCELLED' and event_time <> to_timestamp((p_state->>'at')::double precision / 1000)) or
       (event_status = 'CANCELLED' and (
         event_time < to_timestamp((p_state->>'at')::double precision / 1000) or
         event_time >= to_timestamp((p_state->>'at')::double precision / 1000) + interval '15 minutes' or
         e->>'cancel_reason' is null or e->>'cancel_reason' not in ('FRONT_RUN_TP1','EXPIRED','CORRELATION_BLOCK')
       )) or
       (event_status <> 'CANCELLED' and e->>'channel' is distinct from channel) then
      raise exception 'VIP_LIFECYCLE_EVENT_INVALID';
    end if;
    if (prior.state->>'at')::bigint = (p_state->>'at')::bigint
       and (event_status <> 'CANCELLED' or e->>'cancel_reason' <> 'FRONT_RUN_TP1') then
      raise exception 'VIP_INTRABAR_CANCELLATION_ONLY';
    end if;
    if event_status <> 'CONDITIONAL' and exists (
      select 1 from public.canonical_lifecycle_events
        where event_key in (parent || ':CONFIRMED', parent || ':CANCELLED')
    ) then raise exception 'VIP_LIFECYCLE_ALREADY_TERMINAL'; end if;
    if event_status <> 'CONDITIONAL' and not exists (
      select 1 from public.canonical_lifecycle_events
        where event_key = parent || ':CONDITIONAL' and event_type = 'VIP_CONDITIONAL'
          and payload->'lifecycle'->>'channel' = channel
          and payload->'lifecycle'->>'symbol' = e->>'symbol'
          and payload->'lifecycle'->>'strategy_id' = e->>'strategy_id'
    ) then raise exception 'VIP_LIFECYCLE_PARENT_REQUIRED'; end if;
    perform public.enqueue_canonical_lifecycle_event(
      parent || ':' || event_status, 'VIP_CONDITIONAL', 1, null, null, null, null, event_time,
      jsonb_build_object('lifecycle', e, 'channel', channel, 'setup_id', parent), array[channel]
    );
  end loop;
  update public.vip_engine_state set version=version+1, state=p_state, updated_at=now() where id=1;
  return true;
end;
$$;
revoke all on function public.commit_vip_engine_batch(integer,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.commit_vip_engine_batch(integer,jsonb,jsonb) to service_role;


-- Daily EMA warmup needs at least 51 broker sessions. Keep the existing intraday retention.
create or replace function public.prune_mt5_market_data(p_account_id uuid)
returns void language sql security definer set search_path=public as $$
  delete from public.mt5_market_candles where account_id=p_account_id
    and open_time < now() - case when timeframe='1d' then interval '365 days' else interval '45 days' end;
$$;
