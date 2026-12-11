# Product-specific Crypto entry and account-target study — 2026-12-11

## Owner direction
Develop and qualify separate strategy sets for Personal Smart Growth, Personal Turbo, Evaluation, Funded and Instant. Reuse shared source entries where appropriate, but preserve the actual venue and independently validate each mode's exits, risk and account lifecycle. Do not publish execution research to VIP or bypass existing execution authorization. Do not count software tests as profitability evidence.

## New frozen entry profiles
Ten versioned M15 USD-M profiles (two per mode) share a closed-bar directional regime calculation and differ in formation window, level lookback, target, stop envelope and maximum hold. Patterns: failed countertrend level reclaim and continuation breakout retest. They are original hypotheses inspired by momentum/reversal research, not reproductions of a published trading system. Relevant source: Wen et al., *Intraday return predictability in the cryptocurrency markets: Momentum, reversal, or both*, DOI 10.1016/j.najef.2022.101733. Costs and regime effects are material; see Svogun and Bazán-Palomino, *Technical analysis in cryptocurrency markets: Do transaction costs and bubbles matter?*, DOI 10.1016/j.intfin.2022.101601.

Native venue BTC/ETH/SOL only, 200-bar readiness, contiguous closed 15m candles, 90s entry freshness, fixed profile parameters. Explicit research catalogue preview `crypto-mode`; normal scanner catalogue and execution authorization exclude these ten IDs. Do not enable them as a side effect of a future measured release.

## Actual development replay
Reused May 1–Aug 1 2025 BTC/ETH/SOL archives and funding, no holdout access. 276 newly generated offers across the ten profiles; 120 mode-lineup cases (baseline / specialized / combined), 80 standalone cases and 64 paired account-target cases. All use the same existing 15m account model, 5bps fee and 2/10bps slippage per side, one 92-day and three 30-day windows. The specialized Turbo test is a fixed-target comparison, not the basket receipt manager. The original account model uses sampled trade-price equity, conservative stop-first OHLC, approximate simultaneous-position adverse marks, illustrative Instant floors, and no provider order-size/settlement parity. Results cannot establish independent qualification.

Standalone Smart break-retest +1.53% ordinary over 92 days, PF 1.23; -0.23% adverse. Other specialized sleeves did not displace retained controls. Keep all ten private, not defaults. Existing Personal growth baseline is retained; no new profitable Turbo profile selected.

## Useful candidate: close when net liquidation meets the account target
The existing shared 4H pullback + SOL continuation + SOL EMA scalp is compared unchanged except for an optional account-target close: compute modeled net liquidation at the current observed bar open or close, subtract fees and adverse exit fills, flatten when the applicable phase/cycle target can be satisfied, and only record target completion after the modeled settled balance clears it. Do not confuse open P&L with a completed challenge or payout. Original replay default unchanged.

| Ordinary-cost comparison | Existing fixed-exit account target | Account-target close |
|---|---:|---:|
| Evaluation both phases, 92-day window | 41.906 days | 32.052 days |
| Funded 5% target in three independent 30-day starts | 1/3 | 2/3 |
| Funded full-window lock | May 31 01:45 UTC | May 30 08:15 UTC |
| Instant 3% target in three independent 30-day starts | 2/3 | 2/3 |
| Instant full-window lock | May 30 08:15 UTC | May 23 09:15 UTC |

Mixed Evaluation under adverse slippage changes from no complete pass to 52.104 days. No 30-day full pass in the three monthly starts. Sampled peak drawdown for mixed target-aware Evaluation: 5.57% ordinary / 9.93% adverse, not the provider static loss measurement. Funded adverse 30-day targets remain 0/3, Instant adverse 0/3. Retain these limitations.

The new quote-bound `estimateCycleLiquidation` and Funded/Instant preview can request CLOSING when estimated proceeds meet a target, but cannot create payout eligibility until booked balance, equity, cycle profit and zero positions/orders agree. Requires current complete account-bound exit quotes; no favorable quote credit. It is still a pure preview; persistence, authoritative provider quote sourcing, qualification and live dispatch integration remain open. Do not replace the selected Cell47 profiles.

## Reproduce
```sh
node --experimental-strip-types scripts/research/crypto-phase2/vip-execution-offers.ts > /tmp/vip-offers.json
node --experimental-strip-types scripts/research/crypto-phase2/mode-offers.ts /tmp/vip-offers.json > /tmp/mode-offers.json
python3 scripts/research/crypto-phase2/mode-account-replay.py /tmp/mode-offers.json > /tmp/mode-account-results.json
```
Local exact entry evaluator generated the real archived fixture at 1746445500000 (BTCUSDT sell 93892.4, stop 94260.15857142856). Single/batch parity, venue, gap, mutable parameter and research-only assertions passed. Hosted integrated tests added; check CI on exact commit.

The exploratory local output hashes (separate initial files, before combining the runner): offers f713fafc1ba3dd489e571b96981608422e8b7791c243376afc64efb22c1b2a60; lineup receipt 40d007eb1992138a0730df6739fe8fc2d0e0706e4446ae1ebc980122e923d86b; standalone receipt 578fca85f8580f1e50d83e3d04cc42cdae3a6389b145b128740a7ae234fb9955; target receipt 01f0695135db22a678f00e07a2cb2464ed060c3ccc9c96534f97b80228ee36ac. These are provenance, not hashes of the final combined output.

No new release qualification or live account changes. PR #295 stays the integration branch; Signal Mode remains untouched.
