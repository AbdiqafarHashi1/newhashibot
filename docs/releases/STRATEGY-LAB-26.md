# Strategy Lab · 26 private paper methods

See [the later owner-only VIP and demo authorization](OWNER-VIP-TRIALS.md) for the extension to new qualifying setups. This document describes the original paper experiment.

## Scope

The control arm retains the 15 original paper rules. Eleven additional detectors evaluate the same closed Bybit linear charts. Directional GPT research stays separate. These rules have no permission to create a plan, send a signal or change a position. Production still requires a supported live setup, a matching review and current source admission. No thresholds, symbol lists, account settings, order handling or review cadence changed.

| Horizon | Existing controls | Additional hypotheses | Question |
|---|---:|---|---|
| Scalp · 5m | 5 | INSIDE_RANGE_BREAK, FX_OPEN_RECLAIM, GOLD_SESSION_REJECTION | Does consolidation or rejection at an active session boundary leave room after friction? |
| Intraday · 15m | 5 | SWEEP_CONFIRM_20, FX_SESSION_RETEST, GOLD_SESSION_RETEST, TREND_RESET | Does a second close or the first defended retest distinguish a resumption from a fade? |
| Swing · 1h | 5 | SWING_4H_RETEST, FX_DAY_BREAK, GOLD_4H_RECLAIM, CRYPTO_TREND_PAUSE | Is there room after a full-day break, a completed four-hour reclaim or a trend pause? |

FX, gold and crypto prefixes restrict applicability. The four other additions can run across markets. Respect session clocks, the native source, data gaps, completed bars and unspent objectives. Record adverse moves of at least one ATR over four bars with less than one quarter ATR of recovery as excluded fades. A chart without a trigger is neither a trade nor a loss.

## Scanner reliability and review

Pace public discovery candles on larger passes, honor existing cooldowns and slow discovery further on explicit low remaining capacity. No extra requests or changes to executable quote expiry. Allocate the existing 32 comparison rows across valid asset, frame and symbol groups after filtering. The private function samples up to 256 history rows across symbol and frame with the original 36-hour freshness limit. Experimental methods are excluded in SQL and outside the model input allowlist. A lack of eligible FX history stays empty. Review quoted FX and gold candidates against their own levels, costs and timeframes.

## Verification and next review

1. Apply the migration before deploying the scanner. The original receiver deduplicates by feed, symbol, frame, bar, origin, method and side. Observe the first scheduled scan after deployment. Inspect `scanner_runs.strategy_evaluation_summary.bybit.paper` for method counts, charts, missing books, invalid history or costs, raw patterns, fades, payoff holds, proposals and acknowledged inserts per arm. Null inserts mean unavailable evidence. A repeated scan can have fewer inserts than proposals. Profile counts are horizon diagnostics only.
2. Check actual new receipts in `hashibot_private.strategy_lab_trials`. An absent book uses only the existing modeled cost floor. The next five-minute open and the complete 1h, 4h or 48h horizon are required by the existing daily scorer. Keep ambiguous paths, gaps, unfilled and pending records separate. No manual backfill or replay.
3. Use [the read-only comparison](../../scripts/research/strategy-shadow-forward.sql) after the daily snapshot. Set start_at to 24 December 2026 00:00 Africa/Nairobi for the first full day if capture is verified on 23 December. Keep the existing frozen study separate. Cluster by symbol and time, do not pool overlapping methods as independent trades, and report uncertainty and usable signals per covered day, market and track. A matched pair requires the same chart, side, regime, session, entry slot, cost, observed fill and horizon. Also compare a ten basis point additional round-trip cost stress.
4. Do not promote automatically. Require improved out-of-sample net R under both cost scenarios, unchanged or better usable frequency and maintained coverage. Keep testing weakly sampled methods on later unseen dates. Keep provider receipts separate from paper data.
