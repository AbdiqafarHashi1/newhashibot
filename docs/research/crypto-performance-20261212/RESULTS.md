# Crypto performance results —12December2026

Retain prior releases. No new candidate meets the full mode requirement or earns automatic promotion.

The completed run reports**27,968 account replays**:104new configurations,3 grid controls,2cost assumptions,6modes,and2previously researched chronological periods. There are6entry families;2are new mechanism hypotheses. The additional Personalrisk/slot scenarios change sizing, not the edge.

## What survived validation

| Mode | Retained Cell47 under this study, adverse costs | Decision |
|---|---|---|
|VIP|2.06 closes/day;40.64%wins;PF0.847;return-51.35%|No new qualifying promotion|
|PERSONAL|0.53 closes/day;41.61%wins;PF0.816;return-3.90%|No new qualifying promotion|
|CFT_EVAL|10/18 objectives;3/18 within30days;passingmedian37.21days|No new qualifying promotion|
|HYRO_EVAL|4/18 objectives;2/18 within30days;passingmedian31.29days|No new qualifying promotion|
|FUNDED|5/8 objectives;0/8 within30days;passingmedian52.12days|No new qualifying promotion|
|INSTANT|5/8 objectives;0/8 within30days;passingmedian52.00days|No new qualifying promotion|

The frozen development nominees did not establish an improvement in the later period. The survival-first development ranking selected low-activity variants for evaluation; these completed no validation challenges. This failed selection is retained in the report. The existing Cell47 control is stronger in validation and remains available; it is not retroactively declared a newly selected discovery.

A validation-only CFT combination completed12/18 adverse-cost cohorts, but only4/18 within30days. That misses both the70% overall target and the majority-within30days condition. The highest validation VIP profit factor among new configurations was only1.069, with insufficient cadence and win rate. A new-flow Personal variant gained46.31% over the ten-month validation window but reached the20% peak guard and averaged0.57closes/day. Those figures do not satisfy30%monthly,90-day doubling and2–3trades/day.

The existing VIP basis/breadth benchmark is a prior measured result, not one of this run’s new outcomes:5.27closes/day,47.22%wins,PF1.049, with adverse-cost performance negative. The existing20-asset Personalrelease and the original controls were not rewritten. A separately executed3-asset Personal2% control is included in the companion file.

## Evidence and boundaries

The exact104-row grid and SHA256 were saved before outcomes. All970 primary public archives and10 daily mark supplements passed publisher checksum checks. Minute records were checked for continuity and bounds; hourly trade/mark data and variable-interval funding were validated. November/December2026 were excluded. The development and validation dates had already been used in earlier research, so this is reused chronological validation.

Entries use completed bars and the next open. Costs are6bpsfee plus5bpsslippage per side, stressed to6+10bps. Funding is charged on carried positions. Ambiguous brackets choose the stop; partial positions count as one complete trade, including all fees and funding. MarkOHLC bounds account equity, with conservative stop constraints. End positions are liquidated with costs and reported.

The quarter-hour flow and BTC-flow propagation mechanisms are original hypotheses inspired by public research. Minute taker-flow aggregation is not a replication of the paper’s tick/order-book study. No paper is treated as proof that a tradable net edge exists here.

## Runtime decisions

Keep the existing VIP, Personal and Cell47 releases. No new configuration is automatically promoted. Customer Cell47 native MT5 C1/C2/C6 selection is available through existing account permission and native execution checks. New customBybitstrategy modules remain adapter-specific. Actual HyroInstant has a distinct source-pinned program on the firm’s required Bybitdemo endpoint; it is separate from sandbox emulation and from BybitPersonal live accounts. Entry requires account-specific provider permission for the strategy, signed history, exact day-equity evidence, persistent warnings and the actual cycle ledger. An internal3% objective does not confirm a provider payout.

## Complete deliverables

- `summary.json`: compact results, all frozen nominees and both retained controls by mode/cost/period.
- `all-trials.csv`: all2,568 mode/cost/period comparisons.
- `development.json.gz` and `validation.json.gz`: full account/cohort records.
- `nominees-before-validation.json`: frozen selection and development scores.
- `personal-risk-scenarios.json`: all risk/slot scenarios, including guard failures and margin assumptions.
- `nominee-ledgers.json.gz`: complete trade/entry/equity/cycle ledgers for frozen nominees.
- `retained-personal-core3-control.json`: original3-asset2%control, separately executed.
- `grid.json`, `grid.sha256`, `inputs.json`, `PROTOCOL.md`: prespecification and input provenance.

## Reproduce

```bash
python scripts/research/crypto-performance-20261212/grid.py
python scripts/research/crypto-performance-20261212/acquire.py --minutes --workers 12
python scripts/research/crypto-performance-20261212/features.py
python scripts/research/crypto-performance-20261212/study.py --workers 6
python scripts/research/crypto-performance-20261212/report.py
```

## Primary sources

- [Kim and Hansen, quarter-hour effect](https://arxiv.org/abs/2607.09426).
- [Liu and Tsyvinski, Risks and Returns of Cryptocurrency](https://www.nber.org/papers/w24877).
- [Liu, Tsyvinski and Wu, Common Risk Factors in Cryptocurrency](https://www.nber.org/papers/w25882).
- [CFT current FAQ](https://cryptofundtrader.com/faq/).
- [Hyro qualifying trading days](https://www.hyrotrader.com/faq/evaluation-process/minimum-trading-days/).
- [Hyro daily drawdown](https://www.hyrotrader.com/faq/rules/how-is-the-5-daily-drawdown-calculated/).
- [Hyro funded exposure limits](https://www.hyrotrader.com/faq/rules/are-there-any-other-rules-for-a-funded-account/).
- [Hyro Instant first payout](https://www.hyrotrader.com/faq/hyrotrader-account/how-does-the-first-payout-work-on-hyro-instant/).
- [Hyro automation conditions](https://www.hyrotrader.com/blog/prop-firms-that-allow-bots/).
- [Bybit closed-position API](https://bybit-exchange.github.io/docs/v5/position/close-pnl).
