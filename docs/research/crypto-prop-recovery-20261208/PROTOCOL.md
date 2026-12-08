# Evaluation beta bucket and Funded risk recovery

Use the exact ten-symbol archive, E-gated C1/C2/C6 signals and exits, stressed execution costs, USD 25,000 starting equity, 8%/5% targets, 5% daily-loss limit and 10% static maximum loss from [e4a127b](../crypto-prop-ten-coin-20261208/PROTOCOL.md). Use the same 20 evaluation cohort starts with a common December 1, 2026 data boundary, 23 independent Funded months and Jan 2025–Nov 2026 continuous Funded account. Verify every input descriptor and both raw and gated signal count sets against the saved receipt.

## Evaluation

Use 1.35% Phase 1 and 1.20% Phase 2 equity-based stop risk. Keep two open positions and one per coin. Permit only one open position outside BTCUSDT and ETHUSDT, regardless of side. The BTC flash-move block and existing execution priority still apply. The beta bucket applies during evaluation in the main replay. A separate continuous sensitivity extends it to Funded. The existing hourly daily-limit proxy is retained. No earlier entry breaker or forced daily flatten is added. Sequential losses and gap execution can exceed the sum of intended concurrent stop-risk budgets.

## Funded

Use 0.65% base risk. Reduce to 0.40% on a fresh observation crossing below 96.5% of the post-withdrawal equity high-water mark. Restore normal risk on a marked recovery to at least 98.5% of that high-water mark or after two consecutive net-positive, fully closed positions during the reduced-risk episode. Add any C2 partial exit to the corresponding position's total and count it only when the runner closes. A zero or losing completed trade interrupts a streak. Existing positions retain their original size. A two-win reset requires an observation back at or above 96.5% before a fresh drawdown can trigger another reduction.

Mid-month, trigger the lock on a closed balance of $26,000 or greater. Flatten, recheck the qualifying balance and withdraw the resulting excess over $25,000. At a month-end only, trigger on booked profit of at least $562.50 for the closing month, then flatten, recheck and withdraw that month's closed profit. Preserve one successful payout per month, the floor check after withdrawal and the modeled 80%/90% share scenarios. Model eligibility and fees as in the prior receipt. Withdrawals reduce the high-water mark by the gross debit, with the remaining balance as its minimum.

## Controls and receipt

Compare the full replay directly against the frozen e4a127b results. Isolate evaluation sizing with the beta bucket disabled. Also pair the requested evaluation rules with the old Funded rules to measure Challenge-origin outcomes without changing Funded behavior. Isolate the Funded throttle on 23 standalone months and the continuous account by using its dynamic recovery with the prior liquidatable-P&L payout policy. Show the effect of extending the bucket to Funded on the continuous path. Size distributions count filled entries by target risk. The old ledger contains no leverage-clipped fills. Cohort starts overlap and the historical results describe those specific paths.

Run `python3 scripts/research/mission1/crypto_prop_recovery.py` from the repository root. The Challenge ledger follows evaluation order. The Funded ledger contains the 23 standalone cases and then the continuous case.
