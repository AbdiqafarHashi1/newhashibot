-- Match aiMappedPrice at a floating-point tick boundary. Keep ordinary
-- directional rounding and the original signed signal/plan untouched.
create or replace function hashibot_private.demo_native_tick_projection(x jsonb)
returns jsonb language plpgsql immutable set search_path=pg_catalog as $fn$
declare
  a jsonb:=x->'account';
  approval jsonb:=x->'ai_demo_signal_mirror';
  p jsonb:=x#>'{ai_opportunity,plan}';
  m jsonb:=x#>'{strategy_plan,provenance,ai_origin,priceMapping}';
  tick numeric;
  units double precision;
  nearest double precision;
  corrected jsonb;
  field_name text;
begin
  if (approval->>'schema'='ai-demo-signal-mirror/v1' and approval->>'mode'='SAMPLE_ALL_PUBLISHED'
      and approval->>'accountId'=a->>'id' and approval->>'customerId'=a->>'customer_id'
      and approval->>'approvedBy'=a->>'customer_id'
      and approval->>'provider'=upper(a->>'provider') and approval->>'environment'=upper(a->>'environment')
      and (a->>'provider',a->>'environment') in (('bybit','demo'),('binance','testnet'))
      and p->>'market'='crypto' and p->>'side' in ('buy','sell')
      and m->>'schema'='ai-price-mapping/v1' and m->>'sourceCurrency'='USDT'
      and m->>'executionCurrency'='USDT' and m->'rate'='1'::jsonb
      and m->'tickSize'=x#>'{contract,tick_size}') is not true then return x; end if;
  tick:=(m->>'tickSize')::numeric;
  if tick is null or tick<=0 or tick::text in ('NaN','Infinity','-Infinity') then return x;end if;
  foreach field_name in array array['stop','tp1','tp2'] loop
    units:=(p->>field_name)::double precision/tick::double precision;
    nearest:=round(units);
    if units>0 and units<=9007199254740991 and nearest>=1
       and abs(units-nearest)<=greatest(1::double precision,abs(units))*8.881784197001252e-16::double precision then
      corrected:=to_jsonb((nearest::bigint*tick)::double precision);
      x:=jsonb_set(x,array['signal',case when field_name='stop' then 'stop_loss' else field_name end],corrected,false);
      x:=jsonb_set(x,array['strategy_plan','risk_proposal',case when field_name='stop' then 'initial_stop' else field_name end],corrected,false);
    end if;
  end loop;
  return x;
end $fn$;
revoke all on function hashibot_private.demo_native_tick_projection(jsonb) from public,anon,authenticated;
-- The service-only loader has resolved the private owner grant by this
-- point. Correct both projected copies before computing the evidence hash.
do $patch$
declare
 definition text:=pg_get_functiondef('public.load_ai_execution_authorization_input(uuid,uuid,uuid)'::regprocedure);
 anchor text:=$a$return result||jsonb_build_object('evidence_hash'$a$;
 hook text:=$h$if result#>>'{ai_demo_signal_mirror,mode}'='SAMPLE_ALL_PUBLISHED' then
   result:=hashibot_private.demo_native_tick_projection(result);
 end if;
 $h$;
begin
 if position(hook in definition)>0 then return;end if;
 if array_length(string_to_array(definition,anchor),1) is distinct from 2 or position('hashibot_private.ai_demo_signal_mirror_scope(a)' in split_part(definition,anchor,1))=0 then
   raise exception 'DEMO_NATIVE_TICK_LOADER_REQUIRED';
 end if;
 execute replace(definition,anchor,hook||anchor);
end $patch$;
