# Controlled checkout verification

This path permits one named HashiBot account to test a fixed-term M-Pesa or PayPal purchase while public collection remains disabled. It creates no schedule and does not modify provider `enabled` or price `configured` flags. It does not support recurring Whop purchases.

## Operator screens

1. Open **Admin → Payments & commerce → Payment connections** (`/admin/commerce`). Save credentials in the existing secure provider settings and use **Verify provider**. Keep **Checkout disabled**.
2. In **Controlled checkout verification**, select a current price and enter the confirmed test account's email. For an execution purchase, supply that customer's connected account; normal provider demo-readiness checks still apply.
3. Choose **Authorize one checkout**. This creates a permission, not a payment. It expires after 30 minutes and shows the exact amount, customer, environment and expiry.
4. Open the generated Billing link while signed in as the named account. The account sees the exact checkout and whether it is a sandbox or real payment. M-Pesa approval occurs on the payer's phone; PayPal approval occurs at PayPal.
5. The payment result screen and existing recovery controls use the normal provider verification, receipt, entitlement and Telegram fulfillment pipeline. A sandbox payment cannot grant paid access. Production access requires actual verified payment evidence.

No production purchase, provider connection or Telegram admission is proven by deploying this code or passing its local tests. The operator must collect those real receipts before public collection is enabled.

## Authorization boundary

The private permission stores the named customer's Auth ID, confirmed HashiBot administrator, provider, environment, product, immutable price snapshot, provider configuration revision, optional owned execution account, one server-generated idempotency key and expiry. Both actor and customer must have a current `hashibot_profiles` row and a confirmed, nondeleted, nonbanned Auth account. Shared Beirut authentication alone does not qualify.

Changing the customer, provider, product, price, amount, currency, term, account, configuration revision or attempt key fails closed. Expired/revoked permissions and changed or removed enrollments cannot initiate collection. A client boolean cannot authorize testing.

`commerce_checkout_sessions.verification_authorization_id` has a unique index: one permission cannot create a second checkout. Reopening a used link returns its existing checkout for status recovery. Native M-Pesa submission and PayPal create/capture claims recheck authorization immediately before collection. The normal paid-receipt processor remains unchanged, including its sandbox denial and duplicate-payment protection.

The administrator can revoke an unused permission. Revocation does not undo money already submitted; the existing payment must still be reconciled. A checkout with uncertain provider submission blocks creation of another permission until it is reviewed.

## Deployment scope

Apply the new HashiBot identity boundary and `controlled_commerce_verification` migration, then deploy `commerce-checkout`, `commerce-configuration`, and `paypal-checkout` with `_shared/commerce-membership.ts`. Publish the updated web application to expose the two UI panels. The private table must remain outside disposable runtime-retention policies. Remove verification records when removing the corresponding test account, after preserving any genuine financial receipts through the established archive process.

## Local verification

`tests/operations/controlledCommerce.database.test.mjs` executes the actual additive SQL with PGlite and the existing canonical payment processor. It covers authorization scope, expiry/revocation, changed configurations and identities, private access, single checkout, native submission guards, and both providers' receipt-to-entitlement/Telegram-queue paths while public switches remain off.

`tests/operations/controlledCommerceHttp.test.ts` exercises the actual checkout handler with local provider transport fixtures. It verifies denial of shared-only identities and spoofed flags, exact server authorization, price tampering protection, one native request across a repeated checkout, and unchanged public collection flags. `commerceConfigurationEndpoint.test.ts` verifies the confirmed HashiBot admin boundary and secret redaction.
