"""One pre-specified quality model for an already frozen signal, with chronological label purging."""
from pathlib import Path
import numpy as np
import pandas as pd

from inputs import EVIDENCE, atomic_json
from data import checksum, read_json
from screen import outcomes, metrics
from signals import H, TRAIN, Features
from third import install

HALF = 1751328000
FEATURES = ["absolute BTC-residual shock z", "signed 24h BTC log return", "log last-hour relative turnover"]


def matrix(ft, config):
    close = ft.p["close"]
    direction = ft.directions(config["family"], config["tier"])
    btc = np.log(close.BTCUSDT/close.BTCUSDT.shift(24))
    values = (ft.rz.abs().shift(2), direction.mul(btc, axis=0), np.log(ft.activity.clip(lower=.01)))
    return direction, np.stack([x.to_numpy() for x in values], axis=-1)


def main():
    install()
    ft = Features(TRAIN[1])
    c = next(c for c in read_json(EVIDENCE/"internal-freeze.json")["candidates"]
             if c["family"] == "idiosyncratic_exhaustion")
    original, x = matrix(ft, c)
    train, _ = outcomes(ft, c, TRAIN[0], HALF)
    i = np.searchsorted(ft.clock, train.entry_at)-1
    j = pd.Index(ft.symbols).get_indexer(train.symbol)
    raw = x[i, j]
    if not np.isfinite(raw).all():
        raise ValueError("Missing training feature")
    mu, sd = raw.mean(axis=0), raw.std(axis=0).clip(1e-10)
    a = np.column_stack([np.ones(len(train)), ((raw-mu)/sd).clip(-4,4)])
    y = (train.reason == "target").to_numpy(float)
    beta = np.zeros(a.shape[1])
    penalty = np.diag([0.,3.,3.,3.])
    for _ in range(30):
        p = 1/(1+np.exp(-a@beta))
        gradient = a.T@(p-y)+penalty@beta
        hessian = a.T@((p*(1-p))[:,None]*a)+penalty
        increment = np.linalg.solve(hessian, gradient)
        beta -= increment
        if np.max(np.abs(increment))<1e-9:
            break
    # Keep only prospective odds above the median fit-set odds. No cut point search.
    train_cut = np.median(a@beta)
    scores = np.einsum("ijk,k->ij", ((x-mu)/sd).clip(-4,4), beta[1:])+beta[0]
    gates = {"all": original, "logistic": original.where(scores>=train_cut,0)}
    results = {}
    for name, directions in gates.items():
        ft.directions = lambda family,tier: directions
        base, n = outcomes(ft,c,HALF+72*H,TRAIN[1])
        stressed, _ = outcomes(ft,c,HALF+72*H,TRAIN[1],True)
        results[name] = dict(raw=n,base=metrics(base),adverse=metrics(stressed))
    selected = results["logistic"]
    supported = (selected["base"]["completed"]>=30 and selected["base"]["net_r"]>0
                 and selected["adverse"]["net_r"]>0 and all(
                     selected[k]["expectancy_r"]>results["all"][k]["expectancy_r"] for k in ("base","adverse")))
    atomic_json(EVIDENCE/"ranking.json",dict(features=FEATURES,training=[TRAIN[0],HALF],
                scoring=[HALF+72*H,TRAIN[1]],train_closed=len(train),train_targets=int(y.sum()),
                l2_penalty=3,coef=beta.tolist(),means=mu.tolist(),scales=sd.tolist(),logit_cut=float(train_cut),
                rule=c,gate_supported=bool(supported),results=results,data=checksum(EVIDENCE/"inputs.json"),
                source_files={n:checksum(Path(__file__).with_name(n)) for n in ("ranking.py","signals.py","screen.py","third.py","generations.py")},
                libraries={"pandas":pd.__version__,"numpy":np.__version__}))
    print("Chronological follow-up",supported,[(k,v["base"]["completed"],v["base"]["net_r"],v["adverse"]["net_r"]) for k,v in results.items()])


if __name__ == "__main__":
    main()

