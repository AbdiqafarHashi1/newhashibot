# Forex and Gold: two distinct mechanisms, 504 frozen configurations

## Decision

**No new performance promotion. Preserve the existing native Gold H1 development control and existing source-approved releases.** The broad study is implemented and measured; the proposed session-noise and intraday relative-momentum entries did not meet the frozen later-block cost test. There are no broker/database writes or newly activated strategies in this work.

Five of 504 configurations passed development criteria. They yielded three group nominees. All three failed at least one of the fixed May–June and July–August ordinary/adverse checks. The other eleven frozen group choices remain explicitly rejected diagnostics. These are two economic information sets with 504 entry/exit/horizon variants, not 504 independent strategies.

## Data, frozen decisions and actual scope

The study restored **294,502 M5 bid/ask bars**, originally aggregated from **99,383,570 observed dealer ticks**, in 48 symbol-month files. It did not replay ordered raw ticks. Source: existing Exness Raw Spread artifact 16601198377, run 48938064184. No vendor price redownload and no reserved holdout access.

January 2025 is warmup; February–April selects; May–June validates the locked nominees; July–August is a fixed later diagnostic. All dates had earlier project use. The protocol was written before calculating these outcomes. Full grid and nomination hashes are in [summary.json](summary.json) and [frozen-selection.json](frozen-selection.json). [Protocol](PROTOCOL.md) · [Account mechanics](ACCOUNT-MODEL.md) · [Coverage](coverage.json).

The new noise family uses the prior 14 complete same-clock session moves, not a rolling price channel. The relative family synchronizes five native USD majors and ranks correctly oriented currency returns; an unavailable strongest-versus-weakest cross is rejected rather than synthesized. The source studies concern SPY intraday movement and longer-horizon currency momentum. The H1/M30 Forex applications here are adaptations, with no copied code or transferred profitability claim.

## Fixed nominees: later outcomes

All numbers below include observed spread and the declared fee/slippage case. No parameter was changed after the later outcomes. `R` uses the initial executable risk reserve; it is not an account-return percentage.

| Candidate | May–June ordinary R | May–June adverse R | July–August ordinary R | July–August adverse R | Later ordinary closes | Decision |
|---|---:|---:|---:|---:|---:|---|
| FX relative, 72 common hours | -4.28 | -9.41 | -10.94 | -14.73 | 64 | No promotion |
| USDJPY London noise / band return | 1.54 | -4.05 | 1.15 | -6.11 | 123 | No promotion |
| USDJPY New York noise / 2R | -4.14 | -8.98 | 8.17 | 3.08 | 97 | No promotion |
| Gold H1 control | 0.89 | 0.77 | -2.01 | -2.25 | 54 | Retained comparator |

The London USDJPY rule has a small ordinary-cost contribution, but its net win rate is only 50.85% in May–June and 37.50% in July–August before arrival delay. The 72-hour relative rule had +12.24R in development and then −15.21R across the two later ordinary blocks. That is an information-transfer failure, not something larger position size repairs. New York noise switches from a negative to a positive block and carries a separate unresolved source path.

## VIP: actual delayed-fill scorecard

The reference below uses five-minute subscriber arrival and two portfolio slots, with a maximum of one USD FX leg plus Gold. These are modeled fills, not delivered Telegram messages. Ordinary cost includes USD 3.50 per lot per side, 0.5bp FX slippage per side or USD 0.02/ounce Gold, plus the observed spread. Adverse cost uses USD 5, 1.5bp FX or USD 0.05 Gold; spread is still observed.

| Book | Block | Cost | Fills | Net win % | PF | Net R | Fills/Nairobi weekday | Quiet weekdays |
|---|---|---|---:|---:|---:|---:|---:|---:|
| Gold control | May–June | ordinary | 18 | 44.44 | 0.60 | -3.51 | 0.41 | 30/44 |
| Gold control | July–August | ordinary | 23 | 47.83 | 0.87 | -1.19 | 0.51 | 28/45 |
| Gold + London noise | May–June | ordinary | 48 | 54.17 | 0.96 | -0.61 | 1.09 | 13/44 |
| Gold + London noise | July–August | ordinary | 54 | 50.00 | 0.77 | -4.65 | 1.20 | 14/45 |
| Gold + all three | May–June | ordinary | 80 | 46.25 | 0.69 | -10.14 | 1.82 | 7/44 |
| Gold + all three | July–August | ordinary | 88 | 46.59 | 0.75 | -8.92 | 1.96 | 6/45 |
| Gold control | May–June | adverse | 18 | 44.44 | 0.59 | -3.59 | 0.41 | 30/44 |
| Gold control | July–August | adverse | 23 | 47.83 | 0.84 | -1.39 | 0.51 | 28/45 |
| Gold + London noise | May–June | adverse | 48 | 45.83 | 0.76 | -3.73 | 1.09 | 13/44 |
| Gold + London noise | July–August | adverse | 54 | 46.30 | 0.61 | -8.05 | 1.20 | 14/45 |
| Gold + all three | May–June | adverse | 80 | 42.50 | 0.52 | -15.90 | 1.82 | 7/44 |
| Gold + all three | July–August | adverse | 88 | 43.18 | 0.56 | -16.33 | 1.96 | 6/45 |

