# Phase 4 follow-up — customer and market readiness

Owner direction: 12 December 2026. Base: merged Phase 4 PR #299, `dd495f2ee83a8b37365ae8e070fc1653450232f7`. Working branch: `codex/market-readiness-phase5-prep-20261212`.

## Resulting product behavior

- Public Home, Free, VIP, Pricing and FAQ explain Free, VIP Signals and account-specific Auto Execution. Manual M-Pesa is 0748895225. The seven-day VIP term is paid, not a free trial. Canonical server prices govern collection.
- Manual collection starts paused for connected setup. Once enabled, customers submit a receipt; only an authenticated administrator's verified review creates the payment/subscription/access. Repeated submission/approval cannot add time again. Courtesy grants remain separate. Configured automatic payment paths remain available for later provider setup.
- Signup handles email confirmation and return destinations. Login includes password recovery through a genuine Auth recovery session and server revalidation. Public admin bypasses are removed, profile role/identity writes are restricted, and first-owner bootstrap is bound to one verified server-configured Auth identity. Existing administrator records require reconciliation after restoration.
- Customer dashboards use canonical subscription evidence, show plan/expiry, Telegram and on-site signal access, and expose large account-specific Start/Pause/Stop controls to execution customers. Saved requests are distinguished from observed runner state. Expired access still permits protective Pause/Stop.
- Telegram linking queues both VIP Crypto and VIP Forex/Gold rooms. Identity lookup, room-specific entitlement checks and transport error handling are corrected. Target updates require the original declared plan and confirmed parent receipt in the same room. Price milestones and honest lifecycle states replace paper monetary outcomes.
- Signal Forex/Gold analysis can use read-only authenticated OANDA data, independently of the MT5 execution host. UTC completed candles, fresh quotes, Gold coverage, bounded requests and source identity are checked. Existing open signal books cannot silently change provider. Eligibility, actual coverage and intended commercial use still need connected verification.

## Reviewable evidence

The final PR's checks are the authority for its exact source revision. This file records the local evidence without claiming a production service connection:

- Frontend TypeScript compilation passed after restoring unchanged tracked JSON inputs in the sparse checkout.
- Thirty-nine Edge Function local bundles passed; external runtime modules are not executed by this check.
- Activation-source checks passed with remote state explicitly `NOT_VERIFIED`.
- New controlled tests cover OANDA input contracts; actual local SQL for manual commerce, secure owner bootstrap and subscriber delivery; original signal/lifecycle receipt constraints; and authenticated desktop/phone customer flows.
- The complete affected signal suite passes 73 tests. Manual-payment SQL integration passes four tests, owner-bootstrap passes three, and the focused OANDA/readiness/bootstrap run passes nineteen. Counts overlap and must not be summed as independent cases. Browser discovery finds 116 desktop/phone cases including twelve password-recovery checks; discovery is not execution.
- Browser execution uses the existing GitHub Playwright job because this local environment has no usable Chromium binary. The fixture build must never be used for production deployment.

The release workflow includes the subscriber-delivery SQL and rendering tests. Manual-commerce and owner-bootstrap tests are included in the existing operations test discovery; OANDA tests are included in the signal-mode suite. CI also rehearses migrations on supported PostgreSQL versions under the existing workflow. [PR #300](https://github.com/AbdiqafarHashi1/newhashibot/pull/300) retains the exact revisions and checks. Its first PostgreSQL 15/17 rehearsals passed; initial browser/copy failures were repaired without weakening production authority. Later required results at the final revision supersede earlier runs.

## Deployment boundary and continuation

Publish the frontend through existing Netlify Git deployment and verify the ready production deploy's exact merge commit. Supabase is still the existing inactive project; this release does not pay invoices, restore it, apply remote SQL, deploy Edge Functions, enable schedules, send Telegram messages or start trading accounts.

After restoration, follow [Phase 5 connected setup and owner checklist](PHASE5-CONNECTED-SETUP.md). Apply all reviewed missing migrations, including this release's three migrations, and matching Edge Functions before live signup/payment trials. Confirm SMTP, reconcile old roles/channels/providers and record the actual buyer journey. Price-data delivery tests and software tests do not improve or replace saved strategy-performance results. Preserve draft PR #298 and its unfinished research scope.
