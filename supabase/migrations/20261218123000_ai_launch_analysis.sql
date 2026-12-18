-- Align the bounded shared Bybit assessment with ten crypto and four TradFi
-- instruments. This changes acquisition capacity only: source rights, private
-- scope, account permissions, paid budgets and immutable plan gates remain.
do $migration$
declare
 fn regprocedure:=coalesce(to_regprocedure('public.ai_market_context_before_private_source(text[])'),to_regprocedure('public.ai_market_context(text[])'));
 definition text;
 needle text:='cardinality(p_symbols)>8';
begin
 if fn is null then raise exception 'AI_LAUNCH_MARKET_CONTEXT_REQUIRED';end if;
 definition:=pg_get_functiondef(fn);
 if position(needle in definition)=0
  or (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1
  or position('auth.role() is distinct from ''service_role''' in definition)=0
 then raise exception 'AI_LAUNCH_MARKET_SCOPE_DRIFT';end if;
 execute replace(definition,needle,'cardinality(p_symbols)>14');
end$migration$;
