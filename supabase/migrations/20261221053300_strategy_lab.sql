begin;
-- Prospective research only. No executable signals, account data or provider calls.
create table hashibot_private.strategy_lab_trials (
 id bigint generated always as identity primary key,
 received_at timestamptz not null default clock_timestamp(),
 origin text not null, method text not null, side text not null check(side in ('buy','sell')),
 regime text not null check(regime in ('UPTREND','DOWNTREND','RANGE')),
 variant text not null, session text not null check(session in ('TOKYO','LONDON','NEW_YORK','OFF_SESSION')),
 symbol text not null check(symbol ~ '^[A-Z0-9]{2,16}USDT$'),
 frame text not null check(frame in ('5m','15m','1h')),
 feed text not null check(feed='https://api.bybit.com/v5/market/kline'),
 bar_ms bigint not null, entry numeric not null, stop numeric not null, target numeric not null,
 cost_bps numeric not null, run_id uuid,
 unique(feed,symbol,frame,bar_ms,origin,method,side),
 check(variant=case when symbol='XAUUSDT' then 'gold'
   when symbol in ('EURUSDUSDT','GBPUSDUSDT','USDJPYUSDT') then 'forex' else 'crypto' end),
 check(entry>0 and stop>0 and target>0 and
   ((side='buy' and stop<entry and entry<target) or (side='sell' and stop>entry and entry>target))),
 check(cost_bps between (case frame when '1h' then 28 else 19 end) and 1000),
 check((origin='GPT' and run_id is not null and method in
    ('BREAKOUT_BUY','BREAKOUT_SELL','PULLBACK_BUY','PULLBACK_SELL','RECLAIM_BUY','RECLAIM_SELL')
    and split_part(method,'_',2)=upper(side)) or
   (origin='RULE' and run_id is null and case frame
    when '5m' then method in ('LIQUIDITY_SWEEP_REVERSAL','VWAP_RECLAIM','MOMENTUM_EXPANSION',
      'FAILED_BREAKDOWN_RECOVERY','BOOK_SUPPORTED_REVERSAL')
    when '15m' then method in ('BREAKOUT_SUSTAINED_RETEST','OPENING_RANGE_BREAKOUT','TREND_PULLBACK_CONTINUATION',
      'LIQUIDITY_SWEEP_CONTINUATION','SESSION_MOMENTUM')
    when '1h' then method in ('DAILY_TREND_CONTINUATION','FOUR_HOUR_STRUCTURAL_REVERSAL','MULTI_DAY_RANGE_BREAKOUT',
      'VOLATILITY_COMPRESSION_BREAKOUT','HIGHER_TIMEFRAME_SUPPORT_REJECTION') end))
);
create table hashibot_private.strategy_lab_results (
 trial_id bigint primary key references hashibot_private.strategy_lab_trials,
 cutoff timestamptz not null, open_ms bigint not null, fill numeric, exit_ms bigint, exit_price numeric,
 result text not null check(result in ('GAP','NO_FILL','STOP','TARGET','TIME')),
 net_r numeric, ambiguous boolean not null,
 check((result in ('GAP','NO_FILL'))=(net_r is null))
);
create table hashibot_private.strategy_lab_daily (
 cutoff timestamptz primary key, captured_at timestamptz not null default clock_timestamp(),
 summary jsonb not null, feedback jsonb not null
);
alter table hashibot_private.strategy_lab_trials enable row level security;
alter table hashibot_private.strategy_lab_results enable row level security;
alter table hashibot_private.strategy_lab_daily enable row level security;
revoke all on hashibot_private.strategy_lab_trials,hashibot_private.strategy_lab_results,
 hashibot_private.strategy_lab_daily from public,anon,authenticated,service_role;
revoke all on sequence hashibot_private.strategy_lab_trials_id_seq from public,anon,authenticated,service_role;

