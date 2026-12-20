-- Read-only, trailing seven days. Counts are correlated research observations.
-- Each nomination gets at most one attempt. A gap or disagreement censors the path.
with nominations as (
 select r.id, v->>'study' idea, split_part(v->>'study',':',1) track,
  case split_part(v->>'study',':',2) when 'buy' then 1 else -1 end dir,
  o->>'identity' feed,o->>'sourceSymbol' symbol,
  (o#>>'{facts,rangeLow}')::numeric l,(o#>>'{facts,rangeHigh}')::numeric h,
  (o#>>'{facts,atr14}')::numeric atr,
  ceil(extract(epoch from r.finished_at)/300)::bigint*300000 start_ms,
  floor(extract(epoch from (r.input->>'contextExpiresAt')::timestamptz)/300)::bigint*300000 until_ms,
  r.input->'setupPolicy'->'structure'->((i-1)::int)->'tape'->'blocks'->-1 block
 from public.ai_opportunity_runs r
 cross join lateral jsonb_array_elements(r.response->'reviews') v
 cross join lateral jsonb_array_elements(r.input->'observations') with ordinality os(o,i)
 where r.status='COMPLETE' and r.finished_at>=now()-interval '7 days'
  and r.input->>'schema'='strategy-gpt-context/v1'
  and v->>'market'='crypto' and v->>'study' ~ '^(SCALP|INTRADAY|SWING):(buy|sell)$'
  and r.input->'enabledTracks' ? split_part(v->>'study',':',1)
  and o->>'channel'='vip_crypto' and o->>'source'='BYBIT_LINEAR_KLINES'
  and o->>'symbol'=v->>'symbol' and o->>'identity'=v->>'sourceIdentity'
  and o->>'frame'=case split_part(v->>'study',':',1) when 'SCALP' then '5m' when 'INTRADAY' then '15m' else '1h' end
), oriented as (
 select n.*,case dir when 1 then h else -l end top_px,case dir when 1 then l else -h end floor_px
 from nominations n where h>l and atr>0 and (track<>'SWING' or
  dir*((block->>'close')::numeric-(block->>'open')::numeric)>0)
), triggers as (
 select n.*,x.at_ms t,x.px*dir entry,
  greatest(x.px-x.wick+atr*.15,atr*case track when 'SCALP' then 1.30 when 'INTRADAY' then 1.25 else 1.75 end) risk,
  top_px+case when track='SWING' then h-l else 0 end-x.px reward,
  abs(x.px)*case when track='SWING' then .0024 else .0019 end cost,
  case track when 'SCALP' then 12 when 'INTRADAY' then 48 else 576 end horizon,
  coalesce(x.valid,false) valid
 from oriented n left join lateral (
  with tape as (
   select at_ms,dir*op opening,dir*cl px,least(dir*hi,dir*lo) wick,
    count(*) over(order by at_ms) steps
   from hashibot_private.strategy_learning_bars
   where feed=n.feed and symbol=n.symbol and frame='5m' and not disputed
    and at_ms>n.start_ms and at_ms<=n.until_ms and at_ms%300000=0
  ), timed as (
   select *,min(at_ms) filter(where px>top_px) over() broken from tape where at_ms=start_ms+steps*300000
  )
  select *,px>opening and px>case when track='SWING' then top_px else floor_px end valid
  from timed where case when track='SWING' then at_ms>broken and wick<=top_px
   else wick<floor_px and px>floor_px and px>opening end
  order by at_ms limit 1
 ) x on true
), obs as (
 select 'GPT research' variant,track,feed,symbol,dir,t,entry,risk,reward,cost,atr,horizon,
  valid and reward>=risk+2*cost and cost<=risk*.5 eligible,false quoted
 from triggers
 union all
 select a.variant,s.track,s.feed,s.source_symbol,s.dir,s.t,s.entry,s.dir*(s.entry-a.stop),
   s.dir*(s.target-s.entry),s.cost,s.atr,s.horizon,a.eligible,true
 from hashibot_private.strategy_learning_samples s
 join hashibot_private.strategy_gpt_candidates c using(candidate_key)
 cross join lateral (values
  ('Standard',s.stop,s.price_pass and s.local_reason is null),
  ('Extra 0.5 ATR',(c.admission#>>'{widerScalp,stop}')::numeric,(c.admission#>>'{widerScalp,eligible}')::boolean)
 ) a(variant,stop,eligible)
 where s.created_at>=now()-interval '7 days' and s.track='SCALP'
  and s.quote_ms>=s.t and s.quote_ms<s.t+300000 and s.entry>0
  and c.admission#>>'{widerScalp,schema}'='scalp-extra-half-atr/v1'
), scored as (
 select o.*,p.net_r,p.result,p.ambiguous
 from obs o left join lateral (
  select jsonb_agg(jsonb_build_array(b.at_ms,
    case when o.quoted and b.at_ms=t+300000 then 0 else dir*(op-entry) end,
    case when o.quoted and b.at_ms=t+300000 then dir*(cl-entry) else greatest(dir*(hi-entry),dir*(lo-entry)) end,
    case when o.quoted and b.at_ms=t+300000 then dir*(cl-entry) else least(dir*(hi-entry),dir*(lo-entry)) end,
    dir*(cl-entry)) order by b.at_ms) path
  from hashibot_private.strategy_learning_bars b where o.eligible and b.feed=o.feed and b.symbol=o.symbol
   and b.frame='5m' and not b.disputed and b.at_ms>o.t and b.at_ms<=o.t+300000*o.horizon
   and (b.at_ms-o.t)%300000=0 and b.at_ms<=extract(epoch from now())*1000
  having count(*)=o.horizon
 ) series on true left join lateral hashibot_private.learning_path(series.path,o.risk,o.reward,o.cost,o.atr,0::numeric) p on true
)
select variant,track,count(*) observations,count(*) filter(where eligible) qualified,
 count(*) filter(where eligible and net_r is null) incomplete,count(net_r) scored,
 count(*) filter(where net_r>0) positive,count(*) filter(where ambiguous) ambiguous,
 round(avg(net_r),4) mean_net_r,count(distinct symbol) symbols
from scored group by variant,track order by track,variant;
