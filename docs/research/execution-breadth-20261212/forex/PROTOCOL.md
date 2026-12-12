# Forex and metals breadth study — locked method

Frozen December 12, 2026 before this study's results. Owner correction: performance research first, then Phase 4 Admin UI, then Supabase. No trading, account activation, database write, or provider connection is part of this research.

## Scope and honest trial counts

The complete catalog contains **112 named entry/selection/lifecycle approaches**, grouped into **28 mechanism families**. The first 100 use single-instrument price, observed spread, and clock information; the additional twelve use the contemporaneously available six-instrument panel. These are **not 112 independent economic edges**: price transformations and family members are correlated. Every approach has a different specified decision rule; this is not a Cartesian threshold sweep. Risk cases, capital amounts, markets, cost cases, portfolio combinations and Gold basket management cases do not increase the approach count. Earlier 504 noise/rank variants are not re-run.

The same 100 single-instrument approaches are separately adapted to completed M1 Gold features and **actual native tick settlement**. The M1-to-M15 scale comparison is a transfer test, not another 100 economic families. The native basket experiment changes exit/account management and is counted separately from entries.

## Observed inputs, no new holdout

Forex/metals: reuse 48 hash-verified Jan–Aug 2025 Exness Raw Spread archives already normalized to 294,502 observed M5 bid/ask bars for AUDUSD, EURUSD, GBPUSD, USDCAD, USDJPY, XAUUSD. Manifest and original archive hashes remain attached. January is warmup; February–April development; May–June fixed validation; July–August later diagnostic. All are previously used project periods, not untouched holdouts. Do not touch the November/December reservations.

Gold rapid: restore the retained September and October 2026 Exness Raw Spread tick archives. September is development (first two days feature warmup); October is fixed later evaluation. Both are previously inspected historical months. Use only completed observed M1 candles for decisions and actual timestamped BID/ASK quotes for entries, barriers, marks and exits. Quote counts are never traded volume. No fabricated history, midpoint fills, synthetic cross quotes or carry series.

## Causality and entries

Intraday rules use completed M15 observations; slower, session and daily features are built only from already completed observations. Each signal is evaluated at the completed bar's end; execution starts with the next observed M5 bar at that timestamp. Require four consecutive completed source bars, finite lagged state, and a genuinely fresh signal transition for state rules. Discrete-pattern rules can recur after the previous position closes. Intraday new entries are restricted to 00:30–19:00 UTC, with latest exit 20:00 UTC, to avoid assumed rollover financing. Session families use explicitly defined UTC clocks; these are tested fixed-clock hypotheses, not mislabeled London/NY DST sessions. The retained exact Gold H1 comparator remains unchanged.

Entry level, initial stop, target and maximum horizon are frozen using only available data. The catalog fixes stop type (ATR or causal structural level), payoff style, and horizon. Mean targets use the already-known mean; structural stops use already-known extremes; trailing and other managed exits update only after a completed observed source bar and take effect on the next executable quote. Stop/target is checked before same-bar management. A known maximum horizon must fit the block and daily cutoff at admission; eventual exit time never decides admission.

## Execution and costs

Reuse the corrected existing bid/ask contract for M5 settlement: ask buys, bid sells; long exits on bid, short exits on ask; stop first if both barriers occur within an unresolved M5 ordering; adverse gap stop at the worse observed opening; favorable gap target only at the target. Reject spread above 10% of initial price risk, displacement above 15%, invalid geometry or nonpositive net target. The ordinary case is observed spread plus $3.50/lot/side, 0.5bp FX slippage/side and $0.02/oz Gold slippage/side. Adverse is observed spread plus $5/lot/side, 1.5bp FX/side and $0.05/oz Gold/side. These are declared broker scenarios, not measured target-account costs. FX standard lot is 100,000 base units; Gold is 100oz. Quote-currency USD conversion uses the contemporaneous executable quote.

Native rapid uses observed ticks with **1-second ordinary / 3-second adverse entry and client-management latency**; stop/target triggers use native quote order. A missing quote interval exceeding 30 seconds before settlement is unresolved; do not interpolate. Entry signal expires after 5 seconds. Limits and costs match the Gold contract above. A partial 30-second horizon is allowed because the quote path is native; M5 research cannot establish that horizon. Every unresolved trade stays in the ledger and blocks later account admission until reconciliation; no false close or silent removal.

## Frozen development selection, later evaluation

Score all 112 approaches on development at both costs for Forex-only, Gold-only and combined universes. A candidate needs at least 25 resolved development trades, ordinary PF>=1.10, positive ordinary netR in at least two of three development months, positive adverse conservative netR (resolved netR minus one R per unresolved), and unresolved fraction<=2%. Rank candidates by worst development month ordinary netR/max(2, drawdownR), then adverse conservative netR, then immutable ID. Choose up to three eligible family-distinct entries per universe. If none qualifies, preserve the highest-ranked nonempty diagnostic entry with its failed conditions; do not relax the gate. Lock all selected IDs and source/code hashes before scoring later blocks.

Retain the top three ranked diagnostic candidates even when eligible entries exist, clearly labeled. Fixed portfolios are each nominee alone; up to three family-distinct eligible nominees together; unchanged Gold H1 control; and control plus those nominees. Control has priority at simultaneous entries. A same-symbol overlap is blocked; combined books allow at most one FX USD leg plus one Gold leg. No validation-picked portfolio or best later parameter is called a winner. Report all 112 later standalone scorecards for transparency only; later winners cannot replace locked nominees.

