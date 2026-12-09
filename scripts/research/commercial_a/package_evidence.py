"""Index immutable research objects and historical data-use declarations without opening new market dates."""
import argparse
import json
from pathlib import Path
import platform
import re
import subprocess
import numpy as np
import pandas as pd

from inputs import ROOT, EVIDENCE, STORE, V2, atomic_json
from data import checksum, read_json

FREEZE="673d67a653b36153fa92369d9ae161982264059a"
BASE="76deba234d8186d655a895173778074f6d48e605"
RESULTS="3c822d09d33b50788c2056894cd3531a36f8e945"


def source_audit():
    urls={"common":"https://doi.org/10.1111/jofi.13119","jump":"https://doi.org/10.1016/j.najef.2022.101733",
          "liquidity":"https://doi.org/10.1016/j.irfa.2021.101908","basis":"https://doi.org/10.1002/fut.22425"}
    findings=[]
    for name,url in urls.items():
        path=STORE/(name+".json")
        d=read_json(path)["message"]
        findings.append(dict(title=d["title"][0],url=url,authors=[a["family"] for a in d["author"]],
             published=d["published"]["date-parts"],crossref_response_sha256=checksum(path),
             public_metadata="https://api.crossref.org/works/"+d["DOI"]))
    documents=[
        ("faq","https://cryptofundtrader.com/faq/",["12:05 AM UTC","0.0325% per side","48 business hours","15 days, or alternatively"]),
        ("terms","https://cryptofundtrader.com/terms-and-conditions/",["Using any third-party strategy","Executing trade ideas that belong to or are inspired by third parties"]),
        ("common","https://ideas.repec.org/p/nbr/nberwo/25882.html",["We find that three factors"]),
        ("jump","https://ideas.repec.org/a/eee/ecofin/v62y2022ics1062940822000833.html",["March 3, 2013"])]
    quotes=[]
    for n,url,terms in documents:
        body=(STORE/(n+".txt")).read_text()
        excerpts=[]
        for term in terms:
            at=body.casefold().find(term.casefold())
            if at<0:raise ValueError("Verified source passage missing: "+term)
            excerpts.append(body[max(0,at-36):at+len(term)+75])
        quotes.append(dict(url=url,raw_html_sha256=checksum(STORE/(n+".html")),excerpts=excerpts))
    atomic_json(EVIDENCE/"source-audit.json",dict(inspected_utc="2026-12-09",papers=findings,public_sources=quotes))


