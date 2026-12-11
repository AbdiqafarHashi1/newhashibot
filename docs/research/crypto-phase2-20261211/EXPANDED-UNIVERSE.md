# Phase 2 revised growth scope and account policy, 2026-12-11

## Decision
Owner relaxed the original return and completion ambitions. No replacement guaranteed target or independent qualification threshold has been established. Retain existing measured demo baseline; add wider Personal Growth only as an isolated measured-release candidate. No live promotion, deployment or database changes.

## Reproducible comparison
Restore the pinned archive with `python scripts/research/gold-turbo/restore_crypto_validation.py`.
Then run:
```sh
node --experimental-strip-types scripts/research/crypto-phase2/expanded-offers.ts > /tmp/phase2-expanded-offers.json
python scripts/research/crypto-phase2/expanded-replay.py /tmp/phase2-expanded-offers.json > /tmp/phase2-expanded-results.json
node --experimental-strip-types scripts/research/crypto-phase2/turbo-pilot.ts --doge-native5 > /tmp/phase2-doge-turbo.json
```
Native USD-M, November 1–26 inclusive, 2026: 10 symbols (BTC ETH SOL BNB XRP ADA DOGE LINK AVAX LTC), 2496 15-minute equivalent candles per asset, 4h warmup, 78 funding events per asset. DOGE 15m aggregated from native 5m. Archive and manifest hashes checked; no new data or reserved holdout accessed. 46 pullback, 74 SOL EMA adapter, 9 SOL swing offers. 64 fixed account comparisons. Ordinary modeled fee 5bps and slippage 2bps per side; adverse slippage 10bps per side. Lower risk halves the existing risk policy and uses one slot. Sampled trade-price equity proxy, not provider marks/fills. This is reused development data and only 26 days.

| Mode / scope | Ordinary result | Adverse result | Ordinary sampled DD |
|---|---:|---:|---:|
| Personal H4, 3 assets | +9.16% / 4 settled | +8.40% / 4 settled | 6.36% |
| Personal H4, 10 assets | +23.95% / 8 settled | +24.33% / 7 settled | 10.03% |
| Personal mixed, 10 assets | +19.20% / 15 settled | +19.40% / 12 settled | 9.89% |
| Personal mixed, half risk, one slot | +4.02% / 16 settled | +4.45% / 13 settled | 2.86% |
| Evaluation mixed, 10 assets | P1 November 14; P2 incomplete | P1 November 15; P2 incomplete | 6.21% |
| Funded mixed, 10 assets | +2.13% | +1.81% | 2.04% |
| Generic Instant mixed, 10 assets | +1.36% | +1.15% | 1.31% |

These are not independently qualified or guaranteed returns. Higher adverse-cost return in this particular growth replay reflects different admissions/occupancy, not beneficial slippage. Do not extrapolate annual/monthly results from eight trades. Instant simulation is generic, NOT Hyro contract parity.

## Accounting correction
Prior replay skipped exchange funding times a few milliseconds after the candle boundary (153/276 per asset in the earlier sample; 35/78 per asset in November). Fixed boundary attribution for carried positions and reran. Corrected May–July 2025 mixed development comparison: Personal +19.80% ordinary / +10.16% adverse over 92 days. Account-target evaluation both phases 32.052 / 51.906 days; Funded full-window modeled target +5.09% / +5.01%; generic Instant +3.00% / +3.15%. Independent 30-day target locks within this reused development window: Funded 1/3 ordinary, Instant 2/3 ordinary, both 0/3 adverse. These replace earlier exact figures from the unfixed replay. No promotion on this evidence.
Receipts from local replay: expanded JSON SHA256 0d9ddd5fef0904354f95ebabc669be0a1d182a949696143dc8eb896b7905bdf1; DOGE native5 JSON db0c1a164b9974623a9daad8fedc90151f8e7c334e9d383ae750f4687d9dbd2a; corrected old-window JSON fbea1fd6a3bdb51ba516aaeed2c3545f7793e6fab05ac06e16f091a1c86d56a4. Local receipts are not attached to this commit; scripts reproduce the comparisons from pinned source.

## Turbo
Native DOGE 5m pilot: at 5bps fee + 1bp slippage per side, quick -8.59% PF .338; partial runner -8.49% PF .349. Even zero modeled fee/slippage, retaining spread and funding, quick -5.75% PF .837, runner -7.92% PF .738. Keep both entries disabled. Basket management remains available as isolated sandbox code, not live dispatch.

## Provider-specific Instant preview
Public Hyro rules reviewed December 11: static 5% overall and 3% daily loss from initial balance, daily reference is equity at UTC day start, 2% single-trade warning rule, three qualifying closed trading days before first payout, funded margin/notional limits, capped gross eligible profit 5% of initial and minimum net $25. Sources:
- https://www.hyrotrader.com/faq/getting-started/what-is-hyro-instant/
- Hyro official FAQ for daily drawdown, payout requirements and funded margin/notional limits.
- Hyro official API/bot FAQ: automated strategy must be the trader's own. Shared commercial bot permissions not established.

New Hyro policy is a pure preview with contract and automation-permission gates, static floor, exposure checks and first payout review flag. Provider records must establish qualifying days, warnings, equity, positions and payout split; caller-provided preview fields alone are never order authorization. Internal 3% target and .35% entry-risk ceiling are proposed comparison settings, not Hyro requirements. Does not send orders, request payouts, calculate qualifying days from raw receipts, handle provider warnings authoritatively, or establish the account agreement. Actual Instant runtime integration and qualification remain open. No fake pass or payout.

## Release status
Expanded H4 candidate has separate execution ID and exact versioned forward-demo release gate. Existing three-asset baseline unchanged. No new strategy promoted. Signal Mode unchanged. Funded/Instant target-cycle helpers remain previews; evaluation baseline not replaced. Pending: independent data/forward qualification and integration of eligible mode-specific execution, provider contracts and permissions. Phase 2 development can be integrated safely after CI but commercial activation is not certified.
