-- Private draft. Gate new strategy admissions only. Leave updates, closes,
-- comparisons, legacy orders and already admitted idempotency keys alone.
begin;
create function hashibot_private.ranked_vip_hold(p jsonb) returns text
language plpgsql volatile security invoker set search_path='' as $fn$
declare m text:=p->>'market'; sym text:=p->>'sourceSymbol'; side text:=p->>'side';
 t timestamptz;
begin
 if p#>>'{collaboration,schema}' is distinct from 'strategy-gpt-collaboration/v1'
    or p#>>'{collaboration,contextDecision}' is distinct from 'APPROVE'
    or p#>>'{collaboration,contextRunId}' is null or p#>>'{provenance,generationId}' is null
    or p#>>'{provenance,provider}' is distinct from 'openai'
    or coalesce(m,'') not in ('crypto','forex') or coalesce(side,'') not in ('buy','sell')
    or nullif(sym,'') is null then return 'VIP_APPROVAL_REQUIRED'; end if;
 if p#>>'{collaboration,strategyId}' in ('LIQUIDITY_SWEEP_REVERSAL','MOMENTUM_EXPANSION',
    'FOUR_HOUR_STRUCTURAL_REVERSAL','OPENING_RANGE_BREAKOUT','FAILED_BREAKDOWN_RECOVERY',
    'SWEEP_CONFIRM_20','BOOK_SUPPORTED_REVERSAL','VWAP_RECLAIM') then return 'VIP_PAPER_ONLY';end if;
 -- A narrow watchlist is still subject to the original source and profile permissions.
 if not coalesce(case
  when m='crypto' then p#>>'{collaboration,strategyId}' in ('BREAKOUT_RETEST','TREND_PULLBACK') or
   (p->>'timeframe'='15m' and p#>>'{collaboration,strategyId}'='BREAKOUT_SUSTAINED_RETEST')
  when sym in ('XAUUSDT','XAUUSD') then
   ((p->>'timeframe' in ('5m','15m','1h') and p#>>'{collaboration,strategyId}' in ('BREAKOUT_RETEST','TREND_PULLBACK'))
    or (p->>'timeframe'='15m' and p#>>'{collaboration,strategyId}'='GOLD_SESSION_RETEST')
    or (p->>'timeframe'='1h' and p#>>'{collaboration,strategyId}'='GOLD_4H_RECLAIM'))
  when sym in ('EURUSDUSDT','GBPUSDUSDT','USDJPYUSDT','EURUSD','GBPUSD','USDJPY','USDCHF','USDCAD','AUDUSD','NZDUSD','EURJPY','XAGUSD') then
   (p#>>'{collaboration,strategyId}' in ('BREAKOUT_RETEST','TREND_PULLBACK') or
    (sym<>'XAGUSD' and p->>'timeframe'='15m' and p#>>'{collaboration,strategyId}'='FX_SESSION_RETEST'))
  else false end,false) then return 'VIP_PAPER_ONLY';end if;
 -- Admission is per idea. Existing per-instrument locks, duplicate checks
 -- and active-position ownership remain in the original procedure.
 t:=clock_timestamp();
 if p->>'expiresAt' is null
    or p#>>'{source,closedAt}' is null or p#>>'{collaboration,contextExpiresAt}' is null
    or p#>>'{collaboration,candidateCreatedAt}' is null or t<(p#>>'{source,closedAt}')::timestamptz
    or t<(p#>>'{collaboration,candidateCreatedAt}')::timestamptz or t>= (p->>'expiresAt')::timestamptz or t>= (p#>>'{collaboration,contextExpiresAt}')::timestamptz
    or t>= (p#>>'{source,closedAt}')::timestamptz+interval '90 seconds'
    or t>= (p#>>'{collaboration,candidateCreatedAt}')::timestamptz+interval '15 seconds'
    then return 'VIP_RANKED_QUOTE_EXPIRED'; end if;
 return null;
end
$fn$;
revoke all on function hashibot_private.ranked_vip_hold(jsonb) from public,anon,authenticated,service_role;

do $patch$
declare target regprocedure:='public.admit_strategy_gpt_opportunity(text,jsonb,text,jsonb,jsonb)'::regprocedure;
 body text; anchor text:=' perform pg_advisory_xact_lock(hashtextextended(''ai-symbol:VIP_STRATEGY:';
begin
 select prosrc into body from pg_proc where oid=target and prosecdef;
 if md5(body) is distinct from '24b0140c2940fd5ba6423ba07ba350a1'
    or position(anchor in body)=0 or has_function_privilege('anon',target,'execute')
    or has_function_privilege('authenticated',target,'execute') or not has_function_privilege('service_role',target,'execute')
 then raise exception 'VIP_ADMISSION_BASELINE_CHANGED';end if;
 execute replace(pg_get_functiondef(target),anchor,$guard$
 if g.mode='PUBLISH' then
   reason:=hashibot_private.ranked_vip_hold(p_plan);
   if reason is not null then return jsonb_build_object('allowed',false,'reason',reason);end if;
   t:=clock_timestamp();
   if hashibot_private.strategy_gpt_admission_valid(r.candidate,r.admission,t) is distinct from true
     then return jsonb_build_object('allowed',false,'reason','VIP_RANKED_QUOTE_EXPIRED');end if;
 end if;
$guard$||anchor);
 if position('ranked_vip_hold(p_plan)' in (select prosrc from pg_proc where oid=target))=0
 then raise exception 'VIP_ADMISSION_PATCH_MISSING';end if;
end
$patch$;
commit;
