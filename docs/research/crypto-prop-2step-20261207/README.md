# Crypto Prop 2-Step research handoff

Status as of December 7, 2026. The workspace is prepared from main immediately after merged PR #281. The owner’s C1–C3 configuration has been replayed. [Campaign results and receipt](../crypto-prop-2step-campaign-20261207/RESULTS.md). The Forex/Gold research is frozen in draft PR #282 at `27a63c3867482585c4249f9721922fc52b24266d`.

## Owner-specified benchmark

| Parameter | Value |
| --- | --- |
| Starting balance | $25,000 |
| Phase 1 profit objective | 8%, or $2,000 on a $25,000 reference |
| Phase 2 profit objective | 5%, or $1,250 on a $25,000 reference |
| Daily loss limit | 5% |
| Maximum loss | 10% static, a $22,500 floor on the $25,000 reference |
| Strategy timeframes | 1H and 4H |
| Market hours | 24/7 |
| Execution costs | Stressed taker fees and slippage. 6 bps taker and 5 bps adverse slippage per fill, plus archived 8H funding. |

The [frozen campaign protocol](../crypto-prop-2step-campaign-20261207/PROTOCOL.md) records the reset clocks, venue, sizing, funding and simulated payout conventions for C1–C3.

## Existing evidence

- [E/G native-bracket protocol, replay and receipt links](../crypto-prop-native-bracket-20261205/RESULTS.md)
- [Scheduled paper worker and venue evidence](../../../v2/deploy/bybit-prop.md)
- [Replay policy entry point](../../../scripts/research/mission1/crypto_prop_native_policy.py) and [paper worker](../../../scripts/research/mission1/crypto_prop_paper_worker.py)
- [Experiment registry](../EXPERIMENT-REGISTRY.md)

## Current checkpoint

Preserve the [latest receipt](../crypto-prop-2step-campaign-20261207/receipt.json.gz) and [saved comparator](../crypto-prop-2step-campaign-20261207/BASELINE.md). Provider cash and execution remain outside the historical replay.

[Latest pure 4H upgrade and matched C1+C2 control](../crypto-prop-4h-upgrade-20261207/RESULTS.md). Both sets of dated simulation receipts are retained.

[Latest C1+C2 macro and Verification replay](../crypto-prop-c1-c2-macro-20261207/RESULTS.md) compares the requested combination and each change in isolation on the same start dates.
