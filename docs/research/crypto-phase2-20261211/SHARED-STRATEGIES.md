# Shared-strategy Crypto execution development replay — 2026-12-11

## Decision

Reuse exact Signal Mode entry callbacks where the execution venue and account policy match. The VIP catalogue is not automatic execution authorization. Spot rules must not be relabeled as perpetual rules. This is development evidence, not provider certification or approval to trade customer funds.

Existing selected Smart Growth sandbox strategy and Cell47 native prop profiles remain intact. The shared candidate adapter is separate from dispatch authority. Existing measured-release, entitlement, risk, ownership, order and protection gates remain mandatory. No live or database change.

## Reproduce

From repository root, using the retained qualification-B archives:
```sh
node --import tsx scripts/research/crypto-phase2/vip-execution-offers.ts > /tmp/vip-execution-offers.json
python scripts/research/crypto-phase2/account-replay.py /tmp/vip-execution-offers.json > /tmp/account-replay.json
node --import tsx scripts/research/crypto-phase2/turbo-pilot.ts
```

Recorded local artifacts:
- offers SHA256 ec39fc7580035372e9c04ec0557e40b76396eeb2a8616f2bf5ab83fb914862de
- account replay SHA256 1b041b11aada5bde540eb68cf074a39134f51acd6dd15b5fb58b37738ac51e17

May 1–August 1 2025 UTC, BTC/ETH/SOL USD-M, 8,832 15m bars per asset, retained H4 warmup, actual archived funding. Candidate counts: Personal H4 pullback 113; SOL VIP continuation 29; SOL VIP EMA scalp 183; opening range adaptation 235; Turbo trend 494, range 414, compression 215. The latter are proposals, not fills. Source callbacks are used for the three existing strategies; ORB is a closed-bar adaptation of a published first-candle breakout, not an exact reproduction of a stop-order test.

192 account cases: six lineups, four independent mode policies, two cost assumptions, one 92-day window and three independent 30-day windows. Ordinary model 0.05% fee and 0.02% slippage per side; stress 0.05% fee and 0.10% slippage per side. OHLC proxy marks, stop-first resolution, risk and exposure caps, no real order fills or venue quantity rounding.

## Strongest useful development evidence

| Account mode | Shared pullback + SOL continuation + SOL scalp, ordinary | Same, adverse |
|---|---|---|
| Personal | +20.37%, 77 trades, sampled DD 14.53% | +10.65%, 77 trades |
| Evaluation | Both 8% and 5% stages in 41.91 days | No full pass |
| Funded | +5.13%, May 31 target lock, 23 trades | +5.01%, Jun 21 lock |
| Instant | +3.18%, May 30 target lock, 21 trades | +3.18%, Jun 21 lock |

Personal 4H pullback alone: +23.86% ordinary, +18.46% adverse, 24 trades, sampled DD 13.93% ordinary. Shared mixed lineup adds opportunities but not return over standalone during this period. The additional ORB arm completed both evaluation stages in 51.91 days at both cost assumptions; no independent 30-day start passed both stages. Do not promote a winner selected from this reused interval. Preserve the original Cell47 profiles until independent evidence and provider permission support a change.

Independent 30-day mixed-lineup starts May 1, Jun 1, Jul 1: Personal ordinary +2.91%, +1.74%, +14.40%; adverse +0.64%, -1.58%, +10.90%. Evaluation 0/3 complete within 30 days at either cost. Funded target ordinary 1/3, adverse 0/3. Instant target ordinary 2/3, adverse 0/3. Adding ORB: Funded ordinary 2/3, Instant 2/3; both adverse 0/3. These are internal modeled targets, not actual provider passes, approved payouts, or recurring income.

## Turbo cost sensitivity

The original M15 Turbo entry rules fail the cost sensitivity check even without modeled fees and slippage (the small spread and funding remain). Quick PF approximately 0.87, runner 0.86 in that case. At ordinary 5 bps fee / 1 bp slippage PF approximately 0.48 for both. At 2 bps fee / 1 bp slippage PF approximately 0.59 and 0.57. Cost alone is therefore not the issue. The basket planner is reusable, but the original entries are not approved. Maker pricing requires modeling order placement, fills, missed orders and adverse selection; a lower assumed fee is not a maker implementation. Retain the old stress receipt in TURBO-PILOT.md.

## Activation boundary

Signal Mode has 11 distinct Crypto engines, including seven Spot and four perpetual engines. Seven Spot engines are not tested on this perpetual archive. Basis/breadth require additional spot/perpetual synchronized observations and are not included in these account runs. Full 15-symbol coverage, 5m data, sealed confirmation and provider quote/mark/fill parity remain outstanding. No claim of 30% monthly return or 70% challenge pass probability.

A production activation must verify the independent conditional-watch and account-signal-authorization schedules as well as the VIP scanner, protection monitors, market data freshness and provider rules. Do not bypass measured release authorization or use a Telegram receipt as order authority. Funded/Instant preview rules require a verified provider contract, persisted cycle state, reconciliation and an explicit reset/settlement receipt. Actual payout eligibility and automated third-party trading permission must be established independently. No new strategy has been promoted by this replay.
