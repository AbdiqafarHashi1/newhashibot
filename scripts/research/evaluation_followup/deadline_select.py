"""Test whether ranking for a purchase's outstanding target improves its first passage."""
import argparse
from collections import defaultdict
from pathlib import Path

import numpy as np

from paths import OUT, PARENT
from adaptive import DAY, PRIMARY, period_curves
from evaluation_replay import (Arm, HOUR, RoutedAccount, STRESSES, Signal, context, curve, fills,
                               identity, market, packed, read_json, stressed_signals)
from swing import btc_regime
from transfer import NAME


def samples_by_offer(records, labels):
    publications = sorted((r for r in labels if r["published"] is not None), key=lambda r:r["published"])
    cursor, history, batches = 0, [], {}
    for record in records:
        group, at = record["candidates"], record["at"]
        if len(group) < 2:
            continue
        while cursor < len(publications) and publications[cursor]["published"] <= at:
            history.append(publications[cursor])
            cursor += 1
        history = [r for r in history if r["created"] >= at-90*DAY]
        pools = defaultdict(list)
        for label in history:
            engine = label["engine"]
            observation = (label["closed"]-label["created"], label["net"]/label["risk"])
            for key in (engine, (engine,label["alignment"],label["expansion"]), (engine,label["symbol"])):
                pools[key].append(observation)
        samples = {}
        for c in group:
            engine = c["engine"]
            keys = (engine, (engine,c["side"]*record["trend"],record["expansion"]), (engine,c["symbol"]))
            for key in keys:
                if key not in samples:
                    samples[key] = np.asarray(pools[key], dtype=float).reshape(-1,2)
        batches[at] = (record, samples)
    return batches


def estimates(c, record, samples, gap, remaining):
    engine = c["engine"]
    hit, progress = 0., 0.
    for key, weight in ((engine,12), ((engine,c["side"]*record["trend"],record["expansion"]),8),
                        ((engine,c["symbol"]),12)):
        outcomes = samples[key]
        settled = outcomes[outcomes[:,0] <= remaining, 1]
        n = len(outcomes) + weight
        hit = (weight*hit + np.count_nonzero(settled >= gap))/n
        progress = (weight*progress + np.clip(settled,-3.,gap).sum())/n
    return float(hit), float(progress)


def signal(row):
    return Signal(row["symbol"], row["engine"], row["side"], row["stop"], row["relative"])


class DeadlineAccount(RoutedAccount):
    def __init__(self, *args, batches, **kwargs):
        super().__init__(*args, **kwargs)
        self.batches = batches
        self.ranking = []

    def step(self, at):
        group = self.signals.get(at, ())
        deadline = self.start + 30*DAY
        if len(group) < 2 or self.batches is None or at >= deadline:
            return super().step(at)
        original_at = at - self.stress.get("delay_entry",0)*HOUR
        record, samples = self.batches[original_at]
        prior_marks = {s:self.tape.mark[s][at-HOUR] for s in self.positions}
        equity = self.equity(prior_marks,"c")
        target = 27000. if self.stage == "PHASE_1" else 26250.
        if equity >= target:
            return super().step(at)
        risk = equity*self.nominal(equity)
        gap = (target-equity)/risk
        surviving = set(group)
        rows = [c for c in record["candidates"] if signal(c) in surviving]
        if len(rows) != len(group):
            raise ValueError("Execution candidate differs from the frozen offer")
        scores = [(c["i"], *estimates(c,record,samples,gap,deadline-original_at)) for c in rows]
        order = [r[0] for r in sorted(scores,key=lambda r:(-r[1],-r[2]))]
        self.ranking.append(dict(at=at, offer_at=original_at, stage=self.stage, equity=equity,
                                 nominal_risk=risk, scores=scores, order=order))
        original = self.signals
        self.signals = {at:[signal(record["candidates"][i]) for i in order]}
        try:
            return super().step(at)
        finally:
            self.signals = original


def account(tape, submitted, raw, trail, profile, specs, start, end, stress, batches):
    policy = Arm("guarded-two-slot",mode="reference",guarded=True,pause_fix=False)
    a = DeadlineAccount(tape,submitted,trail,start,end,"PHASE_1",profile=profile,raw=raw,sleeves=specs,
                        stress=stress,arm=policy,route="",batches=batches)
    for t in range(start,end,HOUR):
        a.step(t)
        if a.failure or a.stage == "FUNDED":
            break
    return dict(start=start,end=t+HOUR,phases=a.phases,failure=a.failure,failure_at=getattr(a,"failure_at",None),
                entries=a.entries,trades=a.trades,guard_events=a.guard_events,last_balance=a.balance,
                signals=a.ranking,rejections=dict(a.blocked))


