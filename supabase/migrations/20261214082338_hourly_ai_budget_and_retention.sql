-- One owner-approved $100 maximum for the complete HashiBot credit period.
-- This prepares paused limits; it never enables paid generation or invents grant dates.
update public.ai_generation_budget_policy
 set enabled=false,period_cost_cap_microusd=100000000,
     daily_cost_cap_microusd=least(daily_cost_cap_microusd,100000000),updated_at=now()
 where period_cost_cap_microusd>100000000;
update public.ai_generation_budget_policy
 set period_cost_cap_microusd=100000000,daily_cost_cap_microusd=5000000,
     daily_token_cap=2000000,period_token_cap=40000000,updated_at=now()
 where not enabled and period_cost_cap_microusd=0 and credit_period_start is null;
alter table public.ai_generation_budget_policy add constraint ai_monthly_hundred_dollar_ceiling
 check(period_cost_cap_microusd<=100000000);

-- The stable developer prefix uses the documented twelve-hour cache on Sol only
-- when this verified cache-write rate is available. Ordinary input stays $2/M.
update public.ai_generation_model_prices set cache_write_microusd_per_token=greatest(cache_write_microusd_per_token,5)
 where provider='openai' and model='gpt-6.2-sol';
update public.phase_o_agent_configurations set monthly_budget_units=40000000
 where role='CONTENT_PROOF' and not enabled and updated_by is null and monthly_budget_units<40000000;

create function hashibot_private.ai_spending_bucket(p_operation text,p_request_key text)
returns text language sql immutable set search_path=pg_catalog as $$
 select case
  when p_operation='web_news_research' or p_request_key like 'web-news:%' then 'NEWS'
  when p_operation in('ai_opportunity_generation','scanner_candidate_review','opportunity_scout') then 'DISCOVERY'
  else 'CHANNELS' end
$$;
revoke all on function hashibot_private.ai_spending_bucket(text,text) from public,anon,authenticated;

-- Both reservation RPCs lock the same policy row. Web research first reserves a
-- text pass and then increases that reservation: the UPDATE must be paced too.
-- Settlements are never rejected: an unexpectedly high provider bill must remain
-- recorded, and the existing settlement function pauses subsequent generation.
create or replace function hashibot_private.enforce_ai_credit_period_pacing() returns trigger
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare p public.ai_generation_budget_policy;t timestamptz:=clock_timestamp();day_at timestamptz;
 days_left integer;period_used bigint;day_used bigint;allowance bigint;reserved bigint;
 discovery bigint;news bigint;channels bigint;bucket text;reserve_used bigint;
 discovery_cap bigint;news_cap bigint;channels_cap bigint;reserve_cap bigint;
begin
 if tg_op='UPDATE' and not(new.status='RESERVED' and
  (new.reserved_cost_microusd>old.reserved_cost_microusd or new.operation is distinct from old.operation
   or new.request_key is distinct from old.request_key or new.credit_period_start is distinct from old.credit_period_start
   or new.credit_period_end is distinct from old.credit_period_end)) then return new;end if;
 select * into p from public.ai_generation_budget_policy where id=1 for update;
 if not found or not p.enabled then raise exception 'AI_BUDGET_DISABLED';end if;
 if p.period_cost_cap_microusd>100000000 then raise exception 'AI_MONTHLY_HUNDRED_DOLLAR_LIMIT';end if;
 if p.credit_period_start is null or p.credit_period_end is null or t<p.credit_period_start or t>=p.credit_period_end
  or new.credit_period_start is distinct from p.credit_period_start or new.credit_period_end is distinct from p.credit_period_end then raise exception 'AI_CREDIT_PERIOD_INACTIVE';end if;
 day_at:=date_trunc('day',t at time zone 'Africa/Nairobi') at time zone 'Africa/Nairobi';
 days_left:=greatest(1,((p.credit_period_end-interval '1 microsecond')at time zone 'Africa/Nairobi')::date-(t at time zone 'Africa/Nairobi')::date+1);
 select coalesce(sum(charged_cost_microusd),0),coalesce(sum(charged_cost_microusd)filter(where created_at>=day_at),0),
  coalesce(sum(charged_cost_microusd)filter(where hashibot_private.ai_spending_bucket(operation,request_key)='DISCOVERY'),0),
  coalesce(sum(charged_cost_microusd)filter(where hashibot_private.ai_spending_bucket(operation,request_key)='NEWS'),0),
  coalesce(sum(charged_cost_microusd)filter(where hashibot_private.ai_spending_bucket(operation,request_key)='CHANNELS'),0)
 into period_used,day_used,discovery,news,channels from public.ai_generation_requests
 where credit_period_start=p.credit_period_start and credit_period_end=p.credit_period_end and id<>new.id;
 reserved:=greatest(new.reserved_cost_microusd,new.charged_cost_microusd);
 if reserved is null or reserved<0 or period_used+reserved>p.period_cost_cap_microusd then raise exception 'AI_COST_CAP_EXHAUSTED';end if;
 allowance:=least(p.daily_cost_cap_microusd,greatest(0,(p.period_cost_cap_microusd-period_used+day_used)/days_left));
 if day_used+reserved>allowance then raise exception 'AI_CREDIT_PERIOD_PACING_LIMIT';end if;
 bucket:=hashibot_private.ai_spending_bucket(new.operation,new.request_key);
 discovery:=discovery+case when bucket='DISCOVERY' then reserved else 0 end;
 news:=news+case when bucket='NEWS' then reserved else 0 end;
 channels:=channels+case when bucket='CHANNELS' then reserved else 0 end;
 discovery_cap:=floor(p.period_cost_cap_microusd::numeric*0.7);
 news_cap:=floor(p.period_cost_cap_microusd::numeric*0.1);channels_cap:=news_cap;
 reserve_cap:=p.period_cost_cap_microusd-discovery_cap-news_cap-channels_cap;
 reserve_used:=greatest(0,discovery-discovery_cap)+greatest(0,news-news_cap)+greatest(0,channels-channels_cap);
 if reserve_used>reserve_cap then raise exception 'AI_TASK_ALLOCATION_EXHAUSTED';end if;
 return new;
