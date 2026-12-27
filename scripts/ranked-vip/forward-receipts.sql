-- Read-only operator check. Use a trusted private SQL session. Returns no
-- credentials, external account IDs, messages or submission payloads.
-- A new release starts its own cohort. Keep the start fixed when revisiting
-- a slow swing. No historical orders are created or simulated.
with params as (
 select opened_at as since,now() as until_at from hashibot_private.signal_operations_start where id=1
), openings as (
 select p.id,p.plan->>'market' market,p.plan->>'sourceSymbol' symbol,p.plan->>'track' track,
   p.plan#>>'{collaboration,strategyId}' method,
   coalesce(nullif(g.candidate#>>'{evidence,trigger}',''),'BASE') variant,
   e.created_at opened,min(part.first_delivered_at) filter(where part.first_delivered_message_id is not null) delivered
 from params q join public.ai_opportunity_plans p on p.created_at>=q.since and p.created_at<q.until_at
 join public.ai_opportunity_events e on e.opportunity_id=p.id and e.plan_hash=p.plan_hash and e.event_type='ACTIVE'
 left join hashibot_private.strategy_gpt_candidates g on g.opportunity_id=p.id and g.candidate_key=p.plan#>>'{collaboration,candidateKey}'
 left join public.canonical_lifecycle_events c on c.event_key='ai-opportunity:'||e.id
   and c.event_type='AI_OPPORTUNITY' and c.payload->>'event_type'='ACTIVE'
   and c.payload->>'opportunity_id'=p.id::text and c.payload->>'plan_hash'=p.plan_hash
 left join public.signal_publication_work w on w.entity_id=c.id and w.entity_type='lifecycle_event'
   and w.event_version=c.event_version and w.event_type=c.event_type and w.customer_id is null
   and w.destination=case p.plan->>'market' when 'crypto' then 'vip_crypto' else 'vip_forex_gold' end
 left join public.canonical_telegram_delivery_parts part on part.publication_work_id=w.id and part.message_part=0
 where p.mode='PUBLISH' and p.plan->>'market' in ('crypto','forex') and p.plan->>'origin'='STRATEGY_GPT'
 group by p.id,p.plan,g.candidate,e.created_at
), route as (
 select s.*,v.venue,ca.id account,x.job_id,x.decision,x.dispatch_state,x.reason,x.ack_at,x.filled,x.protected,
   x.closed_at,x.currency,x.net_pnl,x.exit_reason,x.n
 from openings s cross join (values ('bybit','demo'),('binance','testnet')) v(venue,environment)
 left join lateral (
   select a.id,a.account_id,a.customer_id,count(*) over() route_count from public.connected_execution_accounts a
   join public.hashibot_profiles h on h.id=a.customer_id and h.role='admin'
   where a.provider=v.venue and a.environment=v.environment and a.account_mode='PERSONAL'
    and hashibot_private.ai_demo_signal_mirror_scope(a) is not null
   order by a.id limit 1
 ) ca on true
 left join lateral (
   select j.id job_id,j.dispatch_state,d.decision,
    case when j.dispatch_state='FAILED' then coalesce((
     select case when r.payload#>>'{error,message}'='phase_f_truth_binding_failed:CRYPTO_ACCOUNT_RECONCILIATION_REQUIRED'
      then 'CRYPTO_ACCOUNT_RECONCILIATION_REQUIRED'
      when r.payload#>>'{error,message}' ~ '^[A-Z][A-Z0-9_]{2,127}$' then r.payload#>>'{error,message}' end
     from public.certified_runtime_events r where r.account_id=ca.id::text
      and r.execution_plan_id=j.dispatch_receipt->>'execution_plan_id' and r.event_type in ('ENTRY_REJECTED','PLAN_REJECTED')
     order by r.sequence desc limit 1),case when j.last_error ~ '^[A-Z][A-Z0-9_]{2,127}$' then j.last_error end)
         when d.decision='BLOCK' and d.reason_codes[1] ~ '^[A-Z][A-Z0-9_]{2,127}$' then d.reason_codes[1]
         when j.last_error ~ '^[A-Z][A-Z0-9_]{2,127}$' then j.last_error end reason,
    (select min(r.occurred_at) from public.certified_runtime_events r where r.account_id=ca.id::text
       and r.execution_plan_id=j.dispatch_receipt->>'execution_plan_id' and r.event_type='ENTRY_ACKNOWLEDGED'
       and r.normalized_status='acknowledged') ack_at,
    o.entry_filled_at filled,case when o.protection_verified_at>=o.entry_filled_at then o.protection_verified_at end protected,
    f.closed_at,f.currency,f.net_pnl,o.close_reason exit_reason,count(*) over() n
   from public.account_signal_authorization_jobs j
   left join public.execution_account_policy_decisions d on d.id=j.decision_id and d.customer_id=ca.customer_id
    and d.execution_account_id=ca.id and d.signal_id=s.id
   left join public.crypto_account_execution_truth t on t.customer_id=ca.customer_id and t.execution_account_id=ca.id
    and t.signal_id=s.id and t.decision_id=d.id and t.provider=upper(v.venue) and t.environment=upper(v.environment) and t.symbol=s.symbol
   left join public.execution_orders o on o.id::text=t.last_provider_evidence->>'execution_order_id'
    and o.customer_id=ca.customer_id and o.account_id=ca.account_id and o.symbol=s.symbol
    and lower(o.environment)=v.environment and o.execution_provider=v.venue
    and o.execution_scope_key=t.last_provider_evidence->>'execution_scope_key'
    and o.raw_exchange_response->>'certified_execution_account_id'=ca.id::text
    and o.raw_exchange_response->>'certified_execution_plan_id'=t.execution_plan_id
    and o.raw_exchange_response#>>'{ai_management,opportunityId}'=s.id::text
    and t.last_provider_evidence->>'schema_version'='canonical-monitor-observation/v1'
    and t.last_provider_evidence->'entry_verified'='true'::jsonb
    and t.last_provider_evidence#>>'{entry_evidence,status}'='FILLED'
    and t.last_provider_evidence#>>'{entry_evidence,symbol}'=s.symbol
    and t.last_provider_evidence#>>'{entry_evidence,id}'=nullif(o.entry_order_id,'')
   left join public.account_closed_provider_outcomes f on f.execution_truth_id=t.id and f.customer_id=ca.customer_id
    and f.execution_account_id=ca.id and lower(f.provider)=v.venue and f.closed_at>=o.entry_filled_at and f.closed_at<=now()
    and f.source=case v.venue when 'bybit' then 'BYBIT_CLOSED_PNL' else 'BINANCE_USER_TRADES_AND_INCOME' end
   where ca.route_count=1 and j.customer_id=ca.customer_id and j.execution_account_id=ca.id and j.signal_id=s.id
   order by j.created_at,j.id limit 1
 ) x on true
), trace as (
 select id,market,symbol,track,method,variant,opened,delivered,venue,
   case when account is null then 'NO_ACTIVE_MIRROR' when job_id is null then 'MISSING_OR_AMBIGUOUS_JOB'
     when n>1 then 'CHECK_DUPLICATES'
     when filled is not null and coalesce(decision,'') not in ('ALLOW','REDUCE') then 'CHECK_AUTHORITY'
     when filled is not null and protected is null then 'CHECK_PROTECTION'
     when protected is not null and closed_at is not null and net_pnl is not null then 'CLOSED_VERIFIED'
     when protected is not null then 'PROTECTED_AWAITING_CLOSE'
     when decision='BLOCK' then 'BLOCKED' when ack_at is not null then 'ACK_ONLY'
     when dispatch_state='FAILED' then 'FAILED' when dispatch_state='EXPIRED' then 'EXPIRED' else 'UNCONFIRMED' end stage,
   decision,reason,dispatch_state,ack_at,filled,protected,closed_at,currency,net_pnl,exit_reason
 from route
)
select *,case when delivered is not null then
 count(*) filter(where stage in ('CLOSED_VERIFIED','PROTECTED_AWAITING_CLOSE')) over(partition by id)=2 end both_protected,
 case when filled is not null then round(1000*extract(epoch from filled-opened)) end open_to_fill_ms,
 case when protected is not null then round(1000*extract(epoch from protected-filled)) end fill_to_protection_ms
from trace order by opened,id,venue;
