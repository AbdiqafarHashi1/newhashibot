# USDJPY historical session evidence

Verified PR 281 head 77ffc4ea. Both retained 5m row payloads matched their SHA-256 manifests. No native server H1 export was identified. The official [Exness session article](https://get.exness.help/hc/en-us/articles/4405235684498-Instrument-trading-hours) describes a possible pause at rollover. Its accessible December 1 revision offered an interactive schedule but yielded no February/March USDJPY Raw Spread historical quote-mode rows. A direct retrieval from the cloud host returned proxy HTTP 403. No exact historical quote schedule was verified.

Of 30 Monday–Thursday rollovers, both 17:00 and 17:05 New York five-minute buckets contained quotes on 15 dates. Only 17:05 contained quotes on 13 dates; neither contained quotes on two dates. A blanket closure would contradict positive observations. The sixteenth rejected H1 bucket was Sunday March 8 at 21:00 UTC. The receipt identifies every rejected hour and absent slot. The pre-existing strict sample remains 64/874 scored closes with a contiguous 100-bar prefix. Keep the adapter and frozen band untouched. An exact server/symbol H1 export or effective-dated quote-session record and an eligible untouched evaluation window remain outstanding.

# Tokyo calendar-conditioned short

Six settlement days each month, all 12 had complete windows. Zero-delay February/March mean net base returns were −3.93/−0.39 bps per trade and stress −6.23/−2.69. Twelve event days combined returned −2.16/−4.46 bps base/stress versus −1.62/−3.92 on 27 ordinary days. Combined event returns after 5m and 15m manual delays were −3.61/−5.91 and −1.70/−4.00 bps. No advancement. These are unscaled entry-window returns. The publication's sample overlaps this small historical replication. No account returns, Prop qualification or observed subscriber execution follow from it.

Run python3 audit.py from this directory to regenerate receipt.json. It includes both row hashes, raw positive quote counts, date-level entries/exits, and all month, delay and control statistics.