Adding all three increases later-block frequency to roughly 1.8–2.0 fills per weekday, while ordinary PF is 0.69/0.75. It therefore misses both the requested 4–5 daily cadence and the 65–75% / PF 1.5 quality objectives. The London-only addition improves May–June cadence and net R relative to Gold alone, but July–August and adverse costs remove that advantage. Zero/15-minute alternatives and every book are retained in [vip-portfolios.json](vip-portfolios.json); the signed admission IDs are in [vip-admissions.json.gz](vip-admissions.json.gz).

## Personal: capital, risk and slot results

288 account scenarios cover USD 500/5,000/25,000, 0.5/1/2% risk, one/two slots, eight frozen books and two cost cases. Native lot size is rounded down to 0.01 and margin use is bounded. Of these, 202 paths are complete and 86 require unresolved-position reconciliation. Across the complete paths there are **zero 30% months and zero 90-day doublings**. Repeated scenarios and overlapping 90-day starts are not independent probability observations.

At USD 25,000, 1% risk and two slots, the matched seven-month comparison is:

| Book | Cost | Net account return % | Observed maximum DD % | Entries | Best rolling 90-day % |
|---|---|---:|---:|---:|---:|
| Gold control | ordinary | 3.90 | 8.05 | 84 | 5.93 |
| Gold + relative | ordinary | -2.94 | 20.00 | 177 | 18.00 |
| Gold + London noise | ordinary | 8.07 | 12.04 | 275 | 7.66 |
| Gold control | adverse | 3.13 | 8.38 | 84 | 5.62 |
| Gold + relative | adverse | -8.21 | 20.00 | 164 | 12.00 |
| Gold + London noise | adverse | -12.57 | 19.74 | 275 | -0.35 |

The strongest observed complete ordinary-cost account was Gold + London noise, USD 500, 2.0% risk and 2 slots: **19.08% over seven months**, with 17.89% observed drawdown. Its exact adverse-cost counterpart returned **-10.60%**. This retrospective best row is not a new nominee. The best complete rolling 90-day outcome anywhere in the predeclared risk grid was 38.34%, below doubling.

At the matched USD 25,000 / 1% / two-slot setting, London noise adds 191 entries and displaces no Gold-control entry, yet adverse execution turns the combined book negative. The relative addition displaces 7 ordinary or 11 adverse control entries as its losses consume shared risk headroom. Small-account lot refusals change which trades can be taken, so a small account's selected return is not evidence that its strategy has a stronger edge.

The New York USDJPY quote path is missing the required April 14, 2025 **14:05 UTC** M5 bar after its 13:00 UTC entry. That position remains unresolved; continuous books that admitted it stop new risk. Their later flat-looking carried marks cannot be sold as completed returns. The raw +43.87% all-candidate ordinary marked case is one such incomplete book and is excluded from the best-complete comparison. [All Personal paths](personal-portfolios.json.gz).

## Evaluation, Funded and Instant

The corrected provider model produced 192 two-stage scenario rows. Every 30-day row has **0/26 full modeled completions**; every 90-day row has **0/18**. The best Phase 1 count is one in a 90-day FundedNext combined-book case, without a full two-stage pass. The target of 70% eventual completion, with most under 30 days, is not established by a 90-day capped diagnostic.

FTMO uses Europe/Prague with DST. FundedNext GMT+2 and GMT+3 are separate fixed-offset sensitivities and are not pooled. The prop comparison uses the existing bounded single-slot R account model: known holding horizon at admission, fresh Phase 2 account at the next modeled reset, 8% internal peak stop, 2% daily lock, and ordinary provider floors. Whole-trade MAE is only a retrospective stress diagnostic, never a made-up cash exit. Source gaps remain visible.

