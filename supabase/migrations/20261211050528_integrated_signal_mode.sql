-- The checked-in review fixes the maximum scope. Operators can narrow it and pause either audience.
create table public.vip_signal_strategy_controls (
  strategy_id text primary key,
  version text not null default '1.0.0',
  release_status text not null check (release_status in ('PRIVATE','ELIGIBLE','REJECTED')),
  reviewed_symbols text[] not null,
  publication_symbols text[] not null default '{}',
  enabled_symbols text[] not null,
  evidence_ref text not null,
  shadow_enabled boolean not null default false,
  publication_enabled boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  check (enabled_symbols <@ reviewed_symbols and publication_symbols <@ reviewed_symbols),
  check (release_status='ELIGIBLE' or cardinality(publication_symbols)=0),
  check (not publication_enabled or release_status='ELIGIBLE' and enabled_symbols && publication_symbols),
  check (not shadow_enabled or release_status<>'REJECTED')
);
alter table public.vip_signal_strategy_controls enable row level security;
revoke all on public.vip_signal_strategy_controls from public, anon, authenticated, service_role;
grant select on public.vip_signal_strategy_controls to service_role, authenticated;
create policy vip_signal_admin_read on public.vip_signal_strategy_controls for select to authenticated using ((select public.is_admin()));

with specs(id,status,symbols,eligible,ref) as (values
 ('SM-trend-pullback','REJECTED','BTCUSDT ETHUSDT SOLUSDT 1000PEPEUSDT XRPUSDT DOGEUSDT SUIUSDT ADAUSDT AAVEUSDT TAOUSDT','','../crypto-vip-signal-mode/RESULTS.md'),
 ('SM-range-rotation','REJECTED','BTCUSDT ETHUSDT SOLUSDT 1000PEPEUSDT XRPUSDT DOGEUSDT SUIUSDT ADAUSDT AAVEUSDT TAOUSDT','','../crypto-vip-signal-mode/RESULTS.md'),
 ('SM-session-break','REJECTED','BTCUSDT ETHUSDT SOLUSDT 1000PEPEUSDT XRPUSDT DOGEUSDT SUIUSDT ADAUSDT AAVEUSDT TAOUSDT','','../crypto-vip-signal-mode/RESULTS.md'),
 ('SM-inside-flag','PRIVATE','BTCUSDT ETHUSDT SOLUSDT 1000PEPEUSDT XRPUSDT DOGEUSDT SUIUSDT ADAUSDT AAVEUSDT TAOUSDT','','../crypto-vip-signal-mode/RESULTS.md'),
 ('SM-failed-extreme','REJECTED','BTCUSDT ETHUSDT SOLUSDT 1000PEPEUSDT XRPUSDT DOGEUSDT SUIUSDT ADAUSDT AAVEUSDT TAOUSDT','','../crypto-vip-signal-mode/RESULTS.md'),
 ('FX-IMBALANCE','REJECTED','EURUSD GBPUSD USDJPY GBPJPY AUDUSD USDCAD EURJPY USDCHF NZDUSD EURGBP AUDJPY GBPCHF XAUUSD','','../forex-vip-strategy-layer/scorecard.json'),
 ('FX-OPEN-DRIVE','REJECTED','EURUSD GBPUSD USDJPY GBPJPY AUDUSD USDCAD EURJPY USDCHF NZDUSD EURGBP AUDJPY GBPCHF XAUUSD','','../forex-vip-strategy-layer/scorecard.json'),
 ('FX-SESSION-HOUR','REJECTED','EURUSD GBPUSD USDJPY GBPJPY AUDUSD USDCAD EURJPY USDCHF NZDUSD EURGBP AUDJPY GBPCHF','','../forex-vip-strategy-layer/scorecard.json'),
 ('FX-H4-FAILURE','PRIVATE','EURGBP','','../forex-vip-strategy-layer/scorecard.json'),
 ('basis_shock','PRIVATE','BTCUSDT ETHUSDT SOLUSDT 1000PEPEUSDT XRPUSDT DOGEUSDT SUIUSDT ADAUSDT AAVEUSDT TAOUSDT','','crypto-portfolios.json'),
 ('spot_breadth','PRIVATE','BTCUSDT ETHUSDT SOLUSDT 1000PEPEUSDT XRPUSDT DOGEUSDT SUIUSDT ADAUSDT AAVEUSDT TAOUSDT','','crypto-portfolios.json'),
 ('swing_continuation','PRIVATE','BTCUSDT ETHUSDT SOLUSDT','','crypto-portfolios.json'),
 ('crypto.daily-ema-trend','ELIGIBLE','BTCUSDT ETHUSDT','ETHUSDT','spot-delay.json'),
 ('crypto.alt-relative-strength-v1','PRIVATE','BNBUSDT SOLUSDT XRPUSDT','','../daily-connected/combined-summary.json'),
 ('CR-COMPRESSION','REJECTED','BTCUSDT ETHUSDT SOLUSDT','','practical.json'),
 ('FX-GOLD-H1-MOMENTUM','PRIVATE','XAUUSD','','forex-portfolios.json'),
 ('FX-GOLD-M5-PULLBACK','PRIVATE','XAUUSD','','forex-portfolios.json'),
 ('FX-GOLD-M5-BAND','REJECTED','XAUUSD','','forex-portfolios.json'),
 ('FX-BALANCE','PRIVATE','XAUUSD','','forex-portfolios.json'),
 ('FX-COMPRESSION','REJECTED','GBPUSD USDJPY','','practical.json'),
 ('FX-H4-CHANNEL','PRIVATE','GBPUSD USDJPY','','practical.json')
)
insert into public.vip_signal_strategy_controls(strategy_id,release_status,reviewed_symbols,enabled_symbols,publication_symbols,evidence_ref)
select id,status,string_to_array(symbols,' '),string_to_array(symbols,' '),string_to_array(eligible,' '),
  'docs/research/integrated-signal-mode/'||ref from specs;

