# Intraday reversal review and alternatives

## Change and limits

A 15-minute crypto reversal could inherit general permission from before the reversal candle. A small excursion beyond the range and a close near the opposite end of the candle cleared the local confirmation even after a long one-way move.

The scanner now measures consecutive closes leading into each trigger, penetration beyond the preceding 20 bars in the instrument's own 14-bar ATR, and whether the trigger closed beyond the prior bar. It supplies those facts to paired GPT reviews and records them on candidate admissions, including price failures. The prompt asks for the deciding level, independent rejection evidence and a comparison to continuation. Earlier signed contexts still validate. The same input byte limit applies.

For an immediate failed breakout against at least four consecutive closes, penetration below 0.20 ATR **and** no close through the prior candle in the reversal direction, cached permission alone leaves a local hold. A normally due review can still admit the exact setup if it cites this observation, the model explicitly supports the combination, a newer book confirms the economics and the original deadline holds. A price retry cannot substitute for this review. No extra paid request, extra quote loop, expiry extension or replay. An off-cycle attempt can be missed. This is an evidence requirement whose economic effect needs forward measurement.

No change to the separate two-candle reclaim, other setup permissions, strategy levels, trading schedules, account controls or execution. No direct promotion of research entries. Only market-scanner differs across 45 built functions.

## Evidence through 2026-12-20 10:55 EAT

999 unique recorded samples across 708 crypto scalps, 251 crypto intraday, 36 crypto swings and four Forex scalps. Four additional swing misses lacked quotes. The 774 seed is included once. Swings have no completed assessment horizon. Among 28 admitted signal plans, three of 18 scalps and three of ten intraday reached the first target. The four intraday reversal outcomes were three stops and one timeout. These are plan states, separate from exchange results.

| Intraday family | Recorded | Cleared price and local checks | Admitted | Reached TP1 |
| --- | ---: | ---: | ---: | ---: |
| Trend pullback | 173 | 3 | 2 | 1 |
| Breakout retest | 41 | 14 | 4 | 2 |
| Failed breakout | 37 | 30 | 4 | 0 |

Of the remaining 37 locally eligible intraday setups, eight lacked context. Direction accounted for 18 holds, family for five, invalidation for three, track for one and two reviews held outright. The audit found three immediate reversals matching the new review condition. One had been admitted. Its prior seven rising closes, sweep of about 0.048 ATR and close inside the prior candle would now require the specific review. We cannot infer how a new review would have decided.

### Receipt replay

Use [intraday-capture.sql](../../scripts/research/intraday-capture.sql) on the private learning store with the frozen cutoff. Save the first result as rows369-0.json and the second as bbox369-0.json in a private scratch directory. Each can be split by offset before the extension. Run `python scripts/research/compare-intraday-cohorts.py PRIVATE_DIR`. Do not commit raw rows. Capture is an as-observed snapshot. Revised receipts and later backfills can change a subsequent extraction.

Use the actual candidate quote and cost, a single original full target and a complete subsequent horizon. Only use the close of the first partly elapsed bar. Resolve ambiguous touches stop first and account for gaps below the stop in signed prices. Divide movement less cost by stop distance plus cost. Within each cohort suppress same-instrument overlap until modeled exit. The study covers rejected setups too. It omits provider differences, partial management and missing quotes.

| Crypto cohort | Admitted positive / scored, mean R | Context held positive / scored, mean R | Failed local or price checks positive / scored, mean R |
| --- | --- | --- | --- |
| Intraday | 4/9, −0.018 | 15/25, +0.259 | 31/86, −0.249 |
| Intraday reversal | 1/3, −0.472 | 12/19, +0.305 | 1/4, +0.133 |
| Scalp | 2/16, −0.638 | 18/62, −0.411 | 78/288, −0.431 |