create function public.record_strategy_lab(p_rows jsonb) returns integer
language plpgsql security definer set search_path='' as $$
declare
 j jsonb; accepted int:=0; w bigint; close_ms bigint; run uuid;
 keys constant text[]:=array['origin','method','side','regime','variant','session','symbol','frame','feed','bar_ms','entry','stop','target','cost_bps'];
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED'; end if;
 if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows)>250
   or octet_length(p_rows::text)>250000 then raise exception 'LAB_BATCH_INVALID'; end if;
 for j in select value from jsonb_array_elements(p_rows) loop
  if jsonb_typeof(j)<>'object' or not (j ?& keys) or j-keys-'run_id'<>'{}'::jsonb
   or (j?'run_id') is distinct from (j->>'origin'='GPT')
   or exists(select from jsonb_each(j) x where jsonb_typeof(x.value)<>case
    when x.key in ('bar_ms','entry','stop','target','cost_bps') then 'number' else 'string' end)
   then raise exception 'LAB_ROW_INVALID'; end if;
  w:=case j->>'frame' when '5m' then 300000 when '15m' then 900000 when '1h' then 3600000 end;
  close_ms:=(j->>'bar_ms')::bigint+w;
  if w is null or close_ms%w<>0 or extract(epoch from clock_timestamp())*1000-close_ms
    not between 0 and (case j->>'origin' when 'GPT' then 3900000 else 300000 end)
   then raise exception 'LAB_BAR_INVALID'; end if;
  run:=(j->>'run_id')::uuid;
  if run is not null and not exists (
   select from public.ai_opportunity_runs r
   cross join lateral jsonb_array_elements(r.input->'observations') chart
   cross join lateral jsonb_array_elements(r.response->'reviews') review
   where r.id=run and r.status='COMPLETE' and r.input->>'schema'='strategy-gpt-context/v1'
    and chart->>'sourceSymbol'=j->>'symbol' and chart->>'identity'=j->>'feed'
    and chart->>'frame'=j->>'frame' and chart->>'closedAt'=close_ms::text
    and review->>'symbol'=chart->>'symbol' and review->>'sourceIdentity'=j->>'feed'
  ) then raise exception 'LAB_REVIEW_MISMATCH'; end if;
  insert into hashibot_private.strategy_lab_trials
    (origin,method,side,regime,variant,session,symbol,frame,feed,bar_ms,entry,stop,target,cost_bps,run_id)
  values(j->>'origin',j->>'method',j->>'side',j->>'regime',j->>'variant',j->>'session',
    j->>'symbol',j->>'frame',j->>'feed',(j->>'bar_ms')::bigint,(j->>'entry')::numeric,
    (j->>'stop')::numeric,(j->>'target')::numeric,(j->>'cost_bps')::numeric,run)
  on conflict(feed,symbol,frame,bar_ms,origin,method,side) do nothing;
  if found then accepted:=accepted+1;end if;
 end loop;
 return accepted;
end$$;
revoke all on function public.record_strategy_lab(jsonb) from public,anon,authenticated;
grant execute on function public.record_strategy_lab(jsonb) to service_role;

-- Called after the existing EAT daily review. A bar in learning_bars carries
-- its CLOSE stamp. The first admissible open is strictly after DB receipt.
create function hashibot_private.refresh_strategy_lab() returns jsonb
language plpgsql security invoker set search_path='' as $$
declare
 cut timestamptz:=date_trunc('day',clock_timestamp() at time zone 'Africa/Nairobi') at time zone 'Africa/Nairobi';
 brief jsonb; memory jsonb;
