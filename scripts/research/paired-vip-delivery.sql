-- Private, read only. Change the two bounds together for a specific EAT day.
-- Count one Telegram-confirmed opening event per published crypto plan.
-- Missing projection, missing grant and missing jobs remain in the denominator.
with bounds as (select now()-interval '24 hours' lo, now() hi),
 delivered as (
  select split_part(w.event_key,':',2) ref,min(d.first_delivered_at) posted
  from public.signal_publication_work w
  join public.canonical_telegram_delivery_parts d on d.publication_work_id=w.id
  cross join bounds b
  where w.destination='vip_crypto' and w.event_type='AI_OPPORTUNITY'
   and w.event_key like 'ai-opportunity:%:ACTIVE:%:vip_crypto'
   and d.first_delivered_at>=b.lo and d.first_delivered_at<b.hi
  group by 1
 ), deliveries as (
  select d.ref, d.posted, p.plan->>'symbol' symbol,p.plan->>'track' track,
   v.venue, p.created_at, e.created_at projected, j.created_at queued,
   t.entry_observed_at entered,t.lifecycle_state lifecycle,
   case when p.id is null then 'PLAN_MISSING'
    when e.id is null then 'NO_PROJECTION'
    when m.execution_account_id is null then 'NO_MATCHING_CURRENT_GRANT'
    when t.entry_observed_at is not null and t.last_provider_evidence->>'entry_verified'='true'
     and t.submitted_quantity>0 then 'VERIFIED_ENTRY'
    when j.id is null then 'NO_JOB'
    when t.id is not null or j.dispatch_state in ('SENT','CLAIMED','UNKNOWN') then 'CHECK_PROVIDER_EVIDENCE'
    when j.dispatch_state='FAILED' then 'FAILED'
    when a.decision='BLOCK' then 'BLOCKED'
    when j.dispatch_state='EXPIRED' then 'EXPIRED'
    else 'PENDING' end stage,
   left(coalesce(nullif(j.dispatch_receipt->>'reason',''),failure.code,
    case when a.decision='BLOCK' then nullif(array_to_string(a.reason_codes,','),'') end,
    nullif(j.last_error,''),j.dispatch_state),150) detail
  from delivered d cross join (values ('bybit','demo'),('binance','testnet')) v(venue,environment)
  left join public.ai_opportunity_plans p on p.id::text=d.ref and p.mode='PUBLISH' and p.plan->>'market'='crypto'
  left join public.ai_execution_signals e on e.opportunity_id=p.id and e.plan_hash=p.plan_hash
  left join hashibot_private.ai_demo_signal_mirrors m on m.enabled and m.approved_provider=v.venue
   and m.approved_environment=v.environment and m.approved_at<=d.posted
  left join public.account_signal_authorization_jobs j on j.signal_id=e.id and j.execution_account_id=m.execution_account_id
   and j.customer_id=m.customer_id
  left join public.execution_account_policy_decisions a on a.id=j.decision_id
  left join lateral (
   select coalesce(substring(r.payload#>>'{error,message}' from '([A-Z][A-Z0-9_]{5,99})$'),
     r.event_type) code
   from public.certified_runtime_events r
   where j.dispatch_state='FAILED' and r.execution_plan_id::text=j.dispatch_receipt->>'execution_plan_id'
    and r.account_id::text=j.execution_account_id::text
    and r.normalized_status in ('failed','rejected','recovery_required')
   order by r.sequence desc limit 1
  ) failure on true
  left join public.crypto_account_execution_truth t on t.signal_id=e.id and t.execution_account_id=m.execution_account_id
   and t.customer_id=m.customer_id and lower(t.provider)=v.venue and lower(t.environment)=v.environment
 ), grouped as (
  select ref,posted,symbol,track,venue,case when count(*)=1 then min(stage) else 'AMBIGUOUS_SCOPE' end stage,
   case when count(*)=1 and min(stage)<>'VERIFIED_ENTRY' then min(detail) end detail,
   case when count(*)=1 then min(lifecycle) end lifecycle,
   round(extract(epoch from min(queued)-min(created_at)),1) queue_sec,
   case when count(*)=1 and min(stage)='VERIFIED_ENTRY' then round(extract(epoch from min(entered)-min(created_at)),1) end entry_sec
  from deliveries group by 1,2,3,4,5
 )
select to_char(posted at time zone 'Africa/Nairobi','YYYY-MM-DD HH24:MI:SS') posted_eat, symbol,track,ref,
 bool_and(stage='VERIFIED_ENTRY') and count(*)=2 as paired,
 jsonb_object_agg(venue,jsonb_strip_nulls(jsonb_build_object('stage',stage,'detail',detail,'lifecycle',lifecycle,
  'queue_s',queue_sec,'entry_s',entry_sec))) venues
from grouped group by posted,symbol,track,ref order by posted desc,ref;
