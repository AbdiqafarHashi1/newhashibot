# Scanner participation and source coverage

### The existing channel

The normal market-scanner entry point reads the effective product settings. A configured `VIP_ARBITRATION_MODE` of `SHADOW` or `PUBLISH` selects the six-module VIP batch engine. The fallback is the legacy scanner, whose default Forex minimum scan interval is 60 minutes. The batch engine processes a sealed 15-minute window and requests MT5 data for its nine-symbol Forex/Gold universe. Local replay exercised the actual strategy callbacks and state transitions, with an optional read-only stage observer. Its BID bars and quote counts are historical proxies for live MT5 observations. Live configuration, heartbeat gaps, provider staleness, database releases, Telegram recipients and transport receipts were unavailable. Those live losses cannot be assigned numerical values from this archive. [Scanner dispatch](../../../supabase/functions/market-scanner/index.ts) · [Data and calendar reader](../../../supabase/functions/_shared/vip-engine/runtime.ts) · [Canonical state machine](../../../supabase/functions/_shared/vip-engine/state_manager.ts)

The six codes cover range rejection, trend/order-block continuation, Asian range break, volatility squeeze, tick-activity-weighted reversion, and Gold/USD-index divergence. The first five can operate on their configured price/quote histories. FX-6 requires Gold and dated DXY 4h pivots. The five earlier modules still require the channel's news guard for confirmation. This replay observed 3,555 batches, 507 symbol/batch instances without a current M15 close and 850 Gold H1 close windows without historical DXY. A window with missing input establishes unavailability. It cannot establish that a valid proposal would otherwise have occurred. [Six evaluators](../../../supabase/functions/_shared/vip-engine/strategies_fx.ts) · [Historical receipt with per-rule stage counts](six-module-funnel.json.gz)

| Historical reconstruction | Absent verified calendar | Hypothetical fresh, empty calendar and route enabled |
|---|---:|---:|
| RAW_CANDIDATE | 2,914 | 1,851 |
| CONDITIONAL_WATCH, internal unique opportunities | 2,914 | 1,851 |
| Expired / front-run target / pending at end | 2,381 / 532 / 1 | 1,319 / 189 / 1 |
| Confirmation checks held for absent calendar | 9,325 | 0 |
| CONFIRMED_SETUP | 0 | 342 |
| Excluded at selection | 0 reached selection | 181 watch-publication eligibility, 161 shadow governance |
| SELECTED_SIGNAL / PUBLISHABLE_SIGNAL / QUEUED_SIGNAL | 0 / 0 / 0 | 0 / 0 / 0 actionable confirmations |
| DELIVERED_SIGNAL / SUBSCRIBER_FILLED / RESOLVED_OUTCOME | No connected observations | No connected observations |

The clean-calendar fixture completed 341 primary reference outcomes. These internal outcomes feed shadow governance and do not establish subscriber performance. Open-watch, cooldown and active-primary filters held 4,088, 5,130 and 506 symbol/timeframe windows in that arm. The absent-calendar arm recorded 4,226 open-watch windows. They are repeated eligibility checks and cannot be summed into independent lost trades. Ranking, the two-confirmation publication cap and directional exposure rejected zero further actionable signals in this replay because every confirmation met an earlier hold. The clean-calendar scenario changes state occupancy, so subtracting its watch count from the other arm would give a misleading loss estimate. [Counterfactual fixture](../../../scripts/research/commercial-c/funnel.mjs)

The shipping FX-1, FX-3 and FX-5 time gates use fixed UTC minutes. Of 31,488 observed current symbol-closes, 7,282 fell inside FX-1's clock window, 5,296 inside FX-3's and 16,550 inside FX-5's. Treating the FX-3 clock as London local time would change eligibility on 128 symbol-closes around the UK DST transition. These counts measure scheduling eligibility before price, context and confirmation gates. The new strategies used dated London/New York time from the outset. [Clock receipt](scanner-clock.json)

The separate old native broker-family scanner recorded 52 raw GBPUSD proposals, 43 immediate decisions, 30 admission rejections and 13 confirmations over 51 calendar dates. Open-watch conflict accounted for 21 and cooldown for nine of those admission holds. USDJPY had two admissions. These denominators differ from the strict raw-entry control below. The legacy VIP strategy allowlist inherits Personal Forex strategy IDs. The canonical subscriber paper reference currently has a Crypto-specific route. A strategy admission, an ACTIVE reference and a customer fill each require different evidence. A separate signal-level simulation avoided account drawdown, margin, lot and position-slot limits. Dollar, lot and overlap constraints are applied only in the subscriber capital scenarios. [Historical control audit](control-audit.json) · [Current release membership](../../../supabase/functions/_shared/vip-signal-policy.ts) · [Subscriber paper scope](../../../supabase/functions/_shared/vip-paper-subscriber.ts)

