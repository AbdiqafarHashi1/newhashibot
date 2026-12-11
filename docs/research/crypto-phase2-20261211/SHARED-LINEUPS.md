# Phase 2 shared crypto lineups — development evidence, 2026-12-11

## Decision
Reuse confirmed Crypto VIP strategy outputs through the independent candidate bridge. The candidate inventory contains 11 crypto engines (7 Spot, 4 USDT perpetual); the 10 Forex engines are outside this phase. Spot inputs and exits must remain Spot-native. Keep the existing measured Personal 4H and Cell 47 baselines intact. Neither a published VIP signal nor these development results are an execution release.

## Reproduction (offline)
```sh
node --experimental-strip-types scripts/research/crypto-phase2/vip-execution-offers.ts > /tmp/phase2-offers.json
python3 scripts/research/crypto-phase2/account-replay.py /tmp/phase2-offers.json > /tmp/phase2-account.json
python3 scripts/research/crypto-phase2/shared-vip-replay.py > /tmp/phase2-vip-ledger.json
node --experimental-strip-types scripts/research/crypto-phase2/turbo-pilot.ts
```
The first replay uses archived BTC/ETH/SOL USD-M 15m history, March–April warmup, May 1–August 1 2025 evaluation window. Closed-candle offer generation, next-open fills, signed funding, stop-first OHLC, sampled equity guards, and modeled 5 bps taker fee plus 2 or 10 bps slippage per side. These are reused development dates, not independent qualification or actual provider fills.

## Measured development outcomes
Mixed lineup = existing Personal 4H pullback + SOL H4 continuation + SOL M15 EMA scalp. The existing pullback remains the return comparator, while the mixed lineup improves frequency.

| Personal full 92-day window | Entries | Return | Return with adverse slippage |
|---|---:|---:|---:|
| Pullback, two-slot comparison | 24 | 23.86% | 18.46% |
| Mixed | 77 | 20.37% | 10.65% |

Mixed independent 30-day Personal starts (May 1, June 1, July 1): +2.91%, +1.74%, +14.40%; 12, 36, 30 settled trades. The existing single-slot release is not replaced by this comparison.

Mixed $25k Evaluation normal-cost full window: both modeled phases (8%, then 5%) reached June 11, 21:45 UTC, 41.90625 days after start. Funded continuation starts at the following 15m boundary; 5.3764% gain locked July 18, 05:15 UTC. No provider-issued account or payout is represented. At adverse slippage the mixed challenge did not reach both targets. Other completed challenge paths did not reach a funded target in their remaining windows.

Independent mixed 30-day Funded: 1/3 target locks at 5%; Instant: 2/3 at 3% under normal cost. Instant drawdown policy is illustrative, not a verified vendor contract. No 30-day full challenge pass in the three independent monthly starts. The May-to-August Instant run locks +3.1763%.

## Broader priced-candidate archive
Eleven 30-day windows, using previously priced AAVE basis, DOGE breadth and SOL continuation candidates (HOURLY_SWING), with 8/15 bps per-side modeled friction and signed funding. No intrabar account equity; reserved stop-risk is a proxy and unresolved paths are not fabricated into successful exits. At 8 bps: Personal mean closed-balance change +5.073%, 9/11 positive, 227 admissions, 8/11 windows unresolved; at 15 bps: +3.36%, 7/11 positive. Evaluation 2/11 eventual both-phase passages per cost, zero within 30 days; no complete funded target following those passages. Independent Funded and Instant 1/11 target locks each at ordinary cost, zero at adverse cost. This is diagnostic, not a qualification pass.

## Turbo
Same original Turbo entry rules and basket manager: 5 bps fee + 10 bps slippage per side, QUICK -9.86%, PF .095; 5+1 bps PF .482; 2+1 bps PF .589; zero modeled fee/slippage (spread and funding retained) PF .867. The manager is reusable but reducing friction does not rescue these entries. No additional risk is used to conceal this. The ORB adaptation is tested independently, not claimed as a replication or promoted.

## Remaining release gates
- All four products need independently qualified lineups and real execution authorization through the existing measured-release authority. The candidate bridge and cycle previews are not order dispatch.
- Obtain native M5 and Spot archives before testing the six external Spot engines and daily Spot trend on their original venue. Do not port them silently to perpetuals.
- Preserve the sealed holdout. Provider-confirmed permissions, fee tier, mark-price drawdown, order filters, close receipts and payout rules are mandatory for activation.
- 30% monthly Personal, two-to-three daily trades, under-30-day Evaluation, repeated funded and instant cycles are objectives, not measured guarantees.
- No Supabase activation, order placement or live promotion performed.
