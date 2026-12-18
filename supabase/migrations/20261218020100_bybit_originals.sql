-- Upgrade a paused installation only. Existing frozen plans retain their original feeds.
-- Never report a successful upgrade with the original source still configured.
do $paused$
begin
 perform 1 from public.ai_opportunity_program where id=1 and mode='OFF' for update;
 if not found then raise exception 'PAUSE_AI_SOURCE_BEFORE_BYBIT_MIGRATION';end if;
end$paused$;
alter table public.ai_opportunity_program
 add column bybit_first boolean not null default false,
 add column swing_enabled boolean not null default false,
 add column event_cooldown_seconds integer check(event_cooldown_seconds between 900 and 86400);
update public.ai_opportunity_program set bybit_first=true,version=version+1,frames=array['5m','15m','1h'],
 min_interval_seconds=3600,max_symbols_per_pass=least(max_symbols_per_pass,8)
 where id=1 and mode='OFF';
update public.ai_opportunity_roster set enabled=false where market='forex'
 and exists(select 1 from public.ai_opportunity_program where id=1 and bybit_first);
update public.ai_opportunity_roster set source_symbol='1000PEPEUSDT' where market='crypto' and symbol='PEPEUSDT'
 and exists(select 1 from public.ai_opportunity_program where id=1 and bybit_first);
insert into public.ai_opportunity_roster(market,symbol,source_symbol,position)
 select 'forex',s,s,30+i from unnest(array['XAUUSDT','EURUSDUSDT','GBPUSDUSDT','USDJPYUSDT']) with ordinality x(s,i)
 where exists(select 1 from public.ai_opportunity_program where id=1 and bybit_first) on conflict do nothing;

-- Extend the existing locked RPCs in place, preserving the deployed runtime, profile,
-- owner guidance, source hash, budget and execution-capacity guards. Fail on drift.
create function pg_temp.patch_original(fn regprocedure,needle text,replacement text) returns void
language plpgsql as $$
declare def text:=pg_get_functiondef(fn);
begin
 if position(needle in def)=0 then raise exception 'BYBIT_PATCH_MISSING: % %',fn,needle;end if;
 execute replace(def,needle,replacement);
end$$;
select pg_temp.patch_original('hashibot_private.ai_standard_profile_plan_matches(jsonb,text)',
 $s$or not(p->'allowedTracks' ? coalesce(p_plan->>'track',''))$s$,
 $s$or (p_plan->>'track'<>'SWING' and not(p->'allowedTracks' ? coalesce(p_plan->>'track','')))$s$);
select pg_temp.patch_original('hashibot_private.ai_standard_profile_plan_matches(jsonb,text)',
 'if h<1', $s$if p_plan->>'track'='SWING' then
   if (p->>'mode' in('PERSONAL','SIGNAL') and w=3600 and h between 48 and 72
      and p_plan#>>'{source,source}'='BYBIT_LINEAR_KLINES' and p_plan#>>'{decision,schema}'='bybit-decision/v1'
      and (select swing_enabled from public.ai_opportunity_program where id=1)) is not true then return false;end if;
   limit_seconds:=259200;
 end if;
 if h<1$s$);

