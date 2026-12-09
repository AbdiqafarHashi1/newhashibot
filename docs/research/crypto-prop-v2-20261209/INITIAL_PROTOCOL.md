# Cell 47 V2 isolated research — execution status

Base: `c8a3105521cce8b0a192466414a8b110d393adec`. V1 and all runtime paths remain unchanged. Research-only, no provider writes.

## Verified pinned receipt extraction

The gzip Cell 47 ceiling receipt (blob `a8977750d15087682a7791ae87e0426197533ac0`) was decoded with CRC and length checks. It reports 790 inputs and Cell 47 as the promoted cell. The original ceiling sweep verifies that the equity-ramp receipt's independent and continuous Funded paths are identical to the retained Funded control. The latter gzip receipt (blob `da1bbcb0b431c2abef2319c352c7df6513d631e3`) was also decoded with CRC and length checks; its month-end data is preserved in [PINNED_FUNDED_EXTRACT.json](PINNED_FUNDED_EXTRACT.json).

| Evaluation measure | Pinned V1 |
|---|---:|
| Phase 1 | 15/20 |
| Phase 2 conditional completion | 10/15 |
| Full passes | 10/20 |
| Median full-pass days | 39.8125 |
| Strictly under 30 days | 4/20 |
| First modeled payout among passed | 10/10 |
| Failed before pass: Phase 1 internal static guard | 5 |
| Failed before pass: Phase 2 internal static guard | 5 |
| Pre-pass modeled firm breaches | 0 |
| Post-pass modeled firm breaches | 0 |
| Post-pass internal static guard stops | 1 |
| 2025 start cohorts | 5/12 |
| 2026 start cohorts | 5/8 |

Failed Phase 1 starts: 2025-03-01, 2025-04-01, 2025-05-01, 2025-06-01, 2025-12-01.
Failed Phase 2 starts: 2025-01-01, 2025-02-01, 2026-01-01, 2026-02-01, 2026-05-01.
All ten failed evaluations stopped at the internal static guard.

### Funded observations

- Standalone payout months: 8/23; standalone modeled cash at 80%: $6,629.32.
- Continuous payout months: 3/23; continuous modeled cash at 80%: $1,849.1292932757063.
- Continuous marked end equity: $23,173.403571029452; minimum equity: $23,021.322241783808; marked drawdown: 6.6139302571%; no failure.
- Continuous payout months: 2025-02, 2025-07 and 2026-11. Cash at 80%: $883.67, $440.28 and $525.18 respectively.
- Six nonpaying standalone months had positive booked return. Only March 2026 (+1.977302%) was between the proposed 1.50% and original 2.00% month-end thresholds. This is a candidate, not a guaranteed incremental payout; flatten costs, open inventory and eligibility must be checked.
- No nonpaying continuous month booked at least +1.50%. A month-end threshold change alone has no direct historical candidate on the frozen continuous ledger.
- CFT internal guard is $22,875. Adding $375 reserve gives a minimum post-debit balance of $23,250. At the observed November 2026 payout the end equity was $23,173.40, $76.60 below the proposed reserve. The last observed gross debit of $656.48 would have been screened under that reserve on the unchanged historical path. Do not assume that extra payout count and reserve protection are aligned.
- Raising protected risk from 0.25% to 0.38% is a 52% increase, and simultaneously moving to a post-withdrawal high-water reference changes throttle timing. Test this separately from reserve protection; do not assume survival.

## What the compact receipts cannot show

The ceiling receipt has cohort outcomes and aggregate metrics, not per-position MFE/MAE, stage equity paths, per-bar signal contention or intra-month peaks. The equity-ramp receipt retains monthly totals and ending equity, not hourly observations. Near misses, synchronized hourly peaks and excursion counts therefore require a fresh deterministic replay of the *same* pinned archives. No missing telemetry is inferred from month-end balances.

## Implemented research harness

`scripts/research/mission1/crypto_prop_v2.py` subclasses the pinned CeilingCampaign. It reproduces exact V1 cohort metrics and compact Funded receipts before proceeding. It rejects any change to the 790 input manifests or raw/gated signal counts. All variants use C1/C2/C6, ten symbols, existing beta bucket, two slots, same costs, and existing guard/cooldown rules.

