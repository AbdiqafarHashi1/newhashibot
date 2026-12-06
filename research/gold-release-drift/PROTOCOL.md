# Frozen delayed Gold release screen

Known development only. BLS Employment Situation, CPI and PPI at 08:30 America/New_York (12:30 UTC throughout this sample). Events and one-to-one controls are fixed before inspecting quotes. Control is a distinct same-month same-weekday date without a scheduled national BLS release at that time, nearest available with earlier ties, allocated chronologically. Matching excludes the three target series; other agencies' announcements can contaminate controls. Selected pairs (event/control day of month):

| Month | Employment | CPI | PPI |
|---|---|---|---|
| September | 4/18 | 11/25 | 10/17 |
| October | 2/9 | 14/7 | 15/8 |

[September BLS calendar](https://www.bls.gov/schedule/2026/09_sched_list.htm), [October](https://www.bls.gov/schedule/2026/10_sched_list.htm). Christie-David et al. studied futures at 15-minute intervals in 1992–95 and documented responses to these announcements. Delayed continuation is our conjecture. [Paper](https://doi.org/10.1016/S0148-6195(00)00029-1).

Sign of midpoint change from last quote strictly before release to last strictly before +5 minutes, each at most 2 seconds old. Zero change skips. Follow sign at +5 minutes with additional manual delay 0/5/15 minutes. Fixed exit +35 minutes. After 200/500 ms modeled latency base/stress, first valid raw quote within 2 seconds. Cross observed spread; deduct adverse slippage $0.02/0.05 and commission $0.035/0.05 per oz per side. One unit exposure, report USD/oz and bps of entry midpoint. Skip missing legs without carry or imputation. Weekdays, intraday only, no reset/weekend/swap exposure. No compounding, margin or lot-size inference. Controls run identical rule. Require all three pairs per month, positive stressed event mean and positive paired excess both months at each delay to warrant independent study. Three dates per month bounds cadence even on a perfect screen. No VIP publication, EA account, or Prop product permission inferred. No customer admission without capital/lot/risk and product-specific checks.
