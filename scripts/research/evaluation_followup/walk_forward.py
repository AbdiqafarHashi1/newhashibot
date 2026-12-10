"""Prospective four-hour portfolio choices, fit only on fully matured prior labels."""
import argparse
from copy import copy
from pathlib import Path

import numpy as np
import pandas as pd
import sklearn
from sklearn.ensemble import HistGradientBoostingRegressor
from threadpoolctl import threadpool_limits

from paths import OUT
from evaluation_replay import HOUR, digest, features, identity, market, packed, read_json
from data import atomic_json, checksum
from position_screen import measure, nominate
from screen import eligible, outcomes
from signals import EXITS

DAY = 24*HOUR
SIDES = (-1, 1)
ESTIMATORS = ("ridge", "trees")
CUTS = (.10, .25)


def specifications():
    return [dict(id=f"wf-{estimator}-{exit_id}-{cut:.2f}", family=estimator, tier=i, estimator=estimator,
                 cutoff=cut, exit=exit_id, reward=reward, width=width, hours=hours)
            for estimator in ESTIMATORS for exit_id in ("swing", "runner")
            for reward, width, hours in [EXITS[exit_id]] for i, cut in enumerate(CUTS)]


def design(panel, indices, width):
    close, high, low, volume = (panel.p[k] for k in ("close", "high", "low", "volume"))
    lc = np.log(close)
    sides = np.array(SIDES)
    columns = []
    def add(frame, directional=False):
        x = np.broadcast_to(np.asarray(frame), close.shape)[indices-1, :, None]
        columns.append(x*(sides if directional else np.ones(2)))

    add(np.ones(close.shape), True)
    for length in (1, 4, 24, 120):
        add(lc.diff(length)/(np.sqrt(length)*panel.vol), True)
    add(panel.res24/(np.sqrt(24)*panel.vol), True)
    add(panel.z.median(axis=1).to_numpy()[:, None], True)
    add((lc.BTCUSDT.diff(24)/(np.sqrt(24)*panel.vol.BTCUSDT)).to_numpy()[:, None], True)
    hh, ll = high.rolling(72).max(), low.rolling(72).min()
    add((2*close-hh-ll)/(hh-ll).replace(0, np.nan), True)
    add(np.log(volume.where(volume > 0)/volume.rolling(72).median().shift()))
    add(panel.vol/lc.diff().rolling(168).std().shift().clip(lower=.0001))
    add(panel.p["rate"].ffill(limit=8)*10000, True)
    add(.0035*close/(width*panel.atr))
    return np.stack(columns, axis=-1)


def all_labels(panel, spec, indices):
    """Disjoint interleaves let the archived stop-first grader label every independent proposal."""
    y = np.full((len(indices), len(panel.symbols), 2), np.nan)
    spacing = int(np.ceil((spec["hours"]+1)/4))
    clock = panel.clock[indices]
    for side_col, side in enumerate(SIDES):
        for offset in range(spacing):
            rows = indices[offset::spacing]
            def events(rule, start, end):
                kept = rows[(panel.clock[rows] >= start) & (panel.clock[rows] < end)]
                times = np.repeat(kept, len(panel.symbols))
                cols = np.tile(np.arange(len(panel.symbols)), len(kept))
                widths = panel.atr.to_numpy()[times-1, cols]*rule["width"]
                ok = np.isfinite(widths) & (widths > 0)
                return times[ok], cols[ok], np.full(ok.sum(), side), widths[ok]
            single = copy(panel)
            single.events = events
            trades, _ = outcomes(single, spec, panel.clock[0]+HOUR, panel.clock[-1]+HOUR, True)
            decision = trades.entry_at.to_numpy(dtype=int)-HOUR
            y[np.searchsorted(clock, decision), pd.Index(panel.symbols).get_indexer(trades.symbol), side_col] = trades.net
    return y


def prior_labels(clock, at, hours):
    return (clock >= at-84*DAY) & (clock+(hours+1)*HOUR <= at-HOUR)


def predictions(estimator, x, y, future):
    if estimator == "ridge":
        center, scale = x.mean(axis=0), x.std(axis=0).clip(1e-6)
        train = np.clip((x-center)/scale, -5., 5.)
        gram = train.T@train/len(y) + .12*np.eye(train.shape[1])
        beta = np.linalg.solve(gram, train.T@(y-y.mean())/len(y))
        return y.mean()+np.clip((future-center)/scale, -5., 5.)@beta
    model = HistGradientBoostingRegressor(max_iter=60, learning_rate=.06, max_leaf_nodes=7,
                                          min_samples_leaf=150, l2_regularization=15, early_stopping=False,
                                          random_state=47)
    model.fit(x, y)
    return model.predict(future)


