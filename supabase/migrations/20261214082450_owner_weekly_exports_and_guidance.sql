-- Owner-reviewed weekly evidence and bounded, explicit analysis guidance.
-- No generation, publication, execution, schedule or brain is enabled here.
create schema if not exists hashibot_private;

create function hashibot_private.owner_review_assert_admin(p_actor uuid) returns void
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if auth.role() is distinct from 'service_role' or p_actor is null or not exists
  (select 1 from public.profiles where id=p_actor and role='admin') then raise exception 'ADMIN_AUTHORIZATION_REQUIRED';end if;
end$$;
create function hashibot_private.owner_review_iso(p_at timestamptz) returns text
language sql immutable set search_path=pg_catalog as $$
 select to_char(p_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
$$;
-- Explicit allowlists preserve unknown as null and never serialize credentials,
-- request headers, arbitrary provider errors, raw responses or account policies.
create function hashibot_private.owner_review_pick(p_value jsonb,p_keys text[]) returns jsonb
language sql immutable set search_path=pg_catalog as $$
 select coalesce(jsonb_object_agg(k,p_value->k),'{}'::jsonb) from unnest(p_keys) k
$$;

-- updated_at is mutable even when a DELIVERED reservation is merely retried.
-- Capture the first persisted successful receipt from now on. Never backfill an
-- exact date for old DELIVERED rows: their true send time cannot be recovered.
alter table public.canonical_telegram_delivery_parts add column first_delivered_at timestamptz,
 add column first_delivered_message_id text,add column first_delivered_chat_id text;
create index canonical_delivery_first_confirmed on public.canonical_telegram_delivery_parts(first_delivered_at)where first_delivered_at is not null;
create function hashibot_private.owner_review_capture_delivery() returns trigger
language plpgsql set search_path=pg_catalog,pg_temp as $$
begin
 if tg_op='UPDATE'and old.first_delivered_at is not null then
  new.first_delivered_at:=old.first_delivered_at;new.first_delivered_message_id:=old.first_delivered_message_id;new.first_delivered_chat_id:=old.first_delivered_chat_id;
 elsif tg_op='UPDATE'and old.state='DELIVERED'and nullif(old.telegram_message_id::text,'')is not null then
  new.first_delivered_at:=null;new.first_delivered_message_id:=null;new.first_delivered_chat_id:=null;
 elsif new.state='DELIVERED'and nullif(new.telegram_message_id::text,'')is not null then
  new.first_delivered_at:=clock_timestamp();new.first_delivered_message_id:=new.telegram_message_id::text;new.first_delivered_chat_id:=new.telegram_chat_id::text;
 else new.first_delivered_at:=null;new.first_delivered_message_id:=null;new.first_delivered_chat_id:=null;
 end if;
 return new;
end$$;
create trigger owner_review_first_delivery before insert or update on public.canonical_telegram_delivery_parts for each row execute function hashibot_private.owner_review_capture_delivery();

create table hashibot_private.owner_guidance_versions(
 id uuid primary key default gen_random_uuid(),version integer not null unique check(version>0),
 title text not null check(length(btrim(title)) between 1 and 160),
 content text not null check(length(btrim(content)) between 1 and 8000),
 profile_ids text[] not null check(cardinality(profile_ids) between 1 and 10),
 period_start timestamptz not null,period_end timestamptz not null check(period_end>period_start),
 source_filename text check(source_filename is null or (length(source_filename)<=160 and source_filename!~ E'[\\\\/\\x01-\\x1f]')),
 sha256 text not null check(sha256~'^[0-9a-f]{64}$'),created_by uuid not null,created_at timestamptz not null default now()
);
create table hashibot_private.owner_guidance_head(
 id integer primary key check(id=1),revision integer not null check(revision>0),active_revision integer not null check(active_revision>0),
 active_id uuid references hashibot_private.owner_guidance_versions(id),updated_at timestamptz not null default now()
);
insert into hashibot_private.owner_guidance_head(id,revision,active_revision) values(1,1,1);
create table hashibot_private.owner_guidance_activations(
 revision integer primary key,active_id uuid references hashibot_private.owner_guidance_versions(id),
 previous_id uuid references hashibot_private.owner_guidance_versions(id),actor uuid not null,created_at timestamptz not null default now()
);
create function hashibot_private.owner_guidance_immutable() returns trigger
language plpgsql set search_path=pg_catalog as $$begin raise exception 'OWNER_GUIDANCE_IMMUTABLE';end$$;
create trigger owner_guidance_versions_immutable before update or delete on hashibot_private.owner_guidance_versions for each row execute function hashibot_private.owner_guidance_immutable();
create trigger owner_guidance_activations_immutable before update or delete on hashibot_private.owner_guidance_activations for each row execute function hashibot_private.owner_guidance_immutable();
alter table hashibot_private.owner_guidance_versions enable row level security;
alter table hashibot_private.owner_guidance_head enable row level security;
alter table hashibot_private.owner_guidance_activations enable row level security;
revoke all on hashibot_private.owner_guidance_versions,hashibot_private.owner_guidance_head,hashibot_private.owner_guidance_activations from public,anon,authenticated,service_role;

create function hashibot_private.owner_guidance_document(p_id uuid) returns jsonb
language sql stable security definer set search_path=pg_catalog,hashibot_private,pg_temp as $$
 select jsonb_build_object('id',v.id,'version',v.version,'title',v.title,'content',v.content,
  'profileIds',v.profile_ids,'periodStart',owner_review_iso(v.period_start),'periodEnd',owner_review_iso(v.period_end),
  'sourceFilename',v.source_filename,'sha256',v.sha256,'createdAt',owner_review_iso(v.created_at))
 from owner_guidance_versions v where v.id=p_id
$$;
create function public.load_ai_owner_guidance() returns jsonb
language plpgsql security definer set search_path=public,hashibot_private,pg_temp as $$
declare h hashibot_private.owner_guidance_head;document jsonb;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into h from hashibot_private.owner_guidance_head where id=1;
 if not found then raise exception 'OWNER_GUIDANCE_SNAPSHOT_UNAVAILABLE';end if;
 document:=hashibot_private.owner_guidance_document(h.active_id);
 if h.active_id is not null and document is null then raise exception 'OWNER_GUIDANCE_SNAPSHOT_UNAVAILABLE';end if;
 return jsonb_build_object('revision',h.active_revision,'active',document);
end$$;

create function public.owner_guidance_overview(p_actor uuid) returns jsonb
language plpgsql security definer set search_path=public,hashibot_private,pg_temp as $$
declare h hashibot_private.owner_guidance_head;v_history jsonb;v_edit jsonb;v_total bigint;v_profiles jsonb;
begin
 perform hashibot_private.owner_review_assert_admin(p_actor);
 select * into strict h from hashibot_private.owner_guidance_head where id=1 for share;
 v_edit:=public.ai_consumer_profile_edit_state();
 select coalesce(jsonb_agg(hashibot_private.owner_guidance_document(v.id)||jsonb_build_object('status',case
  when v.id=h.active_id then 'ACTIVE' when exists(select 1 from hashibot_private.owner_guidance_activations a where a.active_id=v.id) then 'ARCHIVED' else 'DRAFT' end) order by v.version desc),'[]'::jsonb)
 into v_history from(select id,version from hashibot_private.owner_guidance_versions order by version desc limit 50)v;
 select count(*) into v_total from hashibot_private.owner_guidance_versions;
 select coalesce(jsonb_agg(jsonb_build_object('id',p->>'id','label',p->>'label') order by p->>'id'),'[]'::jsonb)
 into v_profiles from public.ai_standard_consumer_catalog c cross join lateral jsonb_array_elements(c.profiles)p where c.id=1;
 if jsonb_array_length(v_profiles)<>10 then raise exception 'AI_CONSUMER_PROFILE_CATALOG_UNAVAILABLE';end if;
 return jsonb_build_object('state','OK','revision',h.revision,'active',case when h.active_id is null then null else
  hashibot_private.owner_guidance_document(h.active_id)||jsonb_build_object('status','ACTIVE')end,'history',v_history,
  'historyTotal',v_total,'historyTruncated',v_total>50,'edit',jsonb_build_object('editable',v_edit->'editable','blockers',v_edit->'blockers'),'profiles',v_profiles);
end$$;

create function public.save_owner_guidance(p_actor uuid,p_expected_revision integer,p_title text,p_content text,
 p_profile_ids text[],p_period_start timestamptz,p_period_end timestamptz,p_source_filename text default null) returns jsonb
language plpgsql security definer set search_path=public,hashibot_private,extensions,pg_temp as $$
declare h hashibot_private.owner_guidance_head;scope_ids text[];document jsonb;
begin
 perform hashibot_private.owner_review_assert_admin(p_actor);
 perform 1 from public.ai_standard_consumer_catalog where id=1 for share;
 select * into strict h from hashibot_private.owner_guidance_head where id=1 for update;
 if p_expected_revision is distinct from h.revision then raise exception 'OWNER_GUIDANCE_REVISION_CONFLICT';end if;
 select array_agg(distinct x order by x) into scope_ids from unnest(p_profile_ids)x;
 if p_title is null or length(btrim(p_title)) not between 1 and 160 or p_content is null or length(btrim(p_content)) not between 1 and 8000
  or cardinality(p_profile_ids) is null or cardinality(p_profile_ids) not between 1 and 10 or cardinality(scope_ids)<>cardinality(p_profile_ids)
  or exists(select 1 from unnest(p_profile_ids)x where x is null or not exists(select 1 from public.ai_standard_consumer_catalog c cross join lateral jsonb_array_elements(c.profiles)p where c.id=1 and p->>'id'=x))
  or p_period_start is null or p_period_end is null or p_period_end<=p_period_start or p_period_end>clock_timestamp()
  or p_period_end-p_period_start>interval '366 days'
  or(p_source_filename is not null and(length(p_source_filename)>160 or p_source_filename~ E'[\\\\/\\x01-\\x1f]'))then raise exception 'OWNER_GUIDANCE_DOCUMENT_INVALID';end if;
 document:=jsonb_build_object('title',btrim(p_title),'content',btrim(p_content),'profileIds',scope_ids,'periodStart',hashibot_private.owner_review_iso(p_period_start),
  'periodEnd',hashibot_private.owner_review_iso(p_period_end),'sourceFilename',p_source_filename);
 insert into hashibot_private.owner_guidance_versions(version,title,content,profile_ids,period_start,period_end,source_filename,sha256,created_by)
 values(h.revision,btrim(p_title),btrim(p_content),scope_ids,p_period_start,p_period_end,p_source_filename,encode(digest(document::text,'sha256'),'hex'),p_actor);
 -- Drafting must not change the runtime guidance revision or input hash.
 update hashibot_private.owner_guidance_head set revision=revision+1,updated_at=clock_timestamp()where id=1;
 return public.owner_guidance_overview(p_actor)||jsonb_build_object('state','SAVED');
end$$;

create function public.activate_owner_guidance(p_actor uuid,p_expected_revision integer,p_version_id uuid) returns jsonb
language plpgsql security definer set search_path=public,hashibot_private,pg_temp as $$
declare h hashibot_private.owner_guidance_head;v_edit jsonb;
begin
 perform hashibot_private.owner_review_assert_admin(p_actor);
 perform 1 from public.ai_standard_consumer_catalog where id=1 for share;
 select * into strict h from hashibot_private.owner_guidance_head where id=1 for update;
 if p_expected_revision is distinct from h.revision then raise exception 'OWNER_GUIDANCE_REVISION_CONFLICT';end if;
 if p_version_id is not null and not exists(select 1 from hashibot_private.owner_guidance_versions where id=p_version_id)then raise exception 'OWNER_GUIDANCE_VERSION_NOT_FOUND';end if;
 -- The same table locks as profile edits close the source/entry admission race.
 -- Existing positions and their immutable protection/close work remain usable.
 lock table public.ai_opportunity_program,public.scanner_config,public.connected_execution_accounts,
  public.ai_opportunity_runs,public.scanner_ai_reviews,public.account_signal_authorization_jobs,
  public.ai_execution_reservations,public.mt5_commands,public.certified_runtime_claims,
  public.crypto_account_execution_truth,public.mt5_account_execution_truth,
  public.execution_orders,public.cell47_account_intents in share mode;
 v_edit:=public.ai_consumer_profile_edit_state();
 if (v_edit->>'editable')::boolean is distinct from true then raise exception 'OWNER_GUIDANCE_ACTIVATION_BLOCKED' using detail=(v_edit->'blockers')::text;end if;
 if p_version_id is not null and exists(select 1 from hashibot_private.owner_guidance_versions v cross join lateral unnest(v.profile_ids)x
  where v.id=p_version_id and not exists(select 1 from public.ai_standard_consumer_catalog c cross join lateral jsonb_array_elements(c.profiles)p where c.id=1 and p->>'id'=x))then raise exception 'OWNER_GUIDANCE_PROFILE_UNSUPPORTED';end if;
 update hashibot_private.owner_guidance_head set revision=revision+1,active_revision=active_revision+1,active_id=p_version_id,updated_at=clock_timestamp()where id=1;
 insert into hashibot_private.owner_guidance_activations(revision,active_id,previous_id,actor)values(h.revision+1,p_version_id,h.active_id,p_actor);
 return public.owner_guidance_overview(p_actor)||jsonb_build_object('state','SAVED');
end$$;

-- Bind the exact active advice snapshot to admission, while retaining all
-- existing catalog, evidence, freshness, deduplication and budget checks.
alter function public.begin_ai_opportunity_generation(text,text,jsonb,text,integer,text) rename to begin_ai_opportunity_generation_before_owner_guidance;
create function public.begin_ai_opportunity_generation(p_input_hash text,p_source_key text,p_input jsonb,p_input_canonical text,p_policy_version integer,p_source_canonical text)
returns jsonb language plpgsql security definer set search_path=public,hashibot_private,pg_temp as $$
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 perform 1 from hashibot_private.owner_guidance_head where id=1 for share;
 if p_input->'ownerGuidance' is distinct from public.load_ai_owner_guidance() then raise exception 'OWNER_GUIDANCE_SNAPSHOT_STALE';end if;
 return public.begin_ai_opportunity_generation_before_owner_guidance(p_input_hash,p_source_key,p_input,p_input_canonical,p_policy_version,p_source_canonical);
end$$;
revoke all on function public.begin_ai_opportunity_generation_before_owner_guidance(text,text,jsonb,text,integer,text)from public,anon,authenticated,service_role;
alter function public.begin_scanner_ai_review(text,uuid,text,integer,jsonb) rename to begin_scanner_ai_review_before_owner_guidance;
create function public.begin_scanner_ai_review(p_batch_key text,p_scanner_run_id uuid,p_pipeline_mode text,p_policy_version integer,p_input jsonb)
returns jsonb language plpgsql security definer set search_path=public,hashibot_private,pg_temp as $$
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 perform 1 from hashibot_private.owner_guidance_head where id=1 for share;
 if p_input->'ownerGuidance' is distinct from public.load_ai_owner_guidance()then raise exception 'OWNER_GUIDANCE_SNAPSHOT_STALE';end if;
 return public.begin_scanner_ai_review_before_owner_guidance(p_batch_key,p_scanner_run_id,p_pipeline_mode,p_policy_version,p_input);
end$$;
revoke all on function public.begin_scanner_ai_review_before_owner_guidance(text,uuid,text,integer,jsonb)from public,anon,authenticated,service_role;

create table hashibot_private.owner_review_exports(
 id uuid primary key default gen_random_uuid(),actor uuid not null,period_start timestamptz not null,period_end timestamptz not null,
 as_of timestamptz not null,expires_at timestamptz not null,manifest jsonb,created_at timestamptz not null default now(),
 check(period_end>period_start and period_end-period_start<=interval '31 days'),check(expires_at>as_of)
);
create index owner_review_exports_expiry on hashibot_private.owner_review_exports(expires_at,id);
create table hashibot_private.owner_review_export_rows(
 export_id uuid not null references hashibot_private.owner_review_exports(id),section text not null,ordinal bigint not null check(ordinal>0),
 record jsonb not null,primary key(export_id,section,ordinal)
);
create unique index owner_review_export_record_identity on hashibot_private.owner_review_export_rows(export_id,section,(record->>'record_id'));
alter table hashibot_private.owner_review_exports enable row level security;
alter table hashibot_private.owner_review_export_rows enable row level security;
revoke all on hashibot_private.owner_review_exports,hashibot_private.owner_review_export_rows from public,anon,authenticated,service_role;

create function hashibot_private.owner_review_sections() returns jsonb
language sql immutable set search_path=pg_catalog as $$select '[
 {"key":"accounts","label":"Registered execution accounts"},
 {"key":"signals","label":"Signals with confirmed channel delivery"},
 {"key":"deliveries","label":"Channel delivery receipts"},
 {"key":"signal_events","label":"Signal lifecycle and source outcomes"},
 {"key":"executions","label":"Account execution truth"},
 {"key":"execution_orders","label":"Orders and commands"},
 {"key":"provider_outcomes","label":"Verified closed account outcomes"},
 {"key":"provider_events","label":"Provider fills, cash events and observations"},
 {"key":"account_coverage","label":"Evidence coverage for every registered account"},
 {"key":"legacy_records","label":"Legacy and unlinked records"}]'::jsonb$$;

