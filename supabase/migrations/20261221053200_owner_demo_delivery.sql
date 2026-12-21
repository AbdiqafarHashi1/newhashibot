-- One row per commercial crypto opening and expected venue, including
-- missing jobs. Use vip_at for delivered entries, opened_at for the broader
-- funnel. Never impute a fill from dispatch, an authorization, or a close.
-- SECURITY INVOKER keeps source privilege and RLS checks in force.
create or replace view hashibot_private.owner_demo_delivery_v1
with (security_invoker = true) as
with openings as (
 select p.id opportunity_id, p.plan->>'sourceSymbol' symbol, p.plan->>'track' track,
        p.plan#>>'{collaboration,strategyId}' strategy, p.plan->>'expiresAt' entry_deadline,
        active.opened_at, active.vip_at, active.work_count
 from public.ai_opportunity_plans p
 cross join lateral (
   select min(e.created_at) opened_at, count(distinct w.id) work_count,
     min(part.first_delivered_at) filter (where part.first_delivered_message_id is not null) vip_at
   from public.ai_opportunity_events e
   left join public.canonical_lifecycle_events c
     on c.event_type='AI_OPPORTUNITY' and c.payload->>'event_type'='ACTIVE'
     and c.payload->>'event_id'=e.id and c.payload->>'opportunity_id'=p.id::text
     and c.payload->>'plan_hash'=p.plan_hash
   left join public.signal_publication_work w
     on w.entity_type='lifecycle_event' and w.entity_id=c.id and w.event_type=c.event_type
     and w.event_version=c.event_version and w.destination='vip_crypto' and w.customer_id is null
   left join public.canonical_telegram_delivery_parts part
     on part.publication_work_id=w.id and part.message_part=0
   where e.opportunity_id=p.id and e.plan_hash=p.plan_hash and e.event_type='ACTIVE'
 ) active
 where p.mode='PUBLISH' and p.plan->>'market'='crypto' and active.opened_at is not null
), paired as (
 select p.*, v.venue, v.sandbox, coalesce(j.job_count,0) job_count,
        j.queued_at, j.dispatch_claimed_at, j.dispatch_state, j.last_error,
        j.decision, j.decision_at, j.reason_codes, j.ack_at, j.rejection_code,
        coalesce(j.decision in ('ALLOW','REDUCE'),false) authorized,
        coalesce(j.fill_count,0) fill_count, j.filled_at, j.protected_at, j.provider_state
 from openings p
 cross join (values ('bybit','demo'),('binance','testnet')) v(venue,sandbox)
 left join lateral (
   -- Account replacements or duplicate evidence may not inflate coverage.
   -- Prefer the job with a confirmed fill and flag multiplicity separately.
   select count(*) over () job_count, a.created_at queued_at, a.dispatch_claimed_at,
     a.dispatch_state, a.last_error, d.decision, d.created_at decision_at,
     d.reason_codes, ev.ack_at, ev.rejection_code,
     proof.fill_count, proof.filled_at, proof.protected_at, proof.provider_state
   from public.account_signal_authorization_jobs a
   join public.connected_execution_accounts ca on ca.id=a.execution_account_id
     and ca.customer_id=a.customer_id and ca.provider=v.venue and ca.environment=v.sandbox
     and ca.account_mode='PERSONAL'
   join public.hashibot_profiles h on h.id=ca.customer_id and h.role='admin'
   left join public.execution_account_policy_decisions d
     on d.id=a.decision_id and d.signal_id=a.signal_id and d.customer_id=a.customer_id
     and d.execution_account_id=ca.id
   left join lateral (
     select min(e.occurred_at) filter (where e.event_type='ENTRY_ACKNOWLEDGED'
       and e.normalized_status='acknowledged') ack_at,
       (array_agg(e.payload#>>'{error,message}' order by e.sequence desc)
         filter (where e.event_type in ('ENTRY_REJECTED','PLAN_REJECTED')
         and e.payload#>>'{error,message}' ~ '^[A-Z][A-Z0-9_]{2,127}$'))[1] rejection_code
     from public.certified_runtime_events e
     where e.account_id=ca.id::text and e.execution_plan_id=a.dispatch_receipt->>'execution_plan_id'
   ) ev on true
   left join lateral (
     select count(o.entry_filled_at) fill_count, min(o.entry_filled_at) filled_at,
       min(o.protection_verified_at) filter (where o.entry_filled_at is not null
         and o.protection_verified_at>=o.entry_filled_at) protected_at,
       (array_agg(t.lifecycle_state order by t.updated_at desc,t.id))[1] provider_state
     from public.crypto_account_execution_truth t
     left join public.execution_orders o
       on o.id::text=t.last_provider_evidence->>'execution_order_id'
       and o.customer_id=t.customer_id and o.account_id=ca.account_id
       and o.execution_provider=v.venue and lower(o.environment)=v.sandbox and o.symbol=t.symbol
       and o.execution_scope_key=t.last_provider_evidence->>'execution_scope_key'
       and o.raw_exchange_response->>'certified_execution_account_id'=ca.id::text
       and o.raw_exchange_response->>'certified_execution_plan_id'=t.execution_plan_id
       and o.raw_exchange_response#>>'{ai_management,opportunityId}'=p.opportunity_id::text
       and t.last_provider_evidence->>'schema_version'='canonical-monitor-observation/v1'
       and t.last_provider_evidence->'entry_verified'='true'::jsonb
       and t.last_provider_evidence#>>'{entry_evidence,status}'='FILLED'
       and t.last_provider_evidence#>>'{entry_evidence,symbol}'=o.symbol
       and t.last_provider_evidence#>>'{entry_evidence,id}'=nullif(o.entry_order_id,'')
     where t.signal_id=p.opportunity_id and t.customer_id=ca.customer_id
       and t.execution_account_id=ca.id and t.decision_id=d.id
       and t.environment=upper(v.sandbox) and t.provider=upper(v.venue)
   ) proof on true
   where a.signal_id=p.opportunity_id
   order by proof.filled_at asc nulls last,a.created_at,a.id limit 1
 ) j on true
)
select paired.*,
  case when vip_at is null then case when work_count=0 then 'VIP_JOB_MISSING' else 'VIP_DELIVERY_UNVERIFIED' end
       else 'VIP_DELIVERED' end vip_delivery,
  case when filled_at is not null and protected_at is not null then 'PROTECTED_FILL'
       when filled_at is not null then 'FILL_PROTECTION_UNVERIFIED'
       when job_count=0 then 'JOB_MISSING'
       when rejection_code is not null then rejection_code
       when decision='BLOCK' then coalesce(reason_codes[1],'POLICY_BLOCK')
       when last_error ~ '^[A-Z][A-Z0-9_]{2,127}$' then last_error
       when ack_at is not null or dispatch_state='SENT' then 'FILL_UNVERIFIED'
       else coalesce(dispatch_state,'NO_DISPATCH') end outcome,
  round(extract(epoch from vip_at-opened_at)*1000) publish_ms,
  round(extract(epoch from decision_at-opened_at)*1000) decision_ms,
  round(extract(epoch from filled_at-opened_at)*1000) fill_ms,
  round(extract(epoch from protected_at-filled_at)*1000) protection_ms
from paired;
revoke all on hashibot_private.owner_demo_delivery_v1 from public,anon,authenticated;
grant select on hashibot_private.owner_demo_delivery_v1 to service_role;
