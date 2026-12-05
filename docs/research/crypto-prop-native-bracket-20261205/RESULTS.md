# E/G native 6R replay and execution verification

H is outside the active policy. G uses a finite 6R target and a tightening SuperTrend stop in the replay and the paper worker. All four standalone challenges reached five qualifying days and finished above their equity targets.

| Window | Mode | E / G entries | Win rate | PF | Max static DD | Net return | Final challenge lock (UTC) |
|---|---|---:|---:|---:|---:|---:|---|
| May–Jul 2025 | Phase 1 | 3 / 5 | 50.0% | 3.085 | 0.75% | +8.30% | May 15, 17:15 |
| May–Jul 2025 | Phase 2 | 1 / 4 | 40.0% | 17.051 | 0.75% | +5.52% | May 15, 17:15 |
| May–Jul 2025 | Funded | 1 / 4 | 40.0% | 1.841 | 0.75% | +2.67% | — |
| Nov 1–26, 2026 | Phase 1 | 5 / 4 | 66.7% | 4.097 | 1.23% | +9.82% | Nov 9, 13:15 |
| Nov 1–26, 2026 | Phase 2 | 5 / 4 | 77.8% | 2.882 | 1.23% | +5.69% | Nov 9, 13:15 |
| Nov 1–26, 2026 | Funded | 3 / 3 | 66.7% | 3.310 | 1.16% | +6.98% | — |

May Funded locked at +5.83% on May 8 at 15:30 UTC. November Funded locked at +6.98% on November 8 at 22:00 UTC. June and July stopped around −1.5% each and missed their payout thresholds. No withdrawals are assumed in the replay. See the [protocol](PROTOCOL.md) and [receipt](receipt.json).

## Venue workflow

- The native Bybit worker accepts risk-approved, pre-sized E/G intents for an isolated one-way symbol. It builds one attached market or limit bracket request, persists its client ID before submitting, and reconciles by that ID. Timeout recovery never sends another entry. A fill must match the requested quantity, the position direction and size, the two trigger prices, and working venue conditions for both SL and TP.
- The worker polls about every two seconds during a 15-second entry verification window. It persists two permitted repair attempts. A failed check cancels a possibly working entry and submits a reduce-only close bounded by the proven owned fill. It checks for late fills and requires two flat, terminal observations. If venue evidence remains unavailable, the journal stays in recovery and needs follow-up. Critical alerts are persisted and optionally sent through the dedicated Telegram relay.
- The hourly callback accepts a confirmed SuperTrend line. It tightens the stop only, submits both stop and unchanged target in Full-position mode, and verifies that both remain active. An opposing signal leaves the last valid exchange stop in place. The entry's 6R TP is based on the pre-submit reference and tick-aligned stop, because actual fill is unknown at attachment time.
- Reconciled position management requires a trusted scheduler to call the worker for post-risk intents, confirmed 1H closes and recovery. The paper worker and ordinary production command queue do not automatically dispatch these venue orders. Initial Bybit integration is one-way USDT perpetuals and assumes sole ownership of the symbol during each reservation.
- Binance USD-M uses a separate conditional order endpoint, and its batch API does not guarantee matching order. The atomic-required route stays blocked. No entry is sent as a workaround. [Binance USD-M trade API](https://developers.binance.com/en/docs/catalog/core-trading-derivatives-trading-usd-s-m-futures/api/rest-api/trade)
- Bybit recognizes attached SL/TP on creation and treats the placement acknowledgement as asynchronous. The Full-position trading-stop request includes both legs to avoid making a one-sided modification. [Place Order](https://bybit-exchange.github.io/docs/v5/order/create-order) · [Set Trading Stop](https://bybit-exchange.github.io/docs/v5/position/trading-stop)

## Funded reset

The starting monthly floor is −1.5%. An authenticated /unlock_next_month schedules the next UTC month reference as the lesser of the observed equity and $25,000. It preserves the account balance and cannot clear static risk or unlock the current month. If the old payout is still carried and already clears $26,300, entries and new payout locks are suspended until an observed post-payout mark is below that threshold. The paper worker cannot attest that money was withdrawn.

## Smoke test

Offline fixture payload, with no network or venue writes:

```bash
node --import tsx scripts/execution/TESTNET_SMOKE_TEST.ts
```

A connected test needs demo or testnet API credentials in the service environment, a valid size in BYBIT_SMOKE_QTY, and a flat symbol reserved exclusively for the test. Choose BYBIT_SMOKE_ENV=demo or testnet. The credentials are BYBIT_DEMO_API_KEY and BYBIT_DEMO_API_SECRET for demo, or BYBIT_TESTNET_API_KEY and BYBIT_TESTNET_API_SECRET for testnet. The runner expressly rejects mainnet and uses a separate broker-bound journal at .tmp/crypto-prop-venue/bot_state.json. Set BYBIT_SMOKE_STATE to use another file.

```bash
TESTNET_SMOKE_TEST=1 DRY_RUN=false node --import tsx scripts/execution/TESTNET_SMOKE_TEST.ts
```

It checks submitted entry, active venue bracket, restart readback, tightened stop, unchanged 6R TP, and reduce-only cleanup. It uses an explicitly tighter diagnostic stop for the smoke step. BYBIT_SMOKE_RESUME=1 cleans up an existing journal without entering again. On an Ubuntu host, the kernel lock is released when the worker exits. Leave the lock file in place and use resume. Telegram credentials are optional for critical alert forwarding. The connected verification stopped before network access because the workspace has no demo or testnet credentials. The transport-mocked end-to-end test verified the combined request, asynchronous lookup, stop update, unchanged TP and durable state.

## Continuation

Bind an isolated demo account, verify live-format position and conditional-order evidence with the smoke command, and wire authenticated risk decisions plus verified 1H candle-close events into the native worker. Prove scheduled recovery after a restart before enabling execution. Binance requires documented atomic support or an explicit change to the atomic requirement.
