# Forex and metals VIP pause checkpoint

Research was paused by the owner on December 10, 2026. The last implementation and scored evidence are at `d9aab1dc5b315461c3e2bf636ac94c9534d1fee9` on draft PR #289, branch `research/commercial-C`. Commercial qualification remains open.

## Final scorecard

Fills use modeled five-minute subscriber arrivals after costs. The stress column is cumulative net return at fifteen-minute arrival in units of the initial entry-to-stop risk. The studies cover different development periods.

| Historical comparison | Weekdays | Fills/day | Wins / fills | PF | 15m stressed net |
|---|---:|---:|---:|---:|---:|
| Five-strategy portfolio, two replication periods | 35 | 4.54 | 63 / 159 | 0.60 | −35.15R |
| Three-Gold portfolio, five blocks | 112 | 2.83 | 169 / 317 | 1.10 | +3.09R |
| Cautious adaptive selection, five blocks, descriptive | 112 | 3.58 | 212 / 401 | 1.13 | −10.98R |
| Five-instrument intraday feasibility screen | 10 | 2.30 | 9 / 23 | 0.83 | −3.77R |

Both replication months lost money for the five-strategy portfolio. Its longest losing run was six and its fifteen-minute stressed expectancy was −0.325R per fill. Three-Gold remains the positive-stress portfolio comparator. The frozen follow-up for adaptive selection missed its throughput and stressed-return criteria. [Portfolio replication](../commercial-C-20261210/PAYOFF-RESULTS.md) · [Static and adaptive comparisons](../commercial-C-20261210/ADAPTIVE-RESULTS.md) · [Standalone results and controls](RESULTS.md)

## Strongest individual leads retained

| Standalone rule | Initial evidence | Additional evidence |
|---|---|---|
| XAUUSD following PAXG traded flow | April–May, 35/56 wins, PF 1.66, +12.75R | July −6.37R on 39 fills and September −8.07R on 27 |
| GBPUSD narrow-range breakout | PF 3.40 on four fills, +2.32R at fifteen-minute stress | March–June, PF 0.98 on ten fills, −0.71R at that stress |
| USDCAD oil-release reversal | PF 2.71 on eleven fills, +0.87R at fifteen-minute stress | 2023–24, PF 0.40 on 27 fills, −6.07R at that stress |
| AUDUSD weekly momentum | PF 1.44 on 55 fills, +2.66R at fifteen-minute stress | July–August, PF 0.63 on eleven fills, −1.99R at that stress |

The archived Silver swing reclaim and band re-entry also include their profitable discovery and losing replication periods. Lower-win-rate candidates were eligible throughout the revised payoff review. The archive retains 289 trial decisions, 71 portfolio choices and all later standalone scorecards. [Gold traded-flow results](../commercial-C-20261210/README.md) · [Silver and payoff audit](../commercial-C-20261210/PAYOFF-RESULTS.md) · [Dated standalone evidence](RESULTS.md)

## Exact stopping point

The last action on market data was a source-availability check. FirstRate Data advertises a free GC sample for September 21–October 2, 2026. Reading 1,693 bytes of ZIP directory and documentation identified the unadjusted continuous minute member and the individual December 2026 Gold contract member, `GC_Z26_1min_sample.csv`. The observed archive length was 1,991,238 bytes and the HTTP ETag was `914b72678f9f70a21333aaba48cafcf4`. The publisher describes Eastern-time trade bars, contract volume and daily file availability. The full individual contract can extend beyond the sample dates. The Euro FX sample endpoint returned 404. The checked Dukascopy endpoints returned 503, and the Databento demonstration file identified E-mini S&P contract ESH1. No GC price rows were read, matched or scored. [FirstRate Data sample specification](https://firstratedata.com/free-intraday-data) · [Data license](https://firstratedata.com/about/license)

If the owner resumes the goal, start from this PR and run `python scripts/research/commercial-c/verify_standalone.py` offline. For the venue checkpoint, first declare an eligible development interval, check the exact contract and time coverage against the dealer feed, and preserve the embargoes. A trade-bar sample cannot establish top-of-book pressure, aggressor side or intraday receipt latency. The original quote-pressure question still requires an authorized, clocked venue quote export. No pricing or expansion has been authorized during the pause.

The scanner, conditional lifecycle, outcome reporting, dashboard and Free preview have offline integration evidence. Connected delivery and actual subscriber outcomes remain unmeasured. The independent holdout remains sealed. A connected shadow run requires separate authorization, the owner feed and calendar, private destinations and an observer capture. [Implementation and verification](../commercial-C-20261210/README.md#channel-implementation) · [Private shadow handoff](../commercial-C-20261210/HANDOFF.md#private-observation-checkpoint)
