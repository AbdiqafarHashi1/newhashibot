# PayPal Standard checkout

## Implemented scope

PayPal is an optional provider beside Daraja/M-Pesa and existing Whop subscriptions. New PayPal prices and collection remain disabled until the owner saves, verifies and explicitly enables the provider. Existing Whop payment/subscription history is retained.

The implementation uses **Standard hosted Checkout** and one captured order per purchase. Eligible customers may see a card or guest option on PayPal; PayPal controls that availability. This integration does not use Advanced Card Payments or promise that every Kenyan customer/merchant is eligible. It does not create automatic recurring subscriptions.

Products are server-priced USD VIP access for 7 or 30 days, and access for one selected execution account for 30 days. The initial disabled thirty-day offers inherit the existing approved Whop USD prices. A seven-day USD offer requires an owner-entered price. A completed purchase uses the immutable price version selected when its checkout was created, even after a later price change. Renewals extend active paid time across supported payment methods and reuse the account's active execution slot.

## Owner configuration

Use the admin **Payment connections → PayPal Standard** panel. Do not send credentials in chat or put them in frontend environment variables.

| Setting | Purpose |
| --- | --- |
| `PAYPAL_CLIENT_ID` | REST application client ID for the chosen environment. Stored server-side; the admin readback exposes presence only. |
| `PAYPAL_CLIENT_SECRET` | Matching REST application secret, stored in the existing Supabase Vault configuration. |
| `PAYPAL_MERCHANT_ID` | The intended Business merchant / payer ID receiving the payment. |
| `PAYPAL_WEBHOOK_ID` | The webhook registered on that same REST app for this deployment. |
| `PAYPAL_ENVIRONMENT` | `sandbox` for tests, `production` for actual collection. |
| `PAYPAL_BUSINESS_APPROVED` | Owner confirmation that the correct Business account has permission to accept the intended payments. Required for production. This is not a claim that credential authentication proves PayPal business approval. |

The panel displays the project's exact webhook URL:

`https://<project>.supabase.co/functions/v1/paypal-webhook`

Subscribe the selected REST application's webhook to these events (or all events):

- `CHECKOUT.ORDER.APPROVED`
- `CHECKOUT.PAYMENT-APPROVAL.REVERSED`
- `PAYMENT.CAPTURE.COMPLETED`
- `PAYMENT.CAPTURE.PENDING`
- `PAYMENT.CAPTURE.DENIED`
- `PAYMENT.CAPTURE.REFUNDED`
- `PAYMENT.CAPTURE.REVERSED`
- `CUSTOMER.DISPUTE.CREATED`
- `CUSTOMER.DISPUTE.UPDATED`
- `CUSTOMER.DISPUTE.RESOLVED`

Save disables collection and invalidates previous configuration verification. Price changes do the same. Verify checks OAuth access, this REST application's webhook URL and required event subscriptions, approved server price shapes, and the production owner confirmation. Enabling also requires installation of the existing bounded commerce recovery clock. Existing market-sales readiness and per-execution-account verification gates still apply when a customer starts checkout.

## Payment and onboarding path

1. A signed-in customer selects an available price at `/pricing#checkout`. Execution checkout also requires the customer's owned account ID.
2. The server loads its own immutable price and validates existing sales/account readiness. A private database claim records merchant, application, environment, customer checkout, fixed term and configuration revision before PayPal order creation.
3. A deterministic `PayPal-Request-Id` creates one hosted order. The purchase unit binds the server checkout, amount/currency and receiving merchant. The customer approves PayPal's final **Pay now** flow.
4. The authenticated return endpoint or verified approval webhook retrieves the native order. Only a source-confirmed approved order with an eligible persisted claim may be captured. Browser tokens, payer IDs, status strings and return URLs cannot activate access.
5. The server retrieves both order and capture, checks their exact lineage and requires completed capture. The canonical payment processor creates the fixed term, appropriate account entitlement and Telegram fulfillment request.
6. The customer continues through existing onboarding and secure Telegram linking. A queued Telegram request is not evidence of actual channel admission; the existing membership worker must confirm it.

