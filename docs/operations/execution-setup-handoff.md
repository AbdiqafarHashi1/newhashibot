# Execution setup handoff

## Owner setup

Open **App → Connect your bot** (`/app/execution-onboarding`). Select Personal or Prop, the exact provider, environment and program/stage. **Prepare paused account** durably saves that choice, creates the matching account and provider connection, and assigns an initial AI policy where the policy does not depend on a reviewed Crypto Prop program. The operation is atomic and repeating the same request does not create another account.

Owner demo/testnet preparation grants the existing 30-day `OWNER_DEMO` access to that exact owned account without creating a payment. It does not enable entries. A retry does not extend access or reset a subsequently configured account.

Bybit and Binance secrets are entered in the wizard's password fields and verified by the existing native credential endpoint. MT5 setup opens the secure Accounts form in the context of the saved execution account. The form preserves the selected customer/environment; the endpoint independently checks that context. After saving, **Windows agent → Prepare and download agent** supplies a complete private account package. Extract it on the terminal computer, run `install.cmd` once and select `terminal64.exe`. The installer compiles and prepares HashiCalendar for execution accounts; attach its named exporter from MT5 Navigator to one new empty chart and keep it open, then run `start.cmd`. The calendar path is discovered from the current native terminal automatically. Missing or stale calendar evidence still blocks news-restricted Prop entries. Initial native pairing is automatic and must finish within one hour; an already paired package can restart normally. Credentials and pairing codes are not entered in chat.

The download creates one hashed token scoped to the exact account, owner, bridge and worker. A copied package cannot take over a healthy process lease. Replacing an inactive package requires the current saved revision and invalidates its previous token; existing active agents must first be stopped. A disconnected or revoked provider binding cannot use the token to retrieve credentials. New MT5 credential encryption uses an existing server key when configured, otherwise a private versioned Vault key. Existing encrypted rows keep their original key version. Preparing or installing the agent keeps entries paused. Live execution also requires a separate explicit local opt-in and the normal server account permissions.

The final wizard link selects the exact account in **Admin → Account risk policies**. That page shows current readiness blockers and offers initial AI policy assignment for older compatible drafts. Crypto Prop uses its provider-specific program binder; MT5 Forex programs retain their separate program review.

## Customer requests

The customer chooses provider, mode, firm preset, stage and environment before payment. **Admin → Onboarding → Requested execution setups** now provides **Prepare selected account**. It atomically links the saved request to that customer's paused account and exposes direct **Continue account setup** and **Review assigned account policy** links.

This handoff creates no customer payment or entitlement. It cannot transfer a request to another customer. The account choice remains saved even while connection credentials and provider evidence are still missing.

## Ordinary demo Prop rehearsal

For an owner setting up their own account, the Prop preset list also offers:

- **Internal Prop rehearsal · Bybit demo**
- **Internal Prop rehearsal · MT5 demo** (Forex and gold)

Both support Phase 1, Phase 2, Funded and Instant. They use ordinary demo accounts. They do not require a firm purchase, contract or fake provider confirmation. This path has its own program IDs, rule schema, policy IDs and internal native-baseline receipt. It records `firm_issued=false` and `provider_confirmed=false`; the normal provider-phase confirmation is absent.

In the account policy page, use **Read current flat demo balance**, review it, then **Attach internal policy and keep paused**. The database reads the current authenticated native snapshot again at attachment. The balance must be positive and at most 25,000 USD (MT5) or USDT (Bybit), with known zero native credit, no positions/orders and matching demo identity. The administrator must own the account.

| Internal stage | Booked-profit objective | Minimum trading days | Daily guard | Overall guard |
| --- | ---: | ---: | ---: | ---: |
| Phase 1 | 8% | 2 | 2% | 5% |
| Phase 2 | 5% | 2 | 2% | 5% |
| Funded | 3% per rehearsal | 0 | 2% | 5% |
| Instant | 3% per rehearsal | 0 | 1.5% | 4.5% |

Every internal stage uses a 0.25% per-trade risk ceiling, 0.5% total open-risk ceiling and at most two positions. UTC loss tracking uses conservative observed high-water equity; these are HashiBot's internal rules and can be stricter than a firm's static rules. Forex rehearsals retain news/weekend restrictions. Matching account evidence, protective stops, costs, margin, source mappings, entitlement and normal readiness checks still apply.

Completing an evaluation stage stops new entries with an internal rehearsal completion reason. Funded/Instant stop at the internal booked-profit target. No outcome confirms a firm phase, payout or eligibility. Stage changes require a separate setup and cannot reset recorded history through this form. The real provider baseline endpoint rejects attempts to overwrite an internal rehearsal baseline. The current SQL entry predicate rejects internal records used in live environments, under another owner, with altered limits, or after owner admin access is removed.

## What the owner still supplies

- Credentials for the exact exchange demo/testnet or live account, through its secure form.
- MT5 broker/server/login/trading password, Windows terminal or VPS availability, and the bridge running on that terminal.
- Fresh provider account, positions, history, contract, costs, margin and protection observations. Missing observations keep readiness locked.
- For an actual firm-issued program: the correct issued account/environment, purchased program/stage, its actual terms and permissions, and provider baseline/phase evidence. Ordinary internal rehearsals do not need this documentation.
- Their review of the observed native balance, AI source mappings and chosen account controls; activation remains an explicit account control after readiness succeeds.

Signal generation and delivery readiness are managed separately in the Signal setup. Preparing an execution account does not start a scanner, publish a Telegram message or place a trade.

## Verification

The targeted tests exercise the actual setup Edge handler and PostgreSQL transactions, exact mode/market/policy assignment, customer request ownership and idempotency, owner demo access without payments, internal demo attachment for all eight provider/stage combinations, and denial of live/foreign/stale/nonflat/credit/firm-evidence substitutions. Native Bybit and MT5 evidence tests preserve real-firm validation and exercise the internal receipt, loss locks and current MT5 dispatch checks. These are local deterministic tests; they do not certify live connectivity or trade outcomes.
