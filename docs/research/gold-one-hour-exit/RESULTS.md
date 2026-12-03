# Gold M15 first-hour exit: development result

Used 6,591,051 September and 5,910,062 October Exness quote ticks. Both months used unchanged entry evaluators. October baseline trade receipts, cash, floating drawdown and PF matched the previously published baseline exactly for both cost scenarios and both strategy IDs. All new cash paths reconciled to their individual receipts.

At the fixed $25,000 modeled profile, stressed results before financing and subscription:

| Month / strategy | Original return | New exit return | Original → new floating DD | Original → new closes |
| --- | ---: | ---: | ---: | ---: |
| September momentum | -4.20% | -4.47% | 10.49% → 11.47% | 25 → 27 |
| October momentum | +3.70% | +4.80% | 7.21% → 7.59% | 32 → 35 |
| September band reentry | -2.05% | -2.50% | 7.51% → 6.00% | 14 → 17 |
| October band reentry | +6.22% | +7.05% | 6.45% → 5.80% | 10 → 11 |

Band reentry in September went from -2.06% to +1.62% at base costs but still lost more under stress. Band October improved under both cost cases; not enough to accept a consistency trade-off in September. Neither proposed exit earned promotion. Keep the original Gold variants as comparison candidates, not qualified portfolios. No Turbo or Prop inference. Both months are development, and modeling does not include actual swap or broker outcomes.

Run `python3 scripts/research/gold-turbo/native_gold_hour_exit.py /path/to/verified-archives /path/to/tsx/dist/loader.mjs /path/to/output.json` from repository root. The [compressed receipt](receipts.json.gz) includes base and stress, after an illustrative $100 monthly fee before financing, active days, exact input hashes, and paths for all trades. [Frozen protocol](PROTOCOL.md).
