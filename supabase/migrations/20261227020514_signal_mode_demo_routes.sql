-- Private draft. No account, grant, subscription, permission or schedule writes.
-- Only approved Signal Mode methods may use room authority apart from a demo.
begin;
create function hashibot_private.vip_room_ready(m text,sym text) returns boolean
language sql volatile security invoker set search_path='' as $body$
 select exists(
  select 1 from public.ai_opportunity_program g
  join public.telegram_audience_configuration room
    on room.audience=case m when 'crypto' then 'VIP_CRYPTO' when 'forex' then 'VIP_FOREX_GOLD' end
  where g.id=1 and g.mode='PUBLISH' and g.bybit_first and g.strategy_gpt_enabled
   and g.approved_by is not null and g.approved_at<=clock_timestamp() and g.valid_until>clock_timestamp()
   and g.source_use='{"kind":"COMMERCIAL"}'::jsonb and m=any(g.enabled_markets)
   and exists(select 1 from hashibot_private.ai_market_rights where venue='BYBIT' and valid_until>clock_timestamp())
   and exists(select 1 from public.ai_opportunity_roster r where r.enabled and r.market=m and (sym is null or (r.symbol=sym and r.source_symbol=sym)))
   and room.enabled and room.audience_kind='PRIVATE_CHANNEL' and room.bot_permission_verified_at is not null and room.chat_id is not null
   and not exists(select 1 from public.telegram_audience_configuration other
      where other.enabled and other.chat_id=room.chat_id and other.audience<>room.audience))
$body$;

