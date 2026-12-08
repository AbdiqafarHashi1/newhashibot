# BTC volatility gate and closed-loss cooldown

## Matched inputs

Use all 790 verified inputs from [f7b7b40](../crypto-prop-recovery-20261208/PROTOCOL.md), its E-gated C1/C2/C6 signals, costs, exits, flash-move guard and provider-rule proxies. Use its exact 20 evaluation starts with an unlimited horizon through November 2026, 23 independently capitalized Funded months and one continuous Funded account. Keep two portfolio slots, a limit of one position per coin, and at most one position outside BTCUSDT and ETHUSDT in both evaluation and Funded stages.

## Entry and cash rules

At every eligible decision hour, require BTC's last confirmed UTC Daily ADX(14) ≥ 20 and the last confirmed BTC 4H Wilder ATR(14) strictly greater than its 30-period SMA. The SMA includes the just-confirmed ATR. An unavailable or failing input blocks entries. If open inventory crosses into an ineligible regime, close it at the next observed hourly opening, after resting stop or target orders are processed. Use the same stressed market-fill costs. The entry-only control retains open positions and their normal management.

After three consecutive net losing positions have fully closed, pause new entries for 48 hours. Do not split a C2 position into two outcomes because of its partial target. Add fees and funding to the net outcome. A flat or winning trade resets the streak. Closing an existing position and Funded withdrawal processing remain available during a cooldown. A fresh evaluation stage or Funded account resets the prior stage's cooldown.

## Equity and withdrawal rules

Use 1.50% Phase 1 and 1.35% Phase 2 risk, with 8% and 5% targets. Retain the hourly approximation of the 5% daily and 10% static loss limits. In Funded use 0.55%, with 0.25% triggered by observed equity strictly below $24,100 and restored only on an opening or closing mark strictly above $24,600. No existing order changes its size. The absolute thresholds are the requested new schedule. The earlier zero post-pass breach result came from pairing the prior evaluation with the older Funded control, which used different risk and withdrawal rules.

Mid-month, flatten and withdraw the post-flatten excess over $25,000 once closed equity qualifies at +4.00%. At month-end, flatten only if booked cycle profit is at least +2.00%, recheck after flattening and debit that month's profit if the resulting balance clears the static floor. Retain one modeled payout per month, and report 80% and 90% cash shares. Provider payout waiting periods remain outside this research model.

## Controls

Replay four matched controls to separate entry filtering, forced cash exits and the 48-hour pause. The entry-only control keeps the gate and pause. Two controls each remove only the macro gate or the pause, and a fourth removes both. All controls retain the new sizing, payout rules and beta-bucket scope. Reproduce the saved Phase 1 static breaches and continuous Funded static breach with the prior engine to identify the exact observing hourly step and evaluate the proposed gate using only information available at its opening.

Run `python3 scripts/research/mission1/crypto_prop_regime.py`. The Challenge ledger follows the 20 cohort starts. The Funded ledger contains the 23 independent months followed by the continuous account.
