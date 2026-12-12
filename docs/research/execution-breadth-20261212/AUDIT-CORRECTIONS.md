# All-mode report audit: native management correction

Date: 12 December 2026, Africa/Nairobi. Audited main: `08c9309450bddd31dd582912a119e26ed41294c4`. Audited draft: `963b5a829658476d1ff4af1e988ccd507e034712`, PR #298. Repair commit: `91929748cbf23064bcdb1e5a3de5c6c565eeb1b1`.

## Confirmed C2 partial-to-break-even lifecycle

In `mt5-agent/managed_positions.py`, `_cell47_runner` persisted and reported `TP1_FILLED`, then returned. Its intended break-even code was still nested under the `not partial_confirmed` conditional below that return. It could therefore never run as the separate next stage. A subsequent H4 ATR trail could still offer protection, but that did not implement the promised immediate break-even confirmation.

The one-line source correction adds the missing `if not state.get('breakeven_confirmed')` stage after the confirmed partial return. It preserves existing sequencing: native half-quantity reduction plus the matching exit deal, TP1 event, independently observed break-even stop, then ATR trailing. Broker acknowledgement alone never becomes a confirmed stop, and a better existing stop is never loosened. This management repair does not change any historical research return.

## Focused verification

Run from repository root:

```sh
PYTHONPATH=mt5-agent:mt5-agent/tests python -m unittest test_managed_positions test_cell47_runner test_cell47_managed_positions -v
git diff --check
```

Result: **17 tests pass**. The three added tests cover buy/sell handling, persisted restart, confirmed partial quantity and native exit deal, no repeated partial, break-even without fresh H4 bars, failed modification retry without false confirmation, and no loosening of an already better stop. The added regression failed before the repair and passes afterward. No provider network calls, orders, account starts or Telegram sends were made.

## Separate unresolved live-management mismatch

The owner-approved release includes `gold.rsi-trailing-15-48-1.5-5-h96` for demo/live. However, `supabase/functions/_shared/mt5-phase-e-execution.ts` requires a demo route for `trailingPolicy`, and `mt5-agent/managed_positions.py` also enforces demo in native trailing entry/management. Selectability therefore overstates this optional configuration's live support. The fixed-target Gold H1 RSI reference and native Gold Turbo are separate implementations and must not be described as blocked by this finding.

## Exact next-worker instructions

1. Continue from the existing `research/execution-breadth-20261212` draft PR, preserving this correction and the owner's approved availability.
2. Resolve the specific optional Gold ATR-trailing live contract through its complete native lifecycle and focused tests; do not weaken unrelated account evidence or safety controls.
3. Complete the promised Crypto/Forex mode scorecards and `RESEARCH-REVIEW.md`; do not mark the 100/112 catalogue as a completed all-mode experiment. Keep the completed 104/504 studies frozen.
4. Compare fully matched entries, risk, slots, management and account cycles before presenting entry-only draft defaults as validated full-mode winners. Score the current 21-ID Signal portfolio under shared arbitration; old subset economics are not the enlarged portfolio's result.
5. Preserve the roadmap: performance/best-configuration work, Phase 4 Admin UI, then Supabase/backend deployment and connected provider/channel rehearsal. This audit makes no deployment or operational-readiness claim.
