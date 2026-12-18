# Private owner Bybit DEMO lifecycle diagnostic

This endpoint exercises a small, explicitly requested provider integration scenario. It does not create a qualified AI signal, bypass an AI admission decision, or publish a Telegram message. Production AI generation, strategy selection, risk admission, adoption and `manageAiCryptoPosition` orchestration remain unchanged.

## Scope and prerequisites

Deploy migration `20261218134000_owner_bybit_demo_lifecycle.sql` before the new `owner-bybit-demo-lifecycle` function. The function has `verify_jwt=false` in Supabase configuration and verifies administrator/internal authentication inside the handler. An ordinary cron credential also requires a single-use operator ticket.

Select the account by its current stored customer ID and canonical execution-account ID. The database derives and freezes the provider account, credential reference, execution instance, native identity and approved capital scope. The selected owner must be a current administrator with an active OWNER_DEMO entitlement, and the account must be personal Bybit DEMO with verified credentials. No concrete account IDs are stored in source.

Before starting:

1. Save the selected account's exact `execution_enabled` and `runtime_control` values for restoration.
2. Pause only that account's new entries: `execution_enabled=false`, `runtime_control='PAUSE_NEW_ENTRIES'`. Leave `enabled=true` and `monitor_enabled=true`. Do not change leverage or capital policy.
3. Confirm there are no unreleased AI reservations or nonterminal native execution records. An in-flight normal adoption must reconcile before this diagnostic can claim the account.
4. Let an existing monitor invocation finish if the claim reports `OWNER_DEMO_ACCOUNT_MONITOR_BUSY`.
5. Avoid manual trading on this account until the diagnostic finishes.

The journal prevents resume, account rebinding, credential rotation and capital-policy changes while the test is unfinished. It acquires the existing account monitor lease and renews it before provider mutations. A no-submission preflight failure releases this guard without changing or closing pre-existing exposure.

## HTTP contract

`POST /functions/v1/owner-bybit-demo-lifecycle`

Use a new UUID once, then keep that **same run ID** for every retry, advance and close.

```json
{
  "action": "start",
  "customer_id": "<current-owner-uuid>",
  "execution_account_id": "<current-account-uuid>",
  "run_id": "<one-new-run-uuid>",
  "request": {
    "symbol": "ETHUSDT",
    "side": "BUY",
    "notionalCap": 50,
    "maxHoldSeconds": 20
  }
}
```

The current diagnostic intentionally supports only ETHUSDT BUY. It chooses two minimum-sized native target legs from fresh instrument rules. The entry uses an IOC limit with a maximum price, so its requested notional cannot exceed the explicit cap. If two valid legs do not fit the cap, it aborts before submitting. Supported cap: 1–50 USDT. Hold duration: 10–60 seconds.

For subsequent calls, send the same three IDs and an `action` of `advance`, `close`, or `status`; omit `request`.

| Action | Behavior |
|---|---|
| `start` | Claims the exact paused account, verifies a fresh all-product flat snapshot, sizes the minimum plan and advances it. Repeating an identical request resumes the same run. |
| `advance` | Reconciles the same native client IDs, manages protection, and closes at the persisted hold deadline. |
| `close` | Stops before entry if none was submitted; otherwise reconciles and closes only the verified owned remainder with a reduce-only order. |
| `status` | Reads the durable journal. It performs no provider calls or account changes. |

The HTTP response includes the safe journal, native order IDs and execution receipts. It never includes credentials, authentication headers or invocation tickets.

## Operator invocation through `pg_net`

An owner administrator JWT, an existing internal secret, or the service-role credential can authenticate directly. For an already authorized operator using database tools and the existing cron secret, mint a ticket and pass it directly into `net.http_post` in the same SQL transaction. Ticket issuance explicitly accepts the actual privileged `postgres` session or the service role; it does not require setting a request JWT claim. Return only the request ID; do not print the ticket or cron token.

```sql
begin;
with payload as (
  select '<exact HTTP JSON body>'::jsonb body
), issued as (
  select body, public.issue_owner_demo_invocation(body) ticket from payload
)
select net.http_post(
  url := '<SUPABASE_URL>/functions/v1/owner-bybit-demo-lifecycle',
  headers := jsonb_build_object(
    'Content-Type','application/json',
    'x-hashibot-cron-token',(select cron_pg_token from public.scanner_config where id=1),
    'x-hashibot-owner-demo-ticket',ticket
  ),
  body := body,
  timeout_milliseconds := 90000
) as request_id
from issued;
commit;
```

Each ticket is usable once, expires after two minutes, and is bound to the entire JSON body. Mint another ticket for each same-run status/advance/close call. A general cron credential alone cannot operate the diagnostic.

## Recovery and completion

An invocation is bounded to approximately 40 seconds plus the final bounded native read/write. A longer hold or delayed provider response can require another `advance` call. **Continue advancing or closing the same run until terminal native proof is returned.** A returned `PROTECTED_HOLD`, `RECONCILING_*` or `RECOVERY_REQUIRED` state is not completion and does not authorize resuming new entries.

After an edge crash, the invocation lease expires in 45 seconds. Retry the same run. The monitor lease is held for 120 seconds and renewed during work. If it expires, the ordinary monitor may observe the untracked position; this diagnostic's `ODT_` order namespace is outside the monitor's `hb:` orphan cleanup namespace. Diagnostic recovery remains responsible for the run. Do not assume an edge crash after entry already installed protection: the journal must be advanced promptly.

Every external intent is durable before submission. Unknown POST responses are looked up by the same deterministic client order ID; an absent first lookup never causes a new entry submission. If an unknown order remains unobservable, the journal stays active for reconciliation. Do not invent a rejection, replace the run ID, remove its journal, or release its account guard to force progress.

The diagnostic retains stop/target orders until the native position is flat and native execution quantities reconcile. It cancels only exact owned orders. Foreign positions, unrelated orders or a quantity mismatch stop automatic mutation for operator review.

`COMPLETE` requires entry and exit execution receipts to reconcile, every owned order to be terminal, and a fresh flat observation across USDT/USDC linear, inverse, option positions and open linear/inverse/option/spot orders. Spot cash balances are balances, not open derivative exposure. `ABORTED` either proves no entry was ever submitted or proves a terminal unfilled entry with flatness. Review the native result, then restore the exact saved account controls. The endpoint never resumes the account itself.

## What the evidence covers

The test reuses production `createAiCryptoNativeVenue`, signed Bybit authentication primitives, fresh response-clock admission, paginated account observations, native order lookup, reduce-only protection/close methods, and native protection verification. It adds an isolated, durable operator state machine and reads actual `/v5/execution/list` fills.

The default scenario installs a stop about 0.5% below entry, split targets about 0.25% and 0.5% above entry, and exits at the short diagnostic hold deadline. These are explicit test geometry, not a market recommendation. The current account's leverage is checked and never changed.

TP1, TP2, SL and break-even results are reported only when actually observed. Break-even replacement requires complete native TP1 fills and verifies the new stop before cancelling the original. An uneventful timed close does not prove TP1, break-even or SL triggering. Fixture tests separately exercise those branches. Wallet changes are not presented as verified trading profit.

It does **not** certify a fresh AI signal, paid model receipt, scanner selection, production admission, account risk engine, production management orchestration, Telegram delivery or a full production E2E. Those require their own genuine normal-path evidence.
