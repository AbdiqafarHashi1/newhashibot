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

### Local CFT Evaluation lifecycle

The `evaluation` command uses the selected Cell 47 planner and a dedicated state file for one $25,000 CFT two-step demo challenge. Submit a request with `expected_revision` (zero on enrollment), a fresh `snapshot`, and the ordinary `market` and `quotes` when making an entry decision. Save the returned revision and use the same state file after restart. An identical request replays its original result. [Runnable two-phase example](../../../scripts/research/evaluation_followup/test_evaluation.py)

```bash
python3 scripts/execution/crypto_prop_admin.py --state .tmp/evaluation-demo.json evaluation < request.json
python3 scripts/execution/crypto_prop_admin.py --state .tmp/evaluation-demo.json status
```

| Additional snapshot field | Value from the bound demo account or challenge statement |
|---|---|
| `challenge_id`, `provider_program`, `provider_stage` | Stable purchase identity, `CFT_2STEP` and `PHASE_1` or `PHASE_2` |
| `provider_status`, `provider_entries_allowed` | `ACTIVE`, `PASSED` or `BREACHED`, and the explicit current entry permission as a boolean |
| `day_open_at`, `day_open_balance` | Latest 00:05 UTC anchor in Unix seconds and the provider's balance at that instant |
| `liquidatable_equity`, `settlement_complete`, `gross_notional` | Equity after estimated close costs, settlement confirmation as a boolean, and gross open exposure in USD |

The engine latches a liquidatable target, requests reduce-only closes and reconciles partial fills, open orders and settlement. A fully settled shortfall before review resumes the current phase. A booked $27,000 Phase 1 or $26,250 Phase 2 creates a review. After the provider confirms the review, supply a top-level `provider_confirmation` with `id`, `challenge_id`, `review_id`, `from_stage`, `to_stage`, `from_account_id`, `to_account_id` and `approved_at` in Unix seconds. For Phase 1 approval accompany it with the fresh, flat $25,000 Phase 2 opening snapshot. For Phase 2 supply `to_stage=COMPLETE` and the final flat, passed Phase 2 statement. Protection, duplicate detection and statement checks continue across restarts.

To include native entry certification, set top-level `native_mt5` to an object on enrollment. For any later entry supply its `challenge_id`, the matching `connected_execution_accounts` row as `account`, and exported `mt5_accounts`, `mt5_symbol_specs` and `mt5_market_data_latest` row arrays. The operator's `snapshot.account_id` must be the bound execution account ID. The terminal, symbol mapping, bid/ask, lot grid and approved stage rules come from these rows. Supply observed exports from the authorized account service for a real review. The helper recomputes native signals, risk, size and bracket, then invokes the native MT5 draft and certification functions. It returns read-only quote, lots, risk ceiling and draft ID. Missing or rejected evidence prevents the batch from advancing. The committed fixture exercises this path with synthetic broker fields. [Entry certification](../../../scripts/execution/crypto-prop-evaluation-mt5.ts) · [Historical parity receipts](../../../docs/research/crypto-prop-evaluation-20261210/native-evaluation.json)

## Contract checks before connecting

The Bright preset applies the requested 3.1% daily and 6.8% static internal guards within BrightFunded's published 4% daily and 8% static limits. The daily loss allowance uses the stage starting balance and is subtracted from the higher provider day-opening balance or equity. The draft checks both current balance and equity. Stage review requires three provider-verified profitable days, each requiring at least 0.5% net. Funded payout review waits at least 14 calendar days from the first trade in the current payout cycle. Funded news and other execution permissions must come from the verified provider snapshot. The preset covers the current Bright 2-Step terms. [BrightFunded rules](https://help.brightfunded.com/en/articles/18450320-2-step-bright-evaluation-rules)

HyroTrader caps the contribution to evaluation progress from a day at 40% of the phase target. The clipping of counted profit remains a matter for the provider ledger even with the tighter bot cap. [HyroTrader profit distribution](https://www.hyrotrader.com/faq/rules/what-are-the-risk-management-conditions-at-hyrotrader/)

The historical CFT verification remains based on Binance perpetual prices, the hourly approximation of the CFT day anchor, and Bot payout models. See the [matched equity-ramp A/B](../../../docs/research/crypto-prop-equity-ramp-20261208/RESULTS.md) and the [original confirmation report](../../../docs/research/crypto-prop-multi-firm-20261208/RESULTS.md).

## Native integration status

The standalone Windows runners were retired. The original Visual Bridge and `mt5-agent/` remain available. The Python operator command above is retained for offline replay and parity checks.

- Use **Admin → Risk → Account Controls** to select a firm preset and stage. A switch requires a paused account, fresh provider positions and orders showing flat, and reconciled intents.
- The native worker is opt-in with `CELL47_NATIVE_ENABLED`. Bybit writes also require `CELL47_BYBIT_EXECUTION_ENABLED` and the account’s existing environment and activation permissions.
- The native MT5 demo route creates a scoped risk authorization, certified command and lifecycle record. It requires a fresh paired terminal and current account evidence.
- Funded reads native provider outcome continuity and persists throttle, cooldown and harvest review in the account ledger. Live Bybit requires explicit live authority and a matching verified Cell 47 demo round trip. Verify both migrations and provider evidence in staging before enabling writes.
