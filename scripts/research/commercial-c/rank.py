"""Exploratory time-purged rank comparison on common 1R labels and equal training quantiles."""
from collections import defaultdict
import json

import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression
from sklearn.preprocessing import StandardScaler
import sklearn

from market import Panel, minutes
from paper import Replay, stats
from quotes import OUT, atomic_json
from study import get_entries


def examples(period):
    rep = Replay(Panel(period))
    rows = []
    for scope in ("fx", "gold", "silver"):
        for rule in ("trend_cross","pullback","swing_reclaim","band_return"):
            cfg = dict(scope=scope, rule=rule, timeframe=15, target=1., hold=120, stop="atr")
            for e in get_entries(rep, cfg)[0]:
                p = rep.trade(e, cfg)
                if "net_r" not in p:
                    continue
                features = [e["side"], np.log(e["risk"]/e["entry"]), (e["spread"] or 0)/e["risk"],
                            e["score"], int(e["regime"] == "range"), int(e["session"] == "London/New York overlap"),
                            int(scope=="gold"), int(scope=="silver")]
                rows.append(dict(at=e["at"], exit=p["exit_at"], x=features, rule=e["score"], **p))
    return rows


def labels(rows):
    return np.array([r["net_r"] > 0 for r in rows], dtype=int)


def main():
    data = examples("discovery")
    split = minutes("2026-03-01")
    train = [r for r in data if r["exit"] < split - 1440]
    march = [r for r in data if r["at"] >= split + 1440]
    x = StandardScaler().fit([r["x"] for r in train])
    model = LogisticRegression(C=.25, max_iter=1000).fit(x.transform([r["x"] for r in train]), labels(train))
    def scores(rows):
        return model.predict_proba(x.transform([r["x"] for r in rows]))[:,1]
    threshold = np.quantile(scores(train), .75)
    rule_cut = np.quantile([r["rule"] for r in train], .75)
    def compare(rows):
        s = scores(rows)
        return dict(unfiltered=stats(rows), rule=stats([r for r in rows if r["rule"] >= rule_cut]),
                    logistic=stats([r for r,v in zip(rows,s) if v >= threshold]),
                    brier=float(np.mean((s-labels(rows))**2)), base_rate_brier=float(np.mean((np.mean(labels(train))-labels(rows))**2)),
                    bins=[dict(n=int(m.sum()), mean_model=float(s[m].mean()), mean_observed=float(labels(rows)[m].mean()))
                          for m in ((s>=a)&(s<b) for a,b in zip([0,.35,.5,.65],[.35,.5,.65,1.01])) if m.any()])
    transfer = compare(march)
    eligible = transfer["logistic"]["net_r"] > 0 and transfer["logistic"]["expectancy_r"] > max(
        transfer["rule"]["expectancy_r"], transfer["unfiltered"]["expectancy_r"])
    report = dict(sklearn=sklearn.__version__, training=compare(train), march=transfer, intercept=model.intercept_.tolist(),
                  coefficients=model.coef_.tolist(), means=x.mean_.tolist(), scale=x.scale_.tolist(),
                  score_threshold=threshold, rule_threshold=rule_cut,
                  september=compare(examples("selection")) if eligible else None,
                  applied_to_portfolio=False, conclusion="Exploratory ranking on completed arrivals; selection on fill status limits calibration for all alerts.")
    atomic_json(OUT/"ranking.json", report)


if __name__ == "__main__":
    main()

