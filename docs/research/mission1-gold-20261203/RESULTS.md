# Mission 1.4 Gold opening-range attribution

The October opening-range breakout remains a research candidate. Its $25,000, 1% decision-risk result across 22 selected sessions was sensitive to a few days. The receipt audit reconciles all 45 baskets per cost case without replaying October or fitting an exclusion rule.

| Fixed-path cash | Base | Stress |
|---|---:|---:|
| All 22 sessions | +$571.79 | +$342.09 |
| First 11 sessions | −$639.31 | −$1,006.45 |
| Last 11 sessions | +$1,211.10 | +$1,348.53 |
| Without the highest-P&L session in each case | +$264.48 | −$48.86 |
| Without the two highest-P&L sessions in each case | −$30.22 | −$357.33 |
| Profitable sessions | 14 of 22 | 13 of 22 |

The worst session lost $830.71 base and $834.75 stress on five baskets. The scenarios model $0.02/$0.05 per side adverse price slippage with zero added execution latency. Removing a day's realized P&L is a concentration sensitivity on the retained position sizes. It does not model later changes in account equity, margin or risk. The receipts cannot establish small-account performance, order latency resilience, or full-month consistency.

Before changing the rule, freeze a broader chronological comparison on previously unused evaluation sessions or an authorized demo. Keep the current ORB and native Gold momentum/band candidates separate. Verify observed quote session edges, enforce the target broker's minimum-lot constraints and include adverse latency. Use the preserved raw-data references and original hashes before acquiring any missing interval. Keep all existing risk protections and reserved holdouts. Use the November experiment registry to avoid repeating the already rejected M1 reversal, context, family-transfer and basket variants.

Reproduce this audit with `python scripts/research/mission1/gold_orb_attribution.py`. Both source archive hashes and all per-session cash receipts are indexed in `orb-attribution.json`.
