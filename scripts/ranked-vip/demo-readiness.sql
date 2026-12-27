-- Private read-only diagnostic. No identifiers, credentials or order actions.
-- Cache coverage is a hint only. The venue must validate the current instrument.
with demo as (
 select a.* from public.connected_execution_accounts a
 where hashibot_private.ai_demo_signal_mirror_scope(a) is not null
 and ((a.provider='bybit' and a.environment='demo') or (a.provider='binance' and a.environment='testnet'))
), target as (
 select a.provider,a.environment,r.symbol,a.enabled and a.execution_enabled and a.monitor_enabled and
   a.runtime_control in ('START','RESUME') as running,
   hashibot_private.ai_market_allowed(a,r.market,r.symbol) as current_account_market,
   v.valid_until as bybit_permission_until,
   c.status as cached_status,c.last_synced_at as cached_at,
   c.last_synced_at between now()-interval '5 minutes' and now() and c.status='TRADING' as recent_cache
 from demo a join public.ai_opportunity_roster r on r.enabled and r.market='forex'
   and r.symbol=r.source_symbol and r.symbol in ('XAUUSDT','EURUSDUSDT','GBPUSDUSDT','USDJPYUSDT')
 left join hashibot_private.ai_bybit_permissions v on a.provider='bybit' and v.account_id=a.id and v.customer_id=a.customer_id
   and v.instance_id=a.execution_instance_id and v.environment=a.environment and v.symbol=r.symbol
 left join public.provider_symbol_cache c on c.symbol=r.symbol and c.provider=a.provider and c.environment=a.environment
)
select now() as observed,*,case
 when running is not true then 'MONITOR_OR_ACCOUNT_PAUSED'
 when provider='bybit' and bybit_permission_until is null then 'BYBIT_EVIDENCE_MISSING'
 when provider='bybit' and bybit_permission_until<=now() then 'BYBIT_EVIDENCE_EXPIRED'
 when provider='bybit' and current_account_market is not true then 'BYBIT_SELECTION_REQUIRED'
 when recent_cache is not true then 'NATIVE_RULE_LOOKUP_REQUIRED'
 else 'CHECK_CURRENT_VENUE_AND_ACCOUNT' end as next_check
from target order by provider,symbol;
