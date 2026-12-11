# C6 hourly pullback: November short benchmark, no VIP transfer

| 15-minute delayed, 15 bps per side + funding | Model entries | Active days | Net wins | Net R | PF |
|---|---:|---:|---:|---:|---:|
| May 10–July 31, 2025, BTC/ETH/SOL | 52 | 35/83 | 21/52 (40%) | −14.14 | 0.613 |
| Nov 10–26, 2026, same three assets | 16 | 8/17 | 11/16 (69%) | +5.86 | 2.095 |
| Nov 10–26, 2026, all ten existing VIP pairs | 49 | 12/17 | 33/49 (67%) | +16.51 | 1.940 |

The ten-pair candidate had seven entry dates with no incumbent same-date confirmation. That is an overlap diagnostic, not seven incremental portfolio dates or 49 additional subscriber signals. All November entries were shorts. The 34 May–July longs produced 16 wins and −4.71R after modeled costs. The lower-fee 15-minute arm still lost −10.34R overall in May–July. Matched three-pair results confirm that November's stronger result was not explained solely by the expanded universe.

Keep the C6 VIP transfer out of the scanner. Preserve these shorts as a research comparison, separate from Cell 47 Prop configuration, which is unchanged. Do not change portfolio admissions, spend the final holdout on this failed transfer, or claim independent confirmation. The next useful research target is a genuinely long/sideways mechanism, not another short or an arbitrary hourly selection rule. The existing May–July and November archives contain trade candles; no executable quoted size, connected subscriber receipts, canonical VIP arbitration, or paid readiness is established.

[Protocol](PROTOCOL.md). Reproduce with `python docs/research/crypto-vip-c6-transfer/replay.py | cmp - <(gzip -dc docs/research/crypto-vip-c6-transfer/receipt.json.gz)`. Four focused checks cover missed entries, stop-first handling, censoring, and funding plus fees: `python -m unittest discover -s docs/research/crypto-vip-c6-transfer`.