do $migration$
declare fn regprocedure:='public.finish_ai_opportunity_generation_before_profiles(uuid,uuid,uuid,jsonb,jsonb,text)';
begin
 perform pg_temp.patch_original(fn,$s$when 'BINANCE_USDM_KLINES' then 'USDT_PERPETUAL'$s$,
  $s$when 'BYBIT_LINEAR_KLINES' then 'USDT_PERPETUAL' when 'BINANCE_USDM_KLINES' then 'USDT_PERPETUAL'$s$);
 perform pg_temp.patch_original(fn,$s$not in('SCALP','INTRADAY')$s$,$s$not in('SCALP','INTRADAY','SWING')$s$);
 perform pg_temp.patch_original(fn,'then 14400 else 86400 end',
  $s$then 14400 when plan_value->>'track'='SWING' and p.swing_enabled then 259200 else 86400 end$s$);
 perform pg_temp.patch_original(fn,$s$is distinct from 'NEXT_OBSERVED_OPEN'$s$,
  $s$is distinct from (case when plan_value#>>'{decision,entryKind}'='IMMEDIATE' then 'CURRENT_QUOTE' else 'NEXT_OBSERVED_OPEN' end)$s$);
 perform pg_temp.patch_original(fn,'insert into public.ai_opportunity_plans(id,',
 $s$if p.bybit_first then
   if (plan_value#>>'{source,source}'='BYBIT_LINEAR_KLINES' and plan_value#>>'{source,provider}'='BYBIT'
    and plan_value#>>'{source,identity}'='https://api.bybit.com/v5/market/kline'
    and plan_value#>>'{decision,schema}'='bybit-decision/v1'
    and plan_value#>>'{decision,entryKind}' in('IMMEDIATE','CONDITIONAL')
    and (plan_value#>>'{decision,rank}')::integer between 1 and p.max_plans_per_run
    and (plan_value#>>'{decision,rankExpiresAt}')::timestamptz>t
    and (plan_value#>>'{decision,rankExpiresAt}')::timestamptz<=(plan_value->>'expiresAt')::timestamptz
    and source_value#>'{facts,lastClose}'=plan_value#>'{decision,confirmedClose}'
    and exists(select 1 from jsonb_array_elements(p_response#>'{structured,plans}') with ordinality raw(v,n)
     where v->>'observationId'=source_value->>'id' and n=(plan_value#>>'{decision,rank}')::integer
     and v->'rank'=plan_value#>'{decision,rank}' and v->'entryKind'=plan_value#>'{decision,entryKind}'
     and v->'rankReason'=plan_value#>'{decision,rankReason}' and v->'track'=plan_value->'track'
     and v->'side'=plan_value->'side' and v->'stop'=plan_value->'stop' and v->'tp1'=plan_value->'tp1'
     and v->'tp2'=plan_value->'tp2' and v->'confirmationPrice'=plan_value#>'{confirmation,price}')) is not true
    then raise exception 'AI_RANKED_SOURCE_REQUIRED';end if;
   if plan_value#>>'{decision,entryKind}'='IMMEDIATE' then
    state_value:=state_value||jsonb_build_object('status','ACTIVE','confirmedAt',plan_value#>'{source,closedAt}',
     'entryObservedAt',item#>'{initial,entryObservedAt}','entryPrice',item#>'{initial,entryPrice}','evaluatedAt',item#>'{initial,evaluatedAt}');
    if (item->'initial'=state_value and item#>>'{book,symbol}'=plan_value->>'sourceSymbol'
      and (state_value->>'entryObservedAt')::timestamptz between greatest(t-interval '15 seconds',(plan_value#>>'{provenance,generatedAt}')::timestamptz) and t
      and extract(epoch from (state_value->>'entryObservedAt')::timestamptz)*1000=(item#>>'{book,at}')::numeric
      and (state_value->>'evaluatedAt')::timestamptz between (state_value->>'entryObservedAt')::timestamptz and t
      and (plan_value->>'expiresAt')::timestamptz<=(state_value->>'confirmedAt')::timestamptz+interval '90 seconds'
      and (item#>>'{book,bid}')::numeric>0 and (item#>>'{book,ask}')::numeric>=(item#>>'{book,bid}')::numeric
      and ((item#>>'{book,ask}')::numeric/(item#>>'{book,bid}')::numeric-1)*10000<=least(10,(plan_value#>>'{decision,maxSpreadBps}')::numeric)
      and (state_value->>'entryPrice')::numeric=case plan_value->>'side' when 'buy' then (item#>>'{book,ask}')::numeric else (item#>>'{book,bid}')::numeric end
      and case plan_value->>'side' when 'buy' then (source_value#>>'{facts,lastClose}')::numeric>(plan_value#>>'{confirmation,price}')::numeric
       and (state_value->>'entryPrice')::numeric between (plan_value->>'stop')::numeric and (plan_value->>'tp1')::numeric
       else (source_value#>>'{facts,lastClose}')::numeric<(plan_value#>>'{confirmation,price}')::numeric
       and (state_value->>'entryPrice')::numeric between (plan_value->>'tp1')::numeric and (plan_value->>'stop')::numeric end
      and abs((state_value->>'entryPrice')::numeric-(plan_value#>>'{confirmation,price}')::numeric)<=
       abs((plan_value->>'stop')::numeric-(plan_value#>>'{confirmation,price}')::numeric)*(plan_value#>>'{entry,maxChaseR}')::numeric) is not true
      then raise exception 'AI_IMMEDIATE_REFERENCE_INVALID';end if;
   end if;
  elsif plan_value?'decision' then raise exception 'AI_BYBIT_PROGRAM_REQUIRED';end if;
  insert into public.ai_opportunity_plans(id,$s$);
 perform pg_temp.patch_original(fn,$s$state_value,'WATCH',1$s$,$s$state_value,state_value->>'status',1$s$);
 perform pg_temp.patch_original(fn,'insert into public.ai_opportunity_events(id,',
 $s$if state_value->>'status'='ACTIVE' then
   initial_event:=initial_event||jsonb_build_object('type','ACTIVE','at',state_value->'entryObservedAt',
    'price',state_value->'entryPrice','reason','Immediate market reference only. No execution asserted.',
    'id',plan_id||':ACTIVE:'||(item#>>'{book,at}'));
  end if;
  insert into public.ai_opportunity_events(id,$s$);
 perform pg_temp.patch_original(fn,$s$plan_hash_value,'WATCH',(initial_event$s$,$s$plan_hash_value,initial_event->>'type',(initial_event$s$);
end$migration$;
select pg_temp.patch_original('public.publish_ai_opportunity_events(uuid)',
 $s$a.free_sampled and e.event_type='WATCH'$s$,
 $s$a.free_sampled and (e.event_type='WATCH' or (e.event_type='ACTIVE' and a.plan#>>'{decision,entryKind}'='IMMEDIATE'))$s$);
-- Keep the customer's roster key in the frozen plan. Project the verified
-- Bybit contract (e.g. 1000PEPEUSDT) into the private execution signal and
-- strategy market context, since these feed native quantity/price lookups.
select pg_temp.patch_original('public.project_ai_opportunity_for_execution_before_profiles(uuid,text)',
 $s$'symbol',p->>'symbol'$s$,
 $s$'symbol',case when p#>>'{decision,schema}'='bybit-decision/v1' and p#>>'{source,source}'='BYBIT_LINEAR_KLINES'
   then p->>'sourceSymbol' else p->>'symbol' end$s$);
select pg_temp.patch_original('public.project_ai_opportunity_for_execution_before_profiles(uuid,text)',
 $s$'session','AI_CONDITIONAL'$s$,$s$'session',case when p#>>'{decision,entryKind}'='IMMEDIATE' then 'AI_IMMEDIATE' else 'AI_CONDITIONAL' end$s$);
select pg_temp.patch_original('public.ai_account_entry_current_before_profiles(uuid,uuid)',
 $s$(o.plan->>'track'='INTRADAY' and g.intraday_enabled)$s$,
 $s$(o.plan->>'track'='INTRADAY' and g.intraday_enabled) or (o.plan->>'track'='SWING' and g.swing_enabled and a.account_mode='PERSONAL' and lower(a.provider)='bybit')$s$);
select pg_temp.patch_original('public.ai_account_entry_current_before_profiles(uuid,uuid)',
 $s$and o.mode='PUBLISH'$s$,
 $s$and (not o.plan?'decision' or (o.plan#>>'{decision,rankExpiresAt}')::timestamptz>clock_timestamp())
 and o.mode='PUBLISH'$s$);

-- Route gaps exclusively to the existing operations room, preserving its content policy.
select pg_temp.patch_original('public.publish_ai_opportunity_events(uuid)',
 $s$event_type not in('ARMED','DATA_GAP')$s$,$s$event_type<>'ARMED'$s$);
select pg_temp.patch_original('public.publish_ai_opportunity_events(uuid)',
 $s$if a.free_sampled and (e.event_type='WATCH'$s$,
 $s$if e.event_type='DATA_GAP' then
    insert into public.signal_publication_work(entity_type,entity_id,event_type,event_version,destination,event_key,status)
    values('lifecycle_event',canonical_id,'AI_OPPORTUNITY',1,'admin','ai-opportunity:'||e.id||':admin','pending') on conflict do nothing;
    if found then n:=n+1;end if;
    continue;
  end if;
  if a.free_sampled and (e.event_type='WATCH'$s$);
select pg_temp.patch_original('public.ai_opportunity_publication_truth_before_profiles(text,text)',
 $s$if p_destination not in('free'$s$,
 $s$if p_destination='admin' and e.event_type='DATA_GAP' then
   return jsonb_build_object('allowed',true,'plan',a.plan,'event',e.event,'state',e.state,'current_status',a.status,'free_sampled',false);
 end if;
 if p_destination not in('free'$s$);

select pg_temp.patch_original('public.ai_capacity_exposure_factors(text)',
 $s$if s like '%USDT'$s$,
 $s$if s in('XAUUSDT','EURUSDUSDT','GBPUSDUSDT','USDJPYUSDT') then
  return array['USD_QUOTE','CURRENCY_USD','CURRENCY_'||case when s='USDJPYUSDT' then 'JPY' else left(s,3) end];
 end if;
 if s like '%USDT'$s$);