create function public.owner_review_overview(p_actor uuid) returns jsonb
language plpgsql security definer set search_path=public,hashibot_private,pg_temp as $$
begin
 perform hashibot_private.owner_review_assert_admin(p_actor);
 return jsonb_build_object('state','OK','sections',hashibot_private.owner_review_sections(),'notes',jsonb_build_array(
 'The period is start-inclusive and end-exclusive in Africa/Nairobi. Exports freeze every row as of creation and expire after 24 hours.',
 'Signal source results are price-reference outcomes. Account outcomes, fees and fills are separate provider evidence; never add these ledgers together.',
 'Every registered account is included, including paused, disconnected and zero-record accounts. Missing evidence is unknown, never a zero return.',
 'Confirmed channel deliveries select the signal cohort; all its known source updates through the snapshot are included. Uncertain and failed receipts are labelled separately.'));
end$$;

-- Provider payloads are never exported verbatim. Retain financial fields and
-- their structural containers; drop unknown fields recursively at every depth.
create function hashibot_private.owner_review_financial(p_value jsonb) returns jsonb
language plpgsql immutable set search_path=pg_catalog,hashibot_private as $$
declare result jsonb;
begin
 if p_value is null then return null;end if;
 if jsonb_typeof(p_value)='array' then
  select coalesce(jsonb_agg(owner_review_financial(v)order by n),'[]'::jsonb) into result from jsonb_array_elements(p_value)with ordinality a(v,n);return result;
 elsif jsonb_typeof(p_value)='object' then
  select coalesce(jsonb_object_agg(k,owner_review_financial(v)),'{}'::jsonb) into result from jsonb_each(p_value)e(k,v) where k=any(array[
   'id','ticket','order','deal','position_id','positionId','orderId','order_id','tradeId','trade_id','execId','execType','execTime','execPrice','execQty','execValue','execFee','feeRate','feeCurrency',
   'symbol','side','type','entry','time','time_msc','price','volume','quantity','qty','size','profit','commission','swap','fee','fees','funding','realizedPnl','realisedPnl','realized_pnl','closedPnl','closedSize',
   'currency','asset','balance','equity','margin','free_margin','leverage','markPrice','mark_price','unrealized_pnl','unrealisedPnl','unRealizedProfit','income','incomeType','tranId','transactionTime','change','cashFlow',
   'category','tradeTime','orderLinkId','clientOrderId','client_order_id','status','orderStatus','orderType','avgPrice','avgEntryPrice','avgExitPrice','entryPrice','exitPrice','filledQuantity','filledQty','filledPrice',
   'cumExecQty','cumExecValue','cumExecFee','createdTime','updatedTime','reduceOnly','positionIdx','isMaker','maker','buyer','commissionAsset','quoteQty','order_id','deal_id','position','reason_code',
   'observed_at','captured_at','execution_order_id','execution_plan_id','execution_account_id','signal_id','entry_verified','entry_provider_order_id','entry_evidence','position_quantity','position_side','open_order_count',
   'protection_verified','safety_close_pending','stopLoss','takeProfit','sl','tp','sl_price','tp1_price','tp2_price','stop_price','stopPrice','positions','orders','history','deals','trades','fills','transactions',
   'entry_order','stop_order','tp1_order','tp2_order','exit_order','entry_fill','closed_at','exit_price','entry_price','volume_closed','price_open','price_current','price_close','pnl','net_pnl','gross_pnl',
   'provider_order_id','provider_position_id','provider_deal_id','source','source_ids','closed','is_closed','entry_type','deal_type','deal_entry','order_ticket','position_ticket','magic','fee_amount','funding_amount',
   'fill_price','fill_quantity','amount','net_amount','realized_profit','balance_after','read_status','history_coverage','from','to','server_utc_offset_minutes','server_offset_observed_at']);
  return result;
 else return p_value;end if;