create function public.configure_vip_signal_strategy(p_id text,p_version text,p_symbols text[],p_shadow boolean,p_publish boolean,p_updated_at timestamptz)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not coalesce(is_admin(),false) then raise exception 'ADMIN_REQUIRED'; end if;
  if p_symbols is null or array_position(p_symbols,null) is not null then raise exception 'SYMBOLS_REQUIRED'; end if;
  update vip_signal_strategy_controls set enabled_symbols=p_symbols,shadow_enabled=p_shadow,publication_enabled=p_publish,
    updated_at=clock_timestamp(),updated_by=auth.uid()
  where strategy_id=p_id and version=p_version and updated_at=p_updated_at;
  if not found then raise exception 'SIGNAL_CONFIGURATION_CHANGED'; end if;
end $$;
revoke all on function public.configure_vip_signal_strategy(text,text,text[],boolean,boolean,timestamptz) from public,anon,service_role;
grant execute on function public.configure_vip_signal_strategy(text,text,text[],boolean,boolean,timestamptz) to authenticated;

create function public.vip_signal_can_publish(p_strategy text,p_version text,p_symbol text) returns boolean
language sql stable set search_path=public,pg_temp as $$
  select exists(select 1 from vip_signal_strategy_controls where strategy_id=p_strategy and version=p_version
    and release_status='ELIGIBLE' and publication_enabled and p_symbol=any(publication_symbols) and p_symbol=any(enabled_symbols));
$$;
revoke all on function public.vip_signal_can_publish(text,text,text) from public,anon,authenticated;
grant execute on function public.vip_signal_can_publish(text,text,text) to service_role;

