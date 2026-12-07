# Pure 4H Crypto Prop upgrade

## Matched replay

Reuse the 395 input archive manifests, five contract symbols, 20 starts with 90 days each, 23 isolated calendar months, and continuous Funded start from the [previous campaign](../crypto-prop-2step-campaign-20261207/PROTOCOL.md). The input manifests must match the previous receipt exactly. Keep the original 1H execution observation grid, observed 8H funding, trade/mark prices, stressed fees and slippage, 10× modeled margin ceiling, and accounting and execution ordering. Signals in the new lineup are formed only at confirmed 4H closes. The original C3 code stays with its historical replay and is never called by this campaign.

Position admission and BTC flash guard remain one per symbol, two in total and a strict 2% opposite BTC hourly impulse check on alt entries. Use stage risk ceilings of 1.15%, 0.90%, and 0.55% on marked equity. Pause new entries at a UTC opening-equity loss of 2.2% of $25,000 for the remainder of the day. Keep 5% firm daily and 10% static loss rules. Use +4.50% closed Funded profit to flatten and lock for the month, with the same simulated gross debit and 80%/90% alternate payout share as the reference. Retain the two-phase targets and all original timing assumptions.

## Entry and exit rules

- C1 and C2 share the exact existing code for their 4H entry candidates and stops. Maintain both exit policies and compare their generated signals to the historical strategies where applicable.
- C4 uses the completed Daily EMA50 regime and completed 4H EMA21 against EMA50 with ADX(14) >22. The immediately previous 4H candle must touch/cross its own EMA21 with its adverse wick still strictly on the trend side of its own EMA50. The confirmation close clears current EMA21 and the prior high for longs or the prior low for shorts. Require more than 1.2× the previous 20 complete 4H base-volume bars. Place the swing stop from the last three bars including confirmation, padded by 0.75× confirmation ATR. Move to entry at +1.35R and then ratchet with 2.0× the latest completed 4H ATR over the best observed price, with the same next-hour stop effectiveness as C2.
- Preserve C1 before C2 admission, then try C4 when slots are available. Run a matched C1+C2 control over the same Challenge and Funded horizons with the new account parameters and no other strategy change.

## Saved E/G rule diagnostics

The saved E/G native-bracket receipt used three symbols for its historical comparison, standalone stages, different risk and lock rules, and +5.83% only in May among the May–July 2025 Funded months. Preserve this as context. Test the following one at a time on the matched five-symbol tape, both in three fresh May–July Funded months and in a continuous May 1–August 1 account:

1. Apply the exact E per-symbol 4H macro gate to new entries, including the saved allowance when the 4H EMA50 level moved less than 1.5% over 24 bars.
2. Apply the exact G hourly EMA100 anti-chop filter to new entries, allowing at most three crosses over the preceding 48 completed hours.
3. Apply the saved G same-direction hourly SuperTrend stop-only tightening to C2 and C4 runners in addition to their existing stop updates. Preserve C1 management, the uncapped runners, and all new Funded risk and payout rules.

These isolate transferable E/G rules without adding E or G entries. Compare both standalone monthly and continuous endpoints to the new main lineup. Improvements on the reused May–July window are diagnostic. No portfolio rule is promoted from those results.