create function hashibot_private.vip_exact_tradfi(p jsonb) returns boolean
language sql immutable security invoker set search_path='' as $body$
 select coalesce(p->>'origin'='STRATEGY_GPT' and p->>'market'='forex'
    and p->>'symbol'=p->>'sourceSymbol' and p->>'symbol' in ('XAUUSDT','EURUSDUSDT','GBPUSDUSDT','USDJPYUSDT')
    and p#>>'{source,source}'='BYBIT_LINEAR_KLINES' and p#>>'{source,provider}'='BYBIT'
    and p#>>'{source,instrumentType}'='USDT_PERPETUAL' and p#>>'{decision,schema}'='bybit-decision/v1'
    and p#>>'{collaboration,schema}'='strategy-gpt-collaboration/v1'
    and p#>>'{collaboration,contextDecision}'='APPROVE'
    and p#>>'{provenance,provider}'='openai' and p#>>'{provenance,generationId}' is not null,false)
$body$;

create function hashibot_private.vip_named_signal(p jsonb) returns boolean
language sql volatile security invoker set search_path='' as $body$
 select coalesce(p->>'origin'='STRATEGY_GPT' and p->>'symbol'=p->>'sourceSymbol'
  and p#>>'{source,source}'='BYBIT_LINEAR_KLINES' and p#>>'{source,provider}'='BYBIT'
  and p#>>'{source,instrumentType}'='USDT_PERPETUAL' and p#>>'{decision,schema}'='bybit-decision/v1'
  and p#>>'{collaboration,schema}'='strategy-gpt-collaboration/v1'
  and p#>>'{collaboration,contextDecision}'='APPROVE' and p#>>'{collaboration,contextRunId}' is not null
  and p#>>'{provenance,provider}'='openai' and p#>>'{provenance,generationId}' is not null
  and case p#>>'{collaboration,strategyId}'
   when 'BREAKOUT_SUSTAINED_RETEST' then p->>'market'='crypto' and p->>'timeframe'='15m'
   when 'FX_SESSION_RETEST' then hashibot_private.vip_exact_tradfi(p) and p->>'symbol'<>'XAUUSDT' and p->>'timeframe'='15m'
   when 'GOLD_SESSION_RETEST' then hashibot_private.vip_exact_tradfi(p) and p->>'symbol'='XAUUSDT' and p->>'timeframe'='15m'
   when 'GOLD_4H_RECLAIM' then hashibot_private.vip_exact_tradfi(p) and p->>'symbol'='XAUUSDT' and p->>'timeframe'='1h'
   else false end
  and hashibot_private.vip_room_ready(p->>'market',p->>'symbol'),false)
$body$;
revoke all on function hashibot_private.vip_room_ready(text,text),hashibot_private.vip_exact_tradfi(jsonb),
 hashibot_private.vip_named_signal(jsonb) from public,anon,authenticated,service_role;
-- The insert guard from 20513 still validates price freshness. Apply only
-- to the named GPT path. The old independent owner rule stays owner-only.
do $patch$
declare
 proc regprocedure:='public.admit_strategy_gpt_opportunity(text,jsonb,text,jsonb,jsonb)'::regprocedure;
 src text; old text:=$old$  if hashibot_private.owner_vip_trial_ready(r.candidate->>'market',r.candidate->>'symbol') is distinct from true$old$;
begin
 select prosrc into src from pg_proc where oid=proc and prosecdef;
 if src is null or position('ranked_vip_hold(p_plan)' in src)=0 or position(old in src)=0
  then raise exception 'SIGNAL_GPT_BASE_CHANGED';end if;
 execute replace(pg_get_functiondef(proc),old,old||' and not (g.mode=''PUBLISH'' and hashibot_private.vip_named_signal(p_plan))');
 -- Count only normal sampleable plans, across midnight. Serializing the
 -- counter keeps a second scanner from selecting the same fifth slot.
 select prosrc into src from pg_proc where oid=proc and prosecdef;
 old:=$old$  select count(*)+1 into n from public.ai_opportunity_plans where mode='PUBLISH'
   and not (coalesce(plan#>>'{collaboration,strategyId}','')=any(hashibot_private.owner_vip_methods())) and created_at>=date_trunc('day',t at time zone 'Africa/Nairobi') at time zone 'Africa/Nairobi';
  sampled:=mod(n,g.free_sample_every)=0;$old$;
 if position(old in src)=0 then raise exception 'FREE_ROTATION_BASE_CHANGED';end if;
 execute replace(pg_get_functiondef(proc),old,$new$  perform pg_advisory_xact_lock(hashtextextended('signal-mode:free-rotation',0));
  select count(*)+1 into n from (
   select 1 from public.ai_opportunity_plans where mode='PUBLISH'
    and not (coalesce(plan#>>'{collaboration,strategyId}','')=any(hashibot_private.owner_vip_methods()))
    and created_at>coalesce((select max(created_at) from public.ai_opportunity_plans where mode='PUBLISH' and free_sampled),'-infinity'::timestamptz)
    limit g.free_sample_every
  ) eligible;
  sampled:=n>=g.free_sample_every;$new$);
end $patch$;
-- Exact baseline hashes, signature and unique anchors. No edits to account
-- policy, Bybit instrument permissions, role grants, active signals or buyers.
do $patch$
declare spec record; proc regprocedure; src text; statement text; pair text[];
begin
 for spec in select * from (values
 ('public.ai_market_context(text[])', '7a29f5a548e4f3722e64fc44f2487e45', array[
  array[$old$return r||jsonb_build_object('ownerVip',$old$,$new$return r||jsonb_build_object('vipSignals',jsonb_build_object('schema','vip-signals/v1',
  'crypto',hashibot_private.vip_room_ready('crypto',null),'forex',hashibot_private.vip_room_ready('forex',null)),'ownerVip',$new$]]),
 ('public.ai_opportunity_publication_truth(text, text)', '2e0361949d34123966cb171e93f72b1e', array[
  array[$old$hashibot_private.owner_vip_trial_ready(a.plan->>'market',a.plan->>'symbol') is distinct from true$old$,$new$(hashibot_private.owner_vip_trial_ready(a.plan->>'market',a.plan->>'symbol') is distinct from true and not hashibot_private.vip_named_signal(a.plan))$new$]]),
 ('public.ai_account_entry_current(uuid, uuid)', '4426429996b2fc36c82402d5869b79a9', array[
  array[$old$ if (o.plan#>>'{collaboration,strategyId}')$old$,$new$ if o.plan->>'origin'='STRATEGY_GPT' and hashibot_private.ai_demo_signal_mirror_scope(a) is null then return false;end if;
 if (o.plan#>>'{collaboration,strategyId}')$new$],
  array[$old$hashibot_private.owner_vip_trial_ready(o.plan->>'market',o.plan->>'symbol') is distinct from true$old$,$new$(hashibot_private.owner_vip_trial_ready(o.plan->>'market',o.plan->>'symbol') is distinct from true and not hashibot_private.vip_named_signal(o.plan))$new$],
  array[$old$o.plan->>'market'='crypto' and a.provider='binance'$old$,$new$(o.plan->>'market'='crypto' or hashibot_private.vip_exact_tradfi(o.plan)) and a.provider='binance'$new$]]),
 ('hashibot_private.ai_demo_signal_plan_allowed(public.connected_execution_accounts, public.ai_opportunity_plans)', 'f2f983df6231084529e649050f4876b5', array[
  array[$old$o.plan->>'market'='crypto' and o.plan->>'symbol'$old$,$new$(o.plan->>'market'='crypto' or (a.provider='binance' and a.environment='testnet' and hashibot_private.vip_exact_tradfi(o.plan))) and o.plan->>'symbol'$new$]]),
 ('public.ai_account_entry_current_before_profiles(uuid, uuid)', '148054587c4f473e0a14a2b30bfd0ceb', array[
  array[$old$ and hashibot_private.ai_market_allowed(a,o.plan->>'market',o.plan->>'symbol')$old$,$new$ and (hashibot_private.ai_market_allowed(a,o.plan->>'market',o.plan->>'symbol')
    or (a.provider='binance' and a.environment='testnet' and a.account_mode='PERSONAL'
     and a.enabled and a.execution_enabled and a.monitor_enabled and a.runtime_control in('START','RESUME')
     and a.customer_id=g.approved_by and a.launch_archived_at is null
     and hashibot_private.vip_exact_tradfi(o.plan) and hashibot_private.ai_demo_signal_plan_allowed(a,o)))$new$]]),
 ('hashibot_private.ai_binance_testnet_reserve(jsonb, jsonb, timestamp with time zone)', 'e6e50ff318fce7c280ab11b1019ee04a', array[
  array[$old$p->>'market' is distinct from 'crypto'$old$,$new$(p->>'market' is distinct from 'crypto' and not hashibot_private.vip_exact_tradfi(p))$new$]]),
 ('hashibot_private.demo_native_tick_projection(jsonb)', 'df8e1288afd9c2bf494ce0b1e8536ec2', array[
  array[$old$p->>'market'='crypto' and p->>'side'$old$,$new$(p->>'market'='crypto' or hashibot_private.vip_exact_tradfi(p)) and p->>'side'$new$]]),
 ('public.owner_demo_preflight_rule(uuid, uuid, text)', 'dd476779fd94ba0c600d587694455994', array[
  array[$old$o.plan->>'market'='crypto'$old$,$new$(o.plan->>'market'='crypto' or hashibot_private.vip_exact_tradfi(o.plan))$new$]])
 ) as parts(signature,expected,edits) loop
  proc:=spec.signature::regprocedure;
  select prosrc,pg_get_functiondef(oid) into src,statement from pg_proc where oid=proc;
  if md5(src) is distinct from spec.expected then raise exception 'SIGNAL_BASE_CHANGED %',spec.signature;end if;
  foreach pair slice 1 in array spec.edits loop
   if (length(src)-length(replace(src,pair[1],'')))<>length(pair[1]) then raise exception 'AMBIGUOUS_SIGNAL_CHANGE %',spec.signature;end if;
   statement:=replace(statement,pair[1],pair[2]);
  end loop;
  execute statement;
 end loop;
end $patch$;
commit;
