# Crypto VIP funding capture feasibility

**Retire this fixed 24-hour, two-leg taker variant for VIP.** None of 270 BTC/ETH/SOL asset-days earned enough funding to pay even the assumed 20 bps round-trip cost on a matched notional. The strongest realized 24-hour funding sum was 3.29 bps, leaving a 16.71 bps shortfall under unchanged basis. The minimum was −2.5218 bps. Funding and basis P&L are different components; the direct screen concerns income from funding.

| 2025 month | Days with complete inputs | Base candidates | Stress candidates | Inactive days in both |
|---|---:|---:|---:|---:|
| May 2–31 | 30 | 0 | 0 | 30 |
| June 1–30 | 30 | 0 | 0 | 30 |
| July 1–30 | 30 | 0 | 0 | 30 |

The causal selection rule also admitted no trades. Both cost arms produced zero modeled admissions per evaluable day. Realized R per trade, win rate and PF are undefined. There were no fills for an arrival-delay comparison. May 1 lacked trailing history and July 31 lacked the following midnight settlement in the archive.

The independent 0/5/15-minute replay of the existing subscriber baseline remains **blocked**. Historical 15m klines and the November five-minute subset were previously inspected, and the price fields are trades, not executable two-sided books. The prior cross-venue quote calibration covers one BTC date with no 4h warm-up. Published monthly signal frequency, inactive subscriber days, net realized R and cost/delay sensitivity of that baseline remain unknown. No independent window or real-world release, delivery or entry was established.

The fallback used only retained settlement files. Neutral notionals and unchanged relative basis are modeling assumptions. Spot and perpetual executable quotes, fees paid by actual subscribers, basis drift, slippage, funding notional variability, margin, venue eligibility, legging and liquidation remain unverified. No need to acquire quote data for this failed variant. A future independent baseline test needs a previously unused, time-synchronized multi-asset quote window and pre-window source candles adequate for strategy initialization.

Reproduce from repository root with `python scripts/research/mission1/vip_carry_screen.py`. [Frozen protocol](PROTOCOL.md) · [Input hashes and 90 daily decisions](receipts.json).
