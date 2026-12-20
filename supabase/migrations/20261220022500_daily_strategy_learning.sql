begin;
-- Independent review evidence. No changes to receipts, entry authority or balances.
create table hashibot_private.strategy_learning_bars (
 feed text not null, symbol text not null, frame text not null, at_ms bigint not null,
 op numeric not null, hi numeric not null, lo numeric not null, cl numeric not null,
 disputed boolean not null default false, primary key(feed,symbol,frame,at_ms),
 check(lo>0 and hi>=greatest(op,cl) and lo<=least(op,cl))
);
create table hashibot_private.strategy_learning_misses (
 candidate_key text primary key, observed_at timestamptz not null default clock_timestamp(),
 market text not null, symbol text not null, track text not null, family text not null,
 side text not null, reason text not null, proposed jsonb not null
);
create table hashibot_private.strategy_learning_results (
 candidate_key text primary key references hashibot_private.strategy_gpt_candidates(candidate_key),
 cutoff timestamptz not null, exit_ms bigint not null, result text not null,
 net_r numeric not null, delayed_r numeric, closer_target_r numeric, wider_stop_r numeric, split_r numeric,
 favorable_r numeric not null, adverse_r numeric not null, ambiguous boolean not null
);
create table hashibot_private.strategy_learning_daily (
 cutoff timestamptz primary key, captured_at timestamptz not null default clock_timestamp(),
 candidates int not null, unpriced int not null, published int not null,
 scored int not null, brief jsonb not null
);
alter table hashibot_private.strategy_learning_bars enable row level security;
alter table hashibot_private.strategy_learning_misses enable row level security;
alter table hashibot_private.strategy_learning_results enable row level security;
alter table hashibot_private.strategy_learning_daily enable row level security;
revoke all on hashibot_private.strategy_learning_bars,hashibot_private.strategy_learning_misses,
 hashibot_private.strategy_learning_results,hashibot_private.strategy_learning_daily from public,anon,authenticated,service_role;

