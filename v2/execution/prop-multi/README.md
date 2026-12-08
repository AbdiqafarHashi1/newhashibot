# Multi-firm Crypto Prop operator planner

The local operator command resolves the active profile and stage from the account state file at each decision. Its router emits MT5 Bridge, Bybit and manual Telegram drafts from one common intent. This path is for pre-deployment verification and simulated demo handoff. It does not call providers, submit an order, publish Telegram content or request a withdrawal. Existing execution workers keep their existing account and activation controls.

## Profiles and evaluation equity tiers

| Profile | Adapter | Phase 1 / Phase 2 base risk | Phase 1 / Phase 2 defense | Phase 1 / Phase 2 sprint | Funded base risk |
|---|---|---:|---:|---:|---:|
| `CFT_2STEP` | MT5 Bridge | 1.35% / 1.20% | 0.65% / 0.60% | 1.85% / 1.65% | 0.55% |
| `BRIGHT_2STEP` | MT5 Bridge | 1.10% / 1.00% | 0.55% / 0.50% | 1.45% / 1.30% | 0.45% |
| `HYRO_BYBIT_2STEP` | Bybit | 1.35% / 1.20% | 0.65% / 0.60% | 1.85% / 1.65% | 0.55% |
| `BREAKOUT_1STEP_MANUAL` | Telegram | 0.80% | 0.40% | 1.10% | 0.40% |

The planner sizes each evaluation draft from the reconciled marked equity and that stage's bound starting balance. Defense sizing begins at −3.0% inclusive. Sprint sizing begins at +2.5% inclusive. In between, the planner uses base risk. The defense cooldown stays armed until equity exceeds −1.5%, including the part of that recovery band already sized at base risk. Once armed, three consecutive net losing positions trigger a 48-hour entry pause. Recovery above −1.5% clears the streak and any remaining pause. Phase changes clear evaluation defense. Evaluation drafts include `eval_pnl_pct` and `evaluation_tier`. Existing Funded settings and its independent loss-streak rules are preserved.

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