-- Both PRs extend this function. Route by the sample selected before the outcome was observed.
alter function public.enqueue_vip_free_sample(text,timestamptz,jsonb) rename to enqueue_vip_free_sample_fx;
create function public.enqueue_vip_free_sample(p_event_key text,p_time timestamptz,p_payload jsonb)
returns void language plpgsql set search_path=public,pg_temp as $$
declare parent text:=left(p_event_key,-length(':FREE_RESULT'));
begin
  if p_payload->>'kind'='RESULT' and exists(select 1 from vip_free_samples where setup_id=parent and channel='vip_crypto') then
    perform record_vip_crypto_followup(parent||':FREE_PREVIEW:free',p_event_key,'VIP_FREE_SAMPLE',p_time,p_payload);
  else
    perform enqueue_vip_free_sample_fx(p_event_key,p_time,p_payload);
  end if;
end $$;
revoke all on function public.enqueue_vip_free_sample(text,timestamptz,jsonb) from public,anon,authenticated,service_role;

-- For the private M5 clock the batch still uses the original single-row CAS and never writes the customer outbox.
create or replace function public.commit_vip_shadow_batch(p_version integer,p_state jsonb,p_events jsonb,p_results jsonb default '[]')
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare boundary bigint:=(p_state->>'at')::bigint;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED'; end if;
  if boundary is null or boundary<=0 or mod(boundary,300000)<>0
    or jsonb_typeof(p_events) is distinct from 'array' or jsonb_typeof(p_results) is distinct from 'array'
    then raise exception 'VIP_SHADOW_BATCH_INVALID'; end if;
  update vip_engine_shadow_state set version=version+1,state=p_state
    where id=1 and version=p_version and coalesce((state->>'at')::bigint,0)<=boundary;
  if not found then return false; end if;
  insert into vip_engine_shadow_batches values(p_version+1,to_timestamp(boundary/1000.0),p_events,p_results);
  return true;
end $$;

alter function public.commit_vip_engine_batch(integer,jsonb,jsonb,jsonb) rename to commit_vip_bracket_batch;
revoke all on function public.commit_vip_bracket_batch(integer,jsonb,jsonb,jsonb) from public,anon,authenticated,service_role;

