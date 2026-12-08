# Multi-firm Crypto Prop operator planner

The local operator command resolves the active profile and stage from the account state file at each decision. Its router emits MT5 Bridge, Bybit and manual Telegram drafts from one common intent. This path is for pre-deployment verification and simulated demo handoff. It does not call providers, submit an order, publish Telegram content or request a withdrawal. Existing execution workers keep their existing account and activation controls.

## Operator commands

Use one state file for each verified demo account. The operator service identity owns the file and runs the command. The planner uses the existing file lock and atomic write helpers. No credentials are stored in this state.

```bash
python3 scripts/execution/crypto_prop_admin.py --state /path/to/demo-account.json profiles
python3 scripts/execution/crypto_prop_admin.py --state /path/to/demo-account.json status
python3 scripts/execution/crypto_prop_admin.py --state /path/to/demo-account.json select < selection.json
python3 scripts/execution/crypto_prop_admin.py --state /path/to/demo-account.json plan < decision.json
```

`select` accepts `firm_profile`, `account_stage`, `expected_revision` (0 on enrollment), and `snapshot`. The CLI can change the selection without restarting the host. A change requires a fresh DEMO snapshot from the same bound account, no open positions or broker orders, and acknowledgments for any previous drafts. It increments the revision so consumers can discard outdated work. A same-selection retry returns the original revision. Switching profiles within a stage carries forward cooldown, loss and payout locks and the consumed candle boundary. Breakout does not support Phase 2. A loss-locked state cannot be reset by selecting another profile. Use a separately provisioned state for a different verified account.

`plan` accepts `expected_revision`, `snapshot`, and optionally `market` and `quotes`. For a month-end request, `month_end_at` is the just-closed UTC boundary and `booked_month_profit` is for the closing month. Output contains stable draft IDs, the active revision and pause state. Repeat the same input to recover the same last batch. Provide the draft IDs in `snapshot.ack_ids` after the consumer reconciles or discards them. Pending broker orders and unacknowledged drafts block another batch. Alerts for manual review use the same output and acknowledgment mechanism.

| Input | Required content |
|---|---|
| `snapshot` | Verified DEMO `environment`, `account_id`, Unix seconds `as_of` (60s freshness), `starting_balance`, `balance`, marked `equity`, provider `day_open_at` and `day_open_balance`, `booked_month_profit`, `gross_notional`, `pending_orders`, open `positions`, `closed_sequence`, `closed_since_cursor`, and `ack_ids` |
| `positions` | Canonical symbol, bound `venue_symbol`, `position_id`, `side`, quantity in base units, plus `strategy`, `entry_price`, `stop_loss`, `favorable_price` and confirmed `tp1_filled` for a managed C2 runner |
| `closed_since_cursor` | Every fully closed position since the cursor, in sequence, with `sequence`, `position_id`, `closed_at` and net P&L after costs. Provider adapter must aggregate partials before emitting this event. Capture deal hashes and persist this ledger on the execution side before any connected demo. |
| `market` | All ten canonical symbols, each with 1,800–2,800 contiguous UTC hour candles in ascending order. Candle fields are `t,o,h,l,c,v`. `t` is open time in Unix seconds. The final candle must be closed at the relevant hourly boundary. |
| `quotes` | Canonical symbol to trusted binding of `venue_symbol`, `reference`, and Unix seconds `observed_at` (30s freshness). Supply quotes for proposed entries and managed stop changes. |
| Hyro evaluation | Include `credited_evaluation_profit` from the account's profit-distribution ledger. Daily flatten uses the lower of the configured 3.5% and 40% of the stage target (2% in Phase 2). |

All three routes include protection intent in the normalized contract. C2 calls for one half at 1.5R and entry-stop plus 2.2× confirmed H4 ATR management on the remainder. Bybit's draft quantity requires instrument quantization and the consumer must implement the split with reduce-only protection. MT5 base-unit sizing requires broker contract and lot conversion. Breakout produces a manual Telegram draft. The planner expects fresh venue truth, including the C2 partial-fill confirmation. These drafts do not bypass any native protection, dispatch, contract, or admin access certification.

A static guard latches the account, daily guards flatten and pause until a new provider day anchor, and the Funded loss streak only gates new entries. The planner emits a review only after a qualifying payout closes all inventory. The reviewer owns the firm's waiting periods and eligibility checks. For actual two-step progression it emits stage review, and the operator switches the stage after checking the provider.

## Contract checks before connecting

Treat the registry as requested HashiBot presets. BrightFunded's current 2-Step Bright contract specifies an 8% static maximum, 4% daily loss and three profitable days in each phase. The combined CFT/Bright preset has an 8.5% internal guard, so it needs a stricter Bright-specific guard and reset/eligibility wiring before use with a Bright account. Do not apply the CFT replay proxy as a Bright contract. [BrightFunded rules](https://help.brightfunded.com/en/articles/18450320-2-step-bright-evaluation-rules)

HyroTrader caps the contribution to evaluation progress from a day at 40% of the phase target. The clipping of counted profit remains a matter for the provider ledger even with the tighter bot cap. [HyroTrader profit distribution](https://www.hyrotrader.com/faq/rules/what-are-the-risk-management-conditions-at-hyrotrader/)

The historical CFT verification remains based on Binance perpetual prices, the hourly approximation of the CFT day anchor, and Bot payout models. Replay conclusions and deployment limits are summarized in the [confirmation report](../../../docs/research/crypto-prop-multi-firm-20261208/RESULTS.md).