192 continuous Funded/Instant scenarios separately apply +5%/+3% objectives, time/consistency review and an explicitly hypothetical provider-confirmed withdrawal/debit sensitivity. No scenario produces more than **one** conditional completed cycle over the seven-month span. For example, Gold plus relative momentum at 0.5% risk produces one FTMO Funded conditional debit: ordinary trader share USD 406.10 with final retained balance USD 9,588.08; adverse trader share USD 460.45 with final balance USD 9,312.81. The larger adverse one-off debit comes from a different target-crossing time, not better terminal economics. Both later lose capital. At 0.25% Instant, the corresponding FTMO cases yield one conditional cycle with USD 252.75/251.59 trader share and final balances USD 9,682.36/9,364.49. These do not demonstrate recurring payouts.

Zero actual payouts occurred. News clearance, EA rights, provider confirmation and zero sub-30-second Quick Strike profit are hypothetical inputs, not observed compliance. M5 bars cannot establish that last condition. Withdrawals retain a 1% original-capital cushion above the firm floor, and carried booked floors remain intact. [All stage/cycle details](prop-portfolios.json.gz).

## Actionable disposition

- Preserve the exact Gold H1 control and previous source-approved releases; do not replace their measured status with these simulations.
- Keep both new families in the runnable research archive. No new native default or performance-qualified release follows from this result.
- London noise supplies additional independent admission times, but ordinary-to-adverse cost deterioration and subscriber delay are its concrete blockers. Only a separately measured, account-specific lower execution cost could justify a newly declared revisit; do not silently lower this study's costs.
- Intraday relative momentum needs a different, predeclared information hypothesis before another selection. Its frozen later ordinary results are already negative.
- The New York arm needs the missing historical path resolved before a continuous account result can be complete; even its independent later blocks are inconsistent.
- Keep the 30% Personal, 5%/3% cycle and VIP requirements unchanged. Higher risk and more children do not turn these negative transfer results into an entry edge.

## Verification, necessary repair and reproduction

**39 focused tests passed:** 18 new Python feature/settlement/account invariants and 21 existing provider/sequential tests. The new tests caught an omitted isolated entry timestamp in the Personal event clock. That scheduler was repaired and only the matched account comparison rerun; no entry definition, development ranking or fixed nominee was changed. Large tables are losslessly compressed and all failed configurations retained.

Restore the named existing artifact ZIP, then run from the repository root:

```bash
python3 scripts/research/phase3-distinct/study.py restore --archive /absolute/path/forex-native-history.zip
python3 -m unittest discover -s scripts/research/phase3-distinct -p 'test_*.py'
python3 scripts/research/phase3-distinct/study.py develop
node --import tsx scripts/research/phase3-distinct/control.ts .tmp/phase3-distinct/data docs/research/phase3-distinct-20261212/control-events.json
python3 scripts/research/phase3-distinct/study.py evaluate --control docs/research/phase3-distinct-20261212/control-events.json
python3 scripts/research/phase3-distinct/accounts.py
node --import tsx scripts/research/phase3-distinct/prop.ts docs/research/phase3-distinct-20261212
python3 scripts/research/phase3-distinct/report.py
```

The preservation receipt includes the archive and every normalized source hash. If the Actions artifact has expired, restore the exact first-party archives named in data-receipt.json and reproduce their pinned M5 aggregation; do not substitute a different vendor revision. Pure source-data verification does not grant trading permission.

### Primary research sources

- [Zarattini, Aziz and Barbon: Beat the Market, September 22, 2025 revision](https://concretumgroup.com/wp-content/uploads/2026/02/Beat-the-Market.pdf) — original equity intraday-noise mechanism; FX transfer unproven.
- [Original author's explanation](https://concretumgroup.com/exclusive-interview-with-carlo-zarattini-combining-quantitative-and-discretionary-trading/) — prior same-time moves, half-hour decisions and band exits.
- [Menkhoff, Sarno, Schmeling and Schrimpf: BIS Working Paper 366, December 13, 2011](https://www.bis.org/publications/working-paper-366-currency-momentum-strategies) — currency momentum with much longer horizons and explicit cost/implementation limits.
- [Exness public tick history](https://www.exness.com/tick-history/) — first-party reference quote source; target broker and actual fills can differ.
