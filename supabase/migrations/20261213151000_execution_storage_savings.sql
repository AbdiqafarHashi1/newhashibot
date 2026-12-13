-- Keep one structured source input per AI request. Incoming canonical bytes are
-- still validated against that input and its immutable hash before insertion;
-- the duplicate text is not needed by completion, publication or execution.
-- No existing source, trade, ledger, command or provider history is rewritten.
begin;

alter table public.ai_opportunity_runs alter column input_canonical drop not null;
comment on column public.ai_opportunity_runs.input_canonical is
 'Legacy duplicate canonical source text. New runs validate canonical input/hash at admission and retain structured input, input_hash and source_key without a second stored copy.';

do $storage$
declare definition text;
 old_insert constant text := 'values(p_input_hash,p_source_key,p.version,p.mode,p_input,p_input_canonical,expiry,t) returning * into r;';
 new_insert constant text := 'values(p_input_hash,p_source_key,p.version,p.mode,p_input,null,expiry,t) returning * into r;';
begin
 select pg_get_functiondef('public.begin_ai_opportunity_generation(text,text,jsonb,text,integer,text)'::regprocedure) into definition;
 if definition is null or strpos(definition,old_insert)=0 then
  raise exception 'AI_STORAGE_SOURCE_FUNCTION_CHANGED_REVIEW_REQUIRED';
 end if;
 -- Preserve the installed function's complete authorization, size, hash,
 -- provenance, evidence-clock, roster, budget and idempotency checks.
 execute replace(definition,old_insert,new_insert);
end $storage$;

-- These are the actual daily allowance, minimum-interval and recent-run reads.
create index if not exists ai_opportunity_runs_created_at on public.ai_opportunity_runs(created_at desc);

commit;
