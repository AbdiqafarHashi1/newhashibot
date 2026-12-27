begin;
-- A single forward starting point. No old observations or test accounts.
create table hashibot_private.signal_operations_start(
 id smallint primary key check(id=1),opened_at timestamptz not null default clock_timestamp()
);
insert into hashibot_private.signal_operations_start(id) values (1);
alter table hashibot_private.signal_operations_start enable row level security;
revoke all on table hashibot_private.signal_operations_start from public,anon,authenticated,service_role;

create function public.admin_signal_operations() returns jsonb
language plpgsql stable security definer set search_path='' set statement_timeout='4s' as $$
declare t timestamptz; result jsonb;
begin
 if auth.uid() is null or public.is_hashibot_admin() is distinct from true then raise exception 'HASHIBOT_ADMIN_REQUIRED';end if;
 select opened_at into strict t from hashibot_private.signal_operations_start where id=1;
 with published as (
  select a.id,a.plan,a.state,min(d.first_delivered_at) sent
  from public.ai_opportunity_plans a
  join public.ai_opportunity_events e on e.opportunity_id=a.id and e.plan_hash=a.plan_hash and e.event_type='ACTIVE'
  join public.canonical_lifecycle_events c on c.event_key='ai-opportunity:'||e.id
  join public.signal_publication_work w on w.entity_id=c.id and w.destination='vip_forex_gold' and w.event_type='AI_OPPORTUNITY'
  join public.canonical_telegram_delivery_parts d on d.publication_work_id=w.id
  where a.mode='PUBLISH' and a.created_at>=t and a.plan->>'market'='forex'
   and a.plan->>'origin'='STRATEGY_GPT' and a.plan#>>'{collaboration,contextDecision}'='APPROVE'
   and a.plan#>>'{collaboration,contextRunId}' is not null and d.first_delivered_at>=a.created_at
   and d.first_delivered_message_id is not null
  group by a.id,a.plan,a.state order by min(d.first_delivered_at),a.id limit 2001
 ), feed as (
  select p.sent,p.id,jsonb_build_object(
   'id',p.id,'sent',p.sent,'symbol',p.plan->>'sourceSymbol','side',p.plan->>'side',
   'track',p.plan->>'track','method',p.plan#>>'{collaboration,strategyId}',
   'entry',p.state->'entryPrice','stop',p.plan->'stop','target',p.plan->'tp1',
   'fraction',p.plan#>'{management,tp1Fraction}','observed',p.state->'entryObservedAt',
   'missing',p.state->>'holdReason','closed',p.state->'closedAt',
   'events',(select coalesce(jsonb_agg(jsonb_build_object('kind',e.event_type,'at',e.event->'at',
      'price',e.event->'price','seen',e.created_at) order by e.version),'[]'::jsonb)
      from public.ai_opportunity_events e where e.opportunity_id=p.id
       and e.event_type in ('TP1','TP2','SL','TIMEOUT','BREAK_EVEN','DATA_GAP'))) v from published p
 ), pricing as (
  select candidate->>'sourceSymbol' symbol,count(*) total,
   count(*) filter(where admission->>'entryPrice' is not null) quoted,
   count(*) filter(where admission->>'eligible'='true') priced,
   count(*) filter(where admission->>'eligible'='true' and context_decision='APPROVE') approved
  from hashibot_private.strategy_gpt_candidates
  where created_at>=greatest(t,now()-interval '72 hours') and created_at<=now()
   and candidate->>'market'='forex'
   and candidate->>'sourceSymbol' in ('XAUUSDT','EURUSDUSDT','GBPUSDUSDT','USDJPYUSDT')
  group by 1
 ), results as (
  select a.provider venue,p.plan->>'market' market,p.plan->>'track' track,
   p.plan#>>'{collaboration,strategyId}' method,o.currency,
   coalesce(nullif(g.candidate#>>'{evidence,trigger}',''),'BASE') variant,
   count(*) closed,count(*) filter(where o.net_pnl>0) wins,count(*) filter(where o.net_pnl<0) losses,
   round(sum(o.net_pnl),4) net, round(avg(o.net_pnl),6) expectancy
  from public.connected_execution_accounts a
  join public.account_closed_provider_outcomes o on o.customer_id=a.customer_id and o.execution_account_id=a.id
  join public.crypto_account_execution_truth x on x.id=o.execution_truth_id and x.customer_id=a.customer_id
   and x.execution_account_id=a.id and x.provider=upper(a.provider) and x.environment=upper(a.environment)
  join public.ai_opportunity_plans p on p.id=x.signal_id and p.mode='PUBLISH' and p.created_at>=t
   and p.plan->>'origin'='STRATEGY_GPT' and p.plan->>'sourceSymbol'=x.symbol
  left join hashibot_private.strategy_gpt_candidates g on g.opportunity_id=p.id and g.candidate_key=p.plan#>>'{collaboration,candidateKey}'
  where a.customer_id=auth.uid() and hashibot_private.ai_demo_signal_mirror_scope(a) is not null
   and o.closed_at>=greatest(t,now()-interval '72 hours') and o.closed_at<=now() and o.net_pnl is not null
   and lower(o.provider)=a.provider and ((a.provider='bybit' and a.environment='demo' and o.source='BYBIT_CLOSED_PNL')
     or (a.provider='binance' and a.environment='testnet' and o.source='BINANCE_USER_TRADES_AND_INCOME'))
  group by 1,2,3,4,5,6
 ), deliveries as (
  select a.id,a.plan->>'market' market,min(d.first_delivered_at) sent
  from public.ai_opportunity_plans a
  join public.ai_opportunity_events e on e.opportunity_id=a.id and e.plan_hash=a.plan_hash and e.event_type='ACTIVE'
  join public.canonical_lifecycle_events c on c.event_key='ai-opportunity:'||e.id
  join public.signal_publication_work w on w.entity_id=c.id and w.customer_id is null and w.event_type='AI_OPPORTUNITY'
   and w.destination=case a.plan->>'market' when 'crypto' then 'vip_crypto' when 'forex' then 'vip_forex_gold' end
  join public.canonical_telegram_delivery_parts d on d.publication_work_id=w.id and d.message_part=0
  where a.mode='PUBLISH' and a.created_at>=greatest(t,date_trunc('day',now() at time zone 'Africa/Nairobi') at time zone 'Africa/Nairobi')
   and a.plan->>'origin'='STRATEGY_GPT' and d.first_delivered_at between a.created_at and now() and d.first_delivered_message_id is not null
  group by a.id,a.plan
 ), routes as (
  select a.provider,r.symbol,jsonb_build_object('venue',a.provider,'symbol',r.symbol,
   'active',a.runtime_control in ('START','RESUME') and a.execution_enabled and a.monitor_enabled and a.enabled,
   'market',hashibot_private.ai_market_allowed(a,r.market,r.symbol),
   'expiry',case when a.provider='bybit' then v.valid_until end,
   'recent',coalesce(c.status='TRADING' and c.last_synced_at between now()-interval '5 minutes' and now(),false)) v
  from public.connected_execution_accounts a join public.ai_opportunity_roster r on r.market='forex' and r.enabled
    and r.symbol in ('XAUUSDT','EURUSDUSDT','GBPUSDUSDT','USDJPYUSDT') and r.source_symbol=r.symbol
  left join hashibot_private.ai_bybit_permissions v on v.account_id=a.id and v.customer_id=a.customer_id
    and v.instance_id=a.execution_instance_id and v.environment=a.environment and v.symbol=r.symbol
  left join public.provider_symbol_cache c on c.provider=a.provider and c.environment=a.environment and c.symbol=r.symbol
  where a.customer_id=auth.uid() and hashibot_private.ai_demo_signal_mirror_scope(a) is not null
 )
 select jsonb_build_object('observed',now(),'started',t,'programUntil',(select valid_until from public.ai_opportunity_program where id=1),
  'stuck',coalesce((select jsonb_object_agg(q.provider,q.n) from (
     select a.provider,count(*) n from public.connected_execution_accounts a
     join public.ai_execution_reservations r on r.execution_account_id=a.id and r.customer_id=a.customer_id
     join public.account_signal_authorization_jobs j on j.decision_id=r.decision_id and j.execution_account_id=a.id
       and j.customer_id=a.customer_id and j.signal_id=r.signal_id
     where a.customer_id=auth.uid() and hashibot_private.ai_demo_signal_mirror_scope(a) is not null
       and r.state='RESERVED' and j.dispatch_state='FAILED' and j.updated_at<now()-interval '90 seconds'
     group by a.provider) q),'{}'::jsonb),
  'today',jsonb_build_object('crypto',(select count(*) from deliveries where market='crypto'),
    'forex',(select count(*) from deliveries where market='forex')),
  'pricing',coalesce((select jsonb_agg(to_jsonb(q) order by q.symbol) from pricing q),'[]'::jsonb),
  'results',coalesce((select jsonb_agg(to_jsonb(q) order by q.venue,q.market,q.track,q.method,q.variant,q.currency) from results q),'[]'::jsonb),
  'routes',coalesce((select jsonb_agg(v order by provider,symbol) from routes),'[]'::jsonb),
  'events',coalesce((select jsonb_agg(v order by sent,id) from feed),'[]'::jsonb)) into result;
 return result;
end $$;
revoke all on function public.admin_signal_operations() from public,anon,authenticated,service_role;
grant execute on function public.admin_signal_operations() to authenticated;
commit;
