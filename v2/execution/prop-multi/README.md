# Multi-firm Crypto Prop operator planner

The local operator command resolves the active profile and stage from the account state file at each decision. Its router emits MT5 Bridge, Bybit and manual Telegram drafts from one common intent. This path is for pre-deployment verification and simulated demo handoff. It does not call providers, submit an order, publish Telegram content or request a withdrawal. Existing execution workers keep their existing account and activation controls.

## Profiles and evaluation equity tiers

| Profile | Adapter | Phase 1 / Phase 2 base risk | Phase 1 / Phase 2 sprint | Sprint trigger | Funded base risk |
|---|---|---:|---:|---:|---:|
| `CFT_2STEP` | MT5 Bridge | 1.65% / 1.45% | 2.20% / 1.95% | +2.00% | 0.55% |
| `BRIGHT_2STEP` | MT5 Bridge | 1.34% / 1.20% | 1.72% / 1.53% | +2.00% | 0.45% |
| `HYRO_BYBIT_2STEP` | Bybit | 1.65% / 1.45% | 2.20% / 1.95% | +2.00% | 0.55% |
| `BREAKOUT_1STEP_MANUAL` | Telegram | 0.80% | 1.10% | +2.50% | 0.40% |

The former three profiles now use sprint-only sizing with no evaluation loss-streak cooldown. The **CFT** winner was selected in the [bounded 54-cell evaluation replay](../../../docs/research/crypto-prop-ceiling-sweep-20261208/RESULTS.md). Bright and Hyro are proportional preview presets. Their numerical risks scale using each stage and tier's new-to-old CFT risk ratio, rounded down to 1 basis point. They have separate contract and demo validation requirements. C6 uses baseline ADX and volume quality on entry during all stages in these promoted presets. The architecture supports the tested stricter C6 filter during evaluation only.

The planner sizes each evaluation draft from marked equity and the bound stage starting balance. +2.00% qualifies for sprint at the boundary. Breakout keeps the prior −3.00% defense sizing of 0.40%, +2.50% sprint trigger and recovery cooldown. Existing daily loss and profit guards remain active. Existing Funded risk settings, C6 quality, independent cooldown and withdrawal rules remain unchanged.

Reselect `CFT_2STEP` or `BRIGHT_2STEP` for a state file that references the retired combined preset. Reselect while flat, with broker orders and draft acknowledgments reconciled. Switching within a stage preserves tracked risk and cooldown state. Reselect the active profile when its registry digest changes.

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
| Bright | `provider_contract` must be `BRIGHT_2STEP_CURRENT`. Supply the verified provider day reset and `day_open_equity`. For evaluation supply `provider_profitable_days` for the current phase. In Funded, `provider_funded_entry_allowed` must be true for new entries, and `provider_payout_cycle_first_trade_at` supplies the first trade of the current verified payout cycle. |
| Hyro evaluation | Include `credited_evaluation_profit` from the account's profit-distribution ledger. Daily flatten uses the lower of the configured 3.5% and 40% of the stage target (2% in Phase 2). |

All three routes include protection intent in the normalized contract. C2 calls for one half at 1.5R and entry-stop plus 2.2× confirmed H4 ATR management on the remainder. Bybit's draft quantity requires instrument quantization and the consumer must implement the split with reduce-only protection. MT5 base-unit sizing requires broker contract and lot conversion. Breakout produces a manual Telegram draft. The planner expects fresh venue truth, including the C2 partial-fill confirmation. These drafts do not bypass any native protection, dispatch, contract, or admin access certification.

A static guard latches the account, daily guards flatten and pause until a new provider day anchor, and the Funded loss streak only gates new entries. The planner emits a review only after a qualifying payout closes all inventory. The reviewer owns the firm's waiting periods and eligibility checks. For actual two-step progression it emits stage review, and the operator switches the stage after checking the provider.

## Contract checks before connecting

The Bright preset applies the requested 3.1% daily and 6.8% static internal guards within BrightFunded's published 4% daily and 8% static limits. The daily loss allowance uses the stage starting balance and is subtracted from the higher provider day-opening balance or equity. The draft checks both current balance and equity. Stage review requires three provider-verified profitable days, each requiring at least 0.5% net. Funded payout review waits at least 14 calendar days from the first trade in the current payout cycle. Funded news and other execution permissions must come from the verified provider snapshot. The preset covers the current Bright 2-Step terms. [BrightFunded rules](https://help.brightfunded.com/en/articles/18450320-2-step-bright-evaluation-rules)

