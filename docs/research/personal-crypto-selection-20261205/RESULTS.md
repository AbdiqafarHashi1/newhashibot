# Personal Crypto lineup selection

Select the existing four-hour pullback and four-hour continuation **as a pair for the next forward-demo comparison**. Admin now offers that exact Standard demo preset when continuation has a matching measured release for the environment. The existing automatically assigned pullback and account risk profile remain in use until an operator saves a different lineup. The preset does not start an account.

| Matched replay, stressed costs | Entries | Entry-active days | Modeled net return | Close-sampled drawdown |
| --- | ---: | ---: | ---: | ---: |
| May–July 2025, three pairs, pullback | 32 | 25 of 92 | +5.68% | 6.76% |
| May–July 2025, three pairs, both swings | 46 | 36 of 92 | +6.92% | 5.53% |
| Nov 1–26 2026, ten pairs, pullback | 13 | 8 of 26 | +7.35% | 5.54% |
| Nov 1–26 2026, ten pairs, both swings | 26 | 12 of 26 | +9.06% | 4.77% |

November added 14 entry keys and displaced one. In the longer three-pair sample the pair added 24 entry keys and displaced 10. The pair reduced sampled drawdown in both and improved stressed net cash, but the modeled profit factor declined from 1.43 to 1.42 and from 4.76 to 2.57. Continuation on its own returned −0.52% in the longer stressed sample even though its trades contributed positive net cash inside the pair in both tested periods. This supports portfolio selection for testing. It leaves the individual positive-period release requirement and independent confirmation open.

- **Aggressive.** Reject the 15m six-bar exhaustion rule. Its trades in the pair-plus-exhaustion lineup contributed −$421 and −$489 under stressed costs. The November lineup went from +9.06% to −5.41% despite 79 entries. The existing swing pair remains the comparison lineup.
- **Turbo.** Reject the five-minute shock fade. It generated 47 standalone stressed entries in November and returned −4.93%. Adding it to the swings raised total modeled return through changed swing admissions. The scalp itself contributed −$97 on 19 entries and increased combined drawdown from 4.77% to 6.67%. No five-minute candidate is selected for demo orders.

All returns are before subscription costs. The two periods are reused development samples with different universe sizes. November BTC/ETH use the native Binance USD-M archive, DOGE uses retained M5, other pairs use retained M15. The ranker uses uniform score 80 and the scenario simulates portfolio fills after ranking. It does not reproduce quote-level confirmation, production SQL reservations, continuous production Brain, or connected Binance/Bybit results. The fixed ten pairs are a historical cohort and were not re-ranked by today's volumes. No candidate release, order or paid activation occurred.

## Reproduction

Restore the retained November source tar into the ignored data folder, then normalize both retained inputs. Use the two Binance M5 archives and checksum sidecars named in the November receipt from the [Binance public data archive](https://github.com/binance/binance-public-data). The runner verifies the checksums and reads only the declared November bars.

```sh
mkdir -p .tmp docs/research/personal-edge-20261127/data
tar xf docs/research/personal-edge-20261127/crypto-source-data.tar.gz \
  -C docs/research/personal-edge-20261127/data
python3 scripts/research/gold-turbo/prepare_crypto_validation.py
python3 scripts/research/mission1/prepare_qualification_b.py
python3 scripts/research/mission1/personal_crypto_lineup.py /path/to/binance-archives
```

See the [frozen protocol](PROTOCOL.md), [summary](summary.json), and [entry ledger](entries.json.gz). The protocol and source entry data remain usable for independent review. Next, preserve the exact pair and use a separate matched ten-asset development interval to check the continuation release criteria, then capture account-scoped provider demo receipts on both venues. Keep the fast challengers out of the release pipeline and keep both embargoes intact.