Gold rapid selects at most three family-distinct September nominees using the same PF/cost/unresolved gate, but the monthly rule is replaced with positive first/second halves and at least 50 resolved entries. Lock before opening October outcomes. Any cash basket variants are frozen before October: single full target; five equal-risk child orders with $1 each / $5 aggregate target; five child orders with $3 average / $15 aggregate target. Preserve aggregate risk, native 0.01-lot minimum for **each child**, margin and exact bid/ask costs. A basket is one trading decision. Re-entry is allowed only on a new native eligible signal; no hindsight repeated winning path. An additional movement-rearm variant requires a completed M1 close beyond the prior basket's entry in its direction after closing, and waits at least one new closed bar. It is a lifecycle variant, not a new entry family.

## Mode/account objectives and fixed risk cases

Every approach receives all feasible mode screens; detailed native cash replays focus on locked nominees and controls. Account screens never manufacture independent strategy counts. Real standard-lot floor/step is 0.01 (five children require >=0.05 total); $500/$5,000/$25,000 Personal are separate capital cases; assumed leverage 1:100, margin use<=30%, with unavailable provider-specific filters explicitly labeled. Account cash settles only at the actual modeled exit, commission once per side, executable observed marks while open. Unresolved paths block admission and disqualify definitive target claims.

| Mode | Source profile and research goal |
|---|---|
| Personal Standard | 1% stop risk, 4% daily, 18% observed peak; 5–10% monthly objective |
| Smart Growth | 1.5%, 6% daily, 14% peak; strongest controlled growth, no numeric return promise |
| Growth | 2%, 8% daily, 40% peak; report 30% monthly and 90-day doubling distance |
| Aggressive | 5%, 15% daily, 60% peak; 15–30%, priority 30% average monthly and 90-day doubling; risk is not entry edge |
| Forex Turbo | Separate short-horizon screen; 30–50%+ monthly aspiration, not established by M15 decisions |
| Gold Turbo | Native tick screen, .25/.5/1/2% aggregate decision risk, current source daily/total limits 4%/20% in rapid mode; 50–100%+ monthly aspiration |
| Prop Evaluation | Both stages, FTMO10%/5%, FundedNext8%/5%; 70% eventual and most<30days; 30/90-day results are finite observed proxies, not eventual probability |
| Prop Funded | 0.25% and 0.5%, +5% cycle objective then pause; report eligibility and conditional modeled debit separately |
| Prop Instant | 0.15%,0.25%,0.35%, +3% objective or verified program; static/trailing and post-debit floors persist |

Prop screens enforce 0.01 lots, one slot, daily and overall provider floors with an additional operational cushion; evaluations use .5%/1%/1.25% (provider review cap), minimum trading days and a fresh stage-two account after next provider reset. FTMO Prague DST; FundedNext fixed GMT+2/+3 sensitivities remain distinct, not historically certified broker calendars. Use the current source program definitions as explicitly hypothetical research contracts; current signed account/EA/news evidence is unobserved. Stop further cycle entries once the internal objective is reached. Do not trade merely to repair reward consistency. Report provider-eligibility unobserved separately from conditional arithmetic. No actual payout.

## Frontier and uncertainty

Report strongest **locked** next-best candidates on adverse return, downside, participation, minimum-lot feasibility and goal distance, without hiding failure to meet the full objective. Include zero-entry weekdays and monthly/90-day distributions. Reused-data chronological evidence is weaker than independent validation. No target return is guaranteed; no research candidate is installed as a performance-qualified default unless the full frozen gate clears. The existing owner-approved source releases remain selectable independently.

## Primary idea sources and limits of transfer

- [Moskowitz, Ooi and Pedersen: Time Series Momentum](https://www.aqr.com/insights/research/journal-article/time-series-momentum): motivation for return persistence; this intraday specification is an original unproven adaptation.
- [Osler: Currency Orders and Exchange-Rate Dynamics](https://www.newyorkfed.org/research/staff_reports/sr125) and [Stop-Loss Orders and Price Cascades](https://www.newyorkfed.org/research/staff_reports/sr150.html): motivation for both level rejection and level acceleration. We do not observe stop orders and never label price bars actual order flow.
- [Lo, Mamaysky and Wang](https://www.nber.org/papers/w7613): motivation for systematic causal pattern recognition; no claim that a chart label establishes profitability.
- [BIS currency momentum](https://www.bis.org/publications/working-paper-366-currency-momentum-strategies): different intrinsic/breadth/residual decisions from the failed prior rank grid; original literature horizons differ.
- [Gatev, Goetzmann and Rouwenhorst](https://www.nber.org/papers/w7032): motivation for relative-value deviation. Here only an actually quoted USD leg is traded; this is not a self-financing pairs portfolio.
- [Moreira and Muir](https://www.nber.org/papers/w22208): motivation for volatility-state risk comparison, not proof that the present short-horizon filters work.
- [Neely and Weller, intraday FX](https://doi.org/10.20955/wp.1999.016): prior evidence that realistic costs and hours can erase apparent technical-rule gains motivates the adverse-cost and time-split rejection rules.

Reproduction, full catalog, event/trade ledgers, all-trial scorecards, frozen selections, source hashes and exact next-worker commands must accompany results.
