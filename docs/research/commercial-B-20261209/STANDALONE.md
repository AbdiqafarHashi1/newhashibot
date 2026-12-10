# Standalone strategy decisions

**Crypto VIP remains unqualified.** The owner prefers 65–75% wins and accepts a lower win rate when payoff and consistency support it. Positive stressed expectancy, PF ≥1.5, monthly profitability and losing streaks govern economic selection. Cadence and acknowledged delivery are measured separately. Sparse profitable studies stay visible. No adaptive allocation or new publication rule was enabled.

| New independent mechanism | Development result at 15-minute arrival | Subsequent evidence | Decision |
|---|---|---|---|
| New-perpetual opening VWAP rejection | 16/29 net wins, PF 1.973, +0.474R per close in 2024 at 30bps per side | 20/74, PF 0.612, −0.298R per close across 522 first-observed contracts in January 2025–October 2026. Five profitable months of 22, longest losing streak 13 | Retire. The discovery return failed to transfer |
| New-perpetual first-day range acceptance | 19/78, PF 0.641, −0.299R per close with 13 consecutive losses | Later contracts reserved for the passing rejection rule | Retire at discovery |
| Spot plus matching quarterly delivery future | Two quoted setups across 16 BTC/ETH asset-expiries in 2023–24. Under the adverse two-leg model one missed and one lost 0.020R, including four fills and collateral financing | Zero qualifying quoted spreads in 14 subsequent asset-expiries through September 2026 | Retire at these executable prices, costs and capital requirements |
| Bitcoin miner hash-rate recovery | Two stressed closes in 2023–24, both losses, −1.048R per close | Did not reach transfer | Preserve as small-sample negative evidence |
| U.S. cash-market reopening after a weekend markdown, BTC and ETH tested separately | One BTC close lost 1.211R over 43 eligible 2024 weeks. One ETH close earned 0.456R over 19 eligible weeks | One ETH winner leaves the loss denominator and PF undefined | No nomination |
| Ethereum execution-fee relief after a price shock | Zero completed trades on the contiguous verified development prefix | Full development pending. Retained 218 of 823 requested days, covering 1,555,372 actual blocks. April 29, 2023 is the first missing day | Preserve the source checkpoint. Full ETH profitability remains unknown |

The new-contract catalog includes 930 historical ASCII USDT symbols and delistings. Of these, 131 had their first observed trading month in the discovery cohort. The rejection rule had seven profitable discovery months, two losing months and three flat. Its 12 otherwise price-observable entries or exits below the liquidity requirement matter. Including these price paths takes discovery PF from 1.973 to 1.467. The same sensitivity on 90 later closes gives PF 0.616. Native traded volume is a liquidity proxy. Actual side-specific quotes and customer fills remain unobserved. [Protocols and methodology sources](NEW-EDGES.md) · [Listing discovery](issue-development.json.gz) · [Frozen transfer](issue-transfer.json.gz) · [Dated-futures results](dated-transfer.json.gz) · [On-chain rules](CHAIN.md)

## Profitable leads retained under the revised criteria

- Spot/perpetual basis shock won 67/119, with PF 1.601 and three profitable discovery months. Across ten later months it won 170/362 (47.0%), made money in six months and finished at −0.394R, PF 0.996. Its nonqualification is economic.
- The original four-hour continuation earned +10.563R on 81 delayed trades in January–October 2026. It won 32, with PF 1.211, five profitable months, seven consecutive losses and 0.27 closes/day. Retain its provenance and positive net result for future comparisons. Its risk-adjusted evidence remains below the portfolio target.
- The original BTC/ETH long-or-cash spot trend had equal-notional stressed PF 2.675, 1.924 and 1.828 on the three saved periods. Using original stop risk and excluding period-end liquidations gives PF 3.179 on 58, 2.288 on 44 and 1.099 on 23 natural closes. Its native trailing exit has no fixed profit target. Original-three altcoin relative strength achieved stressed PF 2.208 on 26 later trades, 0.28/day, after a development PF of 1.124. Keep both original studies with their instrument and exit assumptions. [Source studies and recalculation](profit-decision.json)

## Previously frozen portfolio decisions

The test enumerated 1,023 subsets of ten strategies. Of them, 124 averaged 4–5 delayed, completed references/day in both calibration blocks. None satisfied the joint economic criteria. All later results below use 304 complete Nairobi dates, January–October 2026, with 15-minute arrival, 15bps per side and funding. The four blocks restart flat and use a one-day entry embargo. The separately frozen September–October block produced PF 0.808 for the four-sleeve economic selection.

| Policy | Closes/day | Wins/closes | Stressed PF | Expectancy | Profitable months | Longest loss streak |
|---|---:|---:|---:|---:|---:|---:|
| Economic selection | 5.58 | 767/1,697 | 0.875 | −0.045R | 3/10 | 12 |
| Cadence selection | 4.73 | 609/1,438 | 0.783 | −0.090R | 4/10 | 19 |
| Static three-strategy benchmark | 5.78 | 789/1,756 | 0.890 | −0.038R | 3/10 | 16 |

The economic selection trailed static by 0.0348R per calendar day. Its paired seven-day 95% interval was −0.217 to +0.149R/day. The separate 20-variant conditional-order screen froze a quarter-risk pullback limit valid four hours. Of 1,785 later orders, 972 expired and 70 had already filled before the subscriber arrived. Of 728 closed price references, 288 won, PF 0.779, expectancy −0.095R and 2.39 closes/day. Cash stayed idle on missed orders. Earlier adaptive ranking also lost money in both forward quarters. [Profit-first lock](profit-lock.json) · [Monthly and streak evidence](profit-decision.json) · [Conditional order lock](passive-lock.json) · [Adaptive evidence](adaptive-decision.json)

## Exact continuation

Resume the missing Ethereum execution blocks from the verified columns in the partial receipt. The workspace returned HTTP 503 on both public S3 hostnames and an alternate public block archive. The partial run is bounded by the first missing network day and does not authorize a later fold. Use Python 3.12, pandas 2.2.3, numpy 2.3.5 and pyarrow 19.0.1 for the Ethereum extraction. Run these commands from the repository root.

```sh
R=scripts/research/commercial-b
CACHE=/absolute/path/to/vip-research-cache
python "$R/edge_inputs.py" dated development --store "$CACHE"
python "$R/edge_inputs.py" dated transfer --store "$CACHE"
python "$R/edge_inputs.py" issues development --store "$CACHE"
python "$R/new_issues.py" development --store "$CACHE"
python "$R/edge_inputs.py" issues transfer --store "$CACHE"
python "$R/new_issues.py" transfer --store "$CACHE"
python "$R/dated_basis.py" development --store "$CACHE"
python "$R/dated_basis.py" transfer --store "$CACHE"
python "$R/chain_spot.py" development --asset BTC --store "$CACHE"
python "$R/chain_spot.py" development --asset ETH --verified-prefix --store "$CACHE"
python "$R/reopening.py" development --store "$CACHE"
python "$R/verify_standalone.py" --store "$CACHE"
python "$R/chain_inputs.py" development ETH --store "$CACHE"
python "$R/chain_spot.py" development --asset ETH --store "$CACHE"
```

Only a passing complete ETH receipt opens its registered later period. Public price windows through the stated cutoffs are spent development. November 27 through December 2 and the December 3–31, 2026 holdout stay sealed. Keep private-provider shadow testing separate from any subscriber claim. Actual paid cadence, fills and realized subscriber returns remain unmeasured.
