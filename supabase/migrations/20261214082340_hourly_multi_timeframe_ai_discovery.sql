-- One hourly shared review, with genuine5m/15m/1h/4h history and distinct
-- executable trigger observations. No source, scanner, account or feed is enabled.
alter table public.ai_opportunity_program
 alter column daily_generation_limit set default 24,
 alter column min_interval_seconds set default 3600,
 alter column frames set default array['5m','15m'];
-- A running source keeps every approved control until its normal owner save.
update public.ai_opportunity_program set version=version+1,daily_generation_limit=24,
 min_interval_seconds=3600,frames=array['5m','15m'],updated_at=clock_timestamp() where mode='OFF';

-- Full typed evidence is stored once per hourly run. Canonical admission text
-- is verified, then the existing storage trigger discards that duplicate. The
-- paid wire packet has a separate110000-byte application bound.
alter table public.ai_opportunity_runs drop constraint ai_opportunity_runs_input_canonical_check,
 add constraint ai_opportunity_runs_input_canonical_check check(octet_length(input_canonical)<=393216);

create function hashibot_private.ai_multiframe_observation(p_input jsonb,p_id text) returns jsonb
language plpgsql immutable set search_path=pg_catalog,public,pg_temp as $$
declare o jsonb;c jsonb;f jsonb;begin
 select value into o from jsonb_array_elements(p_input->'observations')where value->>'id'=p_id;
 if o is not null then return o;end if;
 for c in select value from jsonb_array_elements(coalesce(p_input->'multiTimeframe','[]'))loop
  select value into f from jsonb_array_elements(c->'frames')where value->>'observationId'=p_id and value->>'kind'='CONTEXT';
  if f is not null then return jsonb_build_object('id',f->'observationId','symbol',c->'symbol','sourceSymbol',c->'sourceSymbol','channel',c->'channel',
   'frame',f->'frame','closedAt',f->'closedAt','windowStart',f->'factsWindowStart','bars',f->'bars','facts',f->'facts','strategyIds','[]'::jsonb)||(c->'source');end if;
 end loop;
 return null;
end$$;

