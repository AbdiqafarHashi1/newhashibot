-- Recompute the same verified Binance demo payment spacing as binanceDemoReserveBps
-- at commit and claim. An old or inconclusive schedule keeps the hourly reserve.
-- The calling function still checks the owner grant and native testnet identity.
create or replace function hashibot_private.ai_binance_testnet_reserve(p jsonb,c jsonb,t timestamptz) returns numeric
language plpgsql stable set search_path='' as $$
declare f jsonb:=c->'binanceFunding';at_time timestamptz;next_at timestamptz;ending timestamptz;
 rate numeric;cap numeric;reserve numeric;seconds integer;bars numeric;
 s jsonb:=f->'settlements';now_ms numeric;next_ms numeric;last_ms numeric;previous_ms numeric;read_ms numeric;
 width_ms integer;spacing_ms integer:=3600000;
begin
 if p->>'market' is distinct from 'crypto' or p#>>'{source,provider}' is distinct from 'BYBIT'
  or p#>>'{source,source}' is distinct from 'BYBIT_LINEAR_KLINES'
  or p#>>'{source,instrumentType}' is distinct from 'USDT_PERPETUAL'
  or p#>>'{decision,schema}' is distinct from 'bybit-decision/v1'
  or coalesce(f->>'symbol','')!~'^[A-Z0-9]{2,20}USDT$'
  or f->>'schema' is distinct from 'binance-testnet-funding/v1' or f->>'symbol' is distinct from p->>'sourceSymbol'
  or jsonb_typeof(f->'observedAt') is distinct from 'string' or jsonb_typeof(f->'nextFundingAt') is distinct from 'string'
  or exists(select 1 from jsonb_each(jsonb_build_object('rate',f->'rate','bars',p->'maxHoldBars','cap',p#>'{decision,maxFundingBps}')) v
   where jsonb_typeof(v.value) is distinct from 'number' or v.value::text in('NaN','Infinity','-Infinity'))
 then raise exception 'AI_BINANCE_FUNDING_UNAVAILABLE';end if;
 at_time:=(f->>'observedAt')::timestamptz;next_at:=(f->>'nextFundingAt')::timestamptz;
 rate:=abs((f->>'rate')::numeric);cap:=(p#>>'{decision,maxFundingBps}')::numeric;
 bars:=(p->>'maxHoldBars')::numeric;
 if bars<>trunc(bars) or bars not between 1 and 864 then raise exception 'AI_BINANCE_FUNDING_UNAVAILABLE';end if;
 seconds:=bars::integer*(case p->>'timeframe' when '5m' then 300 when '15m' then 900 when '1h' then 3600 end);
 if t is null or not isfinite(t) or not isfinite(at_time) or not isfinite(next_at) or at_time>t or at_time<t-interval '30 seconds'
  or next_at<=t or next_at>at_time+interval '24 hours' or seconds is null or seconds not between 1 and 259200
  or cap not between 0 and 30 or rate>=1 then raise exception 'AI_BINANCE_FUNDING_UNAVAILABLE';end if;
 ending:=t+make_interval(secs=>seconds);
 if ending<next_at then return 0;end if;
 if p->>'origin'='STRATEGY_GPT' and s->>'schema'='binance-testnet-settlements/v1'
   and s->>'source'='https://demo-fapi.binance.com/fapi/v1/fundingRate'
   and s->'symbol'=f->'symbol' and jsonb_typeof(s->'previousTimeMs')='number'
   and jsonb_typeof(s->'lastTimeMs')='number' and jsonb_typeof(s->'readAtMs')='number' then
  now_ms:=extract(epoch from t)*1000;next_ms:=extract(epoch from next_at)*1000;
  previous_ms:=(s->>'previousTimeMs')::numeric;last_ms:=(s->>'lastTimeMs')::numeric;read_ms:=(s->>'readAtMs')::numeric;
  if previous_ms=trunc(previous_ms) and last_ms=trunc(last_ms) and read_ms=trunc(read_ms)
    and read_ms between now_ms-30000 and now_ms and previous_ms>0 and last_ms<=read_ms
    and last_ms<=extract(epoch from at_time)*1000 then
   foreach width_ms in array array[28800000,14400000,7200000] loop
    if mod(next_ms,width_ms)=0 and abs(next_ms-last_ms-width_ms)<=1000
      and abs(next_ms-previous_ms-2*width_ms)<=1000 then
     spacing_ms:=width_ms;exit;
    end if;
   end loop;
  end if;
 end if;
 reserve:=(1+floor(extract(epoch from ending-next_at)*1000/spacing_ms))*rate*10000;
 if reserve>cap+1e-9 then raise exception 'AI_BINANCE_FUNDING_CEILING_EXCEEDED';end if;
 if p->>'origin'='STRATEGY_GPT' and p#>>'{decision,schema}'='bybit-decision/v1' then return reserve;end if;
 return cap;
end$$;
revoke all on function hashibot_private.ai_binance_testnet_reserve(jsonb,jsonb,timestamptz) from public,anon,authenticated,service_role;
