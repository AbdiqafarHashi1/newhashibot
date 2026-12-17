# Owner Forex and Gold feed setup

The Admin Signal Mode setup page now includes **Forex & Gold data connection**. A confirmed HashiBot administrator can save an OANDA v20 personal access token and account ID, choose practice or live account data, and verify access. The default feed name is supplied by the application. No Edge environment editing is required for this connection.

An existing independent owner MT5 analysis feed can also be selected from its registered feed IDs. Customer execution accounts are not eligible. This form does not create an MT5 execution connection or submit orders.

## Owner sequence

1. Open Admin → Telegram → Signal Mode setup → Forex & Gold data connection.
2. Choose OANDA and the environment that matches the account. Enter the personal access token and account ID in the protected fields. Blank fields retain an existing credential.
3. Save the connection securely. A new or changed saved revision is held until verification passes. Saving does not change scanner controls, schedules, market selection, budgets, channel permissions, payments or execution.
4. Select **Verify feed access**. OANDA verification makes at most two bounded GET requests: `/v3/accounts`, then `/v3/accounts/{accountID}/instruments`. It verifies token access to the account and availability of XAU/USD, EUR/USD, GBP/USD, USD/JPY, AUD/USD and USD/CAD. Missing instruments are listed. There is no pricing, generation, order or trade request in this verification action.
5. Review the separate runtime market scope, current source programme, spending allowance, Telegram room permissions and service controls. Access verification alone does not prove fresh candles, successful analysis, channel delivery, or execution eligibility.

OANDA tokens apply to the accounts authorized by that login. Choose the correct practice/live environment. Instrument availability depends on the OANDA division and account. Official references: [OANDA authentication](https://developer.oanda.com/rest-live-v20/authentication/), [account and instrument endpoints](https://developer.oanda.com/rest-live-v20/account-ep/), and [practice/live hosts](https://developer.oanda.com/rest-live-v20/development-guide/).

## Storage and source continuity

The dedicated `hashibot_private.signal_forex_connection` row contains a Vault secret reference, revision, verification metadata and an allowlisted error. Decrypted provider values are returned only by `load_hashibot_signal_forex_connection`, restricted to `service_role`. Browser actions run through the existing authenticated Admin endpoint. Mutating RPCs also require the confirmed, nonbanned HashiBot administrator; a shared-site profile alone is insufficient.

Browser responses include presence flags, the provider, environment, feed ID, revision, checked instruments and verification time. They never include the token or account number. Audit records contain action, actor, provider/revision and a safe result. Blank credential fields preserve stored values. A replacement updates the same Vault secret and increments the revision; stale saves and stale verification receipts are rejected.

A saved row overrides all Forex provider fields as one connection. Missing saved fields never borrow an old account or token from the Edge environment. An unverified saved revision, failed settings read or malformed row holds Forex data access. Only a genuinely absent saved row preserves the existing environment configuration. Unrelated OpenAI, Telegram, execution and shared-site settings are not changed.

Source changes require paused Forex discovery and no active scanner lease, pending Forex generation, open AI Forex plans, legacy conditional Forex setups, or native/legacy Forex watches and positions. A token-only OANDA replacement is the narrow exception to the open-plan restriction: every persisted field other than the token must remain identical, including provider, environment, account ID and feed ID. This exception is derived from the locked prior Vault values inside SQL; no browser override exists. Discovery must still be paused and in-flight scanner/generation passes must finish. The replacement increments the revision and clears verification, so tracking holds until the new token passes account/instrument verification. This permits recovery from an expired token without switching the price source of an open plan.

The save takes database locks to serialize the guard with admissions and commits. The scanner reloads the connection after lease acquisition so a change between preflight and admission cannot leave it on a stale revision. The existing runtime source guards remain active. Conditional lifecycle tasks now retain their recorded Forex source as well as the recorded crypto venue; another provider is never relabelled to complete an outcome.

## Runtime consumers and readiness

Saved settings are consumed by the scanner, lazy AI opportunity feed, AI source quotes, Forex intelligence, native and legacy VIP engines, the conditional watcher and account source-mapping proposals. Crypto-only discovery and readiness do not load Forex settings. Existing active Forex plans still require their source for tracking even after new Forex discovery is paused.

OANDA runtime acquisition retains the existing bounded, fixed-host GET reader: instrument coverage, current bid/ask quote, complete UTC candles, identity and freshness are checked. No provider fallback is introduced. MT5 checks its independent owner feed and fresh validated observations.

AI-only Forex discovery uses the AI context's explicit available/unavailable calendar coverage and does not require the legacy `VIP_FX_CALENDAR_URL` readiness gate. AI plus approved strategies retains that calendar requirement. Neither access verification nor configuration readiness claims connected market, calendar or delivery proof.

## Release and verification

Apply `20261217004921_signal_forex_owner_settings.sql` after the secure connections and signal runtime migrations. The new module appears in seven Edge dependency closures: `phase-o-agents`, `market-scanner`, `conditional-watch`, `intelligence-engine`, `account-signal-authorization`, `binance-testnet-execution` and `telegram-orchestrator`. Deploy those complete closures, then deploy the UI. No migration inserts a connection or turns on a service.

Focused checks:

```sh
node --test tests/operations/signalForexSettings.database.test.mjs
node --import tsx --test tests/operations/signalForexSettings.test.ts
```

The database tests execute the actual migration using PGlite with a local Vault fixture. They cover service and confirmed-admin authorization, CAS, verification freshness, secret redaction, no activation, in-flight guards, open lifecycle guards and unrelated data preservation. They do not prove hosted Vault encryption or a live provider connection.

The behavior tests exercise the saved reader, fixed OANDA GET requests, account/instrument failures, redaction, crypto isolation, source pinning, current-revision Admin actions, the actual Admin HTTP authorization boundary, readiness market scope and deployable dependency closures. Related AI, native/legacy Forex, crypto, conditional lifecycle and intelligence regressions remain required. Real owner credentials, fresh provider observations and eventual analysis/delivery receipts remain owner-connected evidence, not simulated test results.