-- The transport service derives facts from observed warmup rows. This repeats
-- source identity, horizon, complete closed windows and trigger-reference checks
-- atomically at the paid claim boundary. Context does not grant a plan frame.
create function hashibot_private.ai_multiframe_input_valid(p_input jsonb,p_max_symbols integer) returns boolean
language plpgsql immutable set search_path=pg_catalog,public,pg_temp as $$
declare c jsonb;f jsonb;o jsonb;b jsonb;facts jsonb;frame text;width_ms bigint;at_ms numeric;previous_ms numeric;closed_ms numeric;asof_ms numeric;symbols integer;expected_count integer;begin
 if p_input->>'schema' is distinct from 'ai-opportunity-input/v2' or jsonb_typeof(p_input->'multiTimeframe') is distinct from 'array'
  or jsonb_typeof(p_input->'observations') is distinct from 'array' or jsonb_array_length(p_input->'observations') not between 1 and 48 then return false;end if;
 asof_ms:=extract(epoch from(p_input->>'asOf')::timestamptz)*1000;
 select count(distinct(x->>'channel',x->>'symbol'))into symbols from jsonb_array_elements(p_input->'observations')x;
 if symbols not between 1 and p_max_symbols or jsonb_array_length(p_input->'multiTimeframe')<>symbols
  or(select count(distinct(x->>'channel',x->>'symbol'))from jsonb_array_elements(p_input->'multiTimeframe')x)<>symbols
  or(select count(distinct(x->>'channel',x->>'symbol',x->>'frame'))from jsonb_array_elements(p_input->'observations')x)<>jsonb_array_length(p_input->'observations')
  or(select count(distinct(x->>'id'))from jsonb_array_elements(p_input->'observations')x)<>jsonb_array_length(p_input->'observations') then return false;end if;
 for c in select value from jsonb_array_elements(p_input->'multiTimeframe')loop
  if jsonb_typeof(c->'source') is distinct from 'object' or jsonb_typeof(c->'frames') is distinct from 'array'
   or jsonb_array_length(c->'frames')<>4 or not exists(select 1 from jsonb_array_elements(p_input->'observations')x where x->>'symbol'=c->>'symbol' and x->>'channel'=c->>'channel')
   or exists(select 1 from jsonb_array_elements(p_input->'observations')x where x->>'symbol'=c->>'symbol' and x->>'channel'=c->>'channel' and
    (x->'sourceSymbol' is distinct from c->'sourceSymbol' or jsonb_build_object('source',x->'source','provider',x->'provider','identity',x->'identity','url',x->'url','priceBasis',x->'priceBasis') is distinct from c->'source'))then return false;end if;
  if(select jsonb_agg(x->'frame' order by i)from jsonb_array_elements(c->'frames')with ordinality a(x,i))is distinct from '["5m","15m","1h","4h"]'::jsonb then return false;end if;
  for f in select value from jsonb_array_elements(c->'frames')loop
   frame:=f->>'frame';width_ms:=case frame when '5m' then 300000 when '15m' then 900000 when '1h' then 3600000 when '4h' then 14400000 end;
   select value into o from jsonb_array_elements(p_input->'observations')where value->>'symbol'=c->>'symbol' and value->>'channel'=c->>'channel' and value->>'frame'=frame;
   if f->>'kind'='TRIGGER' then
    if o is null or (select count(*)from jsonb_object_keys(f))<>3 or f->'observationId' is distinct from o->'id' then return false;end if;
    expected_count:=32;
   elsif f->>'kind'='CONTEXT' then
    if o is not null or jsonb_typeof(f->'historyBars') is distinct from 'number' or(f->>'historyBars')::numeric not between 50 and 60
     or(f->>'historyBars')::numeric<>trunc((f->>'historyBars')::numeric) or jsonb_typeof(f->'historyStart') is distinct from 'number'
     or jsonb_typeof(f->'factsWindowStart') is distinct from 'number' or(f->>'historyStart')::numeric>(f->>'factsWindowStart')::numeric then return false;end if;
    o:=hashibot_private.ai_multiframe_observation(p_input,f->>'observationId');expected_count:=8;
   else return false;end if;
   if o is null or o->>'frame' is distinct from frame or o->>'symbol' is distinct from c->>'symbol' or o->>'channel' is distinct from c->>'channel'
    or jsonb_typeof(o->'closedAt') is distinct from 'number' or jsonb_typeof(o->'bars') is distinct from 'array' or jsonb_array_length(o->'bars')<>expected_count
    or o->>'id' is distinct from 'scanner:'||(c#>>'{source,source}')||':'||(c->>'sourceSymbol')||':'||frame||':'||(o->>'closedAt') then return false;end if;
   closed_ms:=(o->>'closedAt')::numeric;
   if closed_ms<>floor(asof_ms/width_ms)*width_ms or(o->'bars'->-1->>'at')::numeric<>closed_ms then return false;end if;
   previous_ms:=null;
   for b in select value from jsonb_array_elements(o->'bars')loop
    if jsonb_typeof(b) is distinct from 'object' or(select count(*)from jsonb_object_keys(b))<>6
     or exists(select 1 from unnest(array['at','open','high','low','close','volume'])k where jsonb_typeof(b->k) is distinct from 'number')then return false;end if;
    at_ms:=(b->>'at')::numeric;
    if mod(at_ms,width_ms)<>0 or at_ms>closed_ms or(b->>'low')::numeric<=0 or(b->>'volume')::numeric<0
     or(b->>'high')::numeric<greatest((b->>'open')::numeric,(b->>'close')::numeric)or(b->>'low')::numeric>least((b->>'open')::numeric,(b->>'close')::numeric)
     or(previous_ms is not null and(at_ms<=previous_ms or at_ms-previous_ms>345600000 or(c->>'channel'='vip_crypto' and at_ms-previous_ms<>width_ms)))then return false;end if;
    previous_ms:=at_ms;
   end loop;
   facts:=o->'facts';
   if jsonb_typeof(facts) is distinct from 'object' or exists(select 1 from unnest(array['lastClose','previousClose','rangeHigh','rangeLow','mean20','mean50','atr14','windowChangePercent','gapCount'])k where jsonb_typeof(facts->k)is distinct from 'number')
    or facts->'lastClose' is distinct from o->'bars'->-1->'close' or facts->'previousClose' is distinct from o->'bars'->-2->'close'
    or(facts->>'atr14')::numeric<=0 or(facts->>'mean20')::numeric<=0 or(facts->>'mean50')::numeric<=0
    or facts->>'meanAlignment' not in('UPWARD_ALIGNMENT','DOWNWARD_ALIGNMENT','MIXED_ALIGNMENT')then return false;end if;
  end loop;
 end loop;
 return true;
exception when invalid_text_representation or numeric_value_out_of_range or datetime_field_overflow then return false;
end$$;

do $patch$ declare definition text;target text;begin
 definition:=pg_get_functiondef('public.begin_ai_opportunity_generation_before_profiles(text,text,jsonb,text,integer,text)'::regprocedure);
 if position('octet_length(p_input_canonical)>131072' in definition)=0 or position('jsonb_array_length(p_input->''observations'') not between 1 and p.max_symbols_per_pass' in definition)=0 then raise exception 'AI_MULTIFRAME_CLAIM_PATCH_REQUIRED';end if;
 definition:=replace(definition,'octet_length(p_input_canonical)>131072','octet_length(p_input_canonical)>393216');
 definition:=replace(definition,'octet_length(p_source_canonical)>131072','octet_length(p_source_canonical)>393216');
 definition:=replace(definition,'''ai-opportunity-input/v1''','''ai-opportunity-input/v2''');
 definition:=replace(definition,'jsonb_array_length(p_input->''observations'') not between 1 and p.max_symbols_per_pass','jsonb_array_length(p_input->''observations'') not between 1 and least(48,3*p.max_symbols_per_pass)');execute definition;

 definition:=pg_get_functiondef('public.begin_ai_opportunity_generation(text,text,jsonb,text,integer,text)'::regprocedure);
 target:='select * into c from public.ai_standard_consumer_catalog where id=1;';
 if position(target in definition)=0 then raise exception 'AI_MULTIFRAME_CATALOG_LOCK_PATCH_REQUIRED';end if;
 definition:=replace(definition,target,'select * into c from public.ai_standard_consumer_catalog where id=1 for share;');
 target:='return public.begin_ai_opportunity_generation_before_profiles(';
 if position(target in definition)=0 then raise exception 'AI_MULTIFRAME_ADMISSION_PATCH_REQUIRED';end if;
 definition:=replace(definition,target,'if hashibot_private.ai_multiframe_input_valid(p_input,g.max_symbols_per_pass) is distinct from true then raise exception ''AI_MULTIFRAME_INPUT_INVALID'';end if; '||target);execute definition;

 definition:=pg_get_functiondef('public.ai_unreviewed_opportunity_observations(jsonb)'::regprocedure);
 target:='jsonb_array_length(p_observations)>16';
 if position(target in definition)=0 then raise exception 'AI_MULTIFRAME_OBSERVATION_BOUND_PATCH_REQUIRED';end if;
 definition:=replace(definition,target,'jsonb_array_length(p_observations)>48');execute definition;

 -- Rotating membership is bound to its original screening observation. A5m
 -- pullback need not copy the15m alignment; the plan still follows that trend.
 definition:=pg_get_functiondef('hashibot_private.ai_rotating_plan_matches(jsonb,jsonb)'::regprocedure);
 target:='select value into o from jsonb_array_elements(p_input->''observations'')where value->>''id''=p_plan#>>''{source,observationId}'';';
 if position(target in definition)=0 then raise exception 'AI_MULTIFRAME_TREND_PATCH_REQUIRED';end if;
 definition:=replace(definition,target,'o:=hashibot_private.ai_multiframe_observation(p_input,facts->>''observationId'');');
 definition:=replace(definition,'if o is null or marker->>''source''','if o is null or o->>''symbol'' is distinct from p_plan->>''symbol'' or marker->>''source''');execute definition;
end $patch$;

revoke all on function hashibot_private.ai_multiframe_observation(jsonb,text),hashibot_private.ai_multiframe_input_valid(jsonb,integer)from public,anon,authenticated,service_role;
comment on function hashibot_private.ai_multiframe_input_valid(jsonb,integer)is 'Atomic closed multi-timeframe evidence admission. At most16 assets and48 source-authorized trigger windows;4h is context only. No alignment quota.';
