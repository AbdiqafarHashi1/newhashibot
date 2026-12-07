# E/G/H stressed replays and paper execution

June and July both missed the Funded payout lock. The May–July account finished +0.48%, compared with +0.60% for frozen E/G. November Funded hit its payout threshold and finished +5.96%. [Frozen protocol](PROTOCOL.md) · [Replay receipt](receipt.json)

| Window | Mode | E / G / H entries | Win rate | PF | Max static DD | Full-window return |
|---|---|---:|---:|---:|---:|---:|
| May–Jul 2025 | Phase 1 | 1 / 3 / 4 | 50.0% | 5.033 | 1.52% | +8.28% |
| May–Jul 2025 | Phase 2 | 1 / 3 / 4 | 50.0% | 5.010 | 1.52% | +5.36% |
| May–Jul 2025 | Funded | 3 / 6 / 6 | 53.3% | 1.072 | 1.52% | +0.48% |
| Nov 1–26, 2026 | Phase 1 | 5 / 3 / 1 | 66.7% | 3.706 | 0.49% | +8.37% |
| Nov 1–26, 2026 | Phase 2 | 5 / 3 / 1 | 66.7% | 2.903 | 0.49% | +5.89% |
| Nov 1–26, 2026 | Funded | 4 / 3 / 1 | 75.0% | 2.972 | 0.49% | +5.96% |

Each independent $25,000 challenge replay recorded five active days at final lock. Both May phases locked May 13 at 14:15 UTC. Both November phases locked November 8 at 08:15 UTC.

| Funded month | Start equity | Payout threshold | End equity | Month return | Target lock (UTC) |
|---|---:|---:|---:|---:|---|
| May 2025 | $25,000.00 | $26,300.00 | $26,425.00 | +5.70% | May 8, 15:30 |
| Jun 2025 | $26,425.00 | $27,799.10 | $25,763.81 | −2.50% | Missed |
| Jul 2025 | $25,763.81 | $27,103.53 | $25,119.75 | −2.50% | Missed |
| Nov 1–26, 2026 | $25,000.00 | $26,300.00 | $26,489.58 | +5.96% | Nov 5, 15:15 |

The replay carries equity forward without withdrawals. Above $25,000, the specified anchor raises the next threshold. May and November locks are modeled equity events.

## Dry-run operations

The worker consumes normalized synchronized market snapshots. Keep the same account start and contract universe, append finalized bars and funding, and set a cutoff before the snapshot's exclusive end. Use a separate local state path for each account on a filesystem with POSIX locks and atomic rename.

```bash
python3 scripts/research/mission1/crypto_prop_all_weather.py
python3 scripts/research/mission1/crypto_prop_paper_worker.py advance \
  .tmp/personal-crypto-input.json --account prop-paper --phase FUNDED_MONTHLY \
  --as-of-ms 1793891700000
```

The default state path is .tmp/crypto-prop/bot_state.json. It persists positions and protections, risk events, target locks, active dates, Harvest attempts, watermark and alerts. Repeating a cutoff is idempotent. E and H install the modeled stop and TP in the same state commit. G retains the tested SuperTrend exit without a fixed TP.

Optional Telegram modes provide a loopback webhook and a relay for paper alerts. Use the numeric owner and chat IDs from your dedicated bot. Place the webhook behind a TLS proxy at /telegram/crypto-prop, pointed at loopback port 8712. Supply TELEGRAM_WEBHOOK_SECRET for the listener and TELEGRAM_BOT_TOKEN for the relay via their environment.

```bash
python3 scripts/research/mission1/crypto_prop_paper_worker.py serve-telegram \
  --owner-id YOUR_NUMERIC_USER_ID --chat-id YOUR_NUMERIC_CHAT_ID
python3 scripts/research/mission1/crypto_prop_paper_worker.py relay-alerts \
  --chat-id YOUR_NUMERIC_CHAT_ID
```

The /unlock_next_month command requires the matching secret and owner/chat, a flat Funded account and a completed payout lock. It schedules the calendar reset. It does not unlock the current month, clear a static lock or record a withdrawal. Funded already rolls to a new calendar month in the model. Event IDs support deduplication when a network retry delivers an alert twice.

## Exchange boundary

The existing Bybit provider now exposes a linear-perpetual market request with attached native SL and TP. It defaults to dry-run and retains a caller-provided order identity. An acknowledgement is labeled as awaiting fill and protection confirmation. The mock test inspects the combined request. The existing entry path is independent of the new method. [Bybit Place Order API](https://bybit-exchange.github.io/docs/v5/order/create-order)

The paper worker rejects DRY_RUN=false because it lacks authoritative venue account and order reconciliation. G's uncapped exit also conflicts with a fixed native TP on every trade. Live/demo worker routing, venue-side bracket verification and Binance atomic entry are pending. No deployment or venue order was made. A production continuation needs an approved G exit contract, a matched-universe independent replay and bound demo verification of fills, protection and restart recovery.
