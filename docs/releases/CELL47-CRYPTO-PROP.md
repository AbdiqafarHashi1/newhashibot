# Cell 47 CFT protected rolling release

The selected source preset is `CFT_2STEP_V1_PROTECTED_ROLLING`. It keeps native `CFT_2STEP` Evaluation and publishes the protected rolling Funded policy as a read-only provider preview. **The current connected dispatch and deployment controls continue to own live execution.** This release contains no account migrations. [Final guard and ignition decision](https://github.com/AbdiqafarHashi1/newhashibot/blob/27882fb1b8929f4023f6f4feaf0505b2bef53c18/docs/research/crypto-prop-v2-final-20261209/README.md)

## Qualification results

On the matched $25,000 CFT replay, 10 of 20 challenges completed and all 10 had a first modeled payout. Protected rolling produced eight repeat-paying paths, seven continuous paying months and $2,688.10 in trader cash at 80%. It survived all six continuous execution stresses. The closest stress trough left $9.59 above the modeled internal static guard. The fastest alternative used 0.85% pre-payout risk, had a lower matched first-payout conversion and reduced 2024 continuous cash after applying standard CFT eligibility. [Funded comparison](https://github.com/AbdiqafarHashi1/newhashibot/blob/b81976b35d069ea2bacb952244b3037905e22dc2/docs/research/crypto-prop-v2-lifecycle-20261209/COMPARISON.md)

## Provider preview

```sh
node --import tsx scripts/execution/cell47-funded-release.ts /path/to/provider-preview.json
node --import tsx --test tests/execution/cell47FundedRelease.test.ts tests/execution/cell47Native.test.ts tests/execution/cell47Backend.database.test.mjs
```

The JSON request contains a `snapshot` and optionally a signed-direction strategy `candidate`. Supply timestamped provider balance, equity, daily opening balance, liquidatable equity, current positions and working orders. Supply booked outcomes and the entry-day ledger for the current cycle, its opening timestamp, the last completed debit when applicable, and provider eligibility. Fields and units are defined in [the release planner](../../scripts/execution/cell47-funded-release.ts). Timestamps are Unix milliseconds and `entryDays` are UTC Unix day numbers.

The planner checks the CFT waiting schedule and provider eligibility before recommending a review. It requires at least 2% net on both the booked and projected liquidation paths, retains 10% of eligible profit and preserves a 1.5% cushion above the internal guard after any projected debit. Open inventory yields a flatten-for-review preview. A flat observation with refreshed booked cash is required for payout review. An accepted completed debit is the later event that starts the next cycle and locks the current UTC month.

Funded entry previews use the 0.55% base and 0.25% protected tier, exclude C1/C6 trades above 0.12R estimated friction, and preserve the C2 runner. Within 1.25% of the internal static floor, new stop risk uses at most 25% of remaining marked headroom after reserving liability on existing stops. The final size is rounded downward against account-scoped instrument lot data. Signals are still supplied by the existing Cell 47 evaluators.

The provider preview prints advisory decisions and uses no provider credentials. Native CFT deployment needs verified 00:05 UTC balance anchors, actual fills and instrument specifications, a complete provider outcome and debit ledger, and isolated demo confirmation. CFT's standard wait is 15 traded days or 30 calendar days. [Official CFT rules](https://cryptofundtrader.com/faq/)
