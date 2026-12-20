-- Retain the original full-target candidate for frozen comparisons. The
-- execution plan may realize half at the tick-rounded midpoint, but cannot
-- change the initial stop, final target, signal origin or context permission.
create or replace function hashibot_private.strategy_intraday_exit_valid(c jsonb,a jsonb,p jsonb)
returns boolean language plpgsql immutable security invoker set search_path='' as $$
declare
 ref numeric:=(c->>'referenceEntry')::numeric; stop_price numeric:=(c->>'stop')::numeric;
 last_price numeric:=(c->>'tp2')::numeric; first_price numeric; tick numeric; cost numeric;
 entry numeric; s numeric:=case when c->>'side'='buy' then 1 else -1 end;
begin
 if p->'tp2' is distinct from c->'tp2' or jsonb_typeof(p->'tp1') is distinct from 'number' then return false;end if;
 if p->'management'=c->'management' then return p->'tp1'=c->'tp1';end if;
 if c->>'market' is distinct from 'crypto' or c->>'track' is distinct from 'INTRADAY'
   or c#>>'{source,source}' is distinct from 'BYBIT_LINEAR_KLINES'
   or c->'tp1' is distinct from c->'tp2'
   or p->'management' is distinct from '{"kind":"TP1_THEN_RUNNER","tp1Fraction":0.5,"breakEvenAfterTp1":true}'::jsonb
   then return false;end if;
 tick:=(a#>>'{evidence,quote,tickSize}')::numeric;
 first_price:=(p->>'tp1')::numeric;entry:=(a->>'entryPrice')::numeric;cost:=(a->>'modeledCostPerUnit')::numeric;
 return tick>0 and cost>=0 and entry>0 and first_price>0
  and first_price=round((ref+last_price)/(2*tick))*tick
  and s*(last_price-ref)>=2*s*(ref-stop_price) and s*(first_price-ref)>=s*(ref-stop_price)
  and s*(last_price-first_price)>0 and s*(first_price-entry)>2*cost
  and (case when s=1 then first_price>(a->>'entryHigh')::numeric else first_price<(a->>'entryLow')::numeric end)
  and s*((first_price+last_price)/2-entry)>=s*(entry-stop_price)+2*cost;
exception when invalid_text_representation or numeric_value_out_of_range or division_by_zero then return false;
end$$;
revoke all on function hashibot_private.strategy_intraday_exit_valid(jsonb,jsonb,jsonb) from public,anon,authenticated,service_role;

-- Patch only the two known predicates. Abort on intervening definition changes.
do $migration$
declare
 src text:=pg_get_functiondef('hashibot_private.strategy_gpt_plan_receipt_valid(jsonb,boolean)'::regprocedure);
 old_levels text:=$s$'side','stop','tp1','tp2','management','maxHoldBars'$s$;
 old_reward text:=$s$abs((c->>'tp1')::numeric-(c->>'referenceEntry')::numeric)$s$;
 anchor text:=$s$or p->'evidenceIds' is distinct from jsonb_build_array(c->>'observationId')$s$;
begin
 if position('strategy_intraday_exit_valid' in src)>0 then return;end if;
 if position(old_levels in src)=0 or position(old_reward in src)=0 or position(anchor in src)=0
 then raise exception 'Unexpected strategy receipt definition';end if;
 src:=replace(src,old_levels,$s$'side','stop','tp2','maxHoldBars'$s$);
 src:=replace(src,anchor,'or hashibot_private.strategy_intraday_exit_valid(c,r.admission,p) is distinct from true '||anchor);
 src:=replace(src,old_reward,$s$abs(((p->>'tp1')::numeric+(p->>'tp2')::numeric)/2-(c->>'referenceEntry')::numeric)$s$);
 execute src;
end$migration$;
