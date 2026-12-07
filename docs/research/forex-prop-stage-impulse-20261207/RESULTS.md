# Forex Prop stage-based risk and Session Impulse Pullback

Tested April–October 2026 on 64,861,196 native bid/ask observations across 21 Exness Raw Spread archives, plus six February–March warmup archives. Cost stress was 1.5× commission, market/stop slippage and carry reserve, with the native spread preserved. The report compares the new impulse alone, the impulse plus eligible cached legacy signals, and one same-signal sensitivity with risk applied to total equity. This is a historical replay on already-used months.

## Challenge completion

Each comparison uses the same 20 dated starts for both targets. Phase 1 uses 1.25% risk, a 2.2R target and break-even at 1.5R. Phase 2 uses 1.00% risk, a 2.0R target and break-even at 1.3R. Risk is a ceiling and rounds down for costs and lot constraints. No partial exits were used.

| Lineup and sizing | 8% Phase 1 passed | Median days to 8% Phase 1 | 10% Phase 1 passed | Median days to 10% Phase 1 | Full Challenge passes per profile |
| --- | ---: | ---: | ---: | ---: | ---: |
| Impulse, risk on allocated capital | 0/20 | — | 0/20 | — | 0/20 |
| Impulse plus legacy, risk on allocated capital | 0/20 | — | 0/20 | — | 0/20 |
| Impulse plus legacy, risk on total equity with weighted margin limits | 8/20 | 58.0 | 8/20 | 58.8 | 0/20 |

The total-equity sensitivity's Phase 1 completions clustered on **July 1–2**. They represent overlapping exposure to the same period. Its Verification endings were **−7.22% to −5.80%** under the 8%/5% profile and **−6.32%** under 10%/5%. The allocated-capital combined lineup's strongest Phase 1 ending was **+1.37%**. Median time for a full Challenge pass and time to first Challenge-origin payout are unobserved. No simulated account reached a firm loss limit; the worst conservative observed peak-to-trough drawdowns were 5.11%, 5.81% and 8.75% by lineup.

## Funded and Instant monthly results

These are booked trading returns on separate $25,000 starts. Funded uses 0.50% risk and 1.8R with the +5.05% closed-profit flatten and pause. Instant uses 0.45% risk and 1.5R with a +1.10% UTC daily guard. Its monthly target is +5.00% gross. At the modeled 90% share, a +5.00% eligible claim would pay $1,125 before charges, with a claimed amount subject to the separate consistency and loss-floor checks.

| Month | Funded, combined with allocated risk | Funded, combined with total-equity risk | Instant, impulse only | Instant, combined with allocated risk | Instant, combined with total-equity risk | Eligible payout, all runs |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| April | 0.00% | 0.00% | 0.00% | 0.00% | 0.00% | $0 |
| May | −0.15% | −0.69% | −0.19% | −0.11% | −0.48% | $0 |
| June | +0.71% | +1.32% | −0.28% | +0.43% | +0.51% | $0 |
| July | +0.06% | +0.33% | +0.20% | +0.63% | +1.45% | $0 |
| August | −1.10% | −2.33% | −0.43% | +0.04% | −0.92% | $0 |
| September | −1.38% | −2.38% | −1.28% | −1.63% | −4.28% | $0 |
| October | 0.00% | 0.00% | 0.00% | 0.00% | 0.00% | $0 |

The Funded lock triggered in **0 of 21 independent monthly scenarios** across all three lineups. On the continuous April–October Instant accounts, the impulse-only, allocated-capital combined and total-equity combined cases finished **−1.92%, −0.67% and −3.68% booked**, respectively. They recorded no request or cash receipt. The daily-cap budget recorded zero realized overshoots. The USD/JPY quote conversion, conservative M5 execution ordering, unverified historical high-impact news restrictions and absent broker account confirmations remain relevant limitations.

The requested gates yielded 89 raw impulse setups during the evaluation months, including 40 in September. April and October had zero eligible impulse setups. On the April 1 strict Challenge, 42 of 72 placed impulse orders filled, and there were 29 initial stops, ten targets and three exits at the moved stop. The September losses persisted under every lineup. The Phase 1 result under full-account risk is research evidence for that earlier July path. Leave the new portfolio, sizing and Instant configuration in research.

## Reproduction

Use the [prior April–October quote and scanner preparation](../forex-prop-redesign-20261207/RESULTS.md#reproduction-and-scope) for the cached XAUUSD/USDJPY evaluation quotes and the two frozen legacy scanner files. Use the [original April–May scanner instructions](../forex-prop-apr-may-20261207/RESULTS.md) for the legacy file named `HISTORICAL_FX_GOLD-scanner.json`. Download only missing sources. The [protocol](PROTOCOL.md) fixes the start dates, sizing, holding and cost assumptions. The [receipt](receipt.json.gz) contains dates, quote archive digests, orders, fills, trades, stage events, monthly results and modeled payout fields for 165 scenarios.

```sh
python3 scripts/research/launch/acquire_exness_history.py --symbols GBPJPY \
  --months 2026-02,2026-03,2026-04,2026-05,2026-06,2026-07,2026-08,2026-09,2026-10 \
  --out .tmp/prop-redesign/GBPJPY
python3 scripts/research/launch/acquire_exness_history.py --symbols XAUUSD,USDJPY \
  --months 2026-02,2026-03 --out .tmp/prop-redesign/stage-warmup
python3 scripts/research/launch/forex_prop_redesign_campaign.py --stage-impulse
PYTHONPATH=scripts/research/launch python3 -m unittest -v \
  test_forex_prop_stage_campaign test_forex_prop_redesign_campaign
(cd research/ftmo-instant && python3 -m unittest -v)
```