def declarations():
    groups=[
        ("inputs.json","objects","Binance USD-M ten-contract comparison","2024-10-01","2026-11-01","2024-10-01 to 2025-01-01","72h entries, accounts to cutoff","matched campaigns","already used before A"),
        ("prior-2024-manifest.json","objects","Binance USD-M ten-contract comparison","2023-10-01","2024-10-01","2023-10-01 to 2024-01-01","72h entries, accounts to cutoff","earlier chronological transfer","already used by PR 285"),
        ("prior-2023-manifest.json","objects","Binance USD-M ten-contract comparison","2023-06-01","2024-01-01","2023-06-01 to 2023-10-01","72h entries, accounts to cutoff","previously studied three-month transfer","already used by PR 285"),
        ("index-manifest.json","objects","Binance USD-M index klines","2024-10-01","2026-11-01","2024-10-01 to 2025-01-01","72h","index premium discovery","first A download on previously used dates"),
        ("dated-transfer.json","source_archives","Binance USD-M dated contract rosters","dates per source","dates per source","288 hours per roster","72h","three dated top-25 turnover panels","first A broad-panel retrieval on previously used dates"),
        ("positioning.json","sources","Binance USD-M five-minute open-interest snapshots","dates per source","dates per source","24h and 3h ending 10 min before entry","72h","conditional positioning ablation","first A retrieval on 2025 development dates"),
        ("positioning-transfer.json","results.prior-2024.sources","Binance USD-M five-minute open interest","dates per source","dates per source","24h ending 10 min before entry","72h","earlier overlap-aware positioning transfer","first A retrieval on previously used 2024 dates"),
        ("positioning-transfer.json","results.internal-2026.sources","Binance USD-M five-minute open interest","dates per source","dates per source","24h ending 10 min before entry","72h","internal positioning transfer","first A retrieval on previously used pre-November 2026 dates"),
        ("quote-sample.json","samples","Binance USD-M Tardis L1","dates per source","dates per source","first received quote at/after boundary","0/5/15/60 seconds","entry quote and displayed size","first A retrieval on previously used dates"),
        ("exit-quotes.json","samples","Binance USD-M Tardis L1","dates per source","dates per source","prior hourly bracket and reported closing hour","0/250/1000/5000 milliseconds after first touch","executable-side conditional exit checks","first A exit use on previously used dates"),
        ("minimum-cushion-minutes.json","sources","Binance USD-M one-minute trade and mark","dates per source","dates per source","delayed continuous account to observation","one hour or first potential bracket","minimum-cushion attribution","targeted import on previously used dates"),
        ("provider-sensitivity.json","clock.inputs","Binance USD-M synchronized minute bars","dates per source","dates per source","2023-10-01 to 2024-01-01 for H1 engine","one day per minute file","floating guard and reset audit","already used by PR 285")]
    out=[]
    for name,key,venue,start,end,warm,forward,purpose,first in groups:
        d=read_json(EVIDENCE/name)
        for k in key.split("."):
            d=d[k]
        keys=sorted({str(r.get("instrument") or r.get("symbol") or (
            re.search(r"/(?:klines|markPriceKlines|metrics|fundingRate)/([^/]+)/",r.get("url") or r.get("source") or "") or ["","see URL"])[1]) for r in d})
        out.append(dict(owner="Mission A",market=venue,symbols=keys,inclusive_start=start,exclusive_end=end,
                        warmup=warm,forward_label=forward,purpose=purpose,first_use=first,
                        cross_environment_exclusivity="unverified",manifest=name,records=key,record_count=len(d),sha256=checksum(EVIDENCE/name)))
    paths=list((ROOT/"scripts/research/commercial_a").glob("*.py"))+list((ROOT/"scripts/research/commercial_a").glob("*.ts"))
    paths+=[ROOT/f for f in ("scripts/execution/crypto-prop-shock-preview.ts","supabase/functions/_shared/cell47-planner.ts",
                             "supabase/functions/_shared/cell47-profile.ts","supabase/functions/_shared/cell47-signals.ts",
                             "scripts/research/foundation/campaign.py","scripts/research/foundation/data.py","package-lock.json")]
    atomic_json(EVIDENCE/"package-identity.json",dict(start=BASE,pinned_simulator=V2,candidate_freeze=FREEZE,
        numerical_results_commit=RESULTS,
        datasets=out,python=platform.python_version(),numpy=np.__version__,pandas=pd.__version__,
        node=subprocess.check_output(["node","--version"],text=True).strip(),
        execution_inputs={str(p.relative_to(ROOT)):checksum(p) for p in sorted(paths)},
        run_identity="per-run policy, case clocks, stress, feature, data and runtime digests are in individual receipts",
        chronological_reservation="development only; no access to the November reservation or sealed December 2026 market interval"))


def checksums():
    target=EVIDENCE/"SHA256SUMS"
    lines=[checksum(p)+"  "+str(p.relative_to(EVIDENCE)) for p in sorted(EVIDENCE.rglob("*"))
           if p.is_file() and p!=target and not p.name.endswith(".partial")]
    target.write_text("\n".join(lines)+"\n")


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source-cache",action="store_true",help="Build the retrieval-era citation digest from saved HTTP responses")
    args=parser.parse_args()
    if args.source_cache:source_audit()
    declarations()
    checksums()