### The four-strategy research funnel

| Stage | October | April–May |
|---|---:|---:|
| RAW_CANDIDATE and internal CONDITIONAL_WATCH | 708 | 1,472 |
| Invalidated / expired without confirmation | 229 / 289 | 490 / 518 |
| CONFIRMED_SETUP | 190 | 464 |
| Same-symbol / common signed exposure held | 49 / 16 | 139 / 60 |
| SELECTED_SIGNAL in research | 125 | 265 |
| New strategies authorized to publish / queued | 0 / 0 | 0 / 0 |
| DELIVERED_SIGNAL | Unmeasured | Unmeasured |
| Hypothetical 5m SUBSCRIBER_FILLED / RESOLVED_OUTCOME | 79 / 79 | 159 / 159 |
| Invalid before 5m arrival / outside zone | 17 / 29 | 34 / 72 |
| Resolved net win / loss / flat | 47 / 32 / 0 | 82 / 77 / 0 |

These subscriber arms condition directly on the selected research reference as if received. They are parallel pricing experiments. No historical queue or Telegram delivery is inferred. Of 125 October selections, only 78 were on a 15-minute UTC boundary and 40 on an hourly boundary. The other 47 and 85 respectively illustrate the coverage a synchronous on-boundary-only scanner would miss. Actual buffering, wake times and later fills need private telemetry. The alternate grouping control, the cash-constrained subscriber simulations and the two canonical Gold preview gates each have their own denominator. [Trade identities](events-review.json.gz) · [Ordered outcomes](ticks-review.json.gz) · [All intervals](qualification.json)

Applying the four identical rules to the shipping nine symbols instead of the expanded roster gives a matched coverage comparison. Expansion added eight October selections and +3.22R after five minutes, raising fills from 73 to 79 and PF from 1.45 to 1.57. It also added 23 April–May selections while subtracting 3.55R, and seven July selections while subtracting 3.64R. Instrument breadth helped October participation and quality. It did not supply a consistent improvement across the two transfers. [Matched roster results](qualification.json)

### Broker data and preserved controls

| Frozen entry | Earlier retained outcomes | February–March 2026 and transfer evidence |
|---|---|---|
| GBPUSD RSI2 M15 | 37 decisions, +12.46R, PF 1.905, 51.4% wins | Canonical later cash replay had 12 decisions, PF 0.879 base and 0.618 stress. Gross after modeled spread and slip was −$0.58, commission $6.93, financing $6.59, net −$14.10. Nine were time exits and three stops. The later sample's gross edge was weak before explicit charges. A specific regime change cannot be isolated without matched earlier raw quotes. |
| USDJPY band H1 | 43 decisions across two prior receipts, +10.28R, PF 1.376 | Two new strict proposals and two later account outcomes. Sparse contiguous history dominates the interpretation. |
| Gold momentum M15 | 101 decisions, +32.37R, PF 1.436 | New 1R/120m VIP exit on the original entry averaged −0.055R on 131 five-minute fills. October's prior $25k, 0.25%-risk account earned +1.73% base on 32 closed trades. |
| Gold momentum H1 | 37 decisions, +17.05R, PF 1.781 | New 1R arm averaged +0.129R on 31. February alone was slightly negative. Prior October $25k, 0.25%-risk base arm returned +0.75% on eight trades. |
| Gold band re-entry M15 | 47 decisions, +13.65R, PF 1.433 | New 1R/120m arm averaged −0.130R on 40. October's historical 1%-decision-risk Standard case returned +6.22% and the separate 0.25%-risk arm +1.20%. The two accounts have separate ledgers and risk policies. |

The original 120 Forex receipt closures reconciled. In the audit of shorter VIP exit policies, two GBPUSD entry dates crossed 17:00 New York under each of three shortened exits. Removing an incorrect two-hour exemption subtracted 0.08884R per affected configuration at base and 0.17769R at stress. The other 244 configurations reproduced their previous results. No shortlist membership or frozen portfolio outcome changed. [Original first screen](as-screened-g1-discovery.json.gz) · [Corrected first screen](g1-discovery.json.gz) · [Older Gold evidence](../edge-evidence-20261127/FINDINGS.md)

