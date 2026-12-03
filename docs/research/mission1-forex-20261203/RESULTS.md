# Mission 1.3 Forex core replay

The unchanged GBPUSD M15 RSI2 and USDJPY H1 band re-entry did not clear the frozen advancement gate. Both lost money in the continuous base and stressed scenarios. USDJPY produced only two completed trades, with many H1 evaluations blocked for invalid or insufficient quote history. Keep the prior source evidence and the current candidate definitions. Require a documented feed/session reconciliation and a further chronological comparison before drawing a stronger conclusion about the entry rules.

## Source and scope

The original GBPUSD April–May and June–August 2025 canonical receipts and the USDJPY canonical review were recovered. They preserve account outcomes, manifests and source hashes. Across those selected periods, the GBPUSD ledger had 37 completed trades and positive net R in both periods. The USDJPY review had 17 and 26 completed trades with positive returns in both periods. The local checkout, project scratch and durable filename search did not yield the underlying Forex quote bytes. The committed 2026 execution-frontier manifests cover different intervals.

The protocol was frozen before downloading four bounded Exness Raw Spread monthly reference archives for February and March 2026. A total of 6,984,130 native bid/ask ticks produced 24,201 five-minute quote bars. The four derived inputs and the archive and bar hashes are preserved under `data/`. The scored windows use February 9 through February 28 and March 1 through March 31 UTC. The continuous account carries capital and state between the windows. This is development evidence outside the two candidates' saved 2025 baseline periods. It has no project-wide untouched-holdout claim.

The existing canonical research runner applied the same assumptions to both strategies. Both capital levels used 0.5% decision risk, a 30× instrument leverage scenario with the existing 10× research policy cap, observed native spread and 0.01-lot minimum/step. Base/stress respectively used $3.50/$5.00 commission per lot per side, 0.5/1.5 bps adverse slippage per side and a 1/2 bps daily carry reserve at a fixed UTC hour. Reserve and contract assumptions require verification for the target broker. Quote-based OHLC bounds cannot establish ordered intrabar or provider execution.

## $5,000 results

| Lineup | Feb base / stress | March base / stress | Continuous base / stress | Continuous closed trades | Continuous PF base / stress | Drawdown base / stress |
|---|---:|---:|---:|---:|---:|---:|
| GBPUSD RSI2 | +0.04% / −0.18% | −0.32% / −0.83% | −0.28% / −1.01% | 12 | 0.879 / 0.618 | 1.23% / 1.58% |
| USDJPY band | 0 trades | −0.34% / −0.49% | −0.34% / −0.49% | 2 | 0.325 / 0.137 | 0.84% / 0.86% |
| Combined | +0.04% / −0.18% | −0.66% / −1.31% | −0.62% / −1.50% | 14 | 0.780 / 0.533 | 1.75% / 2.10% |

The combined account finished −$31.21 base and −$74.75 stressed. Base cash was already −$13.73 on trade prices after spread and slippage, before commission and carry. The $500 combined base account completed two trades and lost $2.81. In the $5,000 combined base path the admission funnel confirmed 13 GBPUSD and two USDJPY setups. An account rule rejected one GBPUSD setup during the fixed UTC weekend rotation. These are research funnel and account counts. Actual Telegram publication, VIP subscriber results and MT5 demo fills were outside the experiment.

## Quote continuity

In the continuous base path, the scanner labelled 803 of 866 USDJPY H1 evaluations and 1,365 of 3,533 GBPUSD M15 evaluations as `STRATEGY_WATCH_HISTORY_INVALID`. This reason includes several validation failures, including inadequate contiguous lookback. The source bars show repeated five-minute holes around 21:00/22:00 UTC and some larger reopen gaps. The validator currently recognizes the Exness weekly closure for Forex, while higher-frame aggregation requires every expected open five-minute component. As a result, an undocumented interval can discard a higher-frame bucket and force discovery to warm up again.

Exness documents DST-dependent rollover and possible brief pauses. The docs do not verify exactly which missing quotes were scheduled closures for this archive. Keep absence of observed quotes distinct from a known closed interval and do not fill a gap with invented prices. The next Forex diagnostic should acquire historical symbol/session metadata or corroborating provider bars, label individual gaps and compare disputed bucket acceptance causally. Any session-aware repeat must keep the frozen cores, costs and holdouts and record the reason. The experiment gives no basis for increasing risk, retuning the two entries or promoting a replacement from the same data. Personal research results provide no pass, drawdown or survival result for Challenge, Funded or Instant products.

Sources for quote scope and rollover are the [Exness tick archive](https://www.exness.com/tick-history/) and [Exness trading-hours documentation](https://get.exness.help/hc/en-us/articles/4405235684498-Instrument-trading-hours?tab=tab3).

## Verification and reproduction

18 completed replays, 36 accounts, 120 closed-trade receipts reconciled, and all nine base/stress pairs emitted identical signal snapshots. The ordered base/stress and small/large account paths are retained in `receipts.json.gz`. No holdout or connected account was used.

```sh
npm exec --yes --package esbuild@0.25.12 -- esbuild scripts/research/run-frequency-audit.ts --bundle --platform=node --format=esm --outfile=.tmp/m1-forex-audit.mjs
python scripts/research/mission1/forex_core.py
```

## Follow-up after Crypto 1.2E

The [rollover diagnostic](rollover-diagnostic.json) ran the existing aggregation and session functions on the same four hash-verified quote inputs. It counted *observed bar closes with a 100-bar contiguous prefix*, which is a discovery prerequisite. The earlier account funnel counts actual evaluation cycles, so the totals differ slightly.

| Stream | Scored observed bar closes | Dropped buckets with expected slots missing | Drops explained only by weekday rollover slots | Closes with a 100-bar prefix | Hypothetical upper bound if all identified buckets were recoverable |
|---|---:|---:|---:|---:|---:|
| GBPUSD M15 | 3,541 | 16 | 11 | 2,173 | 3,147 |
| USDJPY H1 | 874 | 16 | 15 | 64 | 775 |

A rollover-only bucket had at least one genuine quote sub-bar, with all missing expected slots at 17:00 or 17:05 New York time, Monday through Thursday. Counting in New York time keeps the diagnosis aligned across the March DST change. This pattern explains why mild source gaps had a pronounced effect on long H1 prefixes. The upper bound adds no price, does not relax the scanner, and measures continuity alone. These gap timestamps need exact historical provider schedule evidence or native higher-timeframe quotes before the strategy replay can admit recovered history.

Reproduce using:

```sh
npm exec --yes --package esbuild@0.25.12 -- esbuild scripts/research/mission1/forex_rollover_diagnostic.ts --bundle --platform=node --format=esm --outfile=.tmp/m1-forex-rollover.mjs
node .tmp/m1-forex-rollover.mjs
```
