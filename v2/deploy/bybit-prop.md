# Isolated Bybit E/G Prop service

The production scheduled-market-scanner can send an authenticated, background wake-up to this dedicated worker. The worker independently obtains confirmed M15, H1, and H4 data, evaluates the existing E/G code, and uses wallet, active position, and order evidence for its prop risk gate. A local timer handles confirmed-close timing and monitoring between production scheduler calls. The optional wake-up path does not publish signals or route commands to other accounts. Bybit Prop is a separate process from the signal scheduler, general execution queue, and MT5 workers.

## Run on Ubuntu

Use Node 24 with the repository dependencies, Python 3 and util-linux flock. Run from the repository checkout. The Node service invokes the existing Python E/G evaluator. The v2/deploy/bybit-prop.service.example unit uses an isolated service user. Place its environment file at /etc/hashibot/bybit-prop.env with restricted permissions and set BYBIT_PROP_STATE_DIR to a writable local directory owned by that service user. The system clock must be synchronized. Run only one instance for a dedicated venue account and state directory.

For a local check with an environment file:

```bash
node --env-file=.env --import tsx scripts/execution/bybit-prop-service.ts
```

| Mode | Values | Private requests |
|---|---|---|
| Paper | DRY_RUN=true | None. Supply BYBIT_PROP_PAPER_SNAPSHOT to replay a local snapshot and log simulated activity. |
| Demo | DRY_RUN=false, BYBIT_PROP_DEMO=true | https://api-demo.bybit.com |
| Live | DRY_RUN=false, BYBIT_PROP_DEMO=false | https://api.bybit.com |

Use the exact scoped names BYBIT_PROP_API_KEY and BYBIT_PROP_API_SECRET, ACCOUNT_PHASE and INITIAL_BALANCE from the environment template. Public instrument and candle data for connected mode use Bybit's official mainnet public feed for both account environments. Demo equity is normalized to INITIAL_BALANCE at first enrollment, while sizing also respects actual available venue balance. Live enrollment requires a flat dedicated USDT-only account with observed equity equal to INITIAL_BALANCE. Missing scoped keys block startup when DRY_RUN=false. Each account/environment has its own journal, so changing the environment or credentials never adopts previous exposure. Keep the previous worker active until its positions are closed before switching. State is intentionally bound to the selected phase and initial capital.

Deploy the service behind an HTTPS reverse proxy, with the worker bound to loopback by default on port 8713. For the optional production wake-up, point the Supabase scheduled-market-scanner secret BYBIT_PROP_WAKE_URL at the proxy path /internal/crypto-prop/tick, and set a matching BYBIT_PROP_WAKE_SECRET of at least 24 characters on both services. The wake-up request contains no order instructions and never delays the main scanner. The local timer works independently. A newly deployed worker checks venue inventory before requesting any trade, and a restart audits persisted orders and both native protections before entries continue. An existing unowned position or order pauses entries. Kernel locks release on worker exit; leave their files in place.

## Dedicated Telegram bot

Configure BYBIT_PROP_TELEGRAM_TOKEN, BYBIT_PROP_TELEGRAM_WEBHOOK_SECRET, BYBIT_PROP_TELEGRAM_OWNER_ID and BYBIT_PROP_TELEGRAM_CHAT_ID. Route that bot's webhook through the HTTPS proxy to /telegram/crypto-prop on the loopback service. Use a dedicated bot so its webhook stays separate from existing operations and publications. Only the configured owner and chat can use the commands.

| Command | Effect |
|---|---|
| /status | Shows mode, phase, equity, active days, owned orders, and entry status. |
| /unlock_next_month | Schedules a new payout reference for the next UTC month when this month's funded target is locked and the account is flat. It does not change cash balance. |
| /lock_bot | Persists an emergency entry lock and requests a reduce-only close for verified owned exposure. A missing confirmation remains visible as pending venue recovery. |

The venue account observes daily and static loss breakers, monthly payout protection, and Harvest based on confirmed fill and hold evidence. A credited Harvest hold is observed open for at least fifteen minutes; unobserved holding time does not earn credit. Where midnight equity is unavailable during a restart, the next loss reference uses the higher of the last persisted and first observed equity. These are account rules implemented by the worker and can overshoot after a gap or venue outage.

## Evidence

Local tests cover scheduler wake-up authentication, candle finality, single evaluation per boundary, restart, trailing and emergency commands, state isolation, and private Demo/Live URL routing. The actual loopback dry-run service was also exercised against the retained candle fixture. A credential-free startup with DRY_RUN=false was rejected before any private request. The connected Demo session and production deployment require an account binding and are not represented by the tests. Keep Demo selected until venue fills, both attached protections, trailing amendments and cleanup are observed.

[Bybit Demo API](https://bybit-exchange.github.io/docs/v5/demo) · [Bybit integration guide](https://bybit-exchange.github.io/docs/v5/guide)
