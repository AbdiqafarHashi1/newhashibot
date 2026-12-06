# Smart Growth swing entry-path attribution

On the original $5,000 BTC/ETH/SOL decisions the time-to-first-favorable 15m close changes direction across reused periods. In May–July base, losses with a favorable close first reached it after median 45 minutes (29 of 31 losses), winners after 15 (16 of 16). November base losses reached it after 30 minutes (5/5), winners after 90 (9/9). Median stop distance in preceding completed 4h simple ATR(14) for losses/winners was 1.75/1.66 in history and 2.18/1.76 in November. These descriptive medians do not establish a profitable cutoff.

The prespecified four-hour no-favorable-close rule failed both historical screening requirements. Seven base positions qualified against eight required. Liquidating their remaining quantities at the unslipped landmark close would have sacrificed $63.51 gross in aggregate versus their saved exits. Historical stress lost $50.94 on seven affected positions. Known November base/stress lost $378.46/$536.05 on four/five. This is fixed-entry attribution with optimistic hypothetical exit prices, not a changed account trajectory. No variant account replay or runtime change was warranted.

The unchanged historical account entered 47 trades over 34 of 92 days, net +20.63R / +$1,273.89 base and +17.23R / +$1,095.24 stress. Sampled drawdown was 8.74%/8.81%. After four $100 fees, +$873.89/+$695.24. Known November entered 14 trades on eight days. The receipt includes each month, terminal closures, side/symbol cash, costs via original account receipts, and original rejection counts. Counts cannot determine the profitability of denied opportunities. Peak-to-realized R uses unit-price movement and gross quantity-weighted fills, not achievable peak execution. A stop/target time is the end of its observed bar. Excluding the whole closing interval gives conservative excursion bounds; a last favorable move can be missed. Fees are external. No independent qualification.

Next distinct test: obtain a time-matched, non-embargo ten-asset history and freeze the previously identified allocation comparison before viewing outcomes. Preserve rejection identities to pair capacity decisions with executable shadow outcomes. The present observations do not justify another exit or ATR threshold.

From repository root run:

    mkdir -p .tmp
    python scripts/research/gold-turbo/restore_crypto_validation.py
    python scripts/research/gold-turbo/prepare_crypto_validation.py
    python scripts/research/mission1/prepare_qualification_b.py
    python scripts/research/mission1/personal_excursion.py
    python scripts/research/mission1/test_personal_excursion.py
