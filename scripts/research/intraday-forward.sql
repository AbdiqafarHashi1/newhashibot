-- Read-only daily comparison, independent of the publishing path.
-- Replace now() with the review end if replaying a historical day.
-- Sign-adjust prices for shorts so each rule has a single implementation.
with params as (
 select floor(extract(epoch from now())*1000)::bigint cut,900000::bigint w
), candles as (
 select symbol,at_ms t,w,cut,d,d*op o,d*cl c,greatest(d*hi,d*lo) h,least(d*hi,d*lo) l
 from hashibot_private.strategy_learning_bars cross join params cross join (values(1),(-1)) side(d)
 where frame='15m' and feed='https://api.bybit.com/v5/market/kline' and not disputed
 and symbol in ('BTCUSDT','ETHUSDT','SOLUSDT','XRPUSDT','BNBUSDT','AVAXUSDT','ADAUSDT','LINKUSDT','DOGEUSDT','DOTUSDT')
 and at_ms between cut-695*w and cut
), ranges as (
 select *, greatest(h,lag(c) over s)-least(l,lag(c) over s) tr,
 lag(o) over s po,lag(c) over s pc,lag(h) over s ph,lag(l) over s pl,
 lag(c,2) over s c2,lag(c,4) over s c4,lag(t,21) over s start_t
 from candles window s as(partition by symbol,d order by t)
), metrics as materialized (
 select *,avg(tr) over(s rows 13 preceding) atr,
 max(h) over(s rows between 21 preceding and 2 preceding) ceiling,
 min(l) over(s rows between 21 preceding and 2 preceding) floor_price,
 min(l) over(s rows between 3 preceding and 1 preceding) new_lows,
 min(l) over(s rows between 8 preceding and 4 preceding) old_lows,
 avg(c) over(s rows between 8 preceding and 1 preceding) fast,
 avg(c) over(s rows between 20 preceding and 1 preceding) slow
 from ranges window s as(partition by symbol,d order by t)
), setups as (
 select m.*,name,goal,least(anchor-0.22*atr,c-1.25*atr) stop
 from metrics m cross join lateral (values
  ('SWEEP_FOLLOW',pl<floor_price and pc>floor_price and pc>po and l>pl,pl,ceiling),
  ('RISING_BASE',c>c4 and fast>slow and c>ceiling and pc<=ceiling and l<=ceiling
   and c-ceiling<=0.75*atr and pc>=ceiling-0.75*atr and c2>ceiling-1.2*atr and new_lows>old_lows,
   least(l,pl),2*ceiling-floor_price)
 ) rule(name,triggered,anchor,goal)
 where triggered and t>cut-672*w and start_t=t-21*w and atr>0 and c>o and c>(h+l)/2 and c>ph
 and goal>c and goal*d>0 and least(anchor-0.22*atr,c-1.25*atr)*d>0
), paths as (
 select x.symbol,x.t,x.d,x.name,x.goal,x.stop,x.atr,x.c,x.ph,x.ceiling,
  max(b.o) filter(where b.t=x.t+x.w) entry,
  count(b.t)=16 complete,
  min(b.t) filter(where b.l<=x.stop) sl_at,min(b.t) filter(where b.h>=x.goal) tp_at,
  (array_agg(b.o order by b.t) filter(where b.l<=x.stop))[1] stop_open,
  max(b.c) filter(where b.t=x.t+16*x.w) expiry
 from setups x left join metrics b on x.symbol=b.symbol and b.d=x.d and b.t between x.t+x.w and x.t+16*x.w
 group by x.symbol,x.t,x.d,x.name,x.goal,x.stop,x.atr,x.c,x.ph,x.ceiling
), results as (
 select *,entry>stop and entry>case when name='SWEEP_FOLLOW' then ph else ceiling end
  and entry-c<=0.5*atr and goal-entry>=entry-stop+2*cost eligible,
  (case when sl_at is not null and (tp_at is null or sl_at<=tp_at) then least(stop,stop_open)
    when tp_at is not null then goal else expiry end-entry-cost)/nullif(entry-stop+cost,0) net_r
 from paths cross join (values(19),(28)) fees(bps) cross join lateral(select abs(entry)*bps/10000 cost) f
)
select name,bps,count(*) triggers,count(*) filter(where entry is null) no_entry,
 count(*) filter(where eligible) qualified,count(*) filter(where eligible and not complete) pending_or_gap,
 count(*) filter(where eligible and complete) mature,count(distinct symbol) filter(where eligible and complete) symbols,
 count(*) filter(where eligible and complete and sl_at=tp_at) ambiguous,
 count(*) filter(where eligible and complete and net_r>0) positive,
 round(avg(net_r) filter(where eligible and complete),3) mean_r
from results group by name,bps order by name,bps;
