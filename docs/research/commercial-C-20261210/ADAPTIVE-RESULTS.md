# Adaptive portfolio selection

**Decision. Retain the frozen strategies as research comparators. Neither adaptive primary passed its advancement rule.** Lower losses in the June and August follow-up came with fewer actionable entries, and the channel still lost money after stressed costs. All counts below refer to simulated five-minute subscriber fills on original ordered dealer BID/ASK quotes. [Protocols](ADAPTIVE-PROTOCOL.md) · [Follow-up design](ADAPTIVE-REPLICATION.md)

## Two comparisons

The first comparison replayed eight selectors on the same four frozen strategies. The three ordered evaluation blocks comprised April–May, July and October. On the 37 discovery weekdays, the fixed-subset search considered every nonempty combination of the four strategies. It selected all four when the four-fill frequency floor was applied. September retained its own minute-envelope diagnostic and contributed only past, matured observations to the October fit.

| First comparison, 79 weekdays | Five-minute fills/day | Net wins/fills | PF | Total net R | 15m stressed R |
|---|---:|---:|---:|---:|---:|
| Static four | 4.10 | 174/324 | 1.10 | +13.36 | −19.83 |
| Static three-Gold | 2.77 | 126/219 | 1.31 | +25.71 | +5.81 |
| Mechanical regime filter | 2.87 | 131/227 | 1.33 | +27.72 | +7.15 |
| Learned ranking only | 4.05 | 174/320 | 1.13 | +16.75 | −21.53 |
| Learned eligibility only | 2.51 | 106/198 | 1.09 | +7.57 | −10.74 |
| Learned eligibility and ranking | 2.51 | 107/198 | 1.13 | +10.54 | −10.32 |
| Sleeve-only eligibility and ranking | 2.38 | 102/188 | 1.18 | +13.65 | −1.99 |

The first primary added 4.46R in April–May and 2.96R in July, then gave up 10.24R versus static in October. Its paired five-weekday bootstrap interval for the daily improvement ran from −0.260 to +0.452R. The mechanical gate dropped 97 fills. Its benefit also varied by block and its paired interval included zero. The 864 candidates formed just 53 batches with two or more simultaneous offers across the three blocks. Most decisions had no simultaneous competitor for ranking to displace. [Full first comparison](adaptive-summary.json) · [Every score, admission and rejection](adaptive-replay.json.gz)

### Correcting missing regime evidence

Daily data gaps left 663 of 864 offers without a complete state under the contiguous volatility baseline. The second detector used the 64 most recent measurable ATRs within seven days. Each ATR still needed its own contiguous price history. The current directional estimate still needed sixteen consecutive changes. All 864 prior offers and 362 offers in the two additional blocks had a measured state under the revised detector.

The second primary retained eligible opportunities unless the conditional return estimate and a one-sided uncertainty allowance were both below zero. Training used the previous 90 days, with a 35-day half-life, fully observed paper outcomes and a 24-hour embargo beyond the original trade horizon. The score blended the conditional strategy/regime and strategy/session estimates. Stored prediction records include the last eligible label time and effective sample support. The strategy definitions, brackets, delay assumptions and signed-currency overlap rules remained fixed. [Implementation](../../../scripts/research/commercial-c/adaptive_selector.py) · [Causal regression tests](../../../scripts/research/commercial-c/test_adaptive.py)

| New full-channel block | Policy | Fills/day | Net wins/fills | PF | Net R | 5m stressed R | 15m stressed R |
|---|---|---:|---:|---:|---:|---:|---:|
| June, 17 weekdays | Static four | 4.06 | 33/69 | 0.82 | −5.89 | −8.62 | −7.67 |
| June | Cautious eligibility and ranking | 3.88 | 32/66 | 0.87 | −3.87 | −6.28 | −5.53 |
| August, 16 weekdays | Static four | 4.44 | 29/71 | 0.70 | −11.11 | −17.24 | −13.67 |
| August | Cautious eligibility and ranking | 2.94 | 20/47 | 0.80 | −4.51 | −5.60 | −1.78 |
| Both | Static four | 4.24 | 62/140 | 0.75 | −17.00 | −25.85 | −21.34 |
| Both | Cautious eligibility and ranking | 3.42 | 52/113 | 0.84 | −8.39 | −11.88 | −7.30 |

The cautious primary retained 80.7% of the static fills. Its five-minute improvement averaged +0.261R per weekday, with a paired bootstrap interval of +0.050 to +0.472R. Its 15-minute stressed expectancy was −0.135R per completed fill. Ranking alone reproduced the static filled outcomes in both blocks. The cautious eligibility-only and joint versions also had identical filled outcomes. The predeclared decision failed the frequency, retained-fill and stress checks. These were previously used development months for a different Gold study. [Decision and all nine policies](adaptive-replication-summary.json) · [June and August identities and training clocks](adaptive-replication-replay.json.gz)

### How much did the timing of vetoes contribute?

Five thousand permutations suppressed the same number of candidates within each period, five-weekday group, sleeve and session, retaining the frozen ranks and re-running exposure arbitration. The median matched result lost 9.81R. The actual primary lost 8.39R. The upper-tail fraction including ties was 13.2%. Only three of 76 strata allowed a nontrivial permutation. This limits the evidence for timing individual vetoes beyond reducing exposure to particular groups. [Attribution design](ADAPTIVE-ATTRIBUTION.md) · [Matched distributions](adaptive-attribution.json)

## All five ordered blocks

The pooled view below includes both development comparisons and all 112 scored weekdays. The cautious policy was designed after examining the first comparison. Its 112-day row is descriptive. The additional 33-day comparison above supplies the decision on its frozen follow-up.

| Policy | Fills/day | Net wins/fills | Net win rate | PF | Total net R | 5m stressed R | 15m stressed R |
|---|---:|---:|---:|---:|---:|---:|---:|
| Static four | 4.14 | 236/464 | 50.9% | 0.98 | −3.64 | −29.24 | −41.17 |
| Static three-Gold | 2.83 | 169/317 | 53.3% | 1.10 | +13.12 | +10.03 | +3.09 |
| Cautious eligibility and ranking | 3.58 | 212/401 | 52.9% | 1.13 | +20.12 | +4.06 | −10.98 |
| Conditional ranking only, updated detector | 4.11 | 236/460 | 51.3% | 1.00 | −0.25 | −26.18 | −42.88 |

Subscriber entry was simulated from confirmation plus the declared delay. Actual channel delivery and realized subscriber win rate remain unmeasured. [Pooled metrics](adaptive-attribution.json)

## Could a better priority rule recover the shortfall?

Of 1,226 confirmed candidates in 1,128 batches, 69 batches had several offers. In only 42 could a different priority change the selection on any reachable path through the 60-minute cooldown. We evaluated every admissible ordering through a state graph, allowing the priorities to see completed outcomes. On the 112 weekdays, the highest possible five-minute net win rate was 52.30% (239/457) and the highest possible PF was 1.050. The best possible five-minute stressed total was −19.16R and the best fifteen-minute stressed total was −25.56R. Each is a separately optimized upper bound. On June and August alone the ceilings were 45.0% wins, PF 0.779 and −17.92R under fifteen-minute stress.

This eliminates simultaneous priority as a way to reach the channel targets with the four fixed strategies and existing entry rules on these periods. Additional eligible strategies could change the opportunity set. The causal eligibility tests above show the frequency and stress costs of withholding this menu's weaker entries. [Frozen diagnostic design](RANKING-BOUND.md) · [Exact bounds and source hashes](ranking-bound.json) · [Continuation checkpoint](README.md)