end$$;
drop trigger ai_credit_period_pacing on public.ai_generation_requests;
create trigger ai_credit_period_pacing before insert or update on public.ai_generation_requests
 for each row execute function hashibot_private.enforce_ai_credit_period_pacing();
revoke all on function hashibot_private.enforce_ai_credit_period_pacing() from public,anon,authenticated;

alter function public.save_ai_generation_budget(uuid,boolean,bigint,bigint,bigint,bigint,timestamptz,timestamptz)
 rename to save_ai_generation_budget_before_hourly_ceiling;
revoke all on function public.save_ai_generation_budget_before_hourly_ceiling(uuid,boolean,bigint,bigint,bigint,bigint,timestamptz,timestamptz) from public,anon,authenticated,service_role;
create function public.save_ai_generation_budget(p_actor uuid,p_enabled boolean,p_daily_cost_cap_microusd bigint,p_period_cost_cap_microusd bigint,p_daily_token_cap bigint,p_period_token_cap bigint,p_credit_period_start timestamptz,p_credit_period_end timestamptz)
returns public.ai_generation_budget_policy language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if auth.role() is distinct from 'service_role' or not exists(select 1 from profiles where id=p_actor and role='admin') then raise exception 'ADMIN_AUTHORIZATION_REQUIRED';end if;
 if p_period_cost_cap_microusd>100000000 then raise exception 'AI_MONTHLY_HUNDRED_DOLLAR_LIMIT';end if;
 return public.save_ai_generation_budget_before_hourly_ceiling(p_actor,p_enabled,p_daily_cost_cap_microusd,p_period_cost_cap_microusd,p_daily_token_cap,p_period_token_cap,p_credit_period_start,p_credit_period_end);
end$$;
revoke all on function public.save_ai_generation_budget(uuid,boolean,bigint,bigint,bigint,bigint,timestamptz,timestamptz) from public,anon,authenticated;
grant execute on function public.save_ai_generation_budget(uuid,boolean,bigint,bigint,bigint,bigint,timestamptz,timestamptz) to service_role;

alter function public.ai_generation_usage_overview() rename to ai_generation_usage_overview_before_hourly_allocation;
revoke all on function public.ai_generation_usage_overview_before_hourly_allocation() from public,anon,authenticated,service_role;
create function public.ai_generation_usage_overview() returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare result jsonb;p ai_generation_budget_policy;d bigint;n bigint;c bigint;dc bigint;nc bigint;cc bigint;rc bigint;used bigint;
begin
 if auth.role() is distinct from 'service_role' and not public.is_admin() then raise exception 'ADMIN_AUTHORIZATION_REQUIRED';end if;
 result:=public.ai_generation_usage_overview_before_hourly_allocation();
 select * into p from ai_generation_budget_policy where id=1;
 select coalesce(sum(charged_cost_microusd)filter(where hashibot_private.ai_spending_bucket(operation,request_key)='DISCOVERY'),0),
  coalesce(sum(charged_cost_microusd)filter(where hashibot_private.ai_spending_bucket(operation,request_key)='NEWS'),0),
  coalesce(sum(charged_cost_microusd)filter(where hashibot_private.ai_spending_bucket(operation,request_key)='CHANNELS'),0)
 into d,n,c from ai_generation_requests where credit_period_start=p.credit_period_start and credit_period_end=p.credit_period_end;
 dc:=floor(p.period_cost_cap_microusd::numeric*0.7);nc:=floor(p.period_cost_cap_microusd::numeric*0.1);cc:=nc;
 rc:=p.period_cost_cap_microusd-dc-nc-cc;used:=greatest(0,d-dc)+greatest(0,n-nc)+greatest(0,c-cc);
 return result||jsonb_build_object('allocation',jsonb_build_object('version',1,'maximum_period_microusd',100000000,
  'discovery',jsonb_build_object('allocated_microusd',dc,'charged_microusd',d),
  'news',jsonb_build_object('allocated_microusd',nc,'charged_microusd',n),
  'channels',jsonb_build_object('allocated_microusd',cc,'charged_microusd',c),
  'reserve',jsonb_build_object('allocated_microusd',rc,'charged_microusd',used)));
end$$;
revoke all on function public.ai_generation_usage_overview() from public,anon;
grant execute on function public.ai_generation_usage_overview() to authenticated,service_role;

-- The weekly review needs auditable costs. A raw-cache cleanup must never reset
-- the spend meter by deleting paid request receipts, including failed requests.
create function hashibot_private.preserve_ai_usage_receipts() returns trigger
language plpgsql set search_path=pg_catalog as $$
begin raise exception 'AI_USAGE_HISTORY_IMMUTABLE';end$$;
create trigger preserve_ai_usage_receipts before delete on public.ai_generation_requests
 for each row execute function hashibot_private.preserve_ai_usage_receipts();
revoke all on function hashibot_private.preserve_ai_usage_receipts() from public,anon,authenticated,service_role;
