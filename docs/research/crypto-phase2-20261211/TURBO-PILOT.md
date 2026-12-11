# Crypto Personal Turbo pilot — 2026-12-11

Executed locally against the exact Turbo planner from the release-source artifact (commit family 9be90a2) using Node 22. This is a reused development interval, not a sealed holdout, five-minute replay, or an executable venue test.

Command: `node --import tsx scripts/research/crypto-phase2/turbo-pilot.ts` (or Node 22 with `--experimental-strip-types`).

BTCUSDT, ETHUSDT, SOLUSDT; May 1–August 1, 2025 UTC; 8,832 15-minute bars per asset. 80-bar warmup. $5,000 initial account; 0.5% basket risk, 1% total open risk, 2% daily loss guard, 10% peak-equity guard, 3x leverage ceiling, 2 concurrent baskets. Five virtual allocations share one position budget. Modeled 2 bps total spread, 5 bps fees and 10 bps adverse slippage per side, archived funding observations; conservative same-bar stop first. Position sizes use illustrative filters. Drawdown is sampled, not tick-level.

| Metric | Quick | Partial runner |
|---|---:|---:|
| Candidate opportunities | 1123 | 1123 |
| Admitted/closed baskets | 53 | 50 |
| Active Nairobi days | 8 | 7 |
| Days with >=2 entries | 6 | 6 |
| Net account return | -9.85669% | -9.85629% |
| Win rate | 16.98% | 14.00% |
| Profit factor | 0.0953 | 0.0920 |
| Max sampled drawdown | 9.99992% | 9.99952% |
| Fees | 119.9544 | 119.6003 |
| Net funding paid | 0.3292 | 0.3272 |

No hard peak lock was crossed at the sampled boundaries; shrinking remaining loss headroom limited further admissible size. This is not evidence that intrabar loss cannot exceed the guard. Neither exit arm qualifies. Preserve the planner and receipt-driven management as reusable sandbox components; do not register these entry candidates as executable strategies. M5 remains unmeasured.

Archive SHA256 (paths under docs/research/mission1-qualification-b-20261202/data; suffix 1746057600000-1754006400000.json.gz):
- klines-BTCUSDT-15m: a91ee426f9b20efc42638d9d45564b26deac2ac121f916d29251ca0a39afafa6
- funding-BTCUSDT-rates: 05b0dcdc0ab320f613a04110669498aa4bec1f76603d3e3ce7068bd4bfd54b88
- klines-ETHUSDT-15m: 61b67ca98c5d8791488cdf1790633ed64d37f1e947311f57b9cbc17095e3ea75
- funding-ETHUSDT-rates: 3669caf0b916572c063b6024839ad44768162dffc517ab533b383f0ea424e3a9
- klines-SOLUSDT-15m: 6d0b72469bc53b0f1223ebf25d1bcdab2ac84f857f93be1d658cd26b00427240
- funding-SOLUSDT-rates: cdd633dbefcce681d7c5adbdc0c898600d0f7413646b73f5a9a9f89fb67fd4cc

Seven focused planner/management tests passed locally against the downloaded release source. Live dispatch, persistence and provider-specific protection reconciliation are not supplied by this pure module.