end$$;

-- These two legacy tables predate the current migration baseline and are not
-- present in every installation. Their absence is explicit in the manifest.
create function hashibot_private.owner_review_legacy_rows(p_table text) returns setof jsonb
language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
begin
 if p_table not in('signal_outcomes','prop_trade_log')then raise exception 'OWNER_REVIEW_SOURCE_NOT_ALLOWED';end if;
 if to_regclass('public.'||p_table)is null then return;end if;
 return query execute format('select to_jsonb(t) from public.%I t',p_table);
end$$;

create function public.start_owner_review_export(p_actor uuid,p_start timestamptz,p_end timestamptz) returns jsonb
language plpgsql security definer set search_path=public,hashibot_private,pg_temp
set statement_timeout='120s' set lock_timeout='5s' as $$
declare v_id uuid;v_asof timestamptz:=clock_timestamp();v_sections jsonb;v_accounts bigint;v_rows bigint;v_manifest jsonb;v_notes jsonb;
begin
 perform hashibot_private.owner_review_assert_admin(p_actor);
 if p_start is null or p_end is null or p_end<=p_start or p_end-p_start>interval '31 days' or p_end>v_asof then raise exception 'OWNER_REVIEW_PERIOD_INVALID';end if;
 insert into hashibot_private.owner_review_exports(actor,period_start,period_end,as_of,expires_at)
 values(p_actor,p_start,p_end,v_asof,v_asof+interval '24 hours')returning id into v_id;

 -- ONE source-reading statement: all sections observe the same MVCC snapshot.
 -- No locks on trading tables, REST default limits, per-account caps, or OFFSET
 -- over changing financial records are used. Subsequent pages read this copy.
 with accounts as materialized(
  select a.id::text id,to_jsonb(a) j from public.connected_execution_accounts a where a.created_at<=v_asof
 ),plans as materialized(
  select p.id::text id,p.signal_id::text signal_id,to_jsonb(p)j from public.ai_opportunity_plans p where p.created_at<=v_asof
 ),execution_sources as materialized(
  select s.id::text id,s.opportunity_id::text opportunity_id,s.signal,s.strategy_plan,s.plan_hash from public.ai_execution_signals s where s.created_at<=v_asof
 ),events0 as materialized(
  select e.id::text id,to_jsonb(e)j from public.canonical_lifecycle_events e where e.created_at<=v_asof and e.occurred_at<=v_asof
 ),events as materialized(
  select e.*,case when coalesce(e.j#>>'{payload,opportunity_id}',e.j#>>'{payload,plan,id}',p.id)is not null then 'AI:'||coalesce(e.j#>>'{payload,opportunity_id}',e.j#>>'{payload,plan,id}',p.id)
   when coalesce(e.j#>>'{payload,setup_id}',f.setup_id)is not null then 'SETUP:'||coalesce(e.j#>>'{payload,setup_id}',f.setup_id)
   when e.j->>'signal_id'is not null then 'SIGNAL:'||(e.j->>'signal_id')else 'EVENT:'||e.id end signal_key,
   e.j->>'signal_id'is not null or e.j->>'event_type'in('AI_OPPORTUNITY','VIP_CONDITIONAL','VIP_NATIVE_REFERENCE_RESULT','VIP_FX_REFERENCE_RESULT','VIP_CRYPTO_REFERENCE_OUTCOME','VIP_SPOT_MANAGEMENT','CONDITIONAL_SETUP','FREE_VIP_PREVIEW','VIP_FREE_SAMPLE')is_signal
  from events0 e left join plans p on p.signal_id=e.j->>'signal_id'
   left join public.vip_free_samples f on e.j->>'event_type'='VIP_FREE_SAMPLE'and e.j->>'event_key'in(f.setup_id||':FREE_PREVIEW',f.setup_id||':FREE_RESULT')
    and e.j#>>'{payload,reference}'=left(f.signal_event_id::text,12)
 ),works as materialized(
  select w.id::text id,to_jsonb(w)j,coalesce(e.id,ek.id)event_id,coalesce(e.is_signal,ek.is_signal,w.signal_id is not null,false)is_signal,
   coalesce(e.signal_key,ek.signal_key,case when p.id is not null then 'AI:'||p.id when w.signal_id is not null then 'SIGNAL:'||w.signal_id::text end)signal_key
  from public.signal_publication_work w left join events e on e.id=w.entity_id::text
   left join events ek on e.id is null and ek.j->>'event_key'=w.event_key left join plans p on p.signal_id=w.signal_id::text
  where w.created_at<=v_asof and w.customer_id is null and w.destination in('free','vip','vip_crypto','vip_forex_gold')
 ),receipts as materialized(
  select 'canonical_telegram_delivery_parts:'||p.id::text record_id,'canonical_telegram_delivery_parts' source_table,p.id::text source_id,
   w.signal_key,w.event_id,w.id work_id,w.j->>'destination' destination,to_jsonb(p)j,
   (p.first_delivered_at is not null or p.state='DELIVERED'and nullif(p.telegram_message_id::text,'')is not null)confirmed,w.is_signal,
   coalesce(p.first_delivered_at,p.updated_at,p.created_at)observed_at,w.j->>'status' work_status,
   case when p.first_delivered_at is not null then p.first_delivered_at>=p_start and p.first_delivered_at<p_end
    when p.state='DELIVERED'and nullif(p.telegram_message_id::text,'')is not null then p.created_at<p_end and greatest(p.updated_at,p.created_at)>=p_start
    else coalesce(p.updated_at,p.created_at)>=p_start and coalesce(p.updated_at,p.created_at)<p_end end period_receipt,
   case when p.first_delivered_at is not null then 'IMMUTABLE_FIRST_CONFIRMATION'when p.state='DELIVERED'and nullif(p.telegram_message_id::text,'')is not null then 'LEGACY_SEND_TIME_UNCERTAIN'else 'NO_CONFIRMED_SEND'end timing_basis
  from public.canonical_telegram_delivery_parts p join works w on w.id=p.publication_work_id::text
  where p.created_at<=v_asof and coalesce(p.updated_at,p.created_at)<=v_asof
 ),legacy_deliveries as materialized(
  select t.id::text id,to_jsonb(t)j,coalesce('AI:'||p.id,'SIGNAL:'||t.signal_id::text)signal_key,
   (lower(coalesce(to_jsonb(t)->>'delivery_status',t.status))in('sent','delivered')or lower(t.status)in('sent','delivered'))and nullif(t.telegram_message_id::text,'')is not null confirmed,
   coalesce((to_jsonb(t)->>'sent_at')::timestamptz,t.created_at)observed_at,
   coalesce(t.signal_id is not null and (to_jsonb(t)->>'customer_id')is null and lower(to_jsonb(t)->>'destination_channel')in('free','vip','vip_crypto','vip_forex_gold'),false)is_channel
  from public.telegram_deliveries t left join plans p on p.signal_id=t.signal_id::text where t.created_at<=v_asof
 ),cohort as materialized(
  select distinct signal_key from receipts where confirmed and is_signal and period_receipt and signal_key is not null
  union select signal_key from legacy_deliveries where confirmed and is_channel and observed_at>=p_start and observed_at<p_end and signal_key is not null
 ),crypto as materialized(
  select 'crypto_account_execution_truth' source_table,t.id::text id,to_jsonb(t)j from public.crypto_account_execution_truth t where t.created_at<p_end
   and(coalesce(t.updated_at,t.created_at)>=p_start or coalesce(t.lifecycle_state,'UNKNOWN')not in('CLOSED','TP2_CLOSED','SL_CLOSED','TIME_CLOSED','REJECTED','CANCELLED','EXPIRED'))
 ),mt5 as materialized(
  select 'mt5_account_execution_truth' source_table,t.id::text id,to_jsonb(t)j from public.mt5_account_execution_truth t where t.created_at<p_end
   and(coalesce(t.updated_at,t.created_at)>=p_start or coalesce(t.lifecycle_state,'UNKNOWN')not in('CLOSED','TP2_CLOSED','SL_CLOSED','TIME_CLOSED','REJECTED','CANCELLED','EXPIRED'))
 ),truths as materialized(select * from crypto union all select * from mt5),
 orders0 as materialized(
  select o.id::text id,to_jsonb(o)j from public.execution_orders o where o.created_at<p_end
   and(coalesce(o.updated_at,o.created_at)>=p_start or coalesce(lower(o.status),'unknown')not in('closed','rejected','cancelled','canceled','expired','failed'))
 ),orders as materialized(
  select o.*,coalesce(m.id,null)execution_account_id,m.matches,
   (select t.source_table||':'||t.id from truths t where t.j->>'execution_account_id'=m.id and
    (nullif(t.j->>'execution_plan_id','')=o.j#>>'{raw_exchange_response,certified_execution_plan_id}'or nullif(t.j->>'provider_order_id','')=coalesce(o.j->>'entry_order_id',o.j->>'binance_entry_order_id',o.j->>'bridge_order_id'))order by t.id limit 1)truth_record_id
  from orders0 o left join lateral(select case when count(*)=1 then min(a.id)end id,count(*)matches from accounts a where
   a.j->>'customer_id'=o.j->>'customer_id'and(a.j->>'account_id'=o.j->>'account_id'or a.id=o.j->>'execution_account_id')
   and(o.j->>'execution_instance_id'is null or a.j->>'execution_instance_id'=o.j->>'execution_instance_id')
   and(o.j->>'execution_provider'is null or upper(a.j->>'provider')=upper(o.j->>'execution_provider')or upper(a.j->>'provider')like'MT5%'and upper(o.j->>'execution_provider')='MT5')
   and(o.j->>'environment'is null or upper(a.j->>'environment')=upper(o.j->>'environment')))m on true
 ),outcomes as materialized(
  select o.id::text id,to_jsonb(o)j from public.account_closed_provider_outcomes o where o.created_at<=v_asof and o.closed_at<=v_asof
   and(o.closed_at>=p_start and o.closed_at<p_end or exists(select 1 from truths t where t.id=o.execution_truth_id::text and t.j->>'execution_account_id'=o.execution_account_id::text))
 ),archives as materialized(select a.id::text id,to_jsonb(a)j from public.ai_native_ledger_archives a where a.created_at<=v_asof),
 native_events as materialized(
  select e.archive_id::text||':'||e.kind||':'||e.native_id id,to_jsonb(e)j,a.j archive from public.ai_native_ledger_events e join archives a on a.id=e.archive_id::text
  where e.occurred_at>=p_start and e.occurred_at<p_end and e.recorded_at<=v_asof
 ),mt5_history as materialized(select h.execution_account_id::text id,to_jsonb(h)j from public.phase3_mt5_history_state h where h.updated_at<=v_asof),
 mt5_deals as materialized(
  select d.execution_account_id::text||':'||d.ticket id,to_jsonb(d)j from public.phase3_mt5_deals d where d.deal_at>=p_start and d.deal_at<p_end
 ),snapshots as materialized(
  select distinct on(s.account_id,s.owner_id)s.account_id::text account_id,s.owner_id::text owner_id,to_jsonb(s)j
  from public.mt5_account_snapshots s where s.captured_at<=v_asof order by s.account_id,s.owner_id,s.captured_at desc,s.id desc
 ),monitors as materialized(
  select m.id::text id,to_jsonb(m)j from public.canonical_monitor_observations m where m.observed_at>=p_start and m.observed_at<p_end and m.created_at<=v_asof
 ),rows as(
  select 'accounts' section,jsonb_build_object('record_id','connected_execution_accounts:'||a.id,'source_table','connected_execution_accounts','source_id',a.id,'execution_account_id',a.id)
   ||owner_review_pick(a.j,array['customer_id','provider','environment','account_id','provider_account_identity','execution_instance_id','display_label','account_mode','enabled','execution_enabled','is_operational','runtime_control','provider_health','created_at','updated_at'])record from accounts a
  union all
  select 'signals',jsonb_build_object('record_id',c.signal_key,'source_table',case when p.id is not null then 'ai_opportunity_plans'when s.id is not null then 'signals'else 'canonical_lifecycle_events'end,
   'source_id',coalesce(p.id,s.id::text,e.id),'signal_key',c.signal_key,'signal_id',coalesce(p.signal_id,s.id::text,e.j->>'signal_id'),'publication_evidence','CONFIRMED_DELIVERY',
   'period_membership',case when exists(select 1 from receipts r where r.signal_key=c.signal_key and r.period_receipt and r.confirmed and r.timing_basis='IMMUTABLE_FIRST_CONFIRMATION')
    or exists(select 1 from legacy_deliveries d where d.signal_key=c.signal_key and d.is_channel and d.confirmed and d.observed_at>=p_start and d.observed_at<p_end)then 'RECORDED_PERIOD_DELIVERY'else 'LEGACY_SEND_TIME_UNCERTAIN'end,
   'symbol',coalesce(p.j#>>'{plan,symbol}',to_jsonb(s)->>'symbol',e.j#>>'{payload,symbol}',e.j#>>'{payload,lifecycle,symbol}'),
   'source_lineage_status',case when p.id is not null or s.id is not null or c.signal_key like'SETUP:%'then 'LINKED'else 'UNMAPPED_SOURCE_EVENT'end,
   'outcome_basis','SOURCE_PRICE_REFERENCE','outcome_as_of',owner_review_iso(v_asof),'money_pnl',null,
   'outcome_status',coalesce(p.j->>'status',to_jsonb(s)->>'status',e.j#>>'{payload,outcome}',e.j#>>'{payload,state,status}',e.j#>>'{payload,lifecycle,signal_status}','UNKNOWN'),
   'source_net_r',coalesce(e.j#>'{payload,net_r}',e.j#>'{payload,state,netR}'),
   'signal',owner_review_pick(to_jsonb(s),array['symbol','market_type','timeframe','direction','entry_low','entry_high','stop_loss','tp1','tp2','status','source','mode_slug','strategy_id','strategy_version','created_at','expires_at']),
   'plan',owner_review_pick(p.j->'plan',array['id','symbol','market','timeframe','side','track','setupFamily','thesis','invalidationReason','confirmation','entry','stop','tp1','tp2','management','maxHoldBars','expiresAt','source','consumerProfile','provenance']),
   'state',owner_review_pick(coalesce(p.j->'state',e.j#>'{payload,state}'),array['status','version','confirmedAt','entryObservedAt','entryPrice','tp1Reached','tp1ReachedAt','closedAt','closeReason','evaluatedAt','holdReason','result','netR']),
   'latest_published_source',owner_review_pick(e.j->'payload',array['setup_id','channel','symbol','direction','outcome','level','entry','initial_stop','net_r','reason','lifecycle']))
  from cohort c left join plans p on c.signal_key='AI:'||p.id left join public.signals s on c.signal_key='SIGNAL:'||s.id::text or p.signal_id=s.id::text
   left join lateral(select ev.*from events ev where ev.signal_key=c.signal_key order by(ev.j->>'occurred_at')::timestamptz desc,ev.id desc limit 1)e on true
  union all
  select 'deliveries',jsonb_build_object('record_id',r.record_id,'source_table',r.source_table,'source_id',r.source_id,'signal_key',r.signal_key,'lifecycle_event_id',r.event_id,
   'publication_work_id',r.work_id,'destination',r.destination,'confirmed_sent',r.confirmed,'receipt_observed_at',r.observed_at,'work_status',r.work_status,
   'period_receipt',r.period_receipt,'delivery_timing_basis',r.timing_basis,'delivery_time_earliest',coalesce(nullif(r.j->'first_delivered_at','null'::jsonb),r.j->'created_at'),
   'delivery_time_latest',coalesce(nullif(r.j->'first_delivered_at','null'::jsonb),r.j->'updated_at',r.j->'created_at'),'part_of_signal_cohort',exists(select 1 from cohort c where c.signal_key=r.signal_key))
   ||owner_review_pick(r.j,array['state','message_part','operation','telegram_chat_id','telegram_message_id','first_delivered_at','first_delivered_message_id','first_delivered_chat_id','edited_from_message_id','attempt_count','created_at','updated_at'])
  from receipts r where r.is_signal and(r.period_receipt or exists(select 1 from cohort c where c.signal_key=r.signal_key))
  union all
  select 'deliveries',jsonb_build_object('record_id','signal_publication_work:'||w.id,'source_table','signal_publication_work','source_id',w.id,'signal_key',w.signal_key,'lifecycle_event_id',w.event_id,
   'publication_work_id',w.id,'confirmed_sent',false,'receipt_state','NO_DELIVERY_PART','destination',w.j->>'destination','work_status',w.j->>'status')
   ||owner_review_pick(w.j,array['event_key','event_type','event_version','created_at','updated_at','attempt_count'])
  from works w where w.is_signal and not exists(select 1 from receipts r where r.work_id=w.id)and((w.j->>'created_at')::timestamptz>=p_start and(w.j->>'created_at')::timestamptz<p_end or exists(select 1 from cohort c where c.signal_key=w.signal_key))
  union all
  select 'deliveries',jsonb_build_object('record_id','telegram_deliveries:'||d.id,'source_table','telegram_deliveries','source_id',d.id,'signal_key',d.signal_key,
   'confirmed_sent',d.confirmed,'receipt_observed_at',d.observed_at,'period_receipt',d.observed_at>=p_start and d.observed_at<p_end)
   ||owner_review_pick(d.j,array['delivery_type','destination_channel','destination_chat_id','chat_id','status','delivery_status','telegram_message_id','sent_at','created_at'])
  from legacy_deliveries d where d.is_channel and(d.observed_at>=p_start and d.observed_at<p_end or exists(select 1 from cohort c where c.signal_key=d.signal_key))
  union all
  select 'signal_events',jsonb_build_object('record_id','canonical_lifecycle_events:'||e.id,'source_table','canonical_lifecycle_events','source_id',e.id,'signal_key',e.signal_key,
   'outcome_basis','SOURCE_PRICE_REFERENCE','known_as_of',owner_review_iso(v_asof),'channel_delivery_confirmed',exists(select 1 from receipts r where r.event_id=e.id and r.confirmed),
   'payload',owner_review_pick(e.j->'payload',array['opportunity_id','event_id','event','state','setup_id','setup_version','channel','symbol','direction','outcome','level','entry','initial_stop','net_r','reason','lifecycle','market_type']))
   ||owner_review_pick(e.j,array['event_key','event_type','event_version','signal_id','execution_id','occurred_at','created_at','content_hash'])
  from events e join cohort c on c.signal_key=e.signal_key
  union all
  select 'signal_events',jsonb_build_object('record_id','ai_opportunity_events:'||e.id,'source_table','ai_opportunity_events','source_id',e.id,'signal_key','AI:'||e.opportunity_id::text,
   'outcome_basis','SOURCE_PRICE_REFERENCE','event',e.event,'state',e.state,'occurred_at',e.occurred_at,'version',e.version,'plan_hash',e.plan_hash)
  from public.ai_opportunity_events e join cohort c on c.signal_key='AI:'||e.opportunity_id::text where e.created_at<=v_asof and e.occurred_at<=v_asof
  union all
  select 'signal_events',jsonb_build_object('record_id','signal_updates:'||coalesce(to_jsonb(u)->>'id',md5(to_jsonb(u)::text)),'source_table','signal_updates','source_id',coalesce(to_jsonb(u)->>'id',md5(to_jsonb(u)::text)),
   'signal_key',coalesce('AI:'||p.id,'SIGNAL:'||u.signal_id::text),'outcome_basis','SOURCE_PRICE_REFERENCE')||owner_review_pick(to_jsonb(u),array['signal_id','new_status','reason','price','created_at'])
  from public.signal_updates u left join plans p on p.signal_id=u.signal_id::text join cohort c on c.signal_key=coalesce('AI:'||p.id,'SIGNAL:'||u.signal_id::text)where u.created_at<=v_asof
  union all
  select 'executions',jsonb_build_object('record_id',t.source_table||':'||t.id,'source_table',t.source_table,'source_id',t.id,'execution_key',t.source_table||':'||t.id,
   'execution_account_id',t.j->>'execution_account_id','account_registered',a.id is not null,'source_signal_key',coalesce('AI:'||p.id,'SIGNAL:'||(t.j->>'signal_id')),
   'account_mode',a.j->>'account_mode','environment',coalesce(t.j->>'environment',a.j->>'environment'),'provider',coalesce(t.j->>'provider',a.j->>'provider'),
   'source_plan',owner_review_pick(p.j->'plan',array['id','symbol','market','timeframe','side','track','setupFamily','thesis','invalidationReason','confirmation','entry','stop','tp1','tp2','management','maxHoldBars','expiresAt','source','consumerProfile','provenance']),
   'private_execution_signal',owner_review_pick(es.signal,array['id','symbol','market_type','timeframe','direction','entry_low','entry_high','stop_loss','tp1','tp2','status','created_at','expires_at']),
   'outcome_status',case when exists(select 1 from outcomes o where o.j->>'execution_truth_id'=t.id and o.j->>'execution_account_id'=t.j->>'execution_account_id')then 'VERIFIED_CLOSED'when t.j->>'lifecycle_state'in('CLOSED','TP2_CLOSED','SL_CLOSED','TIME_CLOSED')then 'CLOSED_RESULT_UNKNOWN'else 'OPEN_OR_UNRESOLVED'end,
   'realized_net_pnl',null,'last_provider_evidence',owner_review_financial(t.j->'last_provider_evidence'))
   ||owner_review_pick(t.j,array['customer_id','signal_id','decision_id','intent_id','execution_plan_id','command_id','deterministic_client_order_id','provider_order_id','provider_position_id','symbol','requested_quantity','submitted_quantity','approved_quantity','requested_price','submitted_price','authorized_risk_pct','lifecycle_state','incident_code','entry_observed_at','created_at','updated_at'])
  from truths t left join accounts a on a.id=t.j->>'execution_account_id'
   left join execution_sources es on es.id=t.j->>'signal_id'left join plans p on p.id=es.opportunity_id or es.id is null and p.signal_id=t.j->>'signal_id'
  union all
  select 'execution_orders',jsonb_build_object('record_id','execution_orders:'||o.id,'source_table','execution_orders','source_id',o.id,
   'execution_account_id',o.execution_account_id,'account_mapping',case when o.matches=1 then 'EXACT_REGISTRY_SCOPE'when o.matches>1 then 'AMBIGUOUS'else 'UNLINKED'end,
   'execution_key',coalesce(o.truth_record_id,'execution_orders:'||o.id),'truth_record_id',o.truth_record_id,'source_signal_key',coalesce('AI:'||p.id,'SIGNAL:'||(o.j->>'signal_id')),
   'record_role','EXECUTION_ORDER_DETAIL','pnl_is_provider_verified',false,
   'source_plan',owner_review_pick(p.j->'plan',array['id','symbol','market','timeframe','side','track','setupFamily','confirmation','entry','stop','tp1','tp2','management','maxHoldBars','expiresAt','consumerProfile','provenance']))
   ||owner_review_pick(o.j,array['customer_id','account_id','execution_instance_id','signal_id','symbol','direction','side','execution_provider','provider_status','exchange','environment','status','entry_price','stop_loss','tp1','tp2','volume','quantity','qty','leverage','bridge_order_id','mt5_ticket','entry_order_id','binance_entry_order_id','exit_price','closed_at','realized_pnl','created_at','updated_at'])
  from orders o left join execution_sources es on es.id=o.j->>'signal_id'left join plans p on p.id=es.opportunity_id or es.id is null and p.signal_id=o.j->>'signal_id'
  union all
  select 'execution_orders',jsonb_build_object('record_id','mt5_commands:'||m.id::text,'source_table','mt5_commands','source_id',m.id,'execution_account_id',coalesce(to_jsonb(m)#>>'{payload,execution_account_id}',a.id),
   'execution_key',(select t.source_table||':'||t.id from truths t where t.j->>'command_id'=m.id::text order by t.id limit 1),'order_evidence','COMMAND_NOT_FILL',
   'payload',owner_review_financial(to_jsonb(m)->'payload'))||owner_review_pick(to_jsonb(m),array['account_id','signal_id','operation','status','provider','created_at','claimed_at','expires_at'])
  from public.mt5_commands m left join lateral(select case when count(*)=1 then min(ac.id)end id from accounts ac where
   ac.j->>'provider_account_identity'=m.account_id::text and ac.j->>'customer_id'=to_jsonb(m)->>'owner_id')a on true
  where m.created_at<=v_asof and(m.created_at>=p_start and m.created_at<p_end or exists(select 1 from truths t where t.j->>'command_id'=m.id::text))
  union all
  select 'provider_outcomes',jsonb_build_object('record_id','account_closed_provider_outcomes:'||o.id,'source_table','account_closed_provider_outcomes','source_id',o.id,
   'environment',(select a.j->>'environment'from accounts a where a.id=o.j->>'execution_account_id'),'account_mode',(select a.j->>'account_mode'from accounts a where a.id=o.j->>'execution_account_id'),
   'execution_key',coalesce((select t.source_table||':'||t.id from truths t where t.id=o.j->>'execution_truth_id'and t.j->>'execution_account_id'=o.j->>'execution_account_id'order by t.id limit 1),'execution_truth:'||(o.j->>'execution_truth_id')),
   'account_registered',exists(select 1 from accounts a where a.id=o.j->>'execution_account_id'),'outcome_basis','VERIFIED_PROVIDER_NET_PNL',
   'closed_in_period',(o.j->>'closed_at')::timestamptz>=p_start and(o.j->>'closed_at')::timestamptz<p_end,
   'do_not_sum_with','provider_events or source signal R')||owner_review_pick(o.j,array['execution_account_id','customer_id','execution_truth_id','provider','closed_at','currency','net_pnl','source','source_ids','created_at'])from outcomes o
  union all
  select 'provider_events',jsonb_build_object('record_id','ai_native_ledger_events:'||e.id,'source_table','ai_native_ledger_events','source_id',e.id,
   'execution_account_id',e.archive->>'execution_account_id','provider',e.archive->>'provider','environment',e.archive->>'environment','currency',e.archive->>'currency',
   'financial_event_key',(e.archive->>'execution_account_id')||':'||(e.j->>'kind')||':'||(e.j->>'native_id'),'payload',owner_review_financial(e.j->'payload'),
   'fee_pnl_relationship','Cash events and fill fees may describe the same cash flow; do not sum both.')||owner_review_pick(e.j,array['archive_id','kind','native_id','occurred_at','classification','amount','entry','content_hash','recorded_at'])from native_events e
  union all
  select 'provider_events',jsonb_build_object('record_id','phase3_mt5_deals:'||d.id,'source_table','phase3_mt5_deals','source_id',d.id,
   'environment',(select a.j->>'environment'from accounts a where a.id=d.j->>'execution_account_id'),
   'execution_account_id',d.j->>'execution_account_id','financial_event_key','MT5:'||d.id,'provider','MT5','deal',owner_review_financial(d.j->'deal'))
   ||owner_review_pick(d.j,array['customer_id','ticket','deal_at','provider_day'])from mt5_deals d
  union all
  select 'provider_events',jsonb_build_object('record_id','canonical_monitor_observations:'||m.id,'source_table','canonical_monitor_observations','source_id',m.id,
   'observation_not_additive',true,'evidence',owner_review_financial(m.j->'evidence'))||owner_review_pick(m.j,array['customer_id','execution_account_id','execution_plan_id','observed_at','created_at'])from monitors m
  union all
  select 'provider_events',jsonb_build_object('record_id','mt5_account_snapshots:'||(s.j->>'id'),'source_table','mt5_account_snapshots','source_id',s.j->>'id',
   'execution_account_id',a.id,'observation_not_additive',true,'history_may_overlap_archived_deals',true,
   'positions',owner_review_financial(s.j->'positions'),'orders',owner_review_financial(s.j->'orders'),'history',owner_review_financial(s.j->'history'),
   'history_coverage',owner_review_financial(s.j#>'{terminal_identity,history_coverage}'))
   ||owner_review_pick(s.j,array['account_id','owner_id','captured_at','terminal_authenticated','read_status','balance','equity','margin','free_margin','currency','leverage'])
  from snapshots s left join lateral(select case when count(*)=1 then min(ac.id)end id from accounts ac where ac.j->>'provider_account_identity'=s.account_id and ac.j->>'customer_id'=s.owner_id)a on true
  union all
  select 'provider_events',jsonb_build_object('record_id','trade_management_truth:'||t.id::text,'source_table','trade_management_truth','source_id',t.id,
   'execution_account_id',o.execution_account_id,'execution_key',coalesce(o.truth_record_id,'execution_orders:'||t.execution_order_id::text),'observation_not_additive',true)
   ||owner_review_pick(to_jsonb(t),array['execution_order_id','provider','environment','symbol','direction','status','protection_status','entry_price','mark_price','unrealized_pnl','quantity','leverage','sl_price','tp1_price','tp2_price','latest_sync_at','created_at','updated_at'])
  from public.trade_management_truth t join orders o on o.id=t.execution_order_id::text where t.created_at<=v_asof
  union all
  select 'account_coverage',jsonb_build_object('record_id','account_coverage:'||a.id,'source_table','connected_execution_accounts','source_id',a.id,'execution_account_id',a.id,
   'provider',a.j->>'provider','environment',a.j->>'environment','account_mode',a.j->>'account_mode','registered_at',a.j->>'created_at',
   'execution_truth_count',(select count(*)from truths t where t.j->>'execution_account_id'=a.id),'order_count',(select count(*)from orders o where o.execution_account_id=a.id),
   'verified_closed_outcome_count',(select count(*)from outcomes o where o.j->>'execution_account_id'=a.id),
   'native_event_count',(select count(*)from native_events e where e.archive->>'execution_account_id'=a.id),'archived_mt5_deal_count',(select count(*)from mt5_deals d where d.j->>'execution_account_id'=a.id),
   'coverage_status',case when exists(select 1 from archives l where l.j->>'execution_account_id'=a.id and(l.j->>'baseline_at')::timestamptz<=p_start
    and(l.j->>'reconciled_through')::timestamptz>=p_end and(l.j->>'covered_through')::timestamptz>=p_end and(l.j->>'reconciliation_required')::boolean is false)then 'RECONCILED_NATIVE_LEDGER'
    when exists(select 1 from mt5_history h where h.id=a.id and(h.j->>'baseline_at')::timestamptz<=p_start and(h.j->>'covered_from')::timestamptz<=p_start and(h.j->>'covered_to')::timestamptz>=p_end)then 'ARCHIVED_MT5_HISTORY'
    when exists(select 1 from archives l where l.j->>'execution_account_id'=a.id)or exists(select 1 from mt5_history h where h.id=a.id)then 'PARTIAL_HISTORY'else 'UNKNOWN_HISTORY'end,
   'fill_history_coverage',case when upper(a.j->>'provider')='BYBIT'and exists(select 1 from archives l where l.j->>'execution_account_id'=a.id
     and(l.j->>'baseline_at')::timestamptz<=p_start and(l.j->>'reconciled_through')::timestamptz>=p_end and(l.j->>'reconciliation_required')::boolean is false)then 'ARCHIVED_NATIVE_EXECUTIONS'
    when exists(select 1 from mt5_history h where h.id=a.id and(h.j->>'baseline_at')::timestamptz<=p_start and(h.j->>'covered_from')::timestamptz<=p_start and(h.j->>'covered_to')::timestamptz>=p_end)then 'ARCHIVED_MT5_DEALS'else 'PARTIAL_OR_UNKNOWN'end,
   'fee_breakdown_coverage','ONLY_OBSERVED_PROVIDER_ROWS','zero_records_mean_zero_return',false,'net_pnl_when_history_unknown',null,
   'native_archives',coalesce((select jsonb_agg(owner_review_pick(l.j,array['id','provider','environment','baseline_at','currency','covered_through','reconciled_through','high_water_through','reconciliation_required','event_count','updated_at'])order by l.id)from archives l where l.j->>'execution_account_id'=a.id),'[]'::jsonb),
   'mt5_history',(select owner_review_pick(h.j,array['currency','baseline_at','covered_from','covered_to','snapshot_id','updated_at'])from mt5_history h where h.id=a.id))from accounts a
  union all
  select 'legacy_records',jsonb_build_object('record_id',r.record_id,'source_table',r.source_table,'source_id',r.source_id,'record_kind','CHANNEL_EVENT_UNCLASSIFIED_OR_NONTRADING',
   'signal_mode_trade_not_proven',true,'lifecycle_event_id',r.event_id,'publication_work_id',r.work_id,'confirmed_sent',r.confirmed,'destination',r.destination,'receipt_observed_at',r.observed_at)
   ||owner_review_pick(r.j,array['state','message_part','operation','telegram_chat_id','telegram_message_id','created_at','updated_at'])
  from receipts r where not r.is_signal and r.period_receipt
  union all
  select 'legacy_records',jsonb_build_object('record_id','telegram_deliveries:'||d.id,'source_table','telegram_deliveries','source_id',d.id,'record_kind','UNLINKED_OR_ACCOUNT_DELIVERY','confirmed_sent',d.confirmed,
   'signal_mode_delivery_not_proven',true)||owner_review_pick(d.j,array['signal_id','customer_id','execution_provider','account_id','execution_instance_id','delivery_type','destination_channel','destination_chat_id','chat_id','status','delivery_status','telegram_message_id','sent_at','created_at'])
  from legacy_deliveries d where not d.is_channel and d.observed_at>=p_start and d.observed_at<p_end
  union all
  select 'legacy_records',jsonb_build_object('record_id','prop_trade_log:'||coalesce(j->>'id',md5(j::text)),'source_table','prop_trade_log','source_id',coalesce(j->>'id',md5(j::text)),
   'record_kind','LEGACY_DECISION_OR_SELF_REPORTED_OUTCOME','provider_fill_not_proven',true,'registered_execution_account_id',null)
   ||owner_review_pick(j,array['account_id','session_id','created_at','symbol','direction','decision','block_reason','mode','requested_size_usd','approved_size_usd','risk_pct','outcome','pnl_usd','exit_reason'])
  from owner_review_legacy_rows('prop_trade_log')j where(j->>'created_at')::timestamptz>=p_start and(j->>'created_at')::timestamptz<p_end
  union all
  select 'legacy_records',jsonb_build_object('record_id','signal_outcomes:'||coalesce(j->>'id',md5(j::text)),'source_table','signal_outcomes','source_id',coalesce(j->>'id',md5(j::text)),
   'record_kind','LEGACY_SOURCE_OUTCOME','outcome_basis','SOURCE_PRICE_REFERENCE')||owner_review_pick(j,array['signal_id','symbol','status','outcome','entry_price','exit_price','net_r','pnl','created_at','closed_at'])
  from owner_review_legacy_rows('signal_outcomes')j where exists(select 1 from cohort c where c.signal_key='SIGNAL:'||(j->>'signal_id'))
   or(coalesce(j->>'closed_at',j->>'created_at'))::timestamptz>=p_start and(coalesce(j->>'closed_at',j->>'created_at'))::timestamptz<p_end
 )insert into hashibot_private.owner_review_export_rows(export_id,section,ordinal,record)
 select v_id,section,row_number()over(partition by section order by record->>'record_id'),record from rows;

 select count(*)into v_accounts from hashibot_private.owner_review_export_rows where export_id=v_id and section='accounts';
 select count(*)into v_rows from hashibot_private.owner_review_export_rows where export_id=v_id;
 select jsonb_agg(s||jsonb_build_object('count',n,'expectedCount',n,'storedCount',n,'coverage','SNAPSHOT_COMPLETE')order by ordinal)into v_sections
 from jsonb_array_elements(hashibot_private.owner_review_sections())with ordinality a(s,ordinal)
 cross join lateral(select count(*)n from hashibot_private.owner_review_export_rows where export_id=v_id and section=s->>'key')c;
 v_notes:=jsonb_build_array('All registered accounts are included. Unknown history and unresolved outcomes remain null; absence of rows does not establish zero return.',
  'Signal cohort: a confirmed channel receipt during the period. Lifecycle updates include all known evidence through asOf, including later outcomes.',
  'New canonical receipts retain the immutable first confirmation time through retries. Historical delivered rows without that time are explicitly uncertain and included whenever their possible send interval overlaps the period; do not count them as precisely timed weekly signals.',
  'Execution cohort: created or updated across the period, plus unresolved carried positions. closed_in_period marks realized outcomes belonging to the selected period.',
  'Provider outcomes are the verified net results. Provider cash, fee, fill, monitor and snapshot records may overlap and must not be summed together.',
  'MT5 snapshots can contain overlapping history outside this period; archived deal tickets identify unique financial events. Snapshot-only history is not certified complete.',
  'Historical fills and fee breakdowns may be absent for older or unmonitored accounts. Per-account coverage reports what was retained; missing data is not invented or treated as zero.',
  'Export copies expire in 24 hours; original signals, execution ledgers, guidance history and API billing receipts are retained.',
  'Optional legacy signal_outcomes table: '||case when to_regclass('public.signal_outcomes')is null then 'NOT_PRESENT'else 'PRESENT'end,
  'Optional legacy prop_trade_log table: '||case when to_regclass('public.prop_trade_log')is null then 'NOT_PRESENT'else 'PRESENT'end);
 v_manifest:=jsonb_build_object('id',v_id,'asOf',owner_review_iso(v_asof),'periodStart',owner_review_iso(p_start),'periodEnd',owner_review_iso(p_end),
  'expiresAt',owner_review_iso(v_asof+interval '24 hours'),'timezone','Africa/Nairobi','schema','hashibot-owner-review/v1',
  'sections',v_sections,'expectedTotalRows',v_rows,'storedTotalRows',v_rows,'coverage',jsonb_build_object('registeredAccounts',v_accounts,'notes',v_notes));
 update hashibot_private.owner_review_exports set manifest=v_manifest where id=v_id;
 return jsonb_build_object('state','READY','export',v_manifest);
end$$;

create function public.owner_review_export_page(p_actor uuid,p_export_id uuid,p_section text,p_after bigint default 0,p_limit integer default 500) returns jsonb
language plpgsql security definer set search_path=public,hashibot_private,pg_temp as $$
declare e hashibot_private.owner_review_exports;v_total bigint;v_rows jsonb;v_last bigint;v_count integer;
begin
 perform hashibot_private.owner_review_assert_admin(p_actor);
 select * into e from hashibot_private.owner_review_exports where id=p_export_id and actor=p_actor for share;
 if not found then raise exception 'OWNER_REVIEW_EXPORT_NOT_FOUND';end if;
 if e.expires_at<=clock_timestamp()then raise exception 'OWNER_REVIEW_EXPORT_EXPIRED';end if;
 if e.manifest is null then raise exception 'OWNER_REVIEW_EXPORT_INCOMPLETE';end if;
 select (s->>'count')::bigint into v_total from jsonb_array_elements(e.manifest->'sections')s where s->>'key'=p_section;
 if v_total is null or p_after is null or p_after<0 or p_after>v_total or p_limit is null or p_limit not between 1 and 500 then raise exception 'OWNER_REVIEW_PAGE_INVALID';end if;
 select coalesce(jsonb_agg(r.record order by r.ordinal),'[]'::jsonb),max(r.ordinal),count(*)into v_rows,v_last,v_count
 from(select ordinal,record from hashibot_private.owner_review_export_rows where export_id=p_export_id and section=p_section and ordinal>p_after order by ordinal limit p_limit)r;
 if v_count<>least(p_limit,v_total-p_after)then raise exception 'OWNER_REVIEW_EXPORT_INCOMPLETE';end if;
 return jsonb_build_object('state','OK','exportId',p_export_id,'section',p_section,'rows',v_rows,'nextCursor',case when v_last<v_total then v_last else null end,'total',v_total);
end$$;

-- Remove bounded batches of expired copies only. Do not cascade-delete a large
-- export or touch the original financial, signal, guidance or spending ledgers.
create function hashibot_private.cleanup_owner_review_exports(p_batch integer default 1000) returns jsonb
language plpgsql security invoker set search_path=pg_catalog,hashibot_private,pg_temp as $$
declare v_rows integer;v_headers integer;
begin
 if p_batch is null or p_batch not between 1 and 5000 then raise exception 'OWNER_REVIEW_CLEANUP_BATCH_INVALID';end if;
 with doomed as(select r.export_id,r.section,r.ordinal from owner_review_export_rows r join owner_review_exports e on e.id=r.export_id
  where e.expires_at<=clock_timestamp()order by e.expires_at,r.export_id,r.section,r.ordinal limit p_batch for update of r skip locked)
 delete from owner_review_export_rows r using doomed d where r.export_id=d.export_id and r.section=d.section and r.ordinal=d.ordinal;
 get diagnostics v_rows=row_count;
 delete from owner_review_exports e where e.id in(select x.id from owner_review_exports x where x.expires_at<=clock_timestamp()
  and not exists(select 1 from owner_review_export_rows r where r.export_id=x.id)order by x.expires_at,x.id limit least(p_batch,100)for update skip locked);
 get diagnostics v_headers=row_count;
 return jsonb_build_object('ownerReviewRowsRemoved',v_rows,'ownerReviewExportsRemoved',v_headers);
end$$;
alter function public.cleanup_hashibot_resource_history(integer) rename to cleanup_hashibot_resource_history_before_owner_review;
create function public.cleanup_hashibot_resource_history(p_batch integer default 1000) returns jsonb
language plpgsql security invoker set search_path=public,hashibot_private,pg_temp set statement_timeout='10s' set lock_timeout='1s' as $$
declare previous jsonb;
begin
 previous:=public.cleanup_hashibot_resource_history_before_owner_review(p_batch);
 if previous->>'skipped'='true'then return previous;end if;
 return previous||hashibot_private.cleanup_owner_review_exports(p_batch);
end$$;
-- The existing resource-history cron calls the same name and remains paused.
-- Only its database owner may execute cleanup; no new live cron is scheduled.
revoke all on function public.cleanup_hashibot_resource_history(integer),public.cleanup_hashibot_resource_history_before_owner_review(integer)from public,anon,authenticated,service_role;
revoke all on function hashibot_private.owner_review_assert_admin(uuid),hashibot_private.owner_review_iso(timestamptz),hashibot_private.owner_review_pick(jsonb,text[]),
 hashibot_private.owner_review_capture_delivery(),
 hashibot_private.owner_guidance_immutable(),hashibot_private.owner_guidance_document(uuid),hashibot_private.owner_review_sections(),hashibot_private.owner_review_financial(jsonb),
 hashibot_private.owner_review_legacy_rows(text),hashibot_private.cleanup_owner_review_exports(integer)from public,anon,authenticated,service_role;
revoke all on function public.load_ai_owner_guidance(),public.owner_guidance_overview(uuid),public.save_owner_guidance(uuid,integer,text,text,text[],timestamptz,timestamptz,text),
 public.activate_owner_guidance(uuid,integer,uuid),public.begin_ai_opportunity_generation(text,text,jsonb,text,integer,text),public.owner_review_overview(uuid),
 public.begin_scanner_ai_review(text,uuid,text,integer,jsonb),
 public.start_owner_review_export(uuid,timestamptz,timestamptz),public.owner_review_export_page(uuid,uuid,text,bigint,integer)from public,anon,authenticated;
grant execute on function public.load_ai_owner_guidance(),public.owner_guidance_overview(uuid),public.save_owner_guidance(uuid,integer,text,text,text[],timestamptz,timestamptz,text),
 public.activate_owner_guidance(uuid,integer,uuid),public.begin_ai_opportunity_generation(text,text,jsonb,text,integer,text),public.owner_review_overview(uuid),
 public.begin_scanner_ai_review(text,uuid,text,integer,jsonb),
 public.start_owner_review_export(uuid,timestamptz,timestamptz),public.owner_review_export_page(uuid,uuid,text,bigint,integer)to service_role;
