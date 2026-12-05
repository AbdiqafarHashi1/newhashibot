# Personal Crypto single-target research

A trader discussion about range fades and break-retests and a separate discussion of VWAP band rejections supplied setup ideas. The observed hour-of-day and within-hour patterns in venue volatility and volume motivated comparing an impulse with recent observations from the same hour. These sources motivate rules and don't validate the HashiBot implementations or their outcomes.

- [Crypto day-trader discussion](https://www.reddit.com/r/Daytrading/comments/1qutwfh/any_consistently_profitable_crypto_day_traders/)
- [VWAP bands practitioner discussion](https://www.reddit.com/r/Daytrading/comments/1y9q4w9/this_vwap_method_continues_to_workso_far/)
- [Periodicity in Cryptocurrency Volatility and Liquidity](https://arxiv.org/abs/2109.12142)

## New intraday rules

| Stressed arm | May–July 2025 · three pairs | November 1–26, 2026 · ten pairs | Decision |
| --- | --- | --- | --- |
| M15 balanced VWAP band rejection | 29 entries, −17.93%, PF 0.08 | 76 entries, 35 winners, −17.06%, PF 0.51 | Reject this specification. November had at least two entries on all 26 dates. |
| M15 first retracement of a high-volume hourly impulse | Two entries, both losses, −2.00% | No entries passed the planned net payout screen | Reject this specification for the product. |
| Combined | 29 entries, −17.93% | 76 entries, −17.06% | No incremental contribution. |

The base VWAP arm also lost in both periods. Sampled stressed peak drawdown reached 18.14% in the longer period and stopped entries after the account lock. More signals would not have met the owner's gain target on this evidence.

## Same swing proposals, three one-target policies

| Full-position TP1, stressed | May–July · entries / return | November · entries / return | November active dates |
| --- | ---: | ---: | ---: |
| Original targets | 52 / +12.91% | 18 / +14.00% | 12 of 26 |
| Cost-adjusted 0.29R | 135 / −13.20% | 48 / +2.62% | 19 of 26 |
| Cost-adjusted 0.75R | 107 / +3.92% | 38 / +5.57% | 18 of 26 |

At 0.29R, 94 of 135 historical positions won. A 0.29R winner versus a 1R loser requires about 77.5% wins just to break even in a two-outcome illustration. Actual time exits and fills vary. The 0.75R alternative was net positive in the two aggregate replays and reduced sampled drawdown in both. In the full months it returned −1.66%, −2.43%, and +8.31%, so it missed the frozen pass requirement. November's arms were entirely short. Longer-period higher frequency does not establish stable monthly returns. Preserve the existing original-target swing pair as the demo comparison.

The new intraday and exit scenarios are conditional account-model replays on reused development dates. Rankings use estimated net reward/loss and tie-breaking, not hosted account production arbitration. Fees, modeled spread/slippage and retained funding are charged. Results precede subscription charges. Native M15 bars cannot establish live fills or exact intrabar paths. This runner uses fixed 1% risk, three-position/three-entry limits and a common M15 stream, so its original-target baseline is separate from the previous Standard-policy, mixed M5/M15 receipt.

## Reproduce and continue

After restoring both normalized inputs as described in the [previous lineup reproduction](../personal-crypto-selection-20261205/RESULTS.md), run:

```sh
python3 scripts/research/mission1/personal_crypto_intraday_playbook.py
python3 -m unittest discover -s scripts/research/mission1 -p test_personal_crypto_intraday_playbook.py
```

Keep the two failed fast rules outside the release catalogue. The next distinct candidate should have an entry that can be tested on executable prices, such as the first passive retest of a volume-selected range, counting unfilled signals and taker exits. Use separately dated bid/ask with observed venue depth or a dedicated demo receipt before judging its costs. The 30% monthly target remains open. No threshold retuning, owner-supplied trade dependency, holdout, order, or deployment was used. [Frozen protocol](PROTOCOL.md) · [Receipt](receipt.json)
