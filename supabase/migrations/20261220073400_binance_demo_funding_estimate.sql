-- Match binanceDemoReserveBps at commit and claim. Preserve the owner testnet
-- scope, original funding ceiling, freshness checks and other origins.
create or replace function hashibot_private.ai_binance_testnet_reserve(p jsonb,c jsonb,t timestamptz) returns numeric
language plpgsql stable set search_path='' as $$
declare f jsonb:=c->'binanceFunding';at_time timestamptz;next_at timestamptz;ending timestamptz;
 rate numeric;cap numeric;reserve numeric;seconds integer;begin
 if p->>'market' is distinct from 'crypto' or p#>>'{source,provider}' is distinct from 'BYBIT'
  or p#>>'{source,source}' is distinct from 'BYBIT_LINEAR_KLINES'
  or p#>>'{source,instrumentType}' is distinct from 'USDT_PERPETUAL'
  or f->>'schema' is distinct from 'binance-testnet-funding/v1' or f->>'symbol' is distinct from p->>'sourceSymbol'
  or jsonb_typeof(f->'observedAt') is distinct from 'string' or jsonb_typeof(f->'nextFundingAt') is distinct from 'string'
  or exists(select 1 from jsonb_each(jsonb_build_object('rate',f->'rate','bars',p->'maxHoldBars','cap',p#>'{decision,maxFundingBps}')) v
   where jsonb_typeof(v.value) is distinct from 'number' or v.value::text in('NaN','Infinity','-Infinity'))
 then raise exception 'AI_BINANCE_FUNDING_UNAVAILABLE';end if;
 at_time:=(f->>'observedAt')::timestamptz;next_at:=(f->>'nextFundingAt')::timestamptz;
 rate:=abs((f->>'rate')::numeric);cap:=(p#>>'{decision,maxFundingBps}')::numeric;
 seconds:=(p->>'maxHoldBars')::integer*(case p->>'timeframe' when '5m' then 300 when '15m' then 900 when '1h' then 3600 end);
 if t is null or not isfinite(t) or not isfinite(at_time) or not isfinite(next_at) or at_time>t or at_time<t-interval '30 seconds'
  or next_at<=t or next_at>at_time+interval '24 hours' or seconds is null or seconds not between 1 and 259200
  or cap not between 0 and 30 or rate>=1 then raise exception 'AI_BINANCE_FUNDING_UNAVAILABLE';end if;
 ending:=t+make_interval(secs=>seconds);
 if ending<next_at then return 0;end if;
 reserve:=(1+floor(extract(epoch from ending-next_at)/3600))*rate*10000;
 if reserve>cap+1e-9 then raise exception 'AI_BINANCE_FUNDING_CEILING_EXCEEDED';end if;
 if p->>'origin'='STRATEGY_GPT' and p#>>'{decision,schema}'='bybit-decision/v1' then return reserve;end if;
 return cap;
end$$;
revoke all on function hashibot_private.ai_binance_testnet_reserve(jsonb,jsonb,timestamptz) from public,anon,authenticated,service_role;
