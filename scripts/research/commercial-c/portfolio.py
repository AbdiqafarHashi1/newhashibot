"""Frozen channel grouping. Exposure uses signed legs and the confirmation clock alone."""
from itertools import groupby
from study import fingerprint


def legs(event):
    symbol, side = event["symbol"], event["side"]
    out = {(symbol[:3], side), (symbol[3:], -side)}
    if symbol.startswith(("XAU", "XAG")):
        out.add(("metals", side))
    return out


def select_events(events, mode="grouped", ranking="quality"):
    selected, rejected, recent = [], [], []
    for at, batch in groupby(sorted(events, key=lambda e:e["at"]), key=lambda e:e["at"]):
        recent = [e for e in recent if e["at"] > at-60] if mode == "grouped" else []
        used = 0
        ordered = sorted(batch, key=lambda e:(-e["score"] if ranking == "quality" else 0, e["identity"]))
        for e in ordered:
            reason = None
            if any(p["symbol"] == e["symbol"] for p in recent):
                reason = "same_symbol"
            elif mode != "unrestricted" and any(legs(p) & legs(e) for p in recent):
                reason = "shared_directional_exposure"
            elif mode != "unrestricted" and used >= 2:
                reason = "same_batch_limit"
            if reason:
                rejected.append(dict(id=e["identity"], at=at, reason=reason))
                continue
            used += 1
            recent.append(e)
            selected.append(e)
    return selected, rejected


def event_id(cfg, e):
    return f"mission-c-v1:{fingerprint(cfg)[:12]}:{e['symbol']}:{e['side']}:{e['at']}"

