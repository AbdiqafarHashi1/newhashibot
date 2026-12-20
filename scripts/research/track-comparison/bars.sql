-- Owner review. Substitute one roster symbol and the EAT day-end timestamp.
-- Collect these rows as a JSON array, without private order or customer data.
with settings as (
 select 'BTCUSDT'::text instrument, timestamptz '2026-12-20 00:00:00+03' cutoff
)
select symbol,frame,jsonb_agg(jsonb_build_array(at_ms,op,hi,lo,cl) order by at_ms) bars
from hashibot_private.strategy_learning_bars b cross join settings s
where symbol=s.instrument and feed='https://api.bybit.com/v5/market/kline'
 and not disputed and frame in ('5m','15m','1h')
 and at_ms between extract(epoch from cutoff-interval '5 days')*1000 and extract(epoch from cutoff)*1000
group by symbol,frame order by symbol,frame;
