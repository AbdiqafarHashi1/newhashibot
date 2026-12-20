-- Private development capture. Export each result as JSON, keeping all receipts
-- and candles outside git. Chunk sizes only affect transport.
select s.source_symbol s,
 s.market m,
 s.track k,
 s.family f,
 s.dir d,
 s.t,
 s.horizon h,
 s.width_ms w,
 s.entry e,
 s.boundary b,
 s.stop sl,
 s.target tp,
 s.cost c,
 s.atr a,
 s.price_pass p,
 s.local_reason l,
 s.gpt g,
 s.opportunity_id is not null ok,
 s.context_reason like 'STRATEGY_CONTEXT_MISSING%' missing,
 s.quote_ms q, c.candidate#>>'{evidence,trigger}' trig,c.candidate#>>'{evidence,sweepAt}' delayed, c.admission#>>'{evidence,quote,tickSize}' tick,c.candidate->>'referenceEntry' ref, c.candidate#>>'{evidence,sweepPrice}' sweep, c.candidate#>>'{evidence,rangeHigh}' rh,c.candidate#>>'{evidence,rangeLow}' rl, c.outcome->>'result' res
from hashibot_private.strategy_learning_samples s
join hashibot_private.strategy_gpt_candidates c using(candidate_key)
where s.created_at<'2026-12-20 07:55+00' order by s.created_at,
 s.candidate_key;

select symbol s,frame f,jsonb_agg(jsonb_build_array(at_ms,op,hi,lo,cl) order by at_ms) bars
from hashibot_private.strategy_learning_bars
where not disputed and feed='https://api.bybit.com/v5/market/kline' and at_ms<=extract(epoch from timestamptz '2026-12-20 07:55+00')*1000 group by 1,2 order by 1,2;