| Ablation | Changes |
|---|---|
| V1 | No behavior changes, telemetry only |
| E1 | Deterministic ranking of existing candidates, prior closed BTC/asset prices, prior settled funding, prior closed trade evidence; no added signals |
| E4_exit | Additional hourly opening net liquidation target check; original hourly close check preserved |
| E4_size | Cap risk when remaining target is <=1.5% of starting capital, use cost-adjusted reachable reward and fixed 5bp execution buffer |
| Eval_V2 | E1 + E4_exit + E4_size |
| F2_roll | Rolling 2.5%/1.75% and 3.5%/2.5% floors; 4% monthly hard harvest, preserve V1 hard harvest |
| F2_month_end | 1.5% month-end threshold |
| F4_reserve | $375 reserve above internal guard; full requested debit is screened if post-debit balance would be insufficient |
| F4_throttle | 0.38% reduced risk; 3.5% trigger and 1.5% recovery from withdrawal-adjusted peak |
| Funded_V2 | All four Funded changes |
| Combined_V2 | All Evaluation and Funded changes |

Design choices: equal-weight clipped ranking components, zero-gross-R prior with 20 pseudo-observations, prior fully closed trades only; conservative runner target sizing credits half at 1.5R and half at entry-price exit net of costs. The month-start reference is executable liquidation value; monthly peaks are adjusted for gross debits. A rolling trigger may flatten and lock without payment if actual closed profits or reserve checks fail. The V1 hard booked-balance harvest remains in place. Hourly OHLC cannot prove simultaneous intrabar highs across positions. The original replay already checks net liquidation at hourly closes, so E4 adds opening observations rather than claiming a nonexistent V1 defect. CFT's pinned replay specifies no minimum trading-day count; a nonzero CLI override is an explicit unverified sensitivity, not provider qualification.

## Attribution table: execution status

| Metric | V1 pinned | Eval V2 | Funded V2 | Combined V2 |
|---|---:|---|---|---|
| Full challenge passes | 10/20 | Not measured | Not measured | Not measured |
| Median full-pass days | 39.8125 | Not measured | Not measured | Not measured |
| Under 30 days | 4/20 | Not measured | Not measured | Not measured |
| Standalone payout months | 8/23 | Not measured | Not measured | Not measured |
| Continuous payout months | 3/23 | Not measured | Not measured | Not measured |
| Continuous cash at 80% | $1,849.13 | Not measured | Not measured | Not measured |
| Continuous ending equity | $23,173.40 | Not measured | Not measured | Not measured |
| Post-pass firm breaches | 0 | Not measured | Not measured | Not measured |

No promotion is authorized. The harness emits an attribution table, detailed position and monthly observation ledgers, year-split results and explicit research-only gates after successful execution. A 12/20 result and sub-30-day median are evaluation targets, not guaranteed performance. The reused 2025/2026 split is a locked historical comparison, not genuinely untouched validation data; overlapping cohorts and prior development prevent a fresh out-of-sample claim.

## Reproduce from a real repository checkout

Reuse the checksum-verified archive cache at `.tmp/crypto-prop-2step`. Only if missing, restore the original archives using the existing downloader and verify the pinned input hashes. The local chat runtime has no GitHub checkout, network access or pinned market archive cache, so the following commands were not run there.

```sh
PYTHONPATH=scripts/research/mission1 python3 -m unittest discover -s scripts/research/mission1 -p 'test_*.py'
PYTHONPATH=scripts/research/mission1 python3 scripts/research/mission1/crypto_prop_v2.py --diagnostics-only
PYTHONPATH=scripts/research/mission1 python3 scripts/research/mission1/crypto_prop_v2.py
npm run typecheck
node --import tsx --test tests/research/*.test.ts
```

Also run the existing Mission 1 execution/provider and parity suites as defined by the repository. The actual Python and TypeScript regression results and V2 replay measurements are outstanding; the draft is not merge-ready. No claim of qualification, full test pass, or deployment is made.
