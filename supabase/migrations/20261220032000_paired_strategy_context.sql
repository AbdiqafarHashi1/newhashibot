begin;
-- Keep source identity, paid provenance, expiry and price checks intact.
CREATE OR REPLACE FUNCTION hashibot_private.strategy_gpt_context_decision(context_id uuid, candidate jsonb, entry numeric, at_time timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare r public.ai_opportunity_runs;g public.ai_generation_requests;p public.ai_opportunity_program;v jsonb;anchor jsonb;supplied jsonb;
begin
 select * into r from public.ai_opportunity_runs where id=context_id;
 if not found then return jsonb_build_object('decision','HOLD','reason','STRATEGY_GPT_CONTEXT_UNAVAILABLE');end if;
 select * into g from public.ai_generation_requests where id=r.generation_id;
 select * into p from public.ai_opportunity_program where id=1;
 if r.status<>'COMPLETE' or r.input->>'schema' is distinct from 'strategy-gpt-context/v1' or r.input->'sourceUse' is distinct from '{"kind":"COMMERCIAL"}'::jsonb
  or r.policy_version<>p.version or r.mode<>p.mode or not p.strategy_gpt_enabled or p.valid_until<=at_time or p.source_use is distinct from r.input->'sourceUse'
  or r.input->'consumerCatalog' is distinct from (select jsonb_build_object('revision',revision,'profiles',profiles) from public.ai_standard_consumer_catalog where id=1)
  or (r.input->>'contextExpiresAt')::timestamptz<=at_time or (r.input->>'asOf')::timestamptz>at_time
  or g.status is distinct from 'SUCCEEDED' or g.provider is distinct from 'openai' or g.operation is distinct from 'ai_opportunity_generation'
  or g.request_key is distinct from 'ai-opportunity:'||r.input_hash or r.response->>'responseId' is distinct from g.response_id
 then return jsonb_build_object('decision','HOLD','reason','STRATEGY_GPT_CONTEXT_NOT_CURRENT');end if;
 select x into v from jsonb_array_elements(r.response->'reviews') x where x->>'symbol'=candidate->>'symbol'
  and x->>'sourceIdentity'=candidate#>>'{source,identity}' and x->>'market'=candidate->>'market';
 if v is null then return jsonb_build_object('decision','HOLD','reason','STRATEGY_GPT_CONTEXT_SCOPE_MISSING');end if;
 select coalesce(jsonb_agg(o),'[]') into supplied from jsonb_array_elements(r.input->'observations') o where o->>'symbol'=candidate->>'symbol'
  and o->>'channel'=(case candidate->>'market' when 'crypto' then 'vip_crypto' else 'vip_forex_gold' end)
  and o->>'sourceSymbol'=candidate->>'sourceSymbol' and o->>'source'=candidate#>>'{source,source}'
  and o->>'provider'=candidate#>>'{source,provider}' and o->>'identity'=candidate#>>'{source,identity}' and o->>'priceBasis'=candidate#>>'{source,priceBasis}';
 if jsonb_array_length(supplied)=0 or exists(select 1 from jsonb_array_elements_text(v->'evidenceIds') eid where not exists(select 1 from jsonb_array_elements(supplied) o where o->>'id'=eid))
 then return jsonb_build_object('decision','HOLD','reason','STRATEGY_CONTEXT_SOURCE_MISMATCH');end if;
 select o into anchor from jsonb_array_elements(supplied) o where o->>'frame' in('1h','15m') order by (o->>'frame'='1h') desc,(o->>'closedAt')::numeric desc limit 1;
 if anchor is null or jsonb_typeof(anchor#>'{facts,lastClose}') is distinct from 'number' or jsonb_typeof(anchor#>'{facts,atr14}') is distinct from 'number' or (anchor#>>'{facts,atr14}')::numeric<=0
 then return jsonb_build_object('decision','HOLD','reason','STRATEGY_CONTEXT_REGIME_FRAME_REQUIRED');end if;
 if (candidate->>'confirmedAt')::numeric<(anchor->>'closedAt')::numeric then return jsonb_build_object('decision','HOLD','reason','STRATEGY_CONTEXT_CANDIDATE_PRECEDES_EVIDENCE');end if;
 if entry is not null and abs(entry-(anchor#>>'{facts,lastClose}')::numeric)>=2*(anchor#>>'{facts,atr14}')::numeric
 then return jsonb_build_object('decision','HOLD','reason','STRATEGY_CONTEXT_PRICE_DRIFT');end if;
 if v->>'decision' is distinct from 'APPROVE' or (v->'allowedSides' ? (candidate->>'side')) is distinct from true or (v->'allowedFamilies' ? (candidate->>'strategyId')) is distinct from true
  or (v->'allowedTracks' ? (candidate->>'track')) is distinct from true then return jsonb_build_object('decision','HOLD','reason',v->>'reason','review',v);end if;
 -- Explicit combinations narrow the legacy per-axis permissions. Keep
 -- already issued context receipts valid on their original terms.
 if r.input ? 'setupPolicy' and (jsonb_typeof(v->'setups') is distinct from 'array' or
    (v->'setups' ? concat_ws(':',candidate->>'track',candidate->>'strategyId',candidate->>'side')) is distinct from true)
 then return jsonb_build_object('decision','HOLD','reason','STRATEGY_CONTEXT_COMBINATION_HELD','review',v);end if;
 if entry is null or (jsonb_typeof(v->'invalidateBelow')='number' and entry<=(v->>'invalidateBelow')::numeric)
  or (jsonb_typeof(v->'invalidateAbove')='number' and entry>=(v->>'invalidateAbove')::numeric)
 then return jsonb_build_object('decision','HOLD','reason','STRATEGY_GPT_CONTEXT_INVALIDATED','review',v);end if;
 return jsonb_build_object('decision','APPROVE','reason',v->>'reason','review',v);
end$function$;
revoke all on function hashibot_private.strategy_gpt_context_decision(uuid,jsonb,numeric,timestamptz) from public,anon,authenticated,service_role;

-- Preserve earlier cutoffs. Each new snapshot separates the two markets
-- and compares alternative entries only where the delayed entry was valid.
create or replace function hashibot_private.refresh_strategy_learning(p_cutoff timestamptz default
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
  where created_at>=p_cutoff-interval '28 days' and created_at<p_cutoff and market in ('crypto','forex') and net_r is not null
 ), summary as (
  select market,track,family,bucket,case when rules='range-wick/v1' then 'current' else 'prior' end version,
    count(*) n,count(*) filter(where net_r>0) wins,round(avg(net_r),4) as "meanR",
    count(delayed_r) as "delayN",round(avg(delayed_r-net_r),4) as "delayDelta",
    round(avg(closer_target_r-net_r),4) as "nearDelta",
    round(avg(cost/nullif(dir*(entry-stop)+cost,0)),4) as "costR",
    round(avg(split_r-net_r),4) as "splitDelta",round(avg(wider_stop_r-net_r),4) as "wideDelta"
  from recent where bucket in ('published','held','local','reward')
  group by 1,2,3,4,5
 ), windows as (
  select *,max(t+horizon::bigint*width_ms) over(partition by market,feed,source_symbol,track order by t,candidate_key
   rows between unbounded preceding and 1 preceding) prior_end
  from recent where rules='range-wick/v1' and bucket in ('published','held','unpublished')
   and price_pass and local_reason is null and not ambiguous
 ), ranked as (
  select market,track,family,count(*) n,count(distinct symbol) symbols,count(distinct d) days,
   count(*) filter(where train) as "trainN",count(*) filter(where not train) as "testN",
   round(avg(net_r) filter(where train),4) as "trainR",round(avg(net_r) filter(where not train),4) as "testR"
  from (select *,t+horizon::bigint*width_ms<=cut_ms-604800000 train from windows
   where (prior_end is null or t>=prior_end) and (t>=cut_ms-604800000 or t+horizon::bigint*width_ms<=cut_ms-604800000)) z
  group by market,track,family
 )
 select jsonb_build_object('schema','signal-learning/v2','asOf',cut_ms,
  'rows',coalesce((select jsonb_agg(s order by market,version,track,family,bucket) from summary s),'[]'::jsonb),
  'priorities',coalesce((select jsonb_agg(r order by market,track,family) from ranked r where n>=30 and symbols>=3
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
