-- The proposal, active profile, price, weekend and funding checks still
-- have to agree. Never change an existing plan or recalculate its deadline.
begin;
do $change$
declare f regprocedure:='hashibot_private.strategy_gpt_candidate_valid(jsonb,jsonb)'::regprocedure;
 body text:=pg_get_functiondef(f);
begin
 if (select md5(prosrc) from pg_proc where oid=f) is distinct from 'dcc1cccd0643c78a9b41eee159b824ec'
 then raise exception 'HORIZON_BASE_CHANGED';end if;
 body:=replace(body,$x$(c->>'maxHoldBars')::integer<>12$x$,$x$(c->>'maxHoldBars')::integer not in (12,24)$x$);
 body:=replace(body,$x$(c->>'maxHoldBars')::integer<>16$x$,$x$(c->>'maxHoldBars')::integer not in (16,24)$x$);
 if position('not in (12,24)' in body)=0 or position('not in (16,24)' in body)=0 then raise exception 'HORIZON_PARSE_CHANGED';end if;
 execute body;
end $change$;
commit;
