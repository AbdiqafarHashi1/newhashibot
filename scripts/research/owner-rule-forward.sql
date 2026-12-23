-- Private, read-only. Compare within authority. No training or live actions.
with recursive cfg as (
 select timestamptz '2026-12-23 12:29:09.217+03' as since, statement_timestamp() as cutoff
), cases as materialized (
 select s.candidate_key,s.created_at,s.symbol,s.track,s.frame,s.family,s.side,s.source_symbol,s.feed,s.dir,s.t,s.horizon,s.width_ms,s.quote_ms,s.entry,s.atr,s.cost,
 s.dir*(s.entry-s.stop) risk,s.dir*(s.target-s.entry) reward,s.dir*(s.boundary-s.entry) level,
 s.t+s.horizon::bigint*s.width_ms ends, floor(extract(epoch from cfg.cutoff)*1000)::bigint ms,
 case when s.symbol='XAUUSDT' then 'gold' else s.market end asset,
 c.admission#>>'{ownerRule,schema}' authority,coalesce(c.admission#>>'{ownerRule,gpt}',case when s.context_run_id is null then 'MISSING' else s.gpt end) assessment,
 case when s.quote_ms is null or s.entry is null or s.cost is null then 'NO_QUOTE'
 when s.price_pass and s.local_reason is null then 'PRICE_PASS'
 when s.price_pass then 'LOCAL_HOLD'
 when c.admission->'reasons' ? 'STRATEGY_NET_REWARD_LIMIT' and s.dir*(s.target-s.entry)>=s.dir*(s.entry-s.stop)
  and (c.admission->'reasons')-array['STRATEGY_NET_REWARD_LIMIT','STRATEGY_OUTSIDE_ENTRY_RANGE','STRATEGY_NO_ECONOMIC_ENTRY_RANGE']::text[]='[]'::jsonb then 'COST_SENSITIVE'
 when c.admission->'reasons' ? 'STRATEGY_NET_REWARD_LIMIT' then 'OTHER_REWARD_HOLD'
 else 'OTHER_HOLD' end reason,s.opportunity_id, c.admission#>>'{ownerRule,qualified}' qualified
 from hashibot_private.strategy_learning_samples s join hashibot_private.strategy_gpt_candidates c using(candidate_key) cross join cfg
 where s.created_at>=cfg.since and s.created_at<cfg.cutoff and s.rules='lab-structure/v1' and not s.seed
), valid as (
 select *,row_number() over (partition by feed,source_symbol order by t,candidate_key) as rn
 from cases where quote_ms>=t and quote_ms<t+width_ms and risk>0 and reward>0 and cost>0 and atr>0 and entry>0 and horizon between 1 and 72
), spans as (
 select feed,source_symbol,rn,ends busy_until,true keep from valid where rn=1
 union all
 select v.feed,v.source_symbol,v.rn,case when v.t>=s.busy_until then v.ends else s.busy_until end,v.t>=s.busy_until
 from spans s join valid v on (s.feed,s.source_symbol,s.rn+1)=(v.feed,v.source_symbol,v.rn)
), observed as (
 select v.*,s.keep,f.path,f.n
 from valid v join spans s using(feed,source_symbol,rn)
 left join lateral (
  select count(*) n,jsonb_agg(jsonb_build_array(b.at_ms,
   case when b.at_ms-v.width_ms<v.quote_ms then 0 else v.dir*(b.op-v.entry) end,
   case when b.at_ms-v.width_ms<v.quote_ms then v.dir*(b.cl-v.entry) when v.dir=1 then b.hi-v.entry else v.entry-b.lo end,
   case when b.at_ms-v.width_ms<v.quote_ms then v.dir*(b.cl-v.entry) when v.dir=1 then b.lo-v.entry else v.entry-b.hi end,
   v.dir*(b.cl-v.entry)) order by i) path
  from generate_series(1,v.horizon) i join hashibot_private.strategy_learning_bars b
   on b.feed=v.feed and b.symbol=v.source_symbol and b.frame=v.frame and b.at_ms=v.t+i::bigint*v.width_ms and not b.disputed
  where v.ends<=v.ms
 ) f on true
), paired as (
 select o.candidate_key,o.keep,o.n,k.result,k.net_r,k.ambiguous,k.delayed_r,stress.net_r stress_r
 from observed o left join lateral hashibot_private.learning_path(case when o.n=o.horizon then o.path end,o.risk,o.reward,o.cost,o.atr,o.level) k on true
 left join lateral hashibot_private.learning_path(case when o.n=o.horizon then o.path end,o.risk,o.reward,o.cost+o.entry*0.001,o.atr,o.level) stress on true
)
select c.created_at at time zone 'Africa/Nairobi' observed_eat,c.asset,c.symbol,c.track,c.family,c.side,c.reason,c.authority,c.assessment,c.qualified,
 c.opportunity_id is not null as admitted, p.keep as nonoverlap,
 case when c.reason='NO_QUOTE' then 'NO_QUOTE' when p.keep is null then 'INVALID'
 when c.ends>c.ms then 'PENDING' when p.n<>c.horizon then 'GAP'
 when p.ambiguous then 'AMBIGUOUS' when p.result is null then 'INCOMPLETE' else p.result end outcome,
 round(c.cost/nullif(c.risk,0),4) cost_stop,round(c.reward/nullif(c.risk,0),4) gross_rr,
 round((c.reward-c.cost)/nullif(c.risk+c.cost,0),4) net_rr,
 case when not p.ambiguous then round(p.net_r,4) end modeled_r,
 case when not p.ambiguous then round(p.stress_r,4) end extra_10bp_r
from cases c left join paired p using(candidate_key) order by c.t,c.candidate_key;