The strict Mission 0 control reproduced byte-for-byte. GBPUSD M15 had 2,173 of 3,541 closes with a contiguous 100-bar prefix, and 308 of those still failed the configured 144-bar entry lookback. The evaluator generated 53 raw proposals. USDJPY H1 had 64 of 874 warm closes, with two proposals. The new half-open scoring adapter excludes the exact April 1 end close and counts one fewer examined close on each series, with identical warm and raw counts. Fifteen of 16 disputed USDJPY hourly buckets contained suspected weekday rollover slots. On 15 of 30 weekday rollovers both contested five-minute slots actually contained quotes. The Sunday following the US DST change also needs separate evidence. The data-only MT5 native BID comparator requires exact server, broker suffix, timeframe, tick count and timestamps. No same-server historical export was available. **Verified gain in Exness coverage is zero.** [Strict control](../commercial-foundation/forex-control.json) · [Rollover evidence](../fx-session-audit/FINDINGS.md) · [Native comparator](../../../scripts/research/foundation/forex-native.mjs)

The main six-month universe includes seven majors, five liquid crosses and two separately costed metals. All 84 source ZIPs were hash-pinned and parsed with paired BID/ASK, the exact Raw Spread symbol and UTC timestamps. Twelve previously stored archive hashes matched. No synthetic price, inferred holiday closure or volume surrogate was used for execution. A missing five-minute component resets new candidate history. All active weekdays remain in the scorecard. A dealer's quote update count is available, while centralized volume, trade size and historical subscriber server specifications are unknown. Per-symbol spreads, volatility, activity, missing dates and contribution are recorded. [Data manifest](data-manifest.json) · [Per-symbol scorecard](SCORECARD.md)

The existing Gold Turbo and Forex Prop ledgers supplied market and failure evidence. Gold Turbo Micro's earlier median hold was about six seconds and 20 of 30 receipts stopped. The earlier Gold opening-range result lost its stressed profit when its best day was removed. The two-pair round-number and fixed-session ideas had limited or negative stressed outcomes. This campaign used slower causal entries, distinct acceptance and failure conditions, structural stops and realistic subscriber delay. No Prop account results were added to channel R. [Gold Turbo audit](../gold-turbo-20261126/STEP9.md) · [Opening-range concentration](../mission1-gold-20261203/RESULTS.md) · [Experiment history](../EXPERIMENT-REGISTRY.md)

### The separate USDJPY feed

The 16 paired Dukascopy date requests yielded no usable BID/ASK comparisons. HistData's Generic ASCII tick archives did yield 4,705,785 positive, correctly ordered and uncrossed USDJPY quotes in February–March. The publisher stamps ticks in fixed EST (UTC−5) throughout the year and provides both sides. In all 16 disputed Exness H1 buckets, HistData quoted in every one of the twelve five-minute components, with 52–60 distinct quoted minutes per hour. This establishes continuing quotation on the alternate stream across the disputed clocks. The liquidity provider behind that stream is unspecified. It cannot establish a same-server Exness closure. [Dukascopy attempts](alternate-venue.json) · [HistData source specifications](https://www.histdata.com/f-a-q/data-files-detailed-specification/) · [Hour-by-hour measurements](alternate-coverage.json)

Under one deliberately strict common policy, both feeds require all twelve five-minute components per H1 and restart their 100-hour prefix after **any** missing wall-clock hour, including weekends. In the half-open score window, HistData produced 147 warm closes out of 887 and six mathematical USDJPY band entries. Exness produced 20 of 867 and one. The matched Exness entries and stop geometry agreed with the canonical evaluator. The real evaluator rejected HistData as an unauthorized native source. With independently simulated HistData-only BID/ASK paths, two of six five-minute arrivals resolved, both for losses totaling −2.08R. Four encountered unresolved quote gaps. Trading, commission, financing and account rights are unverified for this publisher. The original weekly-closure-aware Exness control remains 64 of 874. [Independent-feed control and source hashes](yen-alternate-control.json)

### Additional July transfer

The July block adds 14 Exness monthly archives and one dated HistData Gold archive. The four unchanged strategies made 210 confirmations and 125 research selections in 20 weekdays. At five minutes 86 filled, 45 won and aggregate P&L was −4.93R. Three Gold strategies alone earned +11.27R while the standalone hourly FX pullback lost 17.12R. The two-publisher test rejected 57 directional comparisons and eight missing/stale comparisons. It retained 31 of 96 eligible Gold reversals and reranked eligible opportunities. Whole-channel five-minute PF went from 0.88 to 0.57. In the July HistData archive, 12,709 of 7,351,807 Gold updates carried a timestamp earlier than a previous record. The as-of test ignored those late updates on the original record clock. No price was backdated into an earlier decision. [Frozen question](CROSS-VENUE.md) · [July transfer and per-signal inputs](july-publisher.json.gz)