def fit_months(panel, dates, spec, estimators):
    indices = np.flatnonzero((panel.clock % (4*HOUR) == 0) & (np.arange(len(panel.clock)) > 0))
    clock = panel.clock[indices]
    x = design(panel, indices, spec["width"])
    y = all_labels(panel, spec, indices)
    finite = np.isfinite(x).all(axis=-1)
    choices = {key: [] for key in estimators}
    fits = []
    months = pd.date_range(pd.Timestamp(dates[0], unit="s", tz="UTC"), pd.Timestamp(dates[-1], unit="s", tz="UTC"),
                           inclusive="left", freq="MS")
    for month in months:
        at = int(month.timestamp())
        month_end = int((month+pd.offsets.MonthBegin()).timestamp())
        before = prior_labels(clock, at, spec["hours"])
        train = finite & np.isfinite(y) & before[:, None, None]
        valid_times = clock[train.any(axis=(1, 2))]
        days = np.unique(valid_times//DAY).size
        fits.append(dict(fit_at=at, first_training_at=int(valid_times[0]) if days else None,
                         last_training_at=int(valid_times[-1]) if days else None, days=days, rows=int(train.sum())))
        if days < 60:
            continue
        active = (clock >= at) & (clock < month_end)
        usable = finite[active]
        if not usable.any():
            continue
        for estimator in estimators:
            scores = np.full(usable.shape, -np.inf)
            scores[usable] = predictions(estimator, x[train], y[train], x[active][usable])
            ordered = scores.reshape(len(scores), -1)
            for t, loc, score in zip(clock[active], ordered.argmax(axis=1), ordered.max(axis=1), strict=True):
                if np.isfinite(score):
                    symbol, side = divmod(int(loc), 2)
                    choices[estimator].append([int(t), panel.symbols[symbol], SIDES[side], float(score)])
    return choices, fits


def masked(panel, picks, cutoff):
    result = pd.DataFrame(0., index=panel.clock, columns=panel.symbols)
    for t, symbol, side, score in picks:
        if score >= cutoff:
            result.at[t-HOUR, symbol] = side
    selected = copy(panel)
    selected.directions = lambda family, tier: result
    return selected


def run(window):
    tape, dates, archive_hash = market(window)
    panel = features(tape)
    candidates = specifications() if window == "train" else read_json(OUT/"walk-freeze.json")["candidates"]
    evidence = identity([Path(__file__), Path(__file__).with_name("position_screen.py"), OUT/"WALK_FORWARD.md"])
    evidence.update(archive_inputs=archive_hash, dates=dates, sklearn=sklearn.__version__)
    rows, selections, models = [], {}, {}
    for exit_id in sorted({s["exit"] for s in candidates}):
        group = [s for s in candidates if s["exit"] == exit_id]
        estimators = sorted({s["estimator"] for s in group})
        choices, fits = fit_months(panel, dates, group[0], estimators)
        models[exit_id] = fits
        for estimator in estimators:
            selections[f"{estimator}/{exit_id}"] = choices[estimator]
        for spec in group:
            selected = masked(panel, choices[spec["estimator"]], spec["cutoff"])
            summary = measure(selected, spec, dates, window == "internal")
            row = dict(candidate=spec, result=summary, id=digest(dict(candidate=spec, context=evidence, window=window)))
            if window == "train":
                row["development_gate"] = eligible(row)
            rows.append(row)
            print(window, spec["id"], summary["completed"], round(summary["net_r"], 2),
                  round(summary["adverse"]["net_r"], 2), [round(n, 3) for n in summary["halves"]], flush=True)
    path = OUT / f"walk-{window}.json.gz"
    packed(path, dict(identity=evidence, rows=rows, choices=selections, fits=models))
    if window == "train":
        atomic_json(OUT/"walk-freeze.json", dict(candidates=nominate(rows), development_sha256=checksum(path)))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--window", required=True, choices=("train", "internal", "prior"))
    with threadpool_limits(limits=1):
        run(parser.parse_args().window)