-- The scanner submits only its own completed bars and failures to persist a
-- priced candidate. A later successful quote takes precedence over a miss.
create function public.record_strategy_learning(p_windows jsonb,p_misses jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare t bigint:=floor(extract(epoch from clock_timestamp())*1000);
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 if jsonb_typeof(p_windows) is distinct from 'array' or jsonb_typeof(p_misses) is distinct from 'array'
  or jsonb_array_length(p_windows)>96 or jsonb_array_length(p_misses)>192
  or octet_length(p_windows::text)>150000 or octet_length(p_misses::text)>600000
 then raise exception 'LEARNING_BATCH_INVALID';end if;
 insert into hashibot_private.strategy_learning_bars as old(feed,symbol,frame,at_ms,op,hi,lo,cl)
 select distinct on (1,2,3,4) w->>'feed',w->>'symbol',w->>'frame',(b->>0)::bigint,
   (b->>1)::numeric,(b->>2)::numeric,(b->>3)::numeric,(b->>4)::numeric
 from jsonb_array_elements(p_windows) w
 cross join lateral jsonb_array_elements(w->'bars') b
 cross join lateral (select case w->>'frame' when '5m' then 300000 when '15m' then 900000 when '1h' then 3600000 end width) z
 where (b->>0)::bigint between t-8*width and t and (b->>0)::bigint%width=0
  and length(w->>'feed') between 1 and 560 and length(w->>'symbol') between 1 and 80
  and jsonb_array_length(b)=5 and not exists(select from jsonb_array_elements(b) n where jsonb_typeof(n)<>'number')
 on conflict(feed,symbol,frame,at_ms) do update set disputed=true
 where not old.disputed and (old.op,old.hi,old.lo,old.cl) is distinct from (excluded.op,excluded.hi,excluded.lo,excluded.cl);
 insert into hashibot_private.strategy_learning_misses(candidate_key,market,symbol,track,family,side,reason,proposed)
 select s->>'id',s->>'market',s->>'symbol',s->>'track',s->>'strategyId',s->>'side',m->>'reason',s
 from jsonb_array_elements(p_misses) m cross join lateral(select m->'candidate' s) z
 where s->>'id' like 'strategy-gpt:%' and length(s->>'id')<=700 and length(m->>'reason') between 1 and 180
  and s->>'track' in ('SCALP','INTRADAY','SWING') and s->>'side' in ('buy','sell')
  and s->>'market' in ('crypto','forex') and octet_length(s::text)<=24000
 on conflict do nothing;
 return (select brief from hashibot_private.strategy_learning_daily where cutoff<=clock_timestamp()
  and cutoff>=clock_timestamp()-interval '36 hours' order by cutoff desc limit 1);
end$$;
revoke all on function public.record_strategy_learning(jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.record_strategy_learning(jsonb,jsonb) to service_role;

-- Bootstrap from frozen observations and the native window. Index zero is forming.
with history as (
 select candidate#>>'{source,identity}' feed,candidate->>'sourceSymbol' sym,candidate->>'timeframe' tf,
  (b->>'at')::bigint stamp,(b->>'open')::numeric op,(b->>'high')::numeric hi,(b->>'low')::numeric lo,(b->>'close')::numeric cl
 from hashibot_private.strategy_gpt_candidates c cross join lateral jsonb_array_elements(c.observation->'bars') b
 where c.created_at>='2026-12-19 01:51Z' and (b->>'at')::bigint<=(c.candidate->>'confirmedAt')::bigint
 union all
 select 'https://api.bybit.com/v5/market/kline',split_part(w.key,':',2),split_part(w.key,':',3),
 (b->>0)::bigint+case split_part(w.key,':',3) when '5m' then 300000 when '15m' then 900000 else 3600000 end,
 (b->>1)::numeric,(b->>2)::numeric,(b->>3)::numeric,(b->>4)::numeric
 from hashibot_private.ai_market_windows w cross join lateral jsonb_array_elements(w.snapshot->'rows') with ordinality x(b,i)
 where w.key~'^BYBIT:[A-Z0-9]+:(5m|15m|1h)$' and i>1
)
insert into hashibot_private.strategy_learning_bars
select feed,sym,tf,stamp,min(op),min(hi),min(lo),min(cl),
 (min(op),min(hi),min(lo),min(cl)) is distinct from (max(op),max(hi),max(lo),max(cl))
from history where stamp<=extract(epoch from clock_timestamp())*1000 group by feed,sym,tf,stamp;

create view hashibot_private.strategy_learning_samples with (security_invoker=true) as
select c.candidate_key,c.created_at,c.opportunity_id,c.candidate->>'market' market,
 c.candidate->>'symbol' symbol,c.candidate->>'sourceSymbol' source_symbol,c.candidate#>>'{source,identity}' feed,
 c.candidate->>'track' track,c.candidate->>'timeframe' frame,c.candidate->>'strategyId' family,
 c.candidate->>'side' side,case c.candidate->>'side' when 'buy' then 1 else -1 end dir,
 coalesce(c.candidate#>>'{evidence,spacingModel}','original') rules,
 (c.candidate->>'confirmedAt')::bigint t,(c.candidate->>'maxHoldBars')::integer horizon,
 case c.candidate->>'timeframe' when '5m' then 300000 when '15m' then 900000 when '1h' then 3600000 end width_ms,
 (c.admission#>>'{evidence,quote,observedAt}')::bigint quote_ms,(c.admission->>'entryPrice')::numeric entry,
 (c.candidate->>'referenceEntry')::numeric reference_price,(c.candidate->>'confirmationBoundary')::numeric boundary,
 (c.candidate->>'stop')::numeric stop,(c.candidate->>'tp1')::numeric target,(c.candidate->>'atr')::numeric atr,
 (c.admission->>'modeledCostPerUnit')::numeric cost,(c.admission->>'netRewardR')::numeric proposed_net_r,
 (c.admission->>'eligible')::boolean price_pass,c.admission#>>'{reasons,0}' price_reason,
 c.admission#>>'{confirmation,reasons,0}' local_reason,c.context_run_id,
 coalesce(c.admission#>>'{confirmation,contextDecision}',c.context_decision) gpt,c.context_reason,
 c.baseline_context_decision first_decision,(c.baseline_admission->>'entryPrice')::numeric first_price,
 case when c.opportunity_id is not null then 'published' when c.admission->>'entryPrice' is null then 'unpriced'
  when c.admission#>>'{reasons,0}'='STRATEGY_NET_REWARD_LIMIT' then 'reward'
  when c.admission->>'eligible'<>'true' then 'market'
  when c.admission#>>'{confirmation,reasons,0}' is not null then 'local'
  when c.context_run_id is null then 'missing' when c.context_decision='HOLD' then 'held' else 'unpublished' end bucket,
 c.created_at>='2026-12-19 01:51Z' and c.created_at<'2026-12-20 01:51Z' and c.candidate->>'market'='crypto' seed,
 r.result,r.exit_ms,r.net_r,r.delayed_r,r.wider_stop_r,r.closer_target_r,r.split_r,r.favorable_r,r.adverse_r,r.ambiguous,r.cutoff
from hashibot_private.strategy_gpt_candidates c left join hashibot_private.strategy_learning_results r using(candidate_key);
create view hashibot_private.strategy_learning_unpriced with (security_invoker=true) as
 select m.* from hashibot_private.strategy_learning_misses m where not exists
 (select 1 from hashibot_private.strategy_gpt_candidates c where c.candidate_key=m.candidate_key);
revoke all on hashibot_private.strategy_learning_samples,hashibot_private.strategy_learning_unpriced from public,anon,authenticated,service_role;

-- All prices are signed offsets from the same observed entry. Shadow exits
-- never change the plan or extrapolate unobserved intrabar paths.
create function hashibot_private.learning_path(bars jsonb,risk numeric,reward numeric,
 cost numeric,atr numeric,boundary numeric)
returns table(exit_ms bigint,result text,net_r numeric,delayed_r numeric,closer_target_r numeric,
 wider_stop_r numeric,split_r numeric,favorable_r numeric,adverse_r numeric,ambiguous boolean)
language plpgsql immutable strict set search_path='' as $$
declare b jsonb; n int:=0; opening numeric; best numeric; worst numeric; closing numeric;
 total numeric:=risk+cost; wide numeric:=risk+atr/4; near_target numeric:=least(reward,1.5*risk);
 stop_fill numeric; elapsed boolean; delayed_entry numeric; partial boolean:=false;
begin
 if risk<=0 or reward<=0 or cost<=0 or atr<=0 or jsonb_array_length(bars)<1 then return;end if;
 favorable_r:=0;adverse_r:=0;ambiguous:=false;
 for b in select value from jsonb_array_elements(bars) loop
  n:=n+1;elapsed:=n=jsonb_array_length(bars);
  opening:=(b->>1)::numeric;best:=(b->>2)::numeric;worst:=(b->>3)::numeric;closing:=(b->>4)::numeric;
  stop_fill:=least(opening,-risk);
  if net_r is null then
   favorable_r:=greatest(favorable_r,best/total);adverse_r:=greatest(adverse_r,-worst/total);
   ambiguous:=worst<=-risk and best>=reward;
   result:=case when worst<=-risk then 'STOP' when best>=reward then 'TARGET' when elapsed then 'TIME' end;
   if result is not null then
    exit_ms:=(b->>0)::bigint;
    net_r:=((case result when 'STOP' then stop_fill when 'TARGET' then reward else closing end)-cost)/total;
   end if;
  end if;
  -- One close of patience, only a better reference still inside structure.
  if n=1 and net_r is null and closing<0 and closing>greatest(-risk,boundary) then
   delayed_entry:=closing;
  elsif n>1 and delayed_entry is not null and net_r is not null and delayed_r is null then
   delayed_r:=(net_r*total-delayed_entry)/(total+delayed_entry);
  end if;
  if closer_target_r is null then
   closer_target_r:=((case when worst<=-risk then stop_fill when best>=near_target then near_target when elapsed then closing end)-cost)/total;
  end if;
  if wider_stop_r is null then
   wider_stop_r:=((case when worst<=-wide then least(opening,-wide) when best>=reward then reward when elapsed then closing end)-cost)/(wide+cost);
  end if;
  if split_r is null then
   if partial then
    split_r:=(reward/4+(case when worst<=0 then least(opening,0) when best>=reward then reward when elapsed then closing end)/2-cost)/total;
   elsif worst<=-risk then split_r:=(stop_fill-cost)/total;
   elsif best>=reward then split_r:=(reward*0.75-cost)/total;
   elsif best>=reward/2 then
    partial:=true;
    if elapsed then split_r:=(reward/4+closing/2-cost)/total;end if;
   elsif elapsed then split_r:=(closing-cost)/total;
   end if;
  end if;
 end loop;
 return next;
end$$;
revoke all on function hashibot_private.learning_path(jsonb,numeric,numeric,numeric,numeric,numeric)
 from public,anon,authenticated,service_role;

create function hashibot_private.refresh_strategy_learning(p_cutoff timestamptz default
 (date_trunc('day',clock_timestamp() at time zone 'Africa/Nairobi') at time zone 'Africa/Nairobi'))
returns jsonb language plpgsql security invoker set search_path='' as $$
declare brief_data jsonb; cut_ms bigint:=floor(extract(epoch from p_cutoff)*1000);
begin
 if p_cutoff is null or p_cutoff>clock_timestamp() then raise exception 'FUTURE_CUTOFF';end if;
 perform pg_advisory_xact_lock(hashtext('hashibot_private.refresh_strategy_learning'));
 select brief into brief_data from hashibot_private.strategy_learning_daily where cutoff=p_cutoff;
 if found then return brief_data;end if;
 if exists(select from hashibot_private.strategy_learning_daily where cutoff>p_cutoff) then raise exception 'EARLIER_CUTOFF';end if;
 with eligible as materialized (
  select candidate_key,feed,source_symbol,frame,t,width_ms,horizon,dir,entry,quote_ms,
    dir*(entry-stop) risk,dir*(target-entry) reward,cost,atr,dir*(boundary-entry) level
  from hashibot_private.strategy_learning_samples s
  where s.created_at<p_cutoff and s.cutoff is null and horizon between 1 and 72
    and quote_ms>=t and quote_ms<t+width_ms and t+horizon::bigint*width_ms<=cut_ms
    and entry>0 and dir*(entry-stop)>0 and dir*(target-entry)>0 and cost>0 and atr>0 and boundary>0
 ), paths as (
  select c.candidate_key,jsonb_agg(jsonb_build_array(b.at_ms,
   case when b.at_ms-c.width_ms<c.quote_ms then 0 else c.dir*(b.op-c.entry) end,
   case when b.at_ms-c.width_ms<c.quote_ms then c.dir*(b.cl-c.entry) when c.dir=1 then b.hi-c.entry else c.entry-b.lo end,
   case when b.at_ms-c.width_ms<c.quote_ms then c.dir*(b.cl-c.entry) when c.dir=1 then b.lo-c.entry else c.entry-b.hi end,
   c.dir*(b.cl-c.entry)) order by i) bars
  from eligible c cross join lateral generate_series(1,c.horizon) i
  join hashibot_private.strategy_learning_bars b on b.feed=c.feed and b.symbol=c.source_symbol and b.frame=c.frame
   and b.at_ms=c.t+i::bigint*c.width_ms and not b.disputed
  group by c.candidate_key,c.horizon having count(*)=c.horizon
 )
 insert into hashibot_private.strategy_learning_results
 select c.candidate_key,p_cutoff,r.* from paths p join eligible c using(candidate_key)
 cross join lateral hashibot_private.learning_path(p.bars,c.risk,c.reward,c.cost,c.atr,c.level) r
 on conflict do nothing;

 with recent as materialized (
  select s.*, (created_at at time zone 'Africa/Nairobi')::date d from hashibot_private.strategy_learning_samples s
  where created_at>=p_cutoff-interval '28 days' and created_at<p_cutoff and market='crypto' and net_r is not null
 ), summary as (
  select track,family,bucket,case when rules='range-wick/v1' then 'current' else 'prior' end version,
    count(*) n,count(*) filter(where net_r>0) wins,round(avg(net_r),4) as "meanR",
    round(avg(split_r-net_r),4) as "splitDelta",round(avg(wider_stop_r-net_r),4) as "wideDelta"
  from recent where bucket in ('published','held','local','reward')
  group by 1,2,3,4
 ), windows as (
  select *,max(t+horizon::bigint*width_ms) over(partition by feed,source_symbol,track order by t,candidate_key
   rows between unbounded preceding and 1 preceding) prior_end
  from recent where rules='range-wick/v1' and bucket in ('published','held','unpublished')
   and price_pass and local_reason is null and not ambiguous
 ), ranked as (
  select track,family,count(*) n,count(distinct symbol) symbols,count(distinct d) days,
   count(*) filter(where train) as "trainN",count(*) filter(where not train) as "testN",
   round(avg(net_r) filter(where train),4) as "trainR",round(avg(net_r) filter(where not train),4) as "testR"
  from (select *,t+horizon::bigint*width_ms<=cut_ms-604800000 train from windows
   where (prior_end is null or t>=prior_end) and (t>=cut_ms-604800000 or t+horizon::bigint*width_ms<=cut_ms-604800000)) z
  group by track,family
 )
 select jsonb_build_object('schema','signal-learning/v1','asOf',cut_ms,
  'rows',coalesce((select jsonb_agg(s order by version,track,family,bucket) from summary s),'[]'::jsonb),
  'priorities',coalesce((select jsonb_agg(r order by track,family) from ranked r where n>=30 and symbols>=3
    and days>=7 and "trainN">=10 and "testN">=10 and "trainR">0 and "testR">0),'[]'::jsonb))
 into brief_data;

 insert into hashibot_private.strategy_learning_daily(cutoff,candidates,unpriced,published,scored,brief)
 select p_cutoff,count(*),count(*) filter(where entry is null)
  +(select count(*) from hashibot_private.strategy_learning_unpriced where observed_at<p_cutoff),
  count(opportunity_id),count(net_r),brief_data
 from hashibot_private.strategy_learning_samples where created_at<p_cutoff;
 return brief_data;
end$$;
revoke all on function hashibot_private.refresh_strategy_learning(timestamptz) from public,anon,authenticated,service_role;
commit;
