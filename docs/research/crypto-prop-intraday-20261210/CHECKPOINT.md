# Crypto Prop Evaluation — paused at the owner's request

**Qualification is open. Cell 47 V1 is the offline Evaluation control.** The target is at least 70% of all starts clearing both the 8% and 5% phases, with a strict majority finishing within 30 days. The preserved research tested $25,000 accounts, includes failures and unresolved purchases in each denominator, and uses staggered, overlapping development starts.

| Strategy | Benchmark base, 116 starts | Benchmark stressed, 116 | Earlier base, 37 starts | Earlier stressed, 37 |
|---|---:|---:|---:|---:|
| Routed shock with half the available stop budget | 97 / 5 | 99 / 3 | 8 / 2 | 7 / 1 |
| Guarded Cell 47 V2 plus four-hour pullback | 41 / 25 | 37 / 18 | 13 / 8 | 11 / 9 |
| BNB breakout plus first-day launch short | 23 / 0 | 4 / 0 | 11 / 0 | 11 / 0 |

Each cell gives **all full completions / full completions by day 30**. The required counts were 82 / 59 and 26 / 19. Eight adaptive alternatives also missed the adoption criteria. [Full account scores](../crypto-prop-evaluation-20261210/README.md) · [Standalone and combined results](../crypto-prop-standalone-20261210/README.md)

## Preserved standalone candidates

One R is $250 of intended initial stop risk. Both candidates earned positive net cash at both cost schedules in all three periods. Removing each candidate's best month made its return negative in each period.

| Strategy | 2024 stressed R (trades) | 2025 stressed R (trades) | 2026 stressed R (trades) |
|---|---:|---:|---:|
| BNB 55-day breakout with 20-day trailing exit | +5.69 (5) | +2.98 (6) | +2.77 (8) |
| Short a newly listed liquid perpetual after 24 hours when an established cash market exists | +4.29 (37) | +2.95 (49) | +0.69 (7) |

The combined account's median first month contained three trades in the benchmark and two earlier. The older BNB extension earned +66.68R under stress, including one +73.13R trade. The third-day launch fade earned +21.99R stressed in 2025 but lost 0.40R at base costs in the earlier transfer. The fixing reversal lost on both assets in its 19-trade pilot. All completed nominations, failed screens, ledgers, controls and implementations are retained. [BNB implementation](../../../scripts/research/evaluation_followup/slow_and_rates.py) · [Launch implementation](../../../scripts/research/evaluation_followup/listing_study.py) · [Negative register](../EXPERIMENT-REGISTRY.md) · [Original Mission A trials](../commercial-A-20261209/trial-register.csv)

## Execution and provider limitations

The existing native operator supports gated phase progression, risk checks and offline order drafts. Published Crypto Fund Trader terms prohibit third-party strategies marketed to pass evaluations. Commercial permission, the provider's tradable symbols and lot sizes, executable quotes and fills, exact 00:05 UTC balance anchors and provider-issued phase receipts remain outstanding. Public exchange simulations and fixture tests cannot certify a provider account. The sealed confirmation period stays with Mission F. [Provider findings](../commercial-foundation/PROVIDERS.md) · [Native operator and outstanding evidence](../crypto-prop-evaluation-20261210/CHECKPOINT.md#exact-continuation-checkpoint)

## Exact continuation point

PR 288 uses `research/commercial-A`. The last scored research commit is `9f4e71b8eef76e80835b61edff55029868e810bc`. The final preregistration is `309b89696c9fdbe5e60f216e6dbd1fe3c0ddd0b0`. It contains the round-number and leveraged-fund closing-demand designs. Both were stopped before implementation or scoring. The earlier displayed-depth design is archived separately and was also unrun. Research is paused pending an explicit owner resumption. [Unrun intraday protocol](PROTOCOL.md) · [Deferred depth draft](DEFERRED-DEPTH.md)

On resumption, the following commands verify the committed receipts offline from the repository root. The existing results passed 107 focused tests. At pause, the three package manifests matched all 495 listed files.

```sh
python scripts/research/commercial_a/verify_evidence.py
python scripts/research/evaluation_followup/verify_followup.py
python scripts/research/evaluation_followup/verify_standalone.py
```

The first unexecuted strategy step is the January–February 2025 pilot in the frozen protocol, using the existing BTC, ETH and SOL archives. For provider reconciliation, the recorded loss windows are March 2, 2025 at 15:00–16:00 UTC and March 23, 2026 at 16:00–17:00 UTC. The PR is open, execution safeguards are in place, and all completed work is offline.
