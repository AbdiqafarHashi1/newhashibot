"""Verify original control receipts, archive pins and the local funnel checkpoint."""
from collections import Counter
import gzip
import json
from pathlib import Path

from market import PERIODS
from quotes import CACHE, MONTHS, TRANSFER_MONTHS, OUT, SYMBOLS, atomic_json, checksum
from study import compressed
from forex_core import audit as audit_fx


def main():
    research = Path("docs/research")
    data = [json.loads((CACHE/"quotes"/f"{s}-{m}.json").read_text())
            for m in MONTHS+TRANSFER_MONTHS for s in SYMBOLS]
    prior = json.load(gzip.open(research/"prop-expansion-20261205/replay.json.gz"))["source"]
    prior += [json.loads(p.read_text()) for p in (research/"mission1-forex-20261203/data").glob("*.manifest.json")]
    pins = {r["sourceUrl"]:r["archiveSha256"] for r in prior}
    for r in data:
        if r["url"] in pins and r["archive_sha256"]!=pins[r["url"]]:
            raise ValueError("Prior broker archive changed")
    meta = dict(mission="Mission C",venue="Exness Raw Spread",market="OTC FX and metals",
        first_use_status="Prior project use known for Feb/Mar GBPUSD and USDJPY and Sep/Oct GBPUSD, USDJPY, XAUUSD, XAGUSD. Other instrument-months are registered development, first use across environments unverified.",
        use="Discovery, internal selection and review, plus separately registered backward transfer. No globally independent confirmation.",
        periods=PERIODS, warmup="Each block starts at 00:00 UTC of its first file month. Nairobi score dates start at each listed scoring start. September supplies October lookback.",
        embargo="Sep 30 and Oct 1 between selection and review. Nov 27-Dec 1 prior-use conflict; Dec 3-31 sealed.",
        forward_label="New rules 120 to 240 minutes from confirmation. Native original holding limits 360 to 5760 minutes. Censor any label reaching a scoring boundary.",
        columns="UTC minute, bid O/H/L/C, ask O/H/L/C, observed quote count, first and last quote milliseconds. SHA-256 of little-endian float64 row-major array.",
        archive_hash_scope="Downloaded ZIP bytes, no vendor checksum; preservation and repeatability only.",
        prior_archive_matches=sum(r["url"] in pins for r in data),inputs=data)
    atomic_json(OUT/"data-manifest.json",meta)
    fx=research/"mission1-forex-20261203"
    receipts=json.load(gzip.open(fx/"receipts.json.gz"))
    count=audit_fx(json.loads((fx/"summary.json").read_bytes()),receipts)
    historical=json.loads((research/"edge-evidence-20261127/scorecard.json").read_text())
    control={s["strategy_id"]:{k:s[k] for k in ("net_r","decisions","profit_factor","win_rate_pct","source_reports") if k in s}
             for s in historical["configurations"] if s["strategy_id"].startswith(("forex.native-rsi2","forex.native-band-reentry","gold.native-momentum","gold.native-band-reentry"))}
    newer={}
    for arm in ("gbp-continuous-base","gbp-continuous-stress","yen-continuous-base"):
        trades=receipts[arm]["accounts"][-1]["trades"]
        newer[arm]=dict(count=len(trades),cash={k:sum(t[k] for t in trades) for k in ("gross","costs","funding","net")},
                        by_exit=dict(Counter(t["reason"] for t in trades)))
    base=research/"commercial-foundation"
    if json.loads((CACHE/"forex-control.json").read_text())!=json.loads((base/"forex-control.json").read_text()):
        raise ValueError("Strict native control changed")
    fund=json.loads((base/"verification.json").read_text())
    atomic_json(OUT/"control-audit.json",dict(prior=control,newer=newer,native_gold=fund["gold_tick_runs"],
        fx_closed_receipts_reconciled=count,fx_old_scanner=receipts["combined-continuous-base"]["funnel"],
        strict=json.loads((CACHE/"forex-control.json").read_text()),new_entry_replays={p:
            json.loads((CACHE/f"native-{p}.json").read_text())["stats"] for p in PERIODS if (CACHE/f"native-{p}.json").exists()},
        receipt_hashes={str(p):checksum(p) for p in [fx/"receipts.json.gz",fx/"summary.json",
            research/"edge-evidence-20261127/scorecard.json",research/"edge-evidence-20261127/native-gold-receipts.json.gz",
            base/"forex-control.json",base/"verification.json"]}))
    compressed(OUT/"six-module-funnel.json.gz",json.loads((CACHE/"funnel-discovery.json").read_text()))


if __name__ == "__main__":
    main()

