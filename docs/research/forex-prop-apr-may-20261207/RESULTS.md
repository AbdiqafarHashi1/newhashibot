# Forex Prop Challenge and Funded spring transfer

The comparison starts from merged PR #281. It applies the named FTMO 2-Step Swing evaluation rules to both strategy arms. The project remains inactive, so this is an offline replay.

Neither arm qualifies. All eight evaluation accounts were still in Challenge at cutoff, with zero Challenge passes and zero Verification starts. None of the four standalone Funded runs reached the 5% research objective. Retain the two-strategy Forex lineup as the engineering benchmark and keep both arms out of paid execution.

## Stressed results at 1.5× modeled costs

| Arm | Apr 8 Challenge | May 1 Challenge | May Funded booked | Peak drawdown, Apr Challenge / May Funded |
| --- | ---: | ---: | ---: | ---: |
| Current GBPUSD and USDJPY | −1.43% · 10 trades | −1.24% · 5 trades | −0.62% · 5 trades | 2.83% / 0.72% |
| Historical seven-engine Forex and Gold | −6.38% · 31 trades | −6.58% · 20 trades | −3.39% · 24 trades | 7.90% / 4.00% |

Both Funded simulations finished flat, so booked and marked returns agree. The current scanner confirmed nine GBPUSD signals and one USDJPY signal over 54 calendar days. The broader scanner confirmed 51 total, of which 29 were Gold. Higher participation came with larger losses. The source does not substantiate the historical broker rollover schedule. The unchanged H1 USDJPY strategy still logged 782 history-invalid evaluations. Preserve the strict continuity guard until the provider supplies session metadata or native H1 candles.

The focused observer, phase reset, account and MT5 routing checks passed 35 tests. No production rules, risks or strategy settings changed. For the next worker, obtain documented broker session hours or native H1 USDJPY candles first, then replay that candidate under the same Challenge and Funded limits. Once Supabase is active and the terminal is paired, verify one complete scoped MT5 demo order lifecycle, including attached protections, restart and exit. Prop Instant remains a separate program.

## Reproduction

The [frozen protocol](PROTOCOL.md) uses the canonical scanner independently for each arm and the existing historical Prop account runner. Six Exness Raw Spread archives provided 18,123,328 bid/ask observations, aggregated into 36,277 M5 quote bars. The [receipt](receipt.json) records source URLs, archive and normalized hashes, scanner funnels, and account outcomes. Use locally verified copies when available.

```sh
python3 scripts/research/launch/acquire_exness_history.py --symbols GBPUSD,USDJPY,XAUUSD --months 2026-04,2026-05 --out .tmp/forex-prop-apr-may
node --import tsx scripts/research/launch/forex-prop-spring-transfer.ts .tmp/forex-prop-apr-may .tmp/forex-prop-apr-may/receipt.json
node --import tsx --test tests/mission2/{propCampaign,propObserver}.test.ts tests/operations/{historicalPropPolicyIsolation,automaticPropContext,mt5Routing,mt5ManagedHandoff}.test.ts
```

Use `--reuse-scanner` to repeat the cohort pass without repeating scanner discovery. Account fills, financing and intra-bar drawdown are modeled. Exness reference quotes do not establish FTMO account fills or payouts. The Funded 5% cutoff is a HashiBot research objective. [FTMO 2-Step objectives](https://ftmo.com/en/trading-objectives/) · [Exness quote archive](https://www.exness.com/tick-history/)