HyroTrader caps the contribution to evaluation progress from a day at 40% of the phase target. The clipping of counted profit remains a matter for the provider ledger even with the tighter bot cap. [HyroTrader profit distribution](https://www.hyrotrader.com/faq/rules/what-are-the-risk-management-conditions-at-hyrotrader/)

The historical CFT verification remains based on Binance perpetual prices, the hourly approximation of the CFT day anchor, and Bot payout models. See the [matched equity-ramp A/B](../../../docs/research/crypto-prop-equity-ramp-20261208/RESULTS.md) and the [original confirmation report](../../../docs/research/crypto-prop-multi-firm-20261208/RESULTS.md).

## Windows VPS runners

The local [HashiBridge GUI](gui_bridge.py) supports independent **MT5** and **Bybit** lanes. Use Windows 64-bit Python 3.12 with the `py` launcher, Tkinter and MetaTrader 5 installed. Run in an interactive Windows session where the dedicated MT5 terminal is logged in and has trading permission. The Windows launchers create a private virtual environment and install their [dependencies](requirements.txt) on first launch.

1. Copy the relevant [MT5](mt5_prop.config.example.json) and [Bybit](bybit_prop.config.example.json) config examples and provide the exact account details. Do not share config files or credential values. Use a separate portable terminal and runner state directory for every MT5 account. Enter the broker suffix or per-symbol overrides if the contract names differ.
2. For Bybit, set the API key and secret in the environment used to launch the GUI. Set `api_key_sha256` to the SHA-256 fingerprint of the exact key and use a dedicated USDT-only UTA with one-way positions. Set `stage_started_at` to the verified UTC Unix seconds of the active evaluation stage. Use Bybit Demo credentials with `environment: "demo"`. Exchange Testnet uses `"testnet"` and a different key. [Bybit Demo documentation](https://bybit-exchange.github.io/docs/v5/demo)
3. Double-click **`start_gui_bridge.bat`**. In each lane, select the config, runtime folder, preset and stage. Click **Save selection** and **Start**. The default is dry-run with provider reads and simulated acknowledgments, and **Submit demo orders** is a separate control. Use a distinct flat runtime directory when changing from dry-run to submission. A requested change stops new entries under the previous selection while its positions finish under their original rules. For a phase change on the same broker account, provide the verified new start in `stage_started_at_by_stage`. If the firm issues a new login, start a new bound runtime. Breakout saves a manual selection and uses planner drafts rather than an exchange runner.

The [preset manifest](gui_bridge_presets.json) validates allowed stages against the planner registry. At every decision the runner rereads the GUI selection and calls the same planner selection function only after inventory and drafts reconcile. The GUI shows the active profile and stage. A local account lease prevents duplicate workers for the same bound account. Keep the runtime directories private and persistent across restarts.

### Command line and offline verification

Create the runtime folder with a selection through the GUI, where `selection.json` sets `firm_profile` and `account_stage`. Examples from this directory:

```bat
start_mt5_prop_bot.bat --config C:\HashiBridge\cft.json --runtime-dir C:\HashiBridge\cft-preview --check
start_mt5_prop_bot.bat --config C:\HashiBridge\cft.json --runtime-dir C:\HashiBridge\cft-preview --dry-run --once
start_bybit_prop_bot.bat --config C:\HashiBridge\hyro.json --runtime-dir C:\HashiBridge\hyro-preview --dry-run --once
```

`--check` is offline and validates config and preset selection. `--dry-run` connects for reads only. Drop `--once` to run continuously. To submit on a verified demo use `--submit` with a separate runtime. Live destinations are available through the CLI only and require `environment: "live"`, dedicated matching credentials, and both `--allow-live` and `--submit` for writes. A dry-run cannot be converted to submission by restarting it against the same journal. No connected order is needed to run the test suite or offline check.

### Account evidence and protection

- **Binance:** The initial download pages all ten USDⓈ-M hourly series to the configured warmup length. Subsequent boundaries append newly closed bars. A missing or stale page blocks entries while native protection stays in force. MT5's executable bid and ask and full spread must clear the 0.35% basis/spread check against the live Binance mark. [Kline documentation](https://developers.binance.com/docs/derivatives/usds-margined-futures/market-data/rest-api/Kline-Candlestick-Data)
- **CFT:** The runner reconstructs the 00:05 UTC day balance from the current account and native deals since reset. It reads position deal history and groups partial exits into one closure event. The actual broker stop stays active on close attempts or while reconciliation is pending. [CFT FAQ](https://cryptofundtrader.com/faq/) · [MT5 deal history](https://www.mql5.com/en/docs/python_metatrader5/mt5historydealsget_py)
- **Bright:** Configure an account-bound `provider_snapshot` JSON with `as_of`, `account_id`, `provider_contract`, `day_open_at`, `day_open_equity`, `day_open_balance` and the stage-specific eligibility fields in the planner table. The runner requires fresh verified contract evidence. This file is outside the preset GUI and should come from a provider-side or operator-verified workflow.
- **Hyro:** Reads UTA wallet equity for the daily guard and computes capped booked daily phase credit from trading transactions. Floating P&L participates in the daily 3.5% / 2.0% auto-flatten guard. Phase review uses booked phase credit so a floating gain cannot prematurely qualify. When a position carries across 00:00 UTC, supply a bound `provider_snapshot` with `account_id`, `as_of`, `day_open_at` and verified `day_open_equity`; the runner can reconstruct the opening wallet balance for a flat rollover but needs the equity anchor with carried exposure. [Hyro daily floor](https://www.hyrotrader.com/faq/rules/what-is-the-difference-between-standard-trailing-and-swing-fixed-daily-drawdown/) · [Hyro profit distribution](https://www.hyrotrader.com/faq/rules/what-are-the-risk-management-conditions-at-hyrotrader/)
- **C2:** Both venues attach the initial native stop. MT5 sends a half close on the executable 1.5R touch. Bybit places a separate 50% reduce-only limit after confirming the entry fill. The runner waits for venue fill evidence before applying breakeven. The planner ratchets the stop on the confirmed 4H boundary. The size must split into two valid venue lots. [Bybit stop API](https://bybit-exchange.github.io/docs/v5/position/trading-stop)
- **Restart and reconciliation:** Planner drafts, durable pre-send markers, confirmed position closures and acknowledgments live in the lane's state files. A missing or ambiguous broker result blocks repeated submission until broker evidence resolves it. Do not clear a pending journal to force a retry. Audit unresolved orders in the venue first. Stopping the runner leaves native protection in place, and MT5 software monitoring for TP1, breakeven and the trail stops while it is offline. Payout and stage-review drafts are recorded for the operator and do not transfer funds or upgrade the provider account.
