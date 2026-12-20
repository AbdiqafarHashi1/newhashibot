# Earlier crypto pullbacks and feed recovery

The existing 5m detectors retain priority. An extra crypto trend pullback checks for an earlier turn in the direction of both the hourly move and the preceding nine versus 21 closes. It requires a partial retracement and a directional close in the outer 40% of the trigger. Its unchanged target is the prior two-hour extreme. Its stop covers the three-bar invalidation, ordinary volatility buffer and mean true range of ten nonoverlapping 15-minute periods ending at the signal close. This is a rolling window of closed 5m bars, independent of wall-clock quarter hours. No common shift applies to existing trades. Before a new candidate can spend a quote, the close must leave room for at least two fee and slippage reserves to the stop and that distance plus two more reserves to the target. Actual costs, native validation, exact model permission, confirmation and expiry still apply.

The original detector can now receive a second look on a cost-only spread miss when a one-tick spread could work. A worse price cannot repair the miss. Reuse the bounded two-symbol allowance and require a newer valid native quote inside the original bounds. The initial decision is retained. There is no new timer, paid refresh, provider order retry, account or sizing change.

## Evidence and reproduction

The [November archive](CLOSED-FRAME-REVIEW.md) contains DOGE for 5m. The optional private input uses one market367-SYMBOL.json for each roster crypto contract, containing ascending arrays of close time in milliseconds, open, high, low, close. Use only undisputed 5m records of the native Bybit feed from strategy_learning_bars with close times between 1797646200000 and 1797750600000 inclusive. Do not commit private data.

```sh
mkdir -p .tmp/base366
git archive 58def689418321583698ea6f7b1524fa3ee89e86 supabase/functions | tar -x -C .tmp/base366
node --import tsx scripts/research/verify-scalp-pullback.mjs ARCHIVE base LOCAL_DIRECTORY
node --import tsx scripts/research/verify-scalp-pullback.mjs ARCHIVE stress LOCAL_DIRECTORY
node --import tsx --test tests/aiPolicy/strategyGptRuntime.test.ts
```

This comparison uses 10,237 windows, 2,323 unchanged original candidates including their exact spacing and 17 additional candidates. Use a next-open scenario with at least one tick or 2 bps of spread, 11 bps fees, 1 bp funding and 5 or 10 bps slippage. Stop first on ambiguous bars, one position per asset within the additional arm. Nine November paths averaged −0.010R at base costs and −0.056R under stress. One December path scored +0.349R and +0.258R. These are selected development cases after comparing wider stops, sweeps, channel breaks and early pullbacks. They neither measure GPT approvals and provider fills nor establish profitability. A flat half-ATR increase did not recover any of the first 40 comparable prospective quotes and stays comparison-only.

## Recovery scope and next worker

When the program and both commercial receipts permit, a temporary primary failure can trigger a public Binance USD-M scan of only the affected supported crypto contracts. Use a single exchange info request and a bounded 5m history per contract, discarding the forming bar before reconstructing due frames. The backup writes health and a same-slot ordering hint. Never reuse secondary prices, quotes or GPT decisions for a Bybit plan. A missing or expired receipt, access denial or backup cooldown blocks this path. A new five-minute slot discards priority. No new account or executable Binance-origin authority is granted.

Compare natural outages in scanner_runs.strategy_evaluation_summary with the subsequent native recovery. Verify alerts against original native evidence and both demo projections. Score EARLY_SCALP_PULLBACK separately using later eligible outcomes net of costs, including all losers. Revisit the variant if it cannot sustain positive forward expectancy. Roll back by restoring the previous market-scanner bundle with the original JWT setting.
