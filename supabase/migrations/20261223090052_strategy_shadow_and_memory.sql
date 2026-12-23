-- Expand private research methods only. No activation, routing or backfill.
begin;
set local lock_timeout='2s';
set local statement_timeout='15s';
-- The original named CHECK remains intact until validation succeeds.
-- Both constraints and the function replacement commit atomically.
alter table hashibot_private.strategy_lab_trials add constraint strategy_lab_methods_v2
 check((origin='GPT' and run_id is not null and method in
    ('BREAKOUT_BUY','BREAKOUT_SELL','PULLBACK_BUY','PULLBACK_SELL','RECLAIM_BUY','RECLAIM_SELL')
    and split_part(method,'_',2)=upper(side)) or
   (origin='RULE' and run_id is null and case frame
    when '5m' then method in ('LIQUIDITY_SWEEP_REVERSAL','VWAP_RECLAIM','MOMENTUM_EXPANSION',
      'FAILED_BREAKDOWN_RECOVERY','BOOK_SUPPORTED_REVERSAL')
    when '15m' then method in ('BREAKOUT_SUSTAINED_RETEST','OPENING_RANGE_BREAKOUT','TREND_PULLBACK_CONTINUATION',
      'LIQUIDITY_SWEEP_CONTINUATION','SESSION_MOMENTUM')
    when '1h' then method in ('DAILY_TREND_CONTINUATION','FOUR_HOUR_STRUCTURAL_REVERSAL','MULTI_DAY_RANGE_BREAKOUT',
      'VOLATILITY_COMPRESSION_BREAKOUT','HIGHER_TIMEFRAME_SUPPORT_REJECTION') end)
   or (origin='RULE' and run_id is null and (
    (frame='5m' and (method='INSIDE_RANGE_BREAK'
      or (variant='forex' and method='FX_OPEN_RECLAIM')
      or (variant='gold' and method='GOLD_SESSION_REJECTION')))
    or (frame='15m' and (method in ('SWEEP_CONFIRM_20','TREND_RESET')
      or (variant='forex' and method='FX_SESSION_RETEST')
      or (variant='gold' and method='GOLD_SESSION_RETEST')))
    or (frame='1h' and (method='SWING_4H_RETEST'
      or (variant='forex' and method='FX_DAY_BREAK')
      or (variant='gold' and method='GOLD_4H_RECLAIM')
      or (variant='crypto' and method='CRYPTO_TREND_PAUSE')))
   ))) not valid;
alter table hashibot_private.strategy_lab_trials validate constraint strategy_lab_methods_v2;
alter table hashibot_private.strategy_lab_trials drop constraint strategy_lab_trials_check3;

-- Preserve the original 36h freshness limit and 200-hour archive. Remove
-- experimental methods before sampling. The caller packs at most 32 rows.
create or replace function public.strategy_lab_context(p_symbols text[],p_history boolean,p_memory boolean) returns jsonb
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
    where v->>0=any(p_symbols) and v->>3 not in (
     'INSIDE_RANGE_BREAK','FX_OPEN_RECLAIM','GOLD_SESSION_REJECTION','SWEEP_CONFIRM_20','TREND_RESET',
     'FX_SESSION_RETEST','GOLD_SESSION_RETEST','SWING_4H_RETEST','FX_DAY_BREAK','GOLD_4H_RECLAIM','CRYPTO_TREND_PAUSE')
    order by row_number() over(partition by v->>1,v->>0 order by i),i limit 256
  ) q;
 end if;
 return jsonb_build_object('hours',archive,'feedback',brief);
end$$;
revoke all on function public.strategy_lab_context(text[],boolean,boolean) from public,anon,authenticated;
grant execute on function public.strategy_lab_context(text[],boolean,boolean) to service_role;
commit;
