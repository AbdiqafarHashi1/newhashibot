-- Read only. Daily EAT boundary. Freeze "start_at" at the first complete
-- day after shadow capture has been verified. Default NULL reports the last
-- 30 days for diagnostics only. No decision or order is produced.
with settings as (
 select (date_trunc('day',statement_timestamp() at time zone 'Africa/Nairobi')
   at time zone 'Africa/Nairobi') as cut,null::timestamptz as start_at
), trials as materialized (
 select t.*,s.cut,s.start_at is not null as forward,
  case when t.origin='GPT' then 'GPT'
   when t.method in ('INSIDE_RANGE_BREAK','FX_OPEN_RECLAIM','GOLD_SESSION_REJECTION',
    'SWEEP_CONFIRM_20','FX_SESSION_RETEST','GOLD_SESSION_RETEST','TREND_RESET','SWING_4H_RETEST',
    'FX_DAY_BREAK','GOLD_4H_RECLAIM','CRYPTO_TREND_PAUSE') then 'SHADOW' else 'PRIMARY' end as arm,
  (floor(extract(epoch from t.received_at)/300)::bigint+1)*300000 as started,
  case t.frame when '5m' then 3600000 when '15m' then 14400000 else 172800000 end as span_ms,
  r.result,r.fill,r.net_r,r.ambiguous,r.open_ms
 from hashibot_private.strategy_lab_trials t cross join settings s
 left join hashibot_private.strategy_lab_results r on r.trial_id=t.id and r.cutoff<=s.cut
 where t.received_at>=coalesce(s.start_at,s.cut-interval '30 days') and t.received_at<s.cut
), numbered as (
 select t.*,row_number() over(partition by feed,symbol,frame,arm,started
    order by received_at,method,id) as rn,
  max(started+span_ms) over(partition by feed,symbol,frame,method,arm
    order by started,id rows between unbounded preceding and 1 preceding) as prior_end
 from trials t
), observed as (
 select *,net_r is not null and ambiguous is false and fill>0 and open_ms=started and
    started+span_ms<=extract(epoch from cut)*1000 as usable,
  net_r-(fill*0.001/nullif(abs(fill-stop)+fill*cost_bps/10000,0)) as stressed
 from numbered
), pairs as (
 -- Pair before scoring. Two distinct sessions or receipt slots cannot be
 -- matched. Reserve the whole window even when the first leg closed early.
 select x.*,b.net_r as base_r,b.stressed as base_stress,
   case when x.result is null or b.result is null then null
    when 'GAP' in (x.result,b.result) then 'GAP'
    when 'NO_FILL' in (x.result,b.result) then 'NO_FILL' else x.result end as pair_state,
   x.ambiguous or b.ambiguous as pair_ambiguous,
   (x.usable and b.usable and x.fill=b.fill) as both_ready,
   max(x.started+x.span_ms) over(partition by x.feed,x.symbol,x.frame,x.arm order by x.started,x.id
     rows between unbounded preceding and 1 preceding) as pair_end
 from observed x join observed b on x.feed=b.feed and x.symbol=b.symbol and x.frame=b.frame
  and x.bar_ms=b.bar_ms and x.started=b.started and x.cost_bps=b.cost_bps
  and x.side=b.side and x.regime=b.regime and x.session=b.session and x.variant=b.variant
  and x.rn=1 and b.rn=1 and b.arm='PRIMARY' and x.arm in ('GPT','SHADOW')
), cases as (
 select cut,forward,variant,frame,arm,method,'single' as comparison,
  started,result,ambiguous,usable as ready,net_r,stressed,null::numeric as base_r,
  null::numeric as base_stress,coalesce(started<prior_end,false) as overlap_flag from observed
 union all
 select cut,forward,variant,frame,arm,'*','paired',started,pair_state,pair_ambiguous,both_ready,
  net_r,stressed,base_r,base_stress,coalesce(started<pair_end,false) from pairs
), counted as (
 select *,ready and not overlap_flag as scored from cases
)
select cut,forward,variant,frame,arm,method,comparison,count(*) as proposed,
 count(*) filter(where result is null) as pending,count(*) filter(where result='GAP') as gap,
 count(*) filter(where result='NO_FILL') as no_fill,count(*) filter(where ambiguous) as ambiguous,
 count(*) filter(where overlap_flag) as overlap_flag,count(*) filter(where scored) as n,
 count(distinct (to_timestamp(started/1000) at time zone 'Africa/Nairobi')::date) filter(where scored) as entry_days,
 count(*) filter(where scored and net_r>0) as positive,round(avg(net_r) filter(where scored),4) as avg_r,
 round(avg(stressed) filter(where scored),4) as stress_r,
 round(avg(net_r-base_r) filter(where scored),4) as paired_delta_r,
 round(avg(stressed-base_stress) filter(where scored),4) as paired_stress_delta_r
from counted group by 1,2,3,4,5,6,7 order by 3,4,7,5,6;
