# Customer account and purchase journey

HashiBot supports email/password signup and sign-in. Product selection may happen before account creation or afterward. A selected product, execution mode, term, payment provider and account remain navigation context; they never establish membership, payment or execution permission.

## Signal Mode

1. Browse Free or VIP Signals. For VIP, select the seven-day or thirty-day term.
2. Create an email account or sign in. The selection stays visible through signup, confirmation, sign-in and password recovery. Generic signup without a selection opens the plan chooser.
3. Review the selected checkout. Only a confirmed current HashiBot account can reach automated payment controls. Provider availability and public collection controls remain authoritative on the server.
4. After the checkout's own verified payment and entitlement are recorded, continue to Telegram linking and channel admission. A provider redirect or older entitlement does not establish payment success.

Free onboarding requires no payment or provider credentials. Payment status and saved plan selection are available in Billing.

## Execution Mode

Crypto, MT5 Personal and Prop product links retain their selected mode through authentication. The current service reserves account creation, credentials, pairing and trading configuration for administrators. Ordinary customers select their setup and request the provider through the existing account-request endpoint. The operator assigns the matching account before its per-account checkout is available; the customer is not asked to pay without an account target.

The request saves the selected provider, account mode, environment, firm preset and stage as `REQUESTED` preferences. The existing readiness hub shows the same selection for operator review. An atomic service-only operation reuses the same pending request after a retry or refresh; a database index also prevents duplicate pending selections. Credentials stay in the secure connection forms. No preference can supply approval, entitlement, credentials, policy settings or trading permissions.

The confirmed owner's demo setup remains available without a subscription. A verified execution payment leads to the trading-account page, while a verified signal payment leads to Telegram onboarding.

## Identity and navigation safeguards

- Signup retains the explicit fresh HashiBot application marker and never accepts a role from browser metadata.
- Existing shared Auth identities remain excluded without a scoped HashiBot profile. There is no profile insertion fallback on sign-in.
- Return destinations must be local paths; external destinations, control characters, backslash/encoded-separator forms and authentication loops fall back to a safe screen.
- Password recovery keeps its verified recovery-session checks, removes recovery tokens from the URL, updates only the password and ends only the local recovery session.
- Controlled checkout records the administrator-assigned idempotency key before submission and reuses it on retries. A browser that cannot retain an attempt cannot start a new payment; a later storage failure does not replace canonical payment evidence.
- A deliberate new fixed-term M-Pesa or PayPal purchase can replace only a canonically terminal attempt. Pending or uncertain retries retain the same key, while a controlled authorization always retains its assigned key.
- Payment status is isolated to the selected checkout, requires successful reads of its payment and matching entitlement, and directs execution purchases to account readiness. A checkout change clears the previous success immediately.
- No OAuth provider, public payment collection, live execution, schedule or product access is enabled by these changes.

## Verification scope

`tests/operations/authPurchaseJourney.test.ts` checks navigation, selection, controlled-attempt reuse and payment-evidence contracts. `tests/release1/auth-purchase-journey.spec.ts` exercises the actual browser flow on desktop and phone with intercepted service requests, including email-confirmation return, controlled M-Pesa/PayPal requests, unavailable storage, stale payment views, shared-login denial and the owner's payment-free demo setup. `tests/release1/password-recovery.spec.ts` verifies recovery-session checks and selection retention after token cleanup. These fixtures do not prove a production email delivery, payment, Telegram admission or provider trade.