Model and context restrictions are mixed. The groups are unpaired, may overlap each other and span several versions. A held winner is a lead for investigation. None of these means estimates the causal value of GPT. Plan outcomes above use the active exit policy and may differ from a modeled positive time exit.

## Six additional detectors

Run `node --import tsx scripts/research/intraday-alternatives.mjs NOV_DIR base PRIVATE_DIR` and repeat with `stress`. Restore November as described in [closed-frame review](CLOSED-FRAME-REVIEW.md). The optional final directory supplies the recent Bybit capture. May–July 2025 covers three archived symbols, November 1–26 2026 covers eight. Use each alternative only when that family is absent, next-open quotes with a two-basis-point or one-tick spread floor, 11 bp fees, 5 or 14 bp slippage and 1 bp funding. Price the frozen stop, run ordinary admission and directional checks, use the managed exit over 16 bars, stop first, assume immediate breakeven if the runner revisits entry on TP1's bar. Suppress overlap per instrument in each row, preferring cost headroom on a tie. The initial 59 bars warm up the study. None of the windows is an untouched holdout.

| Detector | May–July count / mean R | November count / mean R | December count / mean R |
| --- | --- | --- | --- |
| Reversal followed by a close beyond the rejection bar | 230 / −0.243 | 109 / −0.349 | 3 / +0.131 |
| Breakout from a rising base, mirrored for shorts | 331 / −0.286 | 218 / −0.353 | 5 / −0.279 |
| First breakout with sustained directional pressure | 267 / −0.324 | 191 / −0.356 | 2 / −0.231 |
| Recapture after a failed move | 60 / −0.387 | 31 / −0.218 | 0 |
| Flag continuation toward a prior extreme | 14 / −0.331 | 13 / −0.505 | 0 |
| Relaunch after a pullback to a broken level | 21 / −0.221 | 5 / −0.049 | 0 |

No candidate had positive mean R in both long samples. Raising the reversal minimum to 2 ATR improved May–July from −0.280 to −0.213 and November from −0.293 to −0.237. It reduced the corresponding 857 and 571 observations to 657 and 447 and raised dollar exposure at unchanged quantity. Keep existing spacing.

The baseline pool had 1,109 and 771 non-overlapping opportunities. Blocking either weakness without a closing break reduced these to 880 and 626. Requiring both weaknesses to flag a review and assuming none get approved leaves 1,072 and 743 at −0.234 and −0.300 R versus baseline −0.246 and −0.296. Stress results were −0.315 and −0.379 versus −0.321 and −0.377. The change is intentionally narrow. No frequency or performance improvement is established.

## Daily comparison and next worker

1. Inspect and run [intraday-forward.sql](../../scripts/research/intraday-forward.sql) read-only at each private daily review cutoff. Evaluate both lead patterns on continuous 15m Bybit history. This separate broad screen includes overlaps and competing family triggers. It uses next-open paper entries, a 1.25 ATR minimum stop, a 0.22 ATR buffer, a single target, 19/28 bp all-in costs and a full four-hour path. No tick rounding or actual order book. Missing entries stay separate. A path gap censors the observation. At the capture cutoff the follow-through study had 4/5 positives (+0.277 R) at 19 bp and 3/5 (+0.160 R) at 28 bp. The rising base had 3/14 (−0.343 R) and 2/14 (−0.413 R). Keep both paper only.
2. Separate initial review holds using baseline_admission.intraday.needsReview and baseline_context_reason from final admission.intraday.sameScan and actual opportunities. Count stale approvals prevented, recovered entries and missed winners. Check the private learning snapshot, the next ordinary paid context for pressure data and both demo receipts independently. Never replay an earlier setup.
3. Compare matched non-overlapping outcomes, net R, drawdown, early stops and usable frequency by instrument and track on later unseen days. Require sustained results across instruments and cost stress before enabling any new detector. Keep the protected ledger and seed unchanged. Re-run the focused intraday, GPT runtime and context tests, AI execution typecheck and bundle comparison for any further edit.