def paired(cases, baseline, dates, end):
    def flags(case):
        stages = case["phases"]
        finish = stages[1]["passed_at"] if len(stages)==2 else end+1
        return (int(finish<=end), int(finish<=min(end,case["start"]+30*DAY)))
    differences = np.array([flags(cases[t]) for t in dates]) - np.array([flags(baseline[t]) for t in dates])
    rng = np.random.default_rng(288)
    n = len(dates)
    starts = rng.integers(0,n-5,size=(3000,(n+5)//6))
    blocks = (starts[:,:,None]+np.arange(6)).reshape(3000,-1)[:,:n]
    return dict(delta_counts=differences.sum(axis=0).tolist(),
                paired_95pct=np.quantile(differences[blocks].mean(axis=1),[.025,.975],axis=0).tolist())


def run(window):
    tape, (start,_,end), tape_id = market(window)
    raw,_,trail,profile = context(tape,start-30*DAY,end)
    offer_file = OUT/f"adaptive-{window}-decisions.json.gz"
    label_file = OUT/f"adaptive-native-{window}-decisions.json.gz"
    records = read_json(offer_file)["records"]
    offers = {r["at"]:[signal(c) for c in r["candidates"]] for r in records}
    for t,group in offers.items():
        raw[t] = [*raw.get(t,()), *(s for s in group if s.engine in (NAME,PRIMARY))]
    batches = samples_by_offer(records,read_json(label_file)["labels"])
    shock = next(c for c in read_json(PARENT/"internal-freeze.json")["candidates"] if c["id"]==NAME)
    specs = {NAME:shock, PRIMARY:dict(id=PRIMARY,reward=5.,hours=192*4)}
    for cost in ("base","combined"):
        control = OUT/f"adaptive-{window}-static-{cost}.json.gz"
        reference = read_json(control)
        calendars = reference["calendars"]
        baseline = {c["start"]:c for c in reference["cases"]}
        dates = sorted(baseline)
        stress = STRESSES[cost]
        submitted = stressed_signals(offers,stress)
        raw_stressed = stressed_signals(raw,{"delay_entry":stress.get("delay_entry",0)})
        def replay(t, observations):
            return account(tape,submitted,raw_stressed,trail,profile,specs,t,end,stress,observations)
        old = fills.TAKER, fills.SLIP
        try:
            fills.TAKER *= stress.get("commission",1.)
            fills.SLIP *= stress.get("slippage",1.)
            witnesses = [dates[0], dates[len(dates)//2]]
            for t in witnesses:
                check = replay(t,None)
                if any(check[k]!=baseline[t][k] for k in ("phases","failure","failure_at","entries","trades","last_balance")):
                    raise ValueError("Restored fixed-order account diverged from its source")
            cases = {t:replay(t,batches) for t in dates}
        finally:
            fills.TAKER, fills.SLIP = old
        scores = period_curves(list(cases.values()),calendars)
        comparison = {}
        for name,(cut,groups) in calendars.items():
            schedule = groups["rotating"]
            comparison[name] = paired(cases,baseline,schedule,cut)
            cohorts = defaultdict(list)
            for t in schedule:
                cohorts[btc_regime(tape,t)].append(cases[t])
            comparison[name]["regimes"] = {k:curve(v,cut) for k,v in cohorts.items()}
        ident = identity([Path(__file__),Path(__file__).with_name("adaptive.py"),Path(__file__).with_name("swing.py"),
                          OUT/"DEADLINE_RANK.md",offer_file,label_file,control])
        ident["archive_inputs"] = tape_id
        path = OUT/f"deadline-{window}-{cost}.json.gz"
        packed(path,dict(identity=ident,calendars=calendars,stress=stress,witnesses=witnesses,scores=scores,
                         comparison=comparison,cases=list(cases.values())))
        summary = [(k,r["rotating"]["full"],r["rotating"]["curve"][30]) for k,r in scores.items()]
        print(window,cost,summary,flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--window",choices=("benchmark","prior"),required=True)
    run(parser.parse_args().window)