begin
 perform pg_advisory_xact_lock(hashtext('hashibot_private.refresh_strategy_lab'));
 select summary into brief from hashibot_private.strategy_lab_daily where cutoff=cut;
 if found then return brief;end if;
 with pending as materialized (
  select p.id,p.feed,p.symbol,p.stop,p.target,p.cost_bps,
   case p.side when 'buy' then 1 else -1 end d,
   (floor(extract(epoch from p.received_at)/300)::bigint+1)*300000 start_ms,
   case frame when '5m' then 12 when '15m' then 48 else 576 end n
  from hashibot_private.strategy_lab_trials p
  where p.received_at<cut and not exists(select from hashibot_private.strategy_lab_results r where r.trial_id=p.id)
 ), mature as (
  select *,start_ms+n*300000 as end_ms from pending where start_ms+n*300000<=extract(epoch from cut)*1000
 ), evidence as (
  select m.*,path.*,d*(path.price-stop) risk,d*(target-path.price) reward,path.price*cost_bps/10000 cost
  from mature m cross join lateral (
   select count(*) as observed,max(b.op) filter(where b.at_ms=m.start_ms+300000) as price,
    max(b.cl) filter(where b.at_ms=m.end_ms) as last_close,
    min(b.at_ms) filter(where case m.d when 1 then b.lo<=m.stop or b.hi>=m.target
      else b.hi>=m.stop or b.lo<=m.target end) as hit
   from hashibot_private.strategy_learning_bars b
   where b.feed=m.feed and b.symbol=m.symbol and b.frame='5m' and not b.disputed
     and b.at_ms>m.start_ms and b.at_ms<=m.end_ms and b.at_ms%300000=0
  ) path
 ), decisions as (
  select e.*,b.op,
   case when observed<>n then 'GAP'
    when risk<=0 or reward<risk+2*cost then 'NO_FILL'
    when hit is null then 'TIME'
    when (d=1 and b.lo<=stop) or (d=-1 and b.hi>=stop) then 'STOP' else 'TARGET' end outcome,
   b.lo<=least(stop,target) and b.hi>=greatest(stop,target) as both_levels
  from evidence e left join hashibot_private.strategy_learning_bars b
   on b.feed=e.feed and b.symbol=e.symbol and b.frame='5m' and b.at_ms=e.hit
 ), exits as (
  select *,case outcome when 'TARGET' then target when 'TIME' then last_close
    when 'STOP' then d*least(d*op,d*stop) end exit_price from decisions
 )
 insert into hashibot_private.strategy_lab_results(trial_id,cutoff,open_ms,fill,exit_ms,exit_price,result,net_r,ambiguous)
 select id,cut,start_ms,case when exit_price is not null then price end,
   case when exit_price is not null then coalesce(hit,end_ms) end,exit_price,outcome,
   case when exit_price is not null then (d*(exit_price-price)-cost)/(risk+cost) end,
   outcome='STOP' and coalesce(both_levels,false) from exits;

 -- Comparable priced decisions only. Separate local holds, model decisions
 -- and hypothetical paths. Do not send free-form reasons or subscriber data.
 with samples as (
  select s.source_symbol symbol,s.frame,s.side,s.family method,
   case rev.regime when 'TREND_UP' then 'UPTREND' when 'TREND_DOWN' then 'DOWNTREND'
    when 'DISORDERLY' then 'DISORDERLY' when 'RANGE' then 'RANGE' else 'UNKNOWN' end regime,
   case when s.local_reason is not null then 'LOCAL' when s.gpt='APPROVE' then 'APPROVED' else 'HOLD' end category,
   s.net_r
  from hashibot_private.strategy_learning_samples s
  left join public.ai_opportunity_runs r on r.id=s.context_run_id and r.status='COMPLETE'
  left join lateral (
   select x->>'regime' regime from jsonb_array_elements(r.response->'reviews') x
   where x->>'symbol'=s.symbol and x->>'sourceIdentity'=s.feed limit 1
  ) rev on true
  where s.created_at>=cut-interval '28 days' and s.created_at<cut and s.cutoff<=cut
   and s.price_pass and s.net_r is not null and s.feed='https://api.bybit.com/v5/market/kline'
   and s.source_symbol~'^[A-Z0-9]{2,16}USDT$' and s.frame in ('5m','15m','1h') and s.side in ('buy','sell')
   and s.family in ('BREAKOUT_RETEST','TREND_PULLBACK','FAILED_BREAKOUT')
   and (s.local_reason is not null or (r.id is not null and s.gpt in ('APPROVE','HOLD')))
  union all
  select p.symbol,p.frame,p.side,p.method,p.regime,'PAPER_'||p.origin,z.net_r
   from hashibot_private.strategy_lab_trials p join hashibot_private.strategy_lab_results z on z.trial_id=p.id
   where p.received_at>=cut-interval '28 days' and p.received_at<cut and z.cutoff<=cut and z.net_r is not null
 ), grouped as (
  select symbol,frame,side,method,regime,category,count(*) n,count(*) filter(where net_r>0) wins,
    count(*) filter(where net_r<0) losses,round(avg(net_r),4) mean_r
  from samples group by 1,2,3,4,5,6
 ), ranked as (
  select *,row_number() over(partition by symbol,category order by n desc,frame,method,side,regime) as pos from grouped
 )
 select coalesce(jsonb_agg(jsonb_build_array(symbol,frame,side,method,regime,category,n,wins,losses,mean_r)
   order by pos,n desc,symbol,category),'[]'::jsonb) into memory from ranked;
 select jsonb_build_object('cutoff',cut,'groups',jsonb_array_length(memory),'scored',count(net_r),
   'gaps',count(*) filter(where result='GAP'),'noFill',count(*) filter(where result='NO_FILL'))
 into brief from hashibot_private.strategy_lab_results where cutoff=cut;
 insert into hashibot_private.strategy_lab_daily(cutoff,summary,feedback) values(cut,brief,memory);
 return brief;
end$$;
revoke all on function hashibot_private.refresh_strategy_lab() from public,anon,authenticated,service_role;

create function public.strategy_lab_context(p_symbols text[],p_history boolean,p_memory boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare archive jsonb:='{}'; brief jsonb:='[]'; t timestamptz:=clock_timestamp();
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 if p_symbols is null or cardinality(p_symbols)>32 or p_history is null or p_memory is null
  or exists(select from unnest(p_symbols) s where s is null or s!~'^[A-Z0-9]{2,16}USDT$')
  then raise exception 'LAB_SYMBOLS_INVALID'; end if;
 if p_history then
  select coalesce(jsonb_object_agg(s.sym,h.rows),'{}'::jsonb) into archive
  from (select distinct unnest(p_symbols) sym) s cross join lateral (
   select jsonb_agg(jsonb_build_array(at_ms,op,hi,lo,cl) order by at_ms) rows from (
    select at_ms,op,hi,lo,cl from hashibot_private.strategy_learning_bars
    where feed='https://api.bybit.com/v5/market/kline' and symbol=s.sym and frame='1h'
     and not disputed and at_ms<=extract(epoch from t)*1000 and at_ms%3600000=0
    order by at_ms desc limit 200
   ) b
  ) h where h.rows is not null;
 end if;
 if p_memory then
  with latest as (select feedback from hashibot_private.strategy_lab_daily
    where cutoff between t-interval '36 hours' and t order by cutoff desc limit 1)
  select coalesce(jsonb_agg(v order by i),'[]'::jsonb) into brief from (
    select v,i from latest cross join lateral jsonb_array_elements(feedback) with ordinality x(v,i)
    where v->>0=any(p_symbols) order by i limit 32
  ) q;
 end if;
 return jsonb_build_object('hours',archive,'feedback',brief);
end$$;
revoke all on function public.strategy_lab_context(text[],boolean,boolean) from public,anon,authenticated;
grant execute on function public.strategy_lab_context(text[],boolean,boolean) to service_role;

select hashibot_private.refresh_strategy_lab();
commit;