No purchase starts trading by itself. Existing execution activation, strategy authorization, account ownership, risk and protective-management controls remain authoritative.

## Recovery and adverse events

Verified webhook identifiers are persisted before source processing, with no raw payer/dispute payload. Source outages are retryable. Recovery polls at most five pending notifications and ten due orders per pass, while the existing commerce inbox has its separate bound. Lost create acknowledgements can be replayed only during the original fifteen-minute checkout, and capture retries retain their original request ID within PayPal's documented default six-hour idempotency window. Known source reads remain possible after expiry; an unapproved/late new capture is not started after checkout expiry.

Successful captures are also rechecked periodically for refunds. Signature-verified refunds, reversals and disputes are confirmed by native source lookup and tied to the original captured payment. An old payment's adverse event cannot revoke a later renewal or a different execution account. Duplicate capture events cannot add paid time twice. An adverse event received before initial fulfillment blocks a later completed-status lookup from granting that capture. This includes review-only partial refunds and already-resolved disputes: their capture-bound hold is committed atomically with the event and cannot be cleared by automatic recovery. Partial refunds and resolved disputes require review; this version does not automatically reinstate disputed access or issue refunds.

Changing merchant, REST application or environment intentionally prevents using the new credentials to reconcile the old merchant's orders. Review and resolve outstanding payments before such a switch; the original binding remains preserved. Configuration verification does not prove that a real purchase, refund, withdrawal, customer onboarding or Telegram admission succeeded.

## Validation performed and remaining provider checks

The implementation has local adapter tests with controlled PayPal responses and lifecycle/integration tests using the actual additive PostgreSQL functions through PGlite. They exercise completed capture, exact money and merchant/order binding, unsupported terms, service-only credentials, expiry, bounded retries, lost acknowledgements, fixed-term renewals, account-slot reuse, method changes, duplicate events, negative event ordering, historical refunds, sandbox denial and Telegram fulfillment queueing. No real PayPal payment, external message, refund or account verification was performed as part of these tests.

Before production enablement, the owner still needs the correct PayPal Business merchant/capabilities, matching app credentials/webhook, a real sandbox transaction test, and a separately controlled production payment/receipt/onboarding/membership test. Sandbox captures are recorded as `SANDBOX_NO_PAID_ACCESS`; they cannot grant paid entitlements. The existing admin recovery controls can inspect events and run a recovery pass. Live collection remains disabled until those setup decisions are made.

Run the focused checks from the repository root:

```sh
node --import tsx --test tests/operations/paypalAdapter.test.ts tests/operations/commerceConfiguration.test.ts tests/operations/darajaSalesPolicy.test.ts
node --import tsx --test --test-concurrency=1 tests/operations/paypalRuntime.test.ts
node --test --test-concurrency=1 tests/operations/paypalCommerce.database.test.mjs
npm run typecheck
```

## Primary implementation references

- [PayPal Standard Checkout](https://developer.paypal.com/docs/checkout/standard/)
- [Create Orders and request-id retention](https://developer.paypal.com/sdk/orders/v2/orders-create/)
- [Order capture and Pay now](https://developer.paypal.com/whats-an-order/)
- [Captured payment source details](https://developer.paypal.com/api/payments/v2/captures-get)
- [Refund source details](https://developer.paypal.com/api/payments/v2/refunds-get)
- [Dispute source details](https://developer.paypal.com/api/customer-disputes/v1/disputes-get)
- [Webhook verification](https://developer.paypal.com/api/rest/webhooks/rest/)
- [Checkout webhook events](https://developer.paypal.com/payment-methods/webhooks/)
- [Expanded Checkout country eligibility](https://developer.paypal.com/expanded/eligibility)