create function public.commit_vip_engine_batch(p_version integer,p_state jsonb,p_events jsonb,p_results jsonb default '[]')
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare prior jsonb; e jsonb; r jsonb; pos jsonb; setup text; kind text; sym text; observed timestamptz;
  parent uuid; preview uuid; batch_events jsonb; batch_results jsonb; entered numeric; stop numeric; finished bigint; boundary bigint:=(p_state->>'at')::bigint; due bigint;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED'; end if;
  select state into prior from vip_engine_state where id=1 and version=p_version for update;
  if not found then return false; end if;
  if jsonb_typeof(p_events) is distinct from 'array' or jsonb_typeof(p_results) is distinct from 'array'
    then raise exception 'VIP_BATCH_INVALID'; end if;
  for e in select value from jsonb_array_elements(p_events) where value->>'signal_status' in ('CONDITIONAL','CONFIRMED') loop
    -- Serialize a concurrent admin revocation against the final admission check.
    perform 1 from vip_signal_strategy_controls where strategy_id=e->>'strategy_id' for share;
    if not vip_signal_can_publish(e->>'strategy_id',e->>'strategy_version',e->>'symbol') then raise exception 'VIP_SIGNAL_MODE_RELEASE_REQUIRED'; end if;
  end loop;
  select coalesce(jsonb_agg(value order by i),'[]') into batch_events from jsonb_array_elements(p_events) with ordinality as q(value,i)
    where value->>'management' is distinct from 'DAILY_SPOT_TRAIL';
  select coalesce(jsonb_agg(value order by i),'[]') into batch_results from jsonb_array_elements(p_results) with ordinality as q(value,i)
    where value->>'strategy' is distinct from 'crypto.daily-ema-trend';
  if not commit_vip_bracket_batch(p_version,p_state,batch_events,batch_results) then return false; end if;

  for e in select value from jsonb_array_elements(p_events) where value->>'management'='DAILY_SPOT_TRAIL' loop
    sym:=e->>'symbol'; kind:=e->>'signal_status';
    setup:=coalesce(e->>'conditional_id',e->>'parent_conditional_id');
    observed:=(e->>'timestamp_utc')::timestamptz;
    due:=case when kind='CONDITIONAL' and mod(boundary,86400000)=85500000 then boundary+900000 else boundary end;
    if (e->>'channel',e->>'instrument',e->>'strategy_id',e->>'direction',e->>'track',e->>'strategy_version')
      is distinct from ('vip_crypto'::text,'SPOT'::text,'crypto.daily-ema-trend'::text,'LONG'::text,'SWING'::text,'1.0.0'::text) or e ?| array['tp1','tp2','grade']
      or not coalesce(sym in ('ETHUSDT','BTCUSDT') and observed=to_timestamp(boundary/1000.0) and
        (kind='CANCELLED' and prior#>>array['spotWatches',sym,'conditional_id']=setup and
          e->>'cancel_reason'='EXPIRED' and p_state#>>array['spotWatches',sym,'conditional_id'] is null
         or kind in ('CONDITIONAL','CONFIRMED') and mod(due,86400000)=0
          and setup='vip-v1:crypto.daily-ema-trend:'||sym||':LONG:'||due::text)
        and (e->>'sl')::numeric>0 and (e->>'sl')::numeric<(e->>'entry_low')::numeric
        and (e->>'entry_low')::numeric<(e->>'entry_high')::numeric,false)
      then raise exception 'SPOT_TRAIL_TERMS_INVALID'; end if;
    if kind='CONDITIONAL' and due<>boundary and
        (p_state#>>array['spotWatches',sym,'conditional_id'] is distinct from setup or (e->>'expires_at')::timestamptz is distinct from to_timestamp(due/1000.0))
      then raise exception 'SPOT_DAILY_WATCH_INVALID'; end if;
    if kind='CONFIRMED' then
      pos:=p_state->'spotTrend'->sym;
      entered:=(e->>'entry_price')::numeric; stop:=(e->>'sl')::numeric;
      if not coalesce((e->>'entry_expires_at')::timestamptz=observed+interval '16 minutes'
        and entered between (e->>'entry_low')::numeric and (e->>'entry_high')::numeric
        and pos->>'id'=setup and (pos->>'entry')::numeric=entered and (pos->>'initialStop')::numeric=stop
        and (pos->>'stop')::numeric=stop and (pos->>'openedAt')::bigint=(p_state->>'at')::bigint
        and exists(select 1 from canonical_lifecycle_events where event_key=setup||':CONDITIONAL'),false)
        then raise exception 'SPOT_TRAIL_CONFIRMATION_INVALID'; end if;
    end if;
    parent:=enqueue_canonical_lifecycle_event(setup||':'||kind,'VIP_CONDITIONAL',1,null,null,null,null,observed,
      jsonb_build_object('lifecycle',e,'channel','vip_crypto','setup_id',setup),array['vip_crypto']);
    if kind='CONFIRMED' then
      insert into vip_free_samples values((observed at time zone 'Africa/Nairobi')::date,'vip_crypto',setup,parent) on conflict do nothing;
      if found then perform enqueue_vip_free_sample(setup||':FREE_PREVIEW',observed,jsonb_build_object('kind','PREVIEW',
        'symbol',sym,'direction','LONG','reference',left(parent::text,12))); end if;
    end if;
  end loop;
  for r in select value from jsonb_array_elements(p_results) where value->>'strategy'='crypto.daily-ema-trend' loop
    sym:=r->>'symbol'; setup:=r->>'setupId'; pos:=prior->'spotTrend'->sym; kind:=r->>'outcome'; finished:=(r->>'closedAt')::bigint;
    if not coalesce(pos->>'id'=setup and kind in ('TRAIL_UPDATE','TRAIL_STOP','REGIME_EXIT') and
      finished>(pos->>'lastDaily')::bigint and finished<=(p_state->>'at')::bigint and mod(finished,86400000)=0 and
      (r->>'exitPrice')::numeric>0 and (kind<>'TRAIL_UPDATE' or (r->>'exitPrice')::numeric>(pos->>'stop')::numeric) and
      (kind='TRAIL_UPDATE' or coalesce(p_state#>>array['spotTrend',sym,'id'],'')<>setup),false)
      then raise exception 'SPOT_TRAIL_OUTCOME_INVALID'; end if;
    observed:=to_timestamp(finished/1000.0);
    perform record_vip_crypto_followup(setup||':CONFIRMED:vip_crypto',
      setup||case when kind='TRAIL_UPDATE' then ':TRAIL:'||finished else ':PRIMARY_RESULT' end,'VIP_SPOT_MANAGEMENT',observed,
      jsonb_build_object('setup_id',setup,'channel','vip_crypto','symbol',sym,'direction','LONG','outcome',kind,'level',r->'exitPrice',
        'initial_stop',pos->'initialStop','entry',pos->'entry','strategy_version','1.0.0','net_r',
        case when kind<>'TRAIL_UPDATE' then ((r->>'exitPrice')::numeric-(pos->>'entry')::numeric*1.0026)/
          nullif((pos->>'entry')::numeric-(pos->>'initialStop')::numeric,0) end));
    if kind<>'TRAIL_UPDATE' then
      select signal_event_id into preview from vip_free_samples where setup_id=setup and channel='vip_crypto';
      if found then perform enqueue_vip_free_sample(setup||':FREE_RESULT',observed,jsonb_build_object('kind','RESULT','symbol',sym,
        'outcome',kind,'reference',left(preview::text,12))); end if;
    end if;
  end loop;
  return true;
end $$;
revoke all on function public.commit_vip_engine_batch(integer,jsonb,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.commit_vip_engine_batch(integer,jsonb,jsonb,jsonb) to service_role;

alter function public.vip_crypto_entry_released(text,text) rename to vip_crypto_bracket_released;
revoke all on function public.vip_crypto_bracket_released(text,text) from public,anon,authenticated,service_role;
create function public.vip_crypto_entry_released(p_setup text,p_status text) returns boolean
language sql stable security definer set search_path=public,pg_temp as $$
  select exists(select 1 from canonical_lifecycle_events e
    where p_status in ('CONDITIONAL','CONFIRMED') and e.event_key=p_setup||':'||p_status and e.event_type='VIP_CONDITIONAL'
      and e.payload->>'channel'='vip_crypto'
      and vip_signal_can_publish(e.payload#>>'{lifecycle,strategy_id}',e.payload#>>'{lifecycle,strategy_version}',e.payload#>>'{lifecycle,symbol}')
      and (e.payload#>>'{lifecycle,management}'='DAILY_SPOT_TRAIL' or vip_crypto_bracket_released(p_setup,p_status)));
$$;
revoke all on function public.vip_crypto_entry_released(text,text) from public,anon,authenticated;
grant execute on function public.vip_crypto_entry_released(text,text) to service_role;

drop function public.my_crypto_vip_channel();
create function public.my_crypto_vip_channel()
returns table(setup_id text,occurred_at timestamptz,status text,symbol text,direction text,
  entry numeric,stop_loss numeric,target1 numeric,target2 numeric,detail text,expires_at timestamptz,
  entry_low numeric,entry_high numeric,exit_by timestamptz,outcome_price numeric, track text, expected_holding text, management text, entry_expires_at timestamptz)
language sql stable security definer set search_path=public,pg_temp as $$
  with delivered as (
    select e.occurred_at,e.payload,e.payload->>'setup_id' as parent,
      coalesce(e.payload->'lifecycle'->>'signal_status',e.payload->>'outcome') as status
    from canonical_lifecycle_events e join signal_publication_work w on w.entity_id=e.id
    where auth.uid() is not null and has_product_entitlement(auth.uid(),'crypto_signal_room',now())
      and e.event_type in ('VIP_CONDITIONAL','VIP_CRYPTO_REFERENCE_OUTCOME','VIP_SPOT_MANAGEMENT') and e.payload->>'channel'='vip_crypto'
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
    (plan->>'exit_by')::timestamptz,(d.payload->>'level')::numeric,plan->>'track',plan->>'expected_holding',plan->>'management',(plan->>'entry_expires_at')::timestamptz
  from latest d cross join lateral (
    select e.payload->'lifecycle' as plan from canonical_lifecycle_events e
    where e.event_key=d.parent||case when d.status in ('CONDITIONAL','CANCELLED') then ':CONDITIONAL' else ':CONFIRMED' end
      and e.event_type='VIP_CONDITIONAL' and e.event_version=1
  ) source order by d.occurred_at desc,d.parent limit 12;
$$;
revoke all on function public.my_crypto_vip_channel() from public,anon;
grant execute on function public.my_crypto_vip_channel() to authenticated;

create or replace function public.my_forex_vip_activity()
returns table(setup_id text, occurred_at timestamptz, detail jsonb)
language sql stable security definer set search_path=public,pg_temp as $$
  select setup_id, occurred_at, detail from (
    select distinct on (e.payload->>'setup_id') e.payload->>'setup_id' as setup_id, e.occurred_at,
      case when e.event_type='VIP_FX_REFERENCE_RESULT' then jsonb_build_object(
        'signal_status',e.payload->>'outcome','symbol',e.payload->>'symbol','direction',e.payload->>'direction',
        'strategy_id',e.payload->>'strategy_id','basis','BID_CHART_REFERENCE')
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


create function public.my_crypto_free_sample()
returns table(reference text, symbol text, direction text, confirmed_at timestamptz, outcome text, closed_at timestamptz)
language sql stable security definer set search_path=public,pg_temp as $$
  select preview.payload->>'reference', preview.payload->>'symbol', preview.payload->>'direction', preview.occurred_at,
    closed.outcome, closed.occurred_at
  from public.vip_free_samples s
  join public.canonical_lifecycle_events preview on preview.event_key=s.setup_id||':FREE_PREVIEW'
    and preview.event_type='VIP_FREE_SAMPLE' and preview.payload->>'kind'='PREVIEW'
  join public.signal_publication_work pw on pw.entity_type='lifecycle_event' and pw.entity_id=preview.id
    and pw.event_version=preview.event_version and pw.destination='free' and pw.status='sent' and exists(select 1 from canonical_telegram_delivery_parts d where d.publication_work_id=pw.id and d.message_part=0 and d.state='DELIVERED' and nullif(d.telegram_message_id,'') is not null)
  left join lateral (
    select r.payload->>'outcome' as outcome,r.occurred_at from public.canonical_lifecycle_events r
    join public.signal_publication_work rw on rw.entity_type='lifecycle_event' and rw.entity_id=r.id
      and rw.event_version=r.event_version and rw.destination='free' and rw.status='sent' and exists(select 1 from canonical_telegram_delivery_parts d where d.publication_work_id=rw.id and d.message_part=0 and d.state='DELIVERED' and nullif(d.telegram_message_id,'') is not null)
    where r.event_key=s.setup_id||':FREE_RESULT' and r.event_type='VIP_FREE_SAMPLE'
      and r.payload->>'kind'='RESULT' and r.payload->>'reference'=preview.payload->>'reference'
      and r.payload->>'outcome' in ('TP1','STOP','TIME_EXIT','TRAIL_STOP','REGIME_EXIT') and r.occurred_at<=now()
  ) closed on true
  where s.channel='vip_crypto' and preview.occurred_at<=now() and auth.uid() is not null
  order by s.sample_day desc limit 1;
$$;
revoke all on function public.my_crypto_free_sample() from public,anon;
grant execute on function public.my_crypto_free_sample() to authenticated;

create index vip_shadow_observed_idx on public.vip_engine_shadow_batches(observed_at);

create function public.vip_signal_forward_performance()
returns table(strategy_id text, version text, confirmations bigint, outcomes bigint, scored bigint,
  net_r numeric, profit_factor numeric, customer_confirmations bigint, customer_outcomes bigint, unresolved bigint, customer_scored bigint, customer_net_r numeric, customer_pf numeric, last_seen timestamptz)
language sql stable security definer set search_path=public,pg_temp as $$
  with recent as materialized (
    select * from vip_engine_shadow_batches where is_admin() and observed_at>=now()-interval '30 days'
  ), private_events as (
    select e->>'strategy_id' id,e->>'strategy_version' v,count(*) n,max(observed_at) last_seen
    from recent cross join lateral jsonb_array_elements(events) e where e->>'signal_status'='CONFIRMED' group by 1,2
  ), private_results as (
    select r->>'strategy' id,r->>'version' v,count(*) filter(where r->>'outcome'<>'UNRESOLVED') n,count(*) filter(where r->>'outcome'='UNRESOLVED') missing,count(r->>'netR') scored,sum((r->>'netR')::numeric) net,
      sum(greatest((r->>'netR')::numeric,0))/nullif(-sum(least((r->>'netR')::numeric,0)),0) pf,max(observed_at) last_seen
    from recent cross join lateral jsonb_array_elements(reference_results) r where r->>'outcome'<>'TRAIL_UPDATE' group by 1,2
  ), customer as (
    select plan.payload#>>'{lifecycle,strategy_id}' id,plan.payload#>>'{lifecycle,strategy_version}' v,
      count(*) filter(where e.event_type='VIP_CONDITIONAL') entries,count(*) filter(where e.event_type<>'VIP_CONDITIONAL') exits,
      count(e.payload->>'net_r') scored,sum((e.payload->>'net_r')::numeric) net,
      sum(greatest((e.payload->>'net_r')::numeric,0))/nullif(-sum(least((e.payload->>'net_r')::numeric,0)),0) pf,max(e.occurred_at) last_seen
    from canonical_lifecycle_events e join canonical_lifecycle_events plan on plan.event_key=(e.payload->>'setup_id')||':CONFIRMED'
      and plan.event_type='VIP_CONDITIONAL' and plan.event_version=1
    where is_admin() and e.occurred_at>=now()-interval '30 days' and
      (e.event_type='VIP_CONDITIONAL' and e.payload#>>'{lifecycle,signal_status}'='CONFIRMED'
       or e.event_type in ('VIP_FX_REFERENCE_RESULT','VIP_CRYPTO_REFERENCE_OUTCOME','VIP_SPOT_MANAGEMENT') and e.payload->>'outcome'<>'TRAIL_UPDATE')
      and exists(select 1 from signal_publication_work w join canonical_telegram_delivery_parts d on d.publication_work_id=w.id
        where w.entity_id=e.id and w.destination=e.payload->>'channel' and w.status='sent' and w.entity_type='lifecycle_event'
          and d.message_part=0 and d.state='DELIVERED' and nullif(d.telegram_message_id,'') is not null) group by 1,2
  )
  select s.strategy_id,s.version,coalesce(t.n,0),coalesce(r.n,0),coalesce(r.scored,0),r.net,r.pf,
    coalesce(c.entries,0),coalesce(c.exits,0),coalesce(r.missing,0),coalesce(c.scored,0),c.net,c.pf,greatest(t.last_seen,r.last_seen,c.last_seen)
  from vip_signal_strategy_controls s left join private_events t on (s.strategy_id,s.version)=(t.id,t.v)
    left join private_results r on (s.strategy_id,s.version)=(r.id,r.v) left join customer c on (s.strategy_id,s.version)=(c.id,c.v)
  where is_admin() order by 1;
$$;
revoke all on function public.vip_signal_forward_performance() from public,anon,service_role;
grant execute on function public.vip_signal_forward_performance() to authenticated;
