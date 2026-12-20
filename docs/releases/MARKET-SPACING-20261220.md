# Candle ranges, stop placement and demo order books

## Changes for new crypto signals

Use the last completed bars of the Bybit linear contract being traded. One unit is the larger of ATR(14) and the median candle range in the window. The minimum stop distance is measured from the confirmed close. Keep the original invalidation and allow at least the larger of the buffer column and half the 75th percentile adverse wick beyond structure. For a breakout retest, clear both the retest extreme and the original broken boundary. Round long stops down and short stops up to a valid source tick before pricing the plan.

| Track | Bars | Minimum distance in units | Buffer in units | First exit as share of projected move |
|---|---|---|---|---|
| Scalp | 12 × 5m | 0.80 | 0.12 | 45% |
| Intraday | 16 × 15m | 1.25 | 0.22 | 50% |
| Swing | 24 × 1h | 1.75 | 0.32 | 60% |

The detector still supplies the final target from the observed range or previous extreme. Check current spread, depth, costs and the original range of viable entries. Skip setups with insufficient room. When the structural move offers at least twice the initial risk, require the first level to clear one risk unit, the admitted entry window and costs. Require the blended exit to pay at least one risk unit net of modeled costs. Take half at that first level and protect the remainder at entry after a verified fill. Otherwise retain a single structural exit if viable. An entry-price stop still incurs costs. No additional hold time, guarantee of profits or forced daily supply.

For a potential hit inside an immediate entry candle, the published tracker verifies one-minute data against the original Bybit candle for both single and split targets. Ignore pre-entry wicks. Process later minutes in time order and use stop priority when a stop and target are both possible in the same minute. Keep the reporting time at the parent close. A missing or inconsistent window holds the cursor for retry. Account fills remain independent.

## Development replay

Use stored crypto candidates with linked plans through 2026-12-20 01:08 UTC. Apply spaceCryptoSetup to the original candidate and observation bars. Use alignStrategyStop with the original admission quote tick, then admitStrategyCandidate with that same quote, policy and quote time. Evaluate intradayExit only for passes. This is a fixed-price comparison and does not simulate future candles, model decisions or fills.

| Previously published | Original | Passed revised price checks | Split possible |
|---|---|---|---|
| Scalp | 18 | 13 | 4 |
| Intraday | 5 | 2 | 1 |
| Swing | 0 | 0 | 0 |

For the 00:45 UTC DOT retest the prior stop of 0.597475 was above the broken boundary of 0.5974. The new outward-rounded stop would be 0.5957. At the original ask of 0.5988 and unchanged target of 0.6035 the net reward was approximately 0.88 times the modeled risk. This fails the price check. No stored trade, outcome, comparison or holdout was rewritten.

## Owner sandboxes

Target 3% of available capital at 5×. In single-asset Binance Testnet only, count separately reported free USDC at a nominal dollar in the size calculation when the aggregate available balance matches USDT. USDT covers the whole margin and fees. No conversion, account change or extra collateral is implied. Scope requires the existing approved owner demo grant. Customer, live and Prop allocation rules remain unchanged.

Validate up to 20 levels on the same sandbox, symbol and side with matching best prices and at most five seconds of age. Count only levels within the entry window, five basis points and one tenth of the stop distance. Reserve for the deepest counted level. If unavailable, count the visible side of the native ticker once. Recheck the actual order size just before dispatch. A snapshot cannot guarantee fill price. Native limits, spread, existing reservations, account safety and valid protection can still reduce or prevent an entry.

## Release and forward check

Apply the private exit validation migration first, then deploy binance-testnet-execution, account-signal-authorization, conditional-watch and market-scanner. Verify old receipt validity and both web hosts. On the first new published range-wick/v1 signal, compare each sandbox's available balances, signed quantity, actual fills, exit quantities, stop and cleanup. Check TP1 evidence before counting runner protection. Keep provider outcomes separate from the reference. Do not replay earlier trades. Compare net outcomes after costs by track and symbol before changing the floors.
