# Public feed pacing and retests

Quarter-hour discovery with at least four native symbols starts outside the first nine seconds and spreads symbols by 540 ms. Recovery keeps its shorter spacing. Rate holds still apply across both public Bybit hosts. A recent book can serve comparison reads for the same symbol for one second. Approved entries and second looks request fresh quotes. The existing scan summary stores aggregate call counts, rate response category, shared quotes and second looks. It contains no credentials or account data.

A GPT-approved, unadmitted Bybit candidate just beyond the adverse edge of a valid range may get one updated quote. Only price-related holds within half the original ATR qualify. The new quote must be newer, inside the original range, and pass the same independent checks. Preserve the first receipt and the exact candidate hash. Limit the extra reads to two distinct symbols per pass and start them within the first 18 seconds of the scan with time left before expiry. There is no order retry or paid review here.

## Reproduction

Use the [November development archive](CLOSED-FRAME-REVIEW.md) and the checked-in May through July 2025 development data. From the repo root with Node 24, restore the previous release into an empty temporary directory. Optional local December candle chunks use bar362-0.json through bar362-16.json at even offsets. Each contains an array of symbol s, frame f and bars of close time in milliseconds, open, high, low, close. Exclude private data from version control.

```sh
mkdir -p .tmp/base365
git archive c6f631e956ebd7aed9ee93f3daa021ce06b776a0 supabase/functions | tar -x -C .tmp/base365
node --import tsx scripts/research/verify-additive-retests.mjs ARCHIVE base
node --import tsx scripts/research/verify-additive-retests.mjs ARCHIVE stress
node --import tsx --test tests/aiPolicy/strategyGptRuntime.test.ts
```

All 16,975 original candidates survived byte-equivalent JSON comparisons across 67,973 windows including the private December slice. Four additional intraday candidates there had no complete qualifying result. The 15-minute mean retest added 235 November and 284 May–July candidates. The hourly first retest added two and three. Detectors run only after their respective original families miss. Original candidates sort first. Scalp geometry and Forex detectors remain unchanged.

Use the next open with at least two basis points of spread or one tick, 11 bps fees, 5 bps slippage (14 under stress), and funding allowances of 1 bp or 6 bps for hourly. One trade at a time per symbol and test variant. Score stops before targets on ambiguous bars. With local gates, complete paths and managed exits the mean retest had five November paths averaging +0.135R and four May–July averaging +0.143R. The hourly variant had two in each at +0.314R and +0.166R. Sample counts are tiny, selected on development data, and exclude real GPT decisions and venue fills. No new edge is established. Excluded the weaker pivot sweep, 5-minute mean variant and 15-minute channel variant after development comparisons.

## Next worker

Compare matched quarter-hour blocks using scanner_runs.strategy_evaluation_summary and full recovered coverage. Separate prior cooldown from HTTP 429 and native 10006. Audit new trigger names separately from baseline, recheck the original range and unique opportunities, then link delivered openings to both demo projections. Check untouched future outcomes including fees before revising geometry. Keep source identities and permissions separate. Rollback restores the prior market-scanner bundle with its existing JWT setting. No schema or scheduling change.
