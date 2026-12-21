# 21 December 2026 · Demo coverage and strategy research

## What the release can change

Both owner demos retain their existing sizing, stop and target logic, account and eligibility checks. Nothing here grants trading authority. No backfill of orders, credential changes or new signal quota. No change to customer execution. The current deterministic families remain the only live scanner triggers. The existing shared GPT review gains scoped comparisons, shorter evidence references and separate research choices. Research choices have no path to signals, orders or account permissions.

At the 08:23 EAT review, 11 delivered crypto VIP openings over the preceding day had six verified Bybit fills and five Binance fills. Two filled on both, seven on one and two on neither. Four misses after authorization preceded the earlier capacity repair. No stranded reservations were visible at recheck. The latest BTC swing hit the internal funding ceiling on Binance before submission. These figures include earlier releases and are a baseline only.

## Delivery protocol

* For the approved Binance testnet mirror, check two actual settlements and the next native funding timestamp on the same contract. Validate recency, phase and consecutive spacing at authorization and again before dispatch. Missing or contradictory data keeps hourly budgeting. The ceiling stays in place. A fixture at 1 bp with a next payment in three hours and 48 hours remaining moved from 46 to 6 bp on verified eight-hour spacing. Future exchange schedule changes remain possible.
* Reuse the signal's Bybit book. Start public Binance demo reads while obtaining it, only in an eligible commercial publishing pass. Allow up to 40 ms additional wait for a quote with time left. Reuse only valid matching testnet filters within 60 seconds. SOURCE_BOOK identifies the original book, IN_RANGE checks only the executable quote side and FRESH describes a recent monitor receipt. No status guarantees executable size, approval, protection or fill. Signed account refresh stays in the authorized execution path. A missing sandbox cannot veto a valid VIP publication. Never reuse a quote as a later entry.
* On aligned quarter-hour and hourly boundaries, roll complete native lower frames from the same symbol using validated overlaps. Keep cooldowns, licensed recovery paths and five-minute cadence. The 14-symbol fixture reduced hourly candle requests from 22 to 14, quarter-hour from 18 to 14 with 2,520 bars retained. Measure production throttling separately.
* For every VIP entry inspect hashibot_private.owner_demo_delivery_v1 and private candidate admission.preflight by opportunity_id. Compare first confirmed Telegram delivery, decision, dispatch, fill and protection. Group by opportunity and report two, one and zero filled over all delivered openings. Show missing jobs, reasons, authorized fill fraction, median and p95 latency, plus fill and protection latency separately. Count incomplete evidence as unknown. A 98% target needs prospective measurement, with raw intersection visible alongside eligible coverage. No replays.

## Research protocol

[Development replay, sources and reproduction](../research/STRATEGY-LAB-REPLAY.md) covers the 15 methods and seven market periods. Keep all methods paper only. Historical results, daily modeled outcomes and authenticated provider fills are three different measurements.

One scheduled review still covers all in-scope charts. Numeric chart references resolve against the original hash-bound observations and symbol. Invalid citations fail closed. Existing setup permissions retain the track, side, family and exact combination checks. The new ideas field allows a directional breakout, pullback or reclaim per cited enabled horizon including FX and gold, even on a held setup. Only committed matching runs can contribute. No extra paid calls or model training. The previous view and daily aggregate evidence remain optional, bounded and free of user data.

Freeze the rule or GPT proposal and levels on receipt. Use the first full five-minute open strictly following capture, at least 19 bp modeled friction (28 for swing), larger when supported by book and funding evidence. Require one net unit of reward per unit risk after costs at reference and again at open. Require 12, 48 or 576 complete five-minute bars, respectively. Resolve simultaneous stop and target against the proposal, charge adverse stop gaps and mark missing data or no fill separately. Prices for this study are a native Bybit scenario including the FX and gold instruments. Do not substitute spot forex fills, other exchange candles or the historical replay's different costs. Observations can overlap. No promotion, forced quota or statistically independent performance claim.

## Release checks and next worker

Run targeted policy, runtime, database, demo and operations tests, the AI execution type check, edge bundle verification and the replay self-test. Compare base bundles before deployment. Apply the four 053000 through 053300 migrations in order. Update binance-testnet-execution, account-signal-authorization and market-scanner with the existing authorization settings. Verify the synced GitHub deployment receipt, Netlify, Bolt and public domain. For rollback restore the previous three bundles in reverse order, keep the private evidence, and restore the previous funding validator if needed. Do not replay any historical entries.

After the normal nightly learning refresh run the following once with the existing private review. It is idempotent at the Nairobi midnight cutoff.

```sql
select hashibot_private.refresh_strategy_lab();
select cutoff,summary from hashibot_private.strategy_lab_daily order by cutoff desc limit 2;
select origin,frame,method,regime,variant,session,count(*) proposals,
 count(net_r) scored,count(*) filter(where net_r>0) wins,
 round(avg(net_r),3) mean_r,count(*) filter(where result='GAP') gaps,
 count(*) filter(where result='NO_FILL') no_fill,count(*) filter(where z.trial_id is null) pending
from hashibot_private.strategy_lab_trials t
left join hashibot_private.strategy_lab_results z on t.id=z.trial_id
where received_at>=now()-interval '28 days' group by 1,2,3,4,5,6;
```

Check the first natural model receipt for chart coverage, memory rows, reviewed symbols, latency, cost and refresh errors. Check the first new burst on both demos through verified protection and subsequent reductions. Investigate unmatched entries by reason without relaxing safety checks. Compare approved, GPT-held and locally held paths separately. Require independent forward periods, coverage of each instrument/session, adverse cost stress and sensitivity to the best day before a new strategy decision. Track loss clustering, drawdown and signal count. No automatic change based on one day.
