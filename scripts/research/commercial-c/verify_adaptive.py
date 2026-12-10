"""Rebuild the stored policy decisions from original candidate tapes, ignoring stored outcomes in features."""
from dataclasses import fields
import json

from adaptive_inputs import CHRONO, ORDERED
from adaptive_selector import Observation, estimate, resolved_label, select
from adaptive_study import compare_bootstrap, fixed_subset
from quotes import OUT, checksum
from session_study import REPORT, SCENARIOS, read_gz
from study import fingerprint


def verify(economics,near):
    holds={fingerprint(c)[:12]:c["hold"] for c in json.loads((OUT/"frozen.json").read_text())}
    count=0
    for replica in (False,True):
        prefix="adaptive-replication" if replica else "adaptive"
        tape=REPORT/f"{prefix}-replay.json.gz"
        summary=json.loads((REPORT/f"{prefix}-summary.json").read_text())
        assert checksum(tape)==summary["tape_sha256"]
        replay=read_gz(tape)
        phases=("discovery","transfer","june","july","august","selection","review") if replica else CHRONO
        folds=("june","august") if replica else ORDERED
        primary="cautious" if replica else "adaptive"
        prices,features,labels={},{},[]
        for phase in phases:
            extra=phase in ("june","august")
            event_path=REPORT/f"adaptive-{phase}-channel.json.gz" if extra else OUT/f"events-{phase}.json.gz"
            assert checksum(event_path)==summary["source"][phase]["events_sha256"]
            events=read_gz(event_path)["events"]
            if phase in ORDERED:
                ordered=OUT/f"ticks-{phase}.json.gz"
                assert checksum(ordered)==summary["source"][phase]["ordered_sha256"]
                tick=read_gz(ordered)["outcomes"]
                for e in events:
                    e["outcomes"]=tick[e["identity"]]
            prices[phase]=events
            f=replay["blocks"][phase]["features"]
            assert {e["identity"] for e in events}==set(f)
            for e in events:
                i=e["identity"]
                data=f[i]
                o=Observation(**{k.name:data[k.name] for k in fields(Observation)})
                assert (o.at,o.sleeve,o.quality,o.session,o.rule)==(e["at"],e["key"],e["score"],e["session"],e["rule"])
                features[i]=o
                label=resolved_label(o,e,holds[o.sleeve])
                if label:
                    labels.append(label)
        assert replay["labels"]==[dict(id=l.observation.identity,available_ms=l.available_ms,net_r=l.net_r) for l in labels]
        fixed,matrix=fixed_subset(prices["discovery"],summary["periods"]["discovery"]["dates"])
        assert fixed==summary["static_subset"] and matrix==replay["calibration"]
        fits={i:estimate(o,labels,replica) for i,o in features.items()}
        pooled,all_ordered={},{}
        for phase in phases:
            events=prices[phase]
            index={e["identity"]:e for e in events}
            block=replay["blocks"][phase]
            for i in index:
                assert block["features"][i]["estimate"]==fits[i]
                last=fits[i]["latest_label_ms"]
                assert last is None or last<features[i].at*60000
            for name,policy in block["arms"].items():
                ids,held,rejected=select(events,features,fits,name,set(fixed))
                assert (ids,held,rejected)==(policy["selected_ids"],policy["gated"],policy["arbitration_rejections"])
                selected=[index[i] for i in ids]
                arm=summary["periods"][phase]["arms"][name]
                for k,_,_ in SCENARIOS:
                    economics(selected,k,arm["scenarios"][k])
                for day,one in arm["daily"].items():
                    economics([e for e in selected if e["day"]==day],"5",one)
                if phase in folds:
                    pooled.setdefault(name,[]).extend(selected)
                if replica and phase in (*ORDERED,"june","august"):
                    all_ordered.setdefault(name,[]).extend(selected)
                count+=1
        for name,events in pooled.items():
            for k,_,_ in SCENARIOS:
                economics(events,k,summary["ordered_pool"][name][k])
        cmp=compare_bootstrap(summary["periods"],primary,"four_frozen",folds)
        for actual,expected in zip(cmp["paired_95pct"],summary["paired"][primary]["four_frozen"]["paired_95pct"]):
            near(actual,expected)
        assert summary["advance"]==all(summary["advance_checks"].values())
        assert summary["connected_deliveries"] is None
        if replica:
            attribution=json.loads((REPORT/"adaptive-attribution.json").read_text())
            assert attribution["source_model"]==checksum(REPORT/"adaptive-replication-summary.json")
            assert attribution["total_weekdays"]==112 and attribution["draws"]==5000
            for name,events in all_ordered.items():
                for k,_,_ in SCENARIOS:
                    economics(events,k,attribution["combined"][name][k])
    return count
